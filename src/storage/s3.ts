import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, ListPartsCommand,
  PutObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3';
import type { ListPartsCommandInput, PutObjectCommandInput } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Checkpoint, Credentials, Preset, Storage, Target, UploadOptions } from './types.ts';

type Advanced = { storageClass?: string[]; encryption?: string[] };
const advanced: Record<string, Advanced> = {
  aws: {
    storageClass: ['STANDARD', 'REDUCED_REDUNDANCY', 'STANDARD_IA', 'ONEZONE_IA', 'INTELLIGENT_TIERING', 'GLACIER', 'DEEP_ARCHIVE', 'GLACIER_IR'],
    encryption: ['AES256', 'aws:kms'],
  },
  r2: { storageClass: ['STANDARD', 'STANDARD_IA'] },
  minio: { storageClass: ['STANDARD', 'REDUCED_REDUNDANCY'], encryption: ['AES256', 'aws:kms'] },
  b2: { encryption: ['AES256'] },
};
const presetRows: [string, string, string, string, boolean, string][] = [
  ['generic', '通用 S3', '', 'us-east-1', true, '填写部署提供的兼容地址；分片、临时分享和跨域取决于实际网关。'],
  ['aws', 'AWS S3', 'https://s3.us-east-1.amazonaws.com', 'us-east-1', false, '按桶修改区域和地址；使用 KMS 还需要相应密钥权限。'],
  ['oss', '阿里云 OSS', 'https://oss-cn-hangzhou.aliyuncs.com', 'oss-cn-hangzhou', false, '使用桶所在地域的 S3 兼容地址和虚拟主机寻址。'],
  ['cos', '腾讯云 COS', 'https://cos.ap-guangzhou.myqcloud.com', 'ap-guangzhou', false, '使用桶所在地域，桶名填写完整的 BucketName-APPID。'],
  ['r2', 'Cloudflare R2', '', 'auto', true, '填入 https://<账户 ID>.r2.cloudflarestorage.com；长期公开链接用绑定域名，临时分享使用 API 地址。'],
  ['minio', 'MinIO', '', 'us-east-1', true, '填写实际网关地址和端口；分片、存储类型和加密依赖部署版本及配置。'],
  ['kodo', '七牛 Kodo', 'https://s3.cn-east-1.qiniucs.com', 'cn-east-1', false, '按空间地域填写 S3 兼容地址，长期公开链接使用空间绑定域名。'],
  ['tos', '火山引擎 TOS', 'https://tos-s3-cn-beijing.volces.com', 'cn-beijing', false, '填写对应地域的 S3 兼容地址，不使用 TOS 原生接口地址。'],
  ['b2', 'Backblaze B2', 'https://s3.us-west-004.backblazeb2.com', 'us-west-004', false, '使用桶分配的区域地址和允许该桶的应用密钥；加密选项仅支持 AES256。'],
  ['ceph', 'Ceph RGW', '', 'us-east-1', true, '填写实际 RGW 地址；分片、分享和寻址取决于网关版本及配置。'],
];
export const presets: Preset[] = presetRows.map(([id, name, endpoint, region, pathStyle, hint]) => {
  const options: Preset['options'] = ['cacheControl', 'contentType', 'disposition', 'metadata'];
  if (advanced[id]?.storageClass) options.push('storageClass');
  if (advanced[id]?.encryption) options.push('encryption');
  return { id, name, endpoint, region, pathStyle, hint, options };
});

const MiB = 1024 * 1024;
const maxParts = 10_000;
const encoder = new TextEncoder();
const controls = /[\u0000-\u001f\u007f]/;
const dotSegment = /(?:^|\/)\.{1,2}(?:\/|$)/;
const abortHint = '未合并分片可能继续计费，请核对存储服务中的分片会话。';

