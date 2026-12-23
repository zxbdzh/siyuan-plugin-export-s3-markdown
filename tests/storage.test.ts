import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { S3Client } from '@aws-sdk/client-s3';
import { accessUrl, createStorage, presets, validateTarget } from '../src/storage/s3.ts';
import type { Checkpoint, Target, UploadOptions } from '../src/storage/types.ts';

const credentials = { accessKeyId: 'fake-access-key', secretAccessKey: 'fixture-only'.repeat(2), sessionToken: 'fake-token' };
const target: Target = {
  id: 'mock', name: '模拟目标', provider: 'generic', endpoint: 'https://s3.example.test:8443/gateway',
  region: 'us-east-1', bucket: 'my-bucket', pathStyle: true, prefix: '导出/', publicBase: '',
  visibility: 'private', secretName: '',
};
const key = '导出/9349-文 件(1)%20.pdf';
const mib = 1024 ** 2;
const uploadId = 'simulated-session';
function options(overrides: Partial<UploadOptions> = {}): UploadOptions {
  return { signal: new AbortController().signal, fingerprint: 'fixture-hash', progress() {}, async checkpoint() {}, ...overrides };
}
function failure(name: string, status?: number) {
  return Object.assign(new Error(`不可透出：${Object.values(credentials).join(',')}`), { name, $metadata: { httpStatusCode: status } });
}
function safe(error: Error) {
  for (const secret of Object.values(credentials)) assert.ok(!error.message.includes(secret));
  assert.ok(!('cause' in error));
  return true;
}

type Request = { name: string; input: Record<string, unknown>; signal?: AbortSignal };
function simulate(t: TestContext, handle: (request: Request) => unknown) {
  const requests: Request[] = [];
  t.mock.method(S3Client.prototype, 'send', async function (this: S3Client, command: { input: Request['input'] }, extra?: { abortSignal?: AbortSignal }) {
    assert.equal(await this.config.maxAttempts(), 1);
    const request = { name: command.constructor.name, input: command.input, signal: extra?.abortSignal };
    requests.push(request);
    return handle(request);
  });
  return requests;
}

test('十个预设的请求地址/桶规则及可见的高级能力', async (t) => {
  const requests = simulate(t, ({ name, input }) => {
    if (name === 'ListObjectsV2Command') return { Contents: [{ Key: key, Size: 2 }] };
    if (name === 'GetObjectCommand') return { Body: { async transformToByteArray() { return Uint8Array.of(111, 107); } } };
    if (name === 'PutObjectCommand') assert.equal(input.ContentLength, 2);
    return { ETag: 'same' };
  });
  const examples: Record<string, string> = {
    generic: target.endpoint, minio: 'http://127.0.0.1:9000', ceph: 'https://rgw.example.test/s3',
    r2: 'https://example-account.r2.cloudflarestorage.com',
  };
  assert.deepEqual(presets.map((p) => p.id), ['generic', 'aws', 'oss', 'cos', 'r2', 'minio', 'kodo', 'tos', 'b2', 'ceph']);
  for (const preset of presets) {
    const config = { ...target, provider: preset.id, region: preset.region, endpoint: examples[preset.id] ?? preset.endpoint,
      pathStyle: preset.pathStyle, bucket: preset.id === 'cos' ? 'my-bucket-12500123' : target.bucket };
    validateTarget(config);
    const url = new URL(accessUrl(config, 'test.txt'));
    const endpoint = new URL(config.endpoint);
    assert.equal(url.host, preset.pathStyle ? endpoint.host : `${config.bucket}.${endpoint.host}`);
    assert.ok(url.pathname.endsWith(preset.pathStyle ? `/${config.bucket}/test.txt` : '/test.txt'));
    const custom = { ...config, publicBase: 'https://cdn.example.test/blog/' };
    assert.equal(accessUrl(custom, 'test.txt'), 'https://cdn.example.test/blog/test.txt');
    const storage = createStorage(custom, credentials);
    const start = requests.length;
    assert.match(await storage.check(), /只读检查通过/);
    const signed = new URL(await storage.share('test.txt', 60));
    assert.equal(signed.host, url.host);
    assert.equal(signed.pathname, url.pathname);
    assert.deepEqual(requests.slice(start).map(r => r.name), ['HeadBucketCommand']);
    await storage.upload(key, new Blob(['ok']), options());
    assert.ok(await storage.exists(key, 'same'));
    assert.equal(await (await storage.download(key)).file.text(), 'ok');
    assert.deepEqual((await storage.list(config.prefix)).items, [{ key, size: 2 }]);
    const batch = requests.slice(start);
    assert.deepEqual(batch.map(r => r.name), ['HeadBucketCommand', 'PutObjectCommand', 'HeadObjectCommand', 'GetObjectCommand', 'ListObjectsV2Command']);
    assert.ok(batch.every(r => r.input.Bucket === config.bucket));
    assert.ok(batch.slice(1, 4).every(r => r.input.Key === key));
    assert.equal(batch[4].input.Prefix, config.prefix);
    storage.close();
  }
  assert.deepEqual(presets.filter((p) => p.options.includes('encryption')).map((p) => p.id), ['aws', 'minio', 'b2']);
  assert.deepEqual(presets.filter((p) => p.options.includes('storageClass')).map((p) => p.id), ['aws', 'r2', 'minio']);
  assert.throws(() => validateTarget({ ...target, provider: 'r2', encryption: 'AES256' }), /不支持.*加密/);
  assert.throws(() => validateTarget({ ...target, provider: 'b2', encryption: 'aws:kms' }), /不支持.*加密/);
  assert.throws(() => validateTarget({ ...target, provider: 'r2', storageClass: 'GLACIER' }), /不支持.*存储类型/);
});

