import { Sha256 } from '@aws-crypto/sha256-js';
import { accessUrl, createStorage } from './s3.ts';
import { picList } from './piclist.ts';
import { cleanBase, uid, validate, type DataStore, type Vault } from '../config.ts';
import { safeName } from '../export/archive.ts';
import type { Checkpoint, Storage, Target } from './types.ts';
import type { Transfer } from '../ui/types.ts';

interface Row extends Transfer {
  scope: string;
  fingerprint?: string;
  etag?: string;
  checkpoint?: Checkpoint;
}
export interface Item {
  name: string;
  source: string;
  file: Blob;
  key: string;
  check?: () => void;
  confirmPicRetry?: (name: string) => Promise<void>;
}
export interface Journal extends DataStore { list(): Promise<string[]> }

export async function fingerprint(file: Blob) {
  const hash = new Sha256();
  const chunk = 2 * 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunk) hash.update(new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer()));
  return Array.from(await hash.digest(), x => x.toString(16).padStart(2, '0')).join('');
}

// 访问条件、前缀、加密或元数据改变时不能再借用原记录；会话凭据不进入日志。
export function scope(t: Target) {
  return JSON.stringify([t.id, t.provider, t.endpoint, t.region, t.bucket, t.prefix, t.pathStyle, t.publicBase,
    t.visibility, t.encryption, t.metadata, t.cacheControl, t.contentType, t.disposition, t.storageClass]);
}
export function objectKey(t: Target, name: string, rule: string) {
  const ext = /\.[a-z0-9]{1,12}$/i.exec(name)?.[0] || '';
  const id = uid();
  const values = { date: new Date().toISOString().slice(0, 10), name: safeName(name.slice(0, name.length - ext.length)), id };
  const base = rule.split('/').filter(Boolean).map(part => safeName(part.replace(/\{(date|name|id)\}/g, (_, key: keyof typeof values) => values[key]))).join('/');
  return [t.prefix.replace(/^\/+|\/+$/g, ''), (base.includes(id) ? base : base + '-' + id) + ext].filter(Boolean).join('/');
}

export function message(e: unknown) {
  return e instanceof Error ? e.message : '操作未完成 / Operation failed';
}

export class Transfers {
  rows = new Map<string, Row>();
  private controllers = new Map<string, AbortController>();
  private staging = Promise.resolve();
  private tail = Promise.resolve();
  private stopped = false;
  private journal: Journal;
  private vault: Vault;
  private notify: () => void;
  private open: typeof createStorage;
  constructor(journal: Journal, vault: Vault, notify: () => void, open = createStorage) {
    this.journal = journal; this.vault = vault; this.notify = notify; this.open = open;
  }