function httpUrl(value: string, label: string): URL {
  try {
    if (!/^https?:\/\/[^/]+/i.test(value) || controls.test(value) || /[?#\\]/.test(value) ||
        /^https?:\/\/[^/]*@/i.test(value) || value !== value.trim()) throw new Error();
    return new URL(value);
  } catch {
    throw new Error(`${label}须为不含凭据、查询参数或片段的 HTTP(S) 地址。`);
  }
}

function keySegments(key: string): string {
  if (typeof key !== 'string' || !key || controls.test(key) || dotSegment.test(key) || encoder.encode(key).length > 1024) {
    throw new Error('S3 对象路径无效：不可为空、超过 1024 字节或包含控制字符与独立点段。');
  }
  try {
    return key.split('/').map((segment) => encodeURIComponent(segment)
      .replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
  } catch {
    throw new Error('S3 对象路径含无效 Unicode 字符。');
  }
}

export function validateTarget(t: Target): void {
  if (!presetRows.some(([id]) => id === t.provider)) throw new Error('请选择有效的 S3 存储预设。');
  const endpoint = httpUrl(t.endpoint, '上传地址');
  if (t.publicBase) httpUrl(t.publicBase, '访问地址');
  if (typeof t.region !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/.test(t.region)) throw new Error('请填写有效的 S3 区域。');
  if (typeof t.bucket !== 'string' || !/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]{0,61}[a-zA-Z0-9])?$/.test(t.bucket) || t.bucket.includes('..')) {
    throw new Error('请填写有效的 S3 桶名。');
  }
  if (typeof t.pathStyle !== 'boolean') throw new Error('请选择 S3 桶寻址方式。');
  // SDK 在 HTTPS 下会把含点的桶切回路径式；拒绝不一致的配置，避免展示链接指错。
  if (!t.pathStyle && (t.bucket.length < 3 || !/^[a-z0-9.-]+$/.test(t.bucket) || /\.-|-\./.test(t.bucket) ||
      /^(?:\d+\.){3}\d+$/.test(t.bucket) || /^\[|^(?:\d+\.){3}\d+$/.test(endpoint.hostname) ||
      (endpoint.protocol === 'https:' && t.bucket.includes('.')))) {
    throw new Error('虚拟主机寻址需要 DNS 兼容的桶名和上传域名；IP 地址或 HTTPS 下桶名含点时请选择路径式。');
  }
  if (t.prefix) keySegments(t.prefix);
  if (t.disposition && !['inline', 'attachment'].includes(t.disposition)) throw new Error('文件显示方式无效。');
  const capability = advanced[t.provider];
  if (t.storageClass && !capability?.storageClass?.includes(t.storageClass)) throw new Error('该预设不支持所选存储类型。');
  if (t.encryption && !capability?.encryption?.includes(t.encryption)) throw new Error('该预设不支持所选服务端加密，已停止。');
  if ([t.contentType, t.cacheControl].some((value) => value && /[^\x20-\x7e]/.test(value))) {
    throw new Error('文件类型和缓存设置只允许可打印的 ASCII 字符。');
  }
  if (t.metadata) {
    if (typeof t.metadata !== 'object' || Array.isArray(t.metadata)) throw new Error('用户元数据格式无效。');
    const names = new Set<string>();
    let bytes = 0;
    for (const [name, value] of Object.entries(t.metadata)) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name) || names.has(name.toLowerCase()) ||
          typeof value !== 'string' || /[^\x20-\x7e]/.test(value)) throw new Error('用户元数据名称必须唯一，且只允许有效的 ASCII 请求头。');
      names.add(name.toLowerCase());
      bytes += name.length + value.length;
    }
    if (bytes > 2048) throw new Error('用户元数据不能超过 2 KiB。');
  }
}

export function accessUrl(t: Target, key: string): string {
  validateTarget(t);
  const path = keySegments(key);
  // 自定义访问地址按已绑定的桶或网关处理，不带上上传地址的桶和前缀。
  if (t.publicBase) return `${new URL(t.publicBase).href.replace(/\/+$/, '')}/${path}`;
  const url = new URL(t.endpoint);
  const basePath = url.pathname.replace(/\/+$/, '');
  return t.pathStyle
    ? `${url.origin}${basePath}/${t.bucket}/${path}`
    : `${url.protocol}//${t.bucket}.${url.host}${basePath}/${path}`;
}

function errorCode(error: unknown): string | undefined {
  return (error as { name?: string })?.name;
}