test('长期访问地址独立于上传，不会重复拼路径、泄露凭据或把对象寻址到父目录', () => {
  const encoded = '%E5%AF%BC%E5%87%BA/9349-%E6%96%87%20%E4%BB%B6%281%29%2520.pdf';
  assert.equal(accessUrl(target, key), `https://s3.example.test:8443/gateway/my-bucket/${encoded}`);
  assert.equal(accessUrl({ ...target, pathStyle: false }, key), `https://my-bucket.s3.example.test:8443/gateway/${encoded}`);
  assert.equal(accessUrl({ ...target, publicBase: 'https://read.example.test/%E8%B5%84%E6%96%99/' }, key),
    `https://read.example.test/%E8%B5%84%E6%96%99/${encoded}`);
  for (const overrides of [
    { endpoint: `https://${credentials.accessKeyId}:${credentials.secretAccessKey}@s3.example.test` }, { endpoint: 'ftp://s3.example.test' },
    { publicBase: 'https://read.example.test/?token=fake-token' }, { publicBase: 'https://read.example.test/#fake-token' },
    { pathStyle: false, endpoint: 'https://127.0.0.1' }, { bucket: '../bucket' }, { region: '' },
    { pathStyle: false, bucket: 'dotted.bucket' },
    { contentType: `text/plain\r\nx-secret: ${credentials.secretAccessKey}` }, { metadata: { Label: 'a', label: 'b' } },
  ]) assert.throws(() => validateTarget({ ...target, ...overrides }), safe);
  assert.throws(() => accessUrl(target, 'docs/../other'), /点段/);
  assert.throws(() => accessUrl(target, '😀'.repeat(257)), /1024 字节/);
});

