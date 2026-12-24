import { binding, bmSettings, clearLegacy, destination, newScheme, newTarget, SETTINGS, validate, validateSettings, type Vault, type DataStore } from './config.ts';
import { accessUrl, createStorage, presets } from './storage/s3.ts';
import { objectKey, scope, type Transfers } from './storage/transfers.ts';
import type { Credentials, Storage, Target } from './storage/types.ts';
import type { Preferences, ManagerActions, SettingsActions } from './ui/types.ts';
import { copy, download, type Confirm } from './export/deliver.ts';

export interface Context {
  prefs: Preferences;
  legacy: boolean;
  vault: Vault;
  store: DataStore;
  transfers: Transfers;
  confirm: Confirm;
  update: (prefs: Preferences) => void;
  t: (zh: string, english: string) => string;
}
async function use<T>(target: Target, creds: Credentials, fn: (storage: Storage) => Promise<T>) {
  const client = createStorage(target, creds);
  try { return await fn(client); } finally { client.close(); }
}

const englishPresets: Record<string, [string, string]> = {
  generic: ['Generic S3', 'Use the gateway endpoint. Check its multipart, sharing and CORS support.'],
  aws: ['AWS S3', 'Match the region and endpoint to your bucket. KMS requires access to the key.'],
  oss: ['Alibaba Cloud OSS', 'Use the regional S3-compatible endpoint and virtual-hosted addressing.'],
  cos: ['Tencent Cloud COS', 'Use the bucket region and full BucketName-APPID.'],
  r2: ['Cloudflare R2', 'Use https://<account ID>.r2.cloudflarestorage.com for the API and temporary links. Set a custom domain for public links.'],
  minio: ['MinIO', 'Enter the server address and port. Multipart, storage classes and encryption depend on the deployment.'],
  kodo: ['Qiniu Kodo', 'Use the regional S3 endpoint and the domain bound to your bucket for public links.'],
  tos: ['Volcengine TOS', 'Use the regional S3-compatible endpoint. The native TOS endpoint is incompatible.'],
  b2: ['Backblaze B2', 'Use the bucket endpoint and an application key with access to this bucket. Only AES256 is available.'],
  ceph: ['Ceph RGW', 'Enter the RGW endpoint. Check the deployment for multipart, sharing and addressing support.'],
};
export function settings(ctx: Context, notebooks: SettingsActions['notebooks']): SettingsActions {
  const { vault, store, t, confirm } = ctx;
  let original = ctx.prefs;
  return {
    presets: [...presets.map(p => {
      const [name, hint] = englishPresets[p.id];
      return { ...p, name: t(p.name, name), hint: t(p.hint, hint) };
    }), { id: 'piclist', name: 'PicList', endpoint: 'http://127.0.0.1:36677', region: '', pathStyle: false,
      options: [], hint: t('只支持本地图片，不管理图床。', 'Local images only. No resource management.') }],
    notebooks, legacy: ctx.legacy, newTarget, newScheme,
    preview(dest) {
      if (!dest.endpoint) return t('填写上传地址后预览。', 'Enter an endpoint to preview.');
      validate(dest);
      if (dest.provider === 'piclist') return dest.endpoint.replace(/\/+$/, '') + '/upload';
      const key = [dest.prefix.replace(/^\/+|\/+$/g, ''), 'example.png'].filter(Boolean).join('/');
      return accessUrl({ ...dest, publicBase: '' }, key) + ' → ' + accessUrl(dest, key);
    },
    async check(dest, typed) {
      validate(dest);
      if (dest.provider === 'piclist') {
        const r = await fetch(dest.endpoint, { method: 'HEAD', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
        const detail = 'HTTP ' + r.status + t('，上传能力未验证。', '; upload not verified.');
        if (!r.ok) throw new Error(detail);
        return detail;
      }
      return use(dest, vault.get(dest, typed), s => s.check());
    },
    async clearLegacy() {
      await confirm(t('清理旧明文凭据？', 'Clear legacy secrets?'), t('无法撤销。只清理本工作空间的旧授权字段，不删云端对象或其他备份。',
        'Irreversible. Only old authorization fields in this workspace are cleared. No cloud files or other backups are removed.'));
      await clearLegacy(store);
      ctx.legacy = false;
    },
    async save(prefs, session) {
      if (ctx.prefs !== original) throw new Error(t('设置已经变更，请重新打开。', 'Settings changed. Reopen this panel.'));
      validateSettings(prefs);
      prefs.bm = bmSettings(prefs.bm);
      const next = new Map<string, Credentials>();
      for (const dest of prefs.targets) {
        const key = binding(dest);
        const value = session[dest.id] ? vault.get(dest, session[dest.id]) : vault.session.get(key);
        if (value) next.set(key, value);
      }
      await store.write(SETTINGS, { version: 2, prefs });
      vault.session = next;
      ctx.update(prefs);
      original = prefs;
    },
  };
}

export function manager(ctx: Context, actions: Pick<ManagerActions, 'settings' | 'exportCurrent'>): ManagerActions {
  const { transfers, vault, confirm, t } = ctx;
  const target = (id: string) => {
    const data = ctx.prefs.targets.find(item => item.id === id);
    if (!data || data.provider === 'piclist') throw new Error(t('请选择已配置的 S3 目标。', 'Select a configured S3 destination.'));
    validate(data);
    return data;
  };
  const resolve = (id: string) => {
    const dest = target(transfers.get(id).targetId);
    const row = transfers.get(id, dest);
    return { dest, row };
  };
  const address = (d: Target) => destination(d, t);
  const candidates = new Map<string, number>();
  let listing = '';
  return {
    ...actions,
    async upload(files, id) {
      const dest = target(id);
      const scheme = ctx.prefs.schemes.find(s => s.id === ctx.prefs.defaultScheme)!;
      const items = files.map(file => ({ file, name: file.name, source: t('本机文件', 'Local file'), key: objectKey(dest, file.name, scheme.naming) }));
      await confirm(t('上传这些本机文件？', 'Upload these local files?'), [address(dest),
        t('同内容可复用。满 16 MiB 使用分片，未合并的分片可能产生费用。', 'May reuse matching files. Multipart from 16 MiB; unfinished parts may cost extra.'),
        ...items.map(i => i.name + ' · ' + i.file.size + ' B → ' + i.key)].join('\n'));
      const check = () => {
        if (target(id) !== dest) throw new Error(t('目标已变化。', 'Destination changed.'));
      };
      check();
      const done = await Promise.allSettled(items.map(async item => transfers.send(dest, { ...item, check })));
      // 已建立的任务由任务行跟踪，核对或重试成功后不会留下过期的批次错误。
      const errors: string[] = [];
      for (const [i, result] of done.entries()) {
        if (result.status !== 'rejected') continue;
        const item = items[i];
        if ([...transfers.rows.values()].some(row => row.targetId === id && row.key === item.key)) continue;
        errors.push(item.name + ' · ' + (result.reason instanceof Error ? result.reason.message : t('无法开始上传', 'Cannot start upload')));
      }
      if (errors.length) throw new Error(errors.join('\n'));
    },
    async copy(id, seconds) {
      const { dest, row } = resolve(id);
      if (seconds !== undefined) {
        await confirm(t('生成临时分享？', 'Create a temporary link?'), row.key + ' · ' + seconds + t(' 秒。持有人在过期前可下载。', ' s. Anyone with the URL can download before expiry.'));
        resolve(id);
        return copy(await use(dest, vault.get(dest), s => s.share(row.key, seconds)));
      }
      if (dest.visibility !== 'public') await confirm(t('复制可能需要授权的地址？', 'Copy a restricted URL?'), t('未验证读者能否访问。', 'Reader access is unverified.'));
      await copy(accessUrl(dest, row.key));
    },
    async download(id) {
      const { dest, row } = resolve(id);
      const { file } = await use(dest, vault.get(dest), s => s.download(row.key));
      download(row.name, file);
    },
    async forget(id) {
      await confirm(t('移除记录？', 'Forget this record?'), transfers.get(id).key + '\n' + t('不删除云端文件。可按前缀重新认领。', 'Cloud file stays. Import again by prefix.'));
      await transfers.forget(id);
    },
    async list(id, prefix, cursor) {
      const dest = target(id);
      const request = scope(dest) + ':' + prefix;
      if (cursor && request !== listing) throw new Error(t('请重新列出。', 'Refresh the list.'));
      const page = await use(dest, vault.get(dest), s => s.list(prefix, cursor));
      if (!cursor) candidates.clear();
      listing = request;
      for (const item of page.items) candidates.set(item.key, item.size);
      return page;
    },
    async claim(id, keys) {
      const dest = target(id);
      if (!listing.startsWith(scope(dest) + ':') || keys.some(k => !candidates.has(k))) throw new Error(t('请重新列出。', 'Refresh the list.'));
      for (const key of keys) await transfers.claim(dest, key, candidates.get(key)!);
    },
    pause(id) { transfers.pause(id); },
    async resume(id, file) {
      const { dest, row } = resolve(id);
      if (!file) throw new Error(t('请重选原文件。', 'Select the original file.'));
      await confirm(t('继续上传？', 'Continue upload?'), [address(dest), file.name + ' · ' + file.size + ' B → ' + row.key].join('\n'));
      resolve(id);
      await transfers.send(dest, { file, name: row.name, source: row.source, key: row.key, check: () => resolve(id) }, id);
    },
    async verify(id) {
      const { dest, row } = resolve(id);
      await confirm(t('核对云端文件？', 'Verify uploaded file?'), [address(dest), row.key + ' · ' + row.size + ' B',
        t('会下载该对象并对比原文件内容，可能产生流量费用。不上传、不删除。', 'Downloads and compares this object. Data charges may apply. No upload or deletion.')].join('\n'));
      await transfers.verify(resolve(id).dest, id);
    },
    async abandon(id) {
      const { dest, row } = resolve(id);
      await confirm(t('放弃任务？', 'Abandon transfer?'), [address(dest), row.key,
        t('仅中止本任务未完成分片并移除记录，无法继续。不会删除已完成对象。', 'Abort only unfinished parts and remove the task. Cannot resume. Finished objects stay.')].join('\n'));
      resolve(id);
      await transfers.abandon(dest, id);
    },
  };
}