function httpStatus(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

function reason(error: unknown): string {
  const code = errorCode(error);
  const status = httpStatus(error);
  if (code === 'AbortError') return '请求已中止。';
  if (code === 'NoSuchUpload') return '分片会话不存在、已过期或已合并。';
  if (code === 'ExpiredToken' || code === 'InvalidToken') return '临时凭据已过期或无效，请重新授权。';
  if (status === 401 || status === 403) return '请求未获授权，请检查凭据、桶权限和区域。';
  if (status === 404) return '未找到桶、对象或分片，请检查目标及路径。';
  if (status === 301 || status === 307 || code === 'AuthorizationHeaderMalformed') return '请检查桶所在区域及兼容地址。';
  if (status === 409 || status === 412) return '存储端检测到冲突，请先核对对象。';
  if (status === 429 || code === 'SlowDown') return '存储端限流，请稍后再处理。';
  if (status && status < 500 && status !== 408) return '存储端拒绝请求，请核对文件选项、目标能力和权限。';
  return '未收到可确认的响应，请检查网络、服务地址和浏览器 CORS。';
}

function uncertain(message: string): Error {
  const error = new Error(message);
  error.name = 'UncertainUpload';
  return error;
}

function checkSignal(signal: AbortSignal): void {
  if (!signal.aborted) return;
  const error = new Error('上传已暂停，未发送下一条请求。');
  error.name = 'AbortError';
  throw error;
}

async function write<T>(action: string, send: () => Promise<T>, cleanup = false): Promise<T> {
  try {
    return await send();
  } catch (error) {
    const status = httpStatus(error);
    const hint = cleanup ? ` ${abortHint}` : '';
    if (errorCode(error) !== 'NoSuchUpload' && status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 499) {
      throw new Error(`${action}失败：${reason(error)}${hint}`);
    }
    throw uncertain(`${action}结果未确认：${reason(error)}${hint || ' 请先核对对象或分片，不要直接重新上传。'}`);
  }
}

function etagValue(etag?: string): string {
  const value = typeof etag === 'string' ? etag.trim().replace(/^"(.*)"$/, '$1') : '';
  return value.startsWith('W/') || value === '*' || /["\s]/.test(value) || controls.test(value) ? '' : value;
}

function checkSession(session: Checkpoint): void {
  keySegments(session.key);
  if (typeof session.uploadId !== 'string' || !session.uploadId.trim() || controls.test(session.uploadId)) {
    throw new Error('缺少有效的分片会话，不能继续或放弃上传。');
  }
}

export function createStorage(t: Target, c: Credentials): Storage {
  validateTarget(t);
  if (typeof c?.accessKeyId !== 'string' || !c.accessKeyId.trim() || typeof c.secretAccessKey !== 'string' || !c.secretAccessKey.trim()) {
    throw new Error('请先提供 S3 访问凭据。');
  }
  const Bucket = t.bucket;
  const encryption = t.encryption || undefined;
  const attributes = {
    CacheControl: t.cacheControl || undefined,
    ContentDisposition: t.disposition || undefined,
    StorageClass: (t.storageClass || undefined) as PutObjectCommandInput['StorageClass'],
    ServerSideEncryption: encryption,
    Metadata: t.metadata ? { ...t.metadata } : undefined,
  };
  const contentType = t.contentType;
  const client = new S3Client({
    endpoint: new URL(t.endpoint).href.replace(/\/+$/, ''), region: t.region, forcePathStyle: t.pathStyle,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken || undefined },
    maxAttempts: 1, followRegionRedirects: false,
    // 防止浏览器自动跟随跳转并把文件正文送到未确认的地址。
    requestHandler: { requestInit: () => ({ redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' }) },
    // 兼容不支持 SDK 自动校验和头的服务，且不读取整份 Blob 计算校验和。
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });

  function checkEncryption(actual?: string): void {
    if (encryption && encryption !== actual) {
      throw uncertain('未能确认所要求的服务端加密，已停止。请检查桶配置及 CORS 是否暴露加密响应头，并核对对象或未合并分片。');
    }
  }

  async function upload(Key: string, file: Blob, options: UploadOptions): Promise<{ etag?: string }> {
    keySegments(Key);
    const { signal, resume, fingerprint } = options;
    // 已发出的那一片仍要保存回执；下一次请求前再检查清单是否被关闭或失效。
    const beforeRequest = () => { checkSignal(signal); options.check?.(); };
    beforeRequest();
    const size = file.size;
    if (!Number.isSafeInteger(size) || size < 0 || size > 5 * 1024 ** 4) throw new Error('文件大小超出 S3 对象限制。');
    const headers = { ...attributes, ContentType: contentType || file.type || undefined };
    const progress = (bytes: number) => {
      try { options.progress(bytes); } catch { /* 进度展示不改变上传结果。 */ }
    };
    if (!resume && size < 16 * MiB) {
      const result = await write('上传对象', () => client.send(new PutObjectCommand({
        Bucket, Key, ...headers, Body: file, ContentLength: size,
      }), { abortSignal: signal }));
      checkEncryption(result.ServerSideEncryption);
      progress(size);
      return { etag: result.ETag };
    }

    if (typeof fingerprint !== 'string' || !fingerprint.trim()) throw new Error('缺少文件指纹，不能确认分片会话对应的内容。');
    const partSize = resume ? resume.partSize : Math.max(8 * MiB, Math.ceil(size / maxParts));
    const count = Math.ceil(size / partSize);
    if (!size || !Number.isSafeInteger(partSize) || partSize < 5 * MiB || partSize > 5 * 1024 * MiB || count > maxParts) {
      throw new Error('分片大小或数量无效，不能继续上传。');
    }
    const parts = new Map<number, string>();
    const partLength = (number: number) => Math.min(partSize, size - (number - 1) * partSize);
    let UploadId: string;
    if (resume) {
      checkSession(resume);
      if (resume.key !== Key || resume.size !== size || resume.fingerprint !== fingerprint || !Array.isArray(resume.parts)) {
        throw new Error('文件、对象路径或恢复记录已变化，不能继续原分片会话。');
      }
      for (const part of resume.parts) {
        const { number, etag } = part ?? {};
        if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > count || parts.has(number) || !etag || !etagValue(etag)) {
          throw new Error('恢复记录中的分片编号或 ETag 无效。');
        }
        parts.set(number, etag);
      }
      UploadId = resume.uploadId;
      const seen = new Set<number>();
      let marker: ListPartsCommandInput['PartNumberMarker'];
      do {
        beforeRequest();
        const page = await client.send(new ListPartsCommand({ Bucket, Key, UploadId, PartNumberMarker: marker }), { abortSignal: signal })
          .catch((error: unknown) => {
            if (signal.aborted) checkSignal(signal);
            if (errorCode(error) === 'NoSuchUpload') throw uncertain('分片会话已过期或已合并，请先核对对象；没有重新上传。');
            throw new Error(`无法核对已有分片：${reason(error)}`);
          });
        for (const { PartNumber: number, ETag, Size } of page.Parts ?? []) {
          if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > count || seen.has(number) || Size !== partLength(number) ||
              !etagValue(ETag) || (parts.has(number) && etagValue(parts.get(number)) !== etagValue(ETag))) {
            throw new Error('服务端分片与恢复记录不一致，不能继续上传。');
          }
          seen.add(number);
        }
        const next = page.IsTruncated ? page.NextPartNumberMarker : undefined;
        if (page.IsTruncated && (!Number.isInteger(Number(next)) || Number(next) <= Number(marker ?? 0) || Number(next) > count)) {
          throw new Error('服务端未返回有效的分片游标，不能继续上传。');
        }
        marker = next;
      } while (marker !== undefined);
      if ([...parts.keys()].some((number) => !seen.has(number))) throw new Error('服务端缺少已记录的分片，不能继续上传。');
      // 服务端上有但本地未确认的片不能凭大小信任，下方从已核对文件重传对应片。
    } else {
      const result = await write('创建分片会话', () => client.send(new CreateMultipartUploadCommand({ Bucket, Key, ...headers }), { abortSignal: signal }));
      checkEncryption(result.ServerSideEncryption);
      if (!result.UploadId?.trim() || controls.test(result.UploadId)) throw uncertain(`存储端未返回有效的分片会话。${abortHint}`);
      UploadId = result.UploadId;
    }
    const save = async (completing = false) => {
      try {
        await options.checkpoint({ uploadId: UploadId, key: Key, size, fingerprint, partSize,
          parts: [...parts].map(([number, etag]) => ({ number, etag })), ...(completing ? { completing } : {}) });
      } catch {
        throw uncertain(`无法保存分片恢复记录，已停止上传。${abortHint}`);
      }
    };
    if (!resume) await save();
    let sent = [...parts.keys()].reduce((sum, number) => sum + partLength(number), 0);
    progress(sent);
    for (let number = 1; number <= count; number++) {
      beforeRequest();
      if (parts.has(number)) continue;
      const start = (number - 1) * partSize;
      const length = partLength(number);
      // 单片失败没有合并对象；允许在 ListParts 核对后覆盖尚未确认的这片，不新建会话。
      const result = await client.send(new UploadPartCommand({
        Bucket, Key, UploadId, PartNumber: number, Body: file.slice(start, start + length), ContentLength: length,
      }), { abortSignal: signal }).catch((error: unknown) => {
        checkSignal(signal);
        if (errorCode(error) === 'NoSuchUpload') throw uncertain('分片会话已过期或已合并，请先核对对象。');
        throw new Error('上传分片失败：' + reason(error));
      });
      if (!result.ETag || !etagValue(result.ETag)) throw uncertain('未收到分片 ETag，不能合并；请检查 CORS 是否暴露 ETag，再核对分片。');
      parts.set(number, result.ETag);
      await save();
      sent += length;
      progress(sent);
    }
    beforeRequest();
    // 合并可能已在服务端生效。先持久化意图，断电后不能把它当普通暂停继续。
    await save(true);
    beforeRequest();
    const result = await write('合并分片', () => client.send(new CompleteMultipartUploadCommand({
      Bucket, Key, UploadId, MultipartUpload: {
        Parts: [...parts].sort(([a], [b]) => a - b).map(([PartNumber, ETag]) => ({ PartNumber, ETag })),
      },
    }), { abortSignal: signal }));
    checkEncryption(result.ServerSideEncryption);
    return { etag: result.ETag };
  }

  return {
    upload,
    async exists(Key, etag) {
      keySegments(Key);
      if (!etagValue(etag)) return false;
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket, Key }));
        return etagValue(result.ETag) === etagValue(etag);
      } catch {
        return false;
      }
    },
    async check() {
      const unknown = '上传、下载、前缀列举和读者访问未验证。';
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
        return `配置格式有效，存储端可连通，桶的只读检查通过。${unknown}`;
      } catch (error) {
        const connection = httpStatus(error) ? '存储端已响应' : '未确认可连通';
        throw new Error(`配置格式有效，${connection}，桶的只读检查未通过：${reason(error)}${unknown}`);
      }
    },
    async list(Prefix, ContinuationToken) {
      if (typeof Prefix !== 'string' || !Prefix.trim()) throw new Error('请输入明确的对象前缀，不能列整个桶。');
      if (encoder.encode(Prefix).length > 1024 || controls.test(Prefix)) throw new Error('对象前缀过长或含控制字符。');
      if (ContinuationToken !== undefined && (typeof ContinuationToken !== 'string' || !ContinuationToken)) throw new Error('对象列表游标无效。');
      const page = await client.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken, MaxKeys: 100 }))
        .catch((error: unknown) => { throw new Error(`无法列出指定前缀：${reason(error)}`); });
      const cursor = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && (!cursor || cursor === ContinuationToken)) throw new Error('存储端未返回有效的下一页游标。');
      const items = (page.Contents ?? []).flatMap(({ Key: key, Size: size }) =>
        key?.startsWith(Prefix) && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? [{ key, size }] : []);
      return { items, cursor };
    },
    async download(Key) {
      keySegments(Key);
      try {
        const result = await client.send(new GetObjectCommand({ Bucket, Key }));
        if (!result.Body) throw new Error();
        const bytes = new Uint8Array(await result.Body.transformToByteArray());
        if (!result.ContentEncoding && result.ContentLength !== undefined && bytes.length !== result.ContentLength) throw new Error();
        return { file: new Blob([bytes], { type: result.ContentType }), etag: result.ETag, encryption: result.ServerSideEncryption };
      } catch (error) {
        throw new Error(`下载未完成：${reason(error)}`);
      }
    },
    async share(Key, seconds) {
      keySegments(Key);
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 604800) throw new Error('临时分享期限必须为 1 至 604800 秒。');
      try {
        return await getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn: seconds });
      } catch {
        throw new Error('无法生成临时分享链接，请检查目标配置和会话凭据。');
      }
    },
    async abandon(session) {
      checkSession(session);
      const { key: Key, uploadId: UploadId } = session;
      const input = { Bucket, Key, UploadId };
      const aborted = await write('放弃未合并分片', () => client.send(new AbortMultipartUploadCommand(input)).then(
        () => true,
        (error: unknown) => { if (errorCode(error) === 'NoSuchUpload') return false; throw error; },
      ), true);
      if (!aborted) return;
      try {
        const page = await client.send(new ListPartsCommand({ ...input, MaxParts: 1 }));
        if (page.IsTruncated || page.Parts?.length) throw new Error();
      } catch (error) {
        if (errorCode(error) !== 'NoSuchUpload') throw uncertain(`无法确认分片已彻底清理。${abortHint}`);
      }
    },
    close() { client.destroy(); },
  };
}