  async restore() {
    // 一项一个文件。移除只写同 id 的墓碑，不用一台设备的旧数组覆盖其他设备的新增项。
    const names = await this.journal.list();
    for (const name of names.filter(n => /^s3-[a-f0-9]{32}\.json$/.test(n))) {
      const id = name.slice(3, -5);
      if (this.controllers.has(id)) continue;
      const row = await this.journal.read(name) as Row;
      if (this.controllers.has(id) || !row || row.id !== id) continue;
      if (!row.state) { this.rows.delete(id); continue; }
      if (row.state === 'uploading') {
        // 单次 PUT 和合并请求可能已经提交；只有尚未合并的分片才允许直接恢复。
        row.state = row.checkpoint && !row.checkpoint.completing ? 'paused' : 'unknown';
      }
      if (row.state === 'waiting') row.state = 'paused';
      if (row.state !== 'done') row.needsFile = true;
      this.rows.set(id, row);
    }
    this.notify();
  }
  private async save(row: Row) {
    await this.journal.write('s3-' + row.id + '.json', JSON.parse(JSON.stringify(row)));
    this.rows.set(row.id, row);
    this.notify();
  }
  get(id: string, target?: Target) {
    const row = this.rows.get(id);
    if (!row || (target && scope(target) !== row.scope)) throw new Error('记录或目标已变化，请重新核对。');
    return row;
  }
  async forget(id: string) {
    if (this.controllers.has(id)) throw new Error('请先暂停传输。');
    await this.journal.write('s3-' + id + '.json', { id });
    this.rows.delete(id);
    this.notify();
  }
  async claim(t: Target, key: string, size: number) {
    accessUrl(t, key);
    if ([...this.rows.values()].some(r => r.scope === scope(t) && r.key === key && r.state === 'done')) return;
    await this.save({ id: uid(), name: key.split('/').pop() || key, source: '认领 / Imported', targetId: t.id, targetName: t.name,
      key, size, scope: scope(t), bytes: size, state: 'done', date: Date.now(), claimed: true });
  }
  pause(id: string) { this.controllers.get(id)?.abort(); }
  stop() {
    this.stopped = true;
    for (const c of this.controllers.values()) c.abort();
    this.vault.session.clear();
  }
  async verify(t: Target, id: string) {
    const row = this.get(id, t);
    if (this.stopped || row.state !== 'unknown' || !row.fingerprint || this.controllers.has(id)) {
      throw new Error('无法核对当前任务 / Cannot verify this task.');
    }
    const client = this.open(t, this.vault.get(t));
    this.controllers.set(id, new AbortController());
    try {
      // ETag 不一定是内容摘要；只读回本次路径，不能凭同名、同大小或存在就认定上传成功。
      const { file, etag, encryption } = await client.download(row.key);
      if (t.encryption && encryption !== t.encryption) throw new Error('未能确认要求的加密方式 / Encryption not verified.');
      if (file.size !== row.size || await fingerprint(file) !== row.fingerprint) {
        throw new Error('云端内容与原文件不符，未重传。 / Different contents. Nothing resent.');
      }
      if (this.stopped || this.get(id, t) !== row) throw new Error('任务已变化 / Task changed.');
      const done: Row = { ...row, etag, state: 'done', bytes: row.size };
      delete done.checkpoint;
      delete done.needsFile;
      delete done.resumable;
      delete done.message;
      await this.journal.write('s3-' + id + '.json', done);
      this.rows.set(id, done);
      this.notify();
    } finally { client.close(); this.controllers.delete(id); }
  }
  async abandon(t: Target, id: string) {
    const row = this.get(id, t);
    if (row.state === 'done' || this.controllers.has(id)) throw new Error('请先暂停传输，不能取消已完成对象。');
    if (row.checkpoint) {
      if (row.checkpoint.key !== row.key) throw new Error('分片记录不匹配。');
      const client = this.open(t, this.vault.get(t));
      try { await client.abandon(row.checkpoint); } finally { client.close(); }
    }
    if (this.get(id, t) !== row) throw new Error('记录已更新，请重新核对。');
    await this.forget(id);
  }

  async send(t: Target, item: Item, resumeId?: string) {
    // 计算指纹也串行，但不等网络：前一个文件仍在上传时，后一个已可从本地日志恢复。
    const staged = this.staging.then(() => this.enqueue(t, item, resumeId));
    this.staging = staged.then(() => {}, () => {});
    return (await staged).result;
  }

  private checkUnknown(row: Row) {
    for (const old of this.rows.values()) {
      if (old.state !== 'unknown' || old.fingerprint !== row.fingerprint || old.size !== row.size) continue;
      // 未知回执按实际桶拦截，改缓存或访问域名不能解锁；复用和续传仍严格比较完整 scope。
      const [, , endpoint, , bucket] = JSON.parse(old.scope);
      const [, , nextEndpoint, , nextBucket] = JSON.parse(row.scope);
      if (bucket === nextBucket && cleanBase(endpoint) === cleanBase(nextEndpoint)) {
        throw new Error('同一内容上传结果未知，请先在资源与任务中按原目标核对云端文件。 / Verify the pending upload with its original settings first.');
      }
    }
  }

  private async enqueue(t: Target, item: Item, resumeId?: string) {
    validate(t);
    item.check?.();
    if (this.stopped) throw new Error('已暂停');
    const pic = t.provider === 'piclist';
    const hash = await fingerprint(item.file);
    item.check?.();
    // 同一清单内点重试必须接回原任务，尤其不能绕过结果未知或分片校验。
    if (!resumeId && !pic) {
      const existing = [...this.rows.values()].find(r => r.scope === scope(t) && r.key === item.key);
      if (existing?.state === 'done') return { result: this.reuseCompleted(t, existing, item, hash) };
      if (existing?.state === 'unknown') this.checkUnknown(existing);
      resumeId = existing?.id;
    }
    const row: Row = resumeId ? { ...this.get(resumeId, t) } : {
      id: uid(), scope: scope(t), name: item.name, source: item.source, key: item.key, size: item.file.size,
      targetId: t.id, targetName: t.name, state: 'waiting', date: Date.now(), claimed: false, bytes: 0,
    };
    if (this.stopped || this.controllers.has(row.id) || (resumeId && !['failed', 'paused'].includes(row.state))) {
      throw new Error('任务不允许直接重试。');
    }
    if (resumeId && (row.fingerprint !== hash || item.file.size !== row.size)) throw new Error('文件内容与原任务不同。');
    row.fingerprint = hash;
    row.needsFile = true;
    row.state = 'waiting';
    delete row.message;
    if (!pic) this.checkUnknown(row);
    const control = new AbortController();
    const waiting = this.controllers.size > 0;
    this.controllers.set(row.id, control);
    // 空闲时直接进入传输，避免每次复用已有资源都留下新日志。
    if (waiting && !pic) {
      try { await this.save(row); }
      catch (e) { this.controllers.delete(row.id); throw e; }
    }
    const run = this.tail.then(() => this.transfer(t, item, row, control.signal, waiting || !!resumeId))
      .finally(() => { this.controllers.delete(row.id); this.notify(); });
    this.tail = run.then(() => {}, () => {});
    return { result: run };
  }