test('没有列桶和检查权限，也能单独提交用户确认的对象', async t => {
  const requests = simulate(t, ({ name }) => {
    if (name !== 'PutObjectCommand') throw failure('AccessDenied', 403);
    return { ETag: 'accepted' };
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  await assert.rejects(storage.check(), /上传.*未验证/);
  await assert.rejects(storage.list(target.prefix), /未获授权/);
  assert.equal((await storage.upload(key, new Blob(['file']), options())).etag, 'accepted');
  assert.deepEqual(requests.map(r => r.name), ['HeadBucketCommand', 'ListObjectsV2Command', 'PutObjectCommand']);
});

test('连接只读、存在要求相同 ETag、下载失败不返回假文件、分享使用上传地址', async (t) => {
  let denied = true;
  let short = false;
  const requests = simulate(t, ({ name }) => {
    if (name === 'HeadBucketCommand' || name === 'HeadObjectCommand') {
      if (denied) throw failure('AccessDenied', 403);
      return { ETag: '"same"' };
    }
    assert.equal(name, 'GetObjectCommand');
    return { ContentType: 'text/plain', ContentLength: short ? 3 : 2, Body: { async transformToByteArray() { return Uint8Array.of(104, 105); } } };
  });
  const storage = createStorage({ ...target, publicBase: 'https://read.example.test' }, credentials);
  t.after(() => storage.close());
  await assert.rejects(storage.check(), (error: Error) => {
    assert.match(error.message, /未获授权.*上传.*未验证/);
    return safe(error);
  });
  assert.equal(await storage.exists(key, 'same'), false);
  const before = requests.length;
  assert.equal(await storage.exists(key, ''), false);
  assert.equal(requests.length, before);
  denied = false;
  assert.equal(await storage.exists(key, 'same'), true);
  assert.equal(await storage.exists(key, 'different'), false);
  const { file: blob } = await storage.download(key);
  assert.equal(blob.type, 'text/plain');
  assert.equal(await blob.text(), 'hi');
  short = true;
  await assert.rejects(storage.download(key), /下载未完成/);
  const url = new URL(await storage.share('test.txt', 120));
  assert.equal(url.origin, 'https://s3.example.test:8443');
  assert.equal(url.pathname, '/gateway/my-bucket/test.txt');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '120');
  assert.ok(url.searchParams.has('X-Amz-Signature'));
  await assert.rejects(storage.share(key, 0), /分享期限/);
  await assert.rejects(storage.share(key, 604801), /分享期限/);
  assert.deepEqual(requests.map(({ name }) => name), ['HeadBucketCommand', 'HeadObjectCommand', 'HeadObjectCommand',
    'HeadObjectCommand', 'GetObjectCommand', 'GetObjectCommand']);
});

test('认领只列用户给的精确前缀，按服务端游标逐页且不展示范围外键', async (t) => {
  const prefix = ' 旧图/%/';
  const requests = simulate(t, ({ name, input }) => {
    assert.equal(name, 'ListObjectsV2Command');
    assert.equal(input.Prefix, prefix);
    if (input.ContinuationToken === 'repeated') return { IsTruncated: true, NextContinuationToken: 'repeated' };
    if (input.ContinuationToken === 'next+token/=') return { Contents: [{ Key: `${prefix}b`, Size: 0 }] };
    return { IsTruncated: true, NextContinuationToken: 'next+token/=', Contents: [
      { Key: `${prefix}a`, Size: 2 }, { Key: 'other/a', Size: 1 }, { Key: `${prefix}bad`, Size: -1 },
    ] };
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  await assert.rejects(storage.list(''), /不能列整个桶/);
  await assert.rejects(storage.list(' '), /不能列整个桶/);
  assert.equal(requests.length, 0);
  const first = await storage.list(prefix);
  assert.deepEqual(first, { items: [{ key: `${prefix}a`, size: 2 }], cursor: 'next+token/=' });
  assert.deepEqual(await storage.list(prefix, first.cursor), { items: [{ key: `${prefix}b`, size: 0 }], cursor: undefined });
  await assert.rejects(storage.list(prefix, 'repeated'), /下一页游标/);
  assert.deepEqual(requests.map(({ input }) => input.ContinuationToken), [undefined, 'next+token/=', 'repeated']);
});

test('单文件直接发送 Blob 和文件级选项，写入失败区分拒绝、未知与发送前暂停', async (t) => {
  let result: unknown = { ETag: '"uploaded"', ServerSideEncryption: 'AES256' };
  const requests = simulate(t, () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const storage = createStorage({ ...target, provider: 'aws', contentType: 'application/pdf', cacheControl: 'max-age=60',
    disposition: 'attachment', encryption: 'AES256', storageClass: 'STANDARD_IA', metadata: { source: 'fixture' } }, credentials);
  t.after(() => storage.close());
  const file = new Blob(['pdf'], { type: 'text/plain' });
  const progress: number[] = [];
  const opts = options({ progress: (bytes) => progress.push(bytes), async checkpoint() { assert.fail('小文件不应建立分片会话'); } });
  assert.deepEqual(await storage.upload(key, file, opts), { etag: '"uploaded"' });
  assert.deepEqual(requests[0], { name: 'PutObjectCommand', signal: opts.signal, input: {
    Bucket: target.bucket, Key: key, Body: file, ContentLength: 3, ContentType: 'application/pdf', CacheControl: 'max-age=60',
    ContentDisposition: 'attachment', ServerSideEncryption: 'AES256', StorageClass: 'STANDARD_IA', Metadata: { source: 'fixture' },
  } });
  assert.deepEqual(progress, [3]);
  result = failure('ExpiredToken', 403);
  await assert.rejects(storage.upload(key, file, opts), (error: Error) => safe(error) && error.name === 'Error' && /重新授权/.test(error.message));
  for (const error of [failure('NetworkError'), failure('ServiceUnavailable', 503), failure('AbortError')]) {
    result = error;
    await assert.rejects(storage.upload(key, file, opts), (err: Error) => safe(err) && err.name === 'UncertainUpload');
  }
  result = { ETag: '"unverified"' };
  await assert.rejects(storage.upload(key, file, opts), { name: 'UncertainUpload', message: /服务端加密/ });
  await assert.rejects(storage.upload(key, file, options({ signal: AbortSignal.abort(failure('AbortError')) })), { name: 'AbortError' });
  assert.equal(requests.length, 6);
  assert.deepEqual(progress, [3]);
});

function multipartFile() {
  const chunk = new Blob([new Uint8Array(8 * mib)]);
  return new Blob([chunk, chunk, 'tail'], { type: 'application/pdf' });
}

test('分片在途时清单失效，仍记录回执，不再发下一片或合并', async t => {
  let valid = true, stopAt = 1;
  const requests = simulate(t, async ({ name, input }) => {
    if (name === 'CreateMultipartUploadCommand') return { UploadId: uploadId };
    if (name !== 'UploadPartCommand') assert.fail('清单失效后不能合并或中止');
    if (input.PartNumber === stopAt) valid = false;
    return { ETag: 'part-' + input.PartNumber };
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  const file = new Blob([new Uint8Array(16 * mib)]);
  for (stopAt of [1, 2]) {
    valid = true;
    const start = requests.length;
    const saved: Checkpoint[] = [];
    await assert.rejects(storage.upload(key, file, options({
      check() { if (!valid) throw Error('清单失效'); },
      async checkpoint(value) { saved.push(value); },
    })), /清单失效/);
    const parts = Array.from({ length: stopAt }, (_, i) => i + 1);
    assert.deepEqual(saved.at(-1)?.parts, parts.map(number => ({ number, etag: 'part-' + number })));
    assert.deepEqual(requests.slice(start + 1).map(r => r.input.PartNumber), parts);
  }
});

test('发送分片中暂停或断线，保留已知会话而不是判定成品结果未知', async t => {
  const controller = new AbortController();
  const requests = simulate(t, ({ name }) => {
    if (name === 'CreateMultipartUploadCommand') return { UploadId: uploadId };
    if (name === 'ListPartsCommand') return { Parts: [] };
    if (!controller.signal.aborted) controller.abort();
    throw failure('NetworkError');
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  const file = multipartFile();
  let resume: Checkpoint | undefined;
  await assert.rejects(storage.upload(key, file, options({ signal: controller.signal, async checkpoint(value) { resume = value; } })), { name: 'AbortError' });
  assert.equal(resume?.uploadId, uploadId);
  await assert.rejects(storage.upload(key, file, options({ resume })), { name: 'Error', message: /上传分片失败/ });
  assert.deepEqual(requests.map(r => r.name), ['CreateMultipartUploadCommand', 'UploadPartCommand', 'ListPartsCommand', 'UploadPartCommand']);
});
test('分片保存后暂停，换客户端分页核对再恢复，只重传没有可验证凭据的片', async (t) => {
  const requests = simulate(t, ({ name, input }) => {
    if (name === 'CreateMultipartUploadCommand') return { UploadId: uploadId };
    assert.equal(input.UploadId, uploadId);
    if (name === 'ListPartsCommand') return input.PartNumberMarker === undefined
      ? { Parts: [{ PartNumber: 1, ETag: '"part-1"', Size: 8 * mib }], IsTruncated: true, NextPartNumberMarker: '1' }
      : { Parts: [{ PartNumber: 2, ETag: '"unknown"', Size: 8 * mib }] };
    if (name === 'CompleteMultipartUploadCommand') return { ETag: '"complete"' };
    assert.equal(name, 'UploadPartCommand');
    assert.ok(input.Body instanceof Blob);
    assert.equal(input.Body.size, input.ContentLength);
    return { ETag: `"part-${input.PartNumber}"` };
  });
  const file = multipartFile();
  const controller = new AbortController();
  const saved: Checkpoint[] = [];
  const first = createStorage(target, credentials);
  await assert.rejects(first.upload(key, file, options({ signal: controller.signal, async checkpoint(value) {
    saved.push(value);
    if (value.parts.length === 1) controller.abort();
  } })), { name: 'AbortError' });
  first.close();
  assert.deepEqual(saved[0], { key, uploadId, size: file.size, fingerprint: 'fixture-hash', partSize: 8 * mib, parts: [] });
  assert.deepEqual(saved[1].parts, [{ number: 1, etag: '"part-1"' }]);
  assert.equal(requests[0].input.ContentType, 'application/pdf');
  const reopened = createStorage(target, credentials);
  t.after(() => reopened.close());
  const progress: number[] = [];
  const finish = await reopened.upload(key, file, options({ resume: saved[1], progress: (bytes) => progress.push(bytes),
    async checkpoint(value) { saved.push(value); } }));
  assert.deepEqual(finish, { etag: '"complete"' });
  assert.deepEqual(progress, [8 * mib, 16 * mib, file.size]);
  assert.deepEqual(requests.map(({ name }) => name), [
    'CreateMultipartUploadCommand', 'UploadPartCommand', 'ListPartsCommand', 'ListPartsCommand',
    'UploadPartCommand', 'UploadPartCommand', 'CompleteMultipartUploadCommand',
  ]);
  assert.deepEqual(requests.filter(({ name }) => name === 'UploadPartCommand').map(({ input }) => input.PartNumber), [1, 2, 3]);
  assert.deepEqual(requests[requests.length - 1]?.input.MultipartUpload, { Parts: [1, 2, 3].map((PartNumber) => ({ PartNumber, ETag: `"part-${PartNumber}"` })) });
});

test('源变化、分片丢失或会话过期时不暗中重建；无 ETag 或恢复记录保存失败时停止', async (t) => {
  let listMode = 'missing';
  const requests = simulate(t, ({ name }) => {
    if (name === 'ListPartsCommand') {
      if (listMode === 'expired') throw failure('NoSuchUpload', 404);
      if (listMode === 'wrong') return { Parts: [{ PartNumber: 1, ETag: '"wrong"', Size: 8 * mib }] };
      return {};
    }
    if (name === 'CreateMultipartUploadCommand') return { UploadId: uploadId };
    if (name === 'UploadPartCommand') return {};
    assert.fail(`不应请求 ${name}`);
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  const file = multipartFile();
  const resume = { key, uploadId, size: file.size, fingerprint: 'fixture-hash', partSize: 8 * mib,
    parts: [{ number: 1, etag: '"part-1"' }] };
  await assert.rejects(storage.upload(key, file, options({ resume, fingerprint: 'changed' })), /已变化/);
  assert.equal(requests.length, 0);
  await assert.rejects(storage.upload(key, file, options({ resume })), /缺少已记录/);
  listMode = 'wrong';
  await assert.rejects(storage.upload(key, file, options({ resume })), /记录不一致/);
  listMode = 'expired';
  await assert.rejects(storage.upload(key, file, options({ resume })), { name: 'UncertainUpload', message: /没有重新上传/ });
  assert.ok(requests.every(({ name }) => name === 'ListPartsCommand'));
  await assert.rejects(storage.upload(key, file, options({ async checkpoint() { throw failure('LocalError'); } })), { name: 'UncertainUpload', message: /无法保存/ });
  await assert.rejects(storage.upload(key, file, options()), { name: 'UncertainUpload', message: /未收到分片 ETag/ });
  assert.deepEqual(requests.slice(3).map(({ name }) => name), ['CreateMultipartUploadCommand', 'CreateMultipartUploadCommand', 'UploadPartCommand']);
});

test('合并响应不确定时保留最后一份检查点，不自动重试写入或清理', async (t) => {
  const requests = simulate(t, ({ name, input }) => {
    if (name === 'CreateMultipartUploadCommand') return { UploadId: uploadId };
    if (name === 'UploadPartCommand') return { ETag: `"part-${input.PartNumber}"` };
    assert.equal(name, 'CompleteMultipartUploadCommand');
    throw failure('InternalError', 200);
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  const file = multipartFile();
  let last: Checkpoint | undefined;
  await assert.rejects(storage.upload(key, file, options({ async checkpoint(value) { last = value; } })),
    (error: Error) => safe(error) && error.name === 'UncertainUpload' && /合并分片结果未确认/.test(error.message));
  assert.equal(last?.parts.length, 3);
  assert.equal(last?.completing, true);
  assert.deepEqual(requests.map(({ name }) => name), ['CreateMultipartUploadCommand', 'UploadPartCommand',
    'UploadPartCommand', 'UploadPartCommand', 'CompleteMultipartUploadCommand']);
});

test('放弃只作用于指定任务的分片，已结束可重复放弃，清理失败提示残留', async (t) => {
  let mode: 'cleaned' | 'already-gone' | 'denied' | 'remaining' | 'unknown' = 'cleaned';
  const requests = simulate(t, ({ name }) => {
    if (name === 'AbortMultipartUploadCommand') {
      if (mode === 'already-gone') throw failure('NoSuchUpload', 404);
      if (mode === 'denied') throw failure('AccessDenied', 403);
      if (mode === 'unknown') throw failure('NetworkError');
      return {};
    }
    assert.equal(name, 'ListPartsCommand');
    if (mode === 'remaining') return { Parts: [{ PartNumber: 1 }] };
    throw failure('NoSuchUpload', 404);
  });
  const storage = createStorage(target, credentials);
  t.after(() => storage.close());
  const session = { key, uploadId, size: 16 * mib, partSize: 8 * mib, fingerprint: 'fixture-hash', parts: [] };
  await storage.abandon(session);
  mode = 'already-gone';
  await storage.abandon(session);
  mode = 'denied';
  await assert.rejects(storage.abandon(session), (err: Error) => safe(err) && /继续计费/.test(err.message));
  mode = 'remaining';
  await assert.rejects(storage.abandon(session), { name: 'UncertainUpload', message: /分片已彻底清理/ });
  mode = 'unknown';
  await assert.rejects(storage.abandon(session), { name: 'UncertainUpload', message: /继续计费/ });
  assert.deepEqual(requests.map(({ name }) => name), [
    'AbortMultipartUploadCommand', 'ListPartsCommand', 'AbortMultipartUploadCommand', 'AbortMultipartUploadCommand',
    'AbortMultipartUploadCommand', 'ListPartsCommand', 'AbortMultipartUploadCommand',
  ]);
  assert.ok(requests.every(({ input }) => input.Key === key && input.UploadId === uploadId && input.Bucket === target.bucket));
});