  private async reuseCompleted(t: Target, row: Row, item: Item, hash: string) {
    // 管理页可能已核对成功；旧清单再次交付只能指向已核对的内容，不能覆盖原路径。
    if (!row.claimed && row.etag && row.fingerprint === hash) {
      item.check?.();
      const client = this.open(t, this.vault.get(t));
      try {
        if (await client.exists(row.key, row.etag)) return accessUrl(t, row.key);
      } finally { client.close(); }
    }
    throw new Error('无法确认该路径的原文件，请重新生成清单。 / Reopen the export to use a new key.');
  }
  private async sendPic(t: Target, item: Item, hash: string, secret: string, signal: AbortSignal) {
    // PicList 不提供对象核对接口。只保留按服务和内容区分的标记，不写地址、密钥或 S3 任务。
    const id = await fingerprint(new Blob([cleanBase(t.endpoint), '\n', hash]));
    const key = 'pic-' + id + '.json';
    const last = await this.journal.read(key) as { pending: boolean } | undefined;
    item.check?.();
    if (last?.pending) {
      if (!item.confirmPicRetry) throw new Error('PicList 上次上传结果未知，请先核对图床。');
      await item.confirmPicRetry(item.name);
    }
    if (!last?.pending) await this.journal.write(key, { pending: true });
    // 重传前取消、清单失效或服务拒绝，都不能抹掉上次尚未核实的请求。
    let pending = !!last?.pending;
    try {
      item.check?.();
      if (signal.aborted) throw new Error('已暂停');
      const url = await picList(t, item.file, item.name, secret, signal);
      pending = false;
      return url;
    } catch (error) {
      pending ||= error instanceof Error && error.name === 'UncertainUpload';
      throw error;
    } finally {
      if (!pending) await this.journal.write(key, { pending: false });
    }
  }
  private async transfer(t: Target, item: Item, row: Row, signal: AbortSignal, recorded: boolean) {
    const { file, check } = item;
    let client: Storage | undefined;
    let submitted = false;
    const pic = t.provider === 'piclist';
    try {
      const hash = row.fingerprint!;
      if (signal.aborted) throw new Error('已暂停');
      check?.();
      const creds = this.vault.get(t);
      if (!pic) {
        // 等候期间前一项也可能刚丢失回执；新清单的随机路径不能绕过核对。
        this.checkUnknown(row);
        client = this.open(t, creds);
        if (!row.checkpoint) {
          for (const old of this.rows.values()) {
            if (old.state === 'done' && !old.claimed && old.scope === row.scope && old.fingerprint === hash && old.etag &&
              await client.exists(old.key, old.etag)) {
              if (recorded) await this.journal.write('s3-' + row.id + '.json', { id: row.id });
              this.rows.delete(row.id);
              return accessUrl(t, old.key);
            }
          }
        }
      }
      if (signal.aborted) throw new Error('已暂停');
      row.state = 'uploading';
      if (!pic) await this.save(row);
      if (signal.aborted) throw new Error('已暂停');
      // 排队、计算指纹及写恢复记录都可能耗时；真正发送前必须再核对清单。
      check?.();
      if (!client) return await this.sendPic(t, item, hash, creds.secretAccessKey, signal);
      const url = accessUrl(t, row.key);
      const result = await client.upload(row.key, file, {
        signal, check, fingerprint: hash, resume: row.checkpoint,
        checkpoint: async checkpoint => { row.checkpoint = checkpoint; row.resumable = true; await this.save(row); },
        progress: bytes => { row.bytes = bytes; this.notify(); },
      });
      submitted = true;
      row.state = 'done'; row.etag = result.etag; row.bytes = file.size;
      delete row.checkpoint;
      delete row.needsFile;
      await this.save(row);
      return url;
    } catch (e) {
      const uncertain = submitted || (e instanceof Error && e.name === 'UncertainUpload');
      row.state = uncertain ? 'unknown' : signal.aborted ? 'paused' : 'failed';
      row.message = submitted ? '已写入，但记录未保存，请核对云端。' : message(e);
      if (pic) {
        this.rows.delete(row.id);
        throw e;
      }
      if (!this.stopped) await this.save(row);
      throw new Error(row.message);
    } finally { client?.close(); }
  }
}
