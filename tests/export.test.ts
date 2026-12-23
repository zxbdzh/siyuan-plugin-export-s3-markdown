import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSZip from 'jszip';
import { binding, clearLegacy, loadSettings, newScheme, SETTINGS, Vault } from '../src/config.ts';
import { enumerate, readCopies, readAsset } from '../src/host.ts';
import { format, references, rewrite } from '../src/export/markdown.ts';
import { prepare, rewritten, uploadGroup } from '../src/export/plan.ts';
import { archive } from '../src/export/archive.ts';
import { Transfers } from '../src/storage/transfers.ts';
import type { Storage } from '../src/storage/types.ts';
import { picList } from '../src/storage/piclist.ts';

function memory() {
  const values = new Map<string, object>();
  return { values, async read(k: string) { return structuredClone(values.get(k)); },
    async write(k: string, v: object) { values.set(k, structuredClone(v)); }, async list() { return [...values.keys()]; } };
}
const old = { bucket: 'media', region: 'us-east-1', endpoint: 'https://store.example.test', mdPrefix: '开头', mdSuffix: '结束',
  accessKey: 'OLDID', secretKey: 'OLDKEY', customDomain: 'https://cdn.example.test/files/' };
const creds = { accessKeyId: 'TESTID', secretAccessKey: 'TEMPKEY' };
const source = { id: '20261223144500-abcdefg', box: 'box', title: '文章', parents: [], markdown: '' };
function mockStorage(writes: string[], reject?: string): Storage {
  return {
    async upload(key, file) {
      const value = await file.text(); writes.push(value);
      if (value === reject) throw new Error('denied');
      return { etag: 'ok-' + key };
    },
    async exists(key, etag) { return etag === 'ok-' + key; },
    async abandon() {}, async list() { throw new Error(); }, async share() { throw new Error(); },
    async check() { throw new Error(); }, async download() { throw new Error(); }, close() {},
  };
}

test('旧配置按白名单迁移一次，旧明文绝不复用；手动清理只改变旧凭据', async () => {
  const store = memory();
  store.values.set('s3-config.json', old);
  store.values.set('piclist-config.json', { piclistServerUrl: 'https://host.test/?key=PRIVATE', piclistApiKey: 'PRIVATE', piclistMdPrefix: '图' });
  store.values.set('bmmd-config.json', { platform: 'zhihu', url: 'https://host.test/?access=PRIVATE' });
  store.values.set('upload-method.json', { uploadMethod: 'piclist' });
  const first = await loadSettings(store);
  assert.equal(first.legacy, true);
  assert.equal(first.prefs.targets[1].id, first.prefs.defaultTarget);
  assert.equal(first.prefs.schemes[1].prefix, '图');
  assert.equal(first.prefs.bm.platform, 'zhihu');
  assert.equal(first.prefs.bm.url, ''); // 自建地址含授权时不能回退到公共服务。
  assert.doesNotMatch(JSON.stringify(store.values.get(SETTINGS)), /PRIVATE|OLDKEY|OLDID/);
  assert.deepEqual(await loadSettings(store), first);
  assert.deepEqual(store.values.get('s3-config.json'), old);
  await clearLegacy(store);
  assert.equal((await loadSettings(store)).legacy, false);
  assert.equal((await store.read('s3-config.json') as typeof old).bucket, 'media');
  store.values.set(SETTINGS, { version: 99 });
  await assert.rejects(loadSettings(store));
  assert.deepEqual(store.values.get(SETTINGS), { version: 99 });
});

test('模拟思源、升级与重新绑定：只发送选中图片和 PDF，自定义域名改链，重复入口一致', async t => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const target = prefs.targets[0], scheme = prefs.schemes[0];
  const vault = new Vault(() => '');
  assert.throws(() => vault.get(target));
  vault.session.set(binding(target), creds);
  assert.throws(() => vault.get({ ...target, endpoint: 'https://other.test' }));
  const original = ['![封面](assets/图.png "alt") [合同](<assets/合 同(1).pdf#page=2>)',
    '[音频](assets/x.mp3) [压缩包](assets/a.zip) ![外](https://example.test/x.jpg)',
    '', '~~~', '[不改](assets/图.png)', '~~~'].join('\n');
  const api: Record<string, unknown> = {
    '/api/block/getBlockInfo': { box: source.box, path: '/a.sy', rootID: source.id, rootTitle: source.title },
    '/api/notebook/lsNotebooks': { notebooks: [{ id: source.box, closed: false }] },
    '/api/block/getBlockKramdown': { id: source.id, kramdown: original },
  };
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.startsWith('/assets/')) return new Response(decodeURIComponent(path));
    assert.ok(api[path], path);
    return Response.json({ code: 0, data: api[path] });
  });
  const writes: string[] = [];
  const transfers = new Transfers(store, vault, () => {}, () => mockStorage(writes));
  const outputs: string[] = [];
  for (let i = 0; i < 2; i++) {
    const { docs } = await enumerate({ ids: [source.id], mode: 'current' });
    const copies = await readCopies(docs);
    const [g] = await prepare(copies, scheme, prefs, readAsset);
    assert.deepEqual(g.assets.filter(a => a.selected).map(a => a.name), ['图.png']);
    g.assets[1].selected = true;
    await assert.rejects(uploadGroup(g, transfers, () => { throw new Error('changed'); }));
    if (!i) assert.equal(writes.length, 0);
    await uploadGroup(g, transfers, () => {});
    const out = rewritten(g)[0].markdown;
    assert.match(out, /^开头\n\n!\[封面\]\(https:\/\/cdn.example.test\/files\/siyuan-assets\/.*\.png "alt"\)/);
    assert.match(out, /\[合同\]\(<https:\/\/cdn.example.test\/files\/siyuan-assets\/.*\.pdf#page=2>\)/);
    assert.match(out, /\[音频\]\(assets\/x.mp3\)/);
    assert.ok(out.endsWith('[不改](assets/图.png)\n~~~\n\n结束'));
    assert.equal(copies[0].markdown, original);
    outputs.push(out);
  }
  assert.equal(outputs[0], outputs[1]);
  assert.deepEqual(writes, ['/assets/图.png', '/assets/合 同(1).pdf']);
  const sync = new Transfers(store, vault, () => {});
  await sync.claim(target, 'legacy/a', 4); await sync.restore();
  assert.equal(sync.rows.size, 3);
  assert.doesNotMatch(JSON.stringify([...sync.rows.values()]), /TESTID|TEMPKEY|不改/);
  await sync.forget([...sync.rows.keys()][0]); await transfers.restore();
  assert.equal(transfers.rows.size, 2);
});

test('识别引用式、HTML、转义链接；不扫描代码、注释、未使用定义和越界路径', () => {
  const md = ['![图][a] [x](assets/a\\(1\\).pdf)', '', '[a]: <assets/A B.png>', '[unused]: assets/b.png', '',
    '<video poster="assets/a.jpg" src="assets/x.mp4"></video>', '<!-- <img src="assets/z.png"> -->', '',
    String.fromCharCode(96) + '![z](assets/b.png)' + String.fromCharCode(96), '[x](assets/%2e%2e/x)'].join('\n');
  assert.deepEqual(references(md).map(r => r.path), ['assets/a(1).pdf', 'assets/A B.png', 'assets/a.jpg', 'assets/x.mp4']);
  assert.ok(rewrite(md, new Map([['assets/A B.png', 'new']])).includes('[a]: <new>'));
});

test('只取指定选区，拒绝加密批量，引用与嵌入不展开，代码示例不被删', async t => {
  t.mock.method(globalThis, 'fetch', async (path: string) => Response.json({ code: 0, data: path.endsWith('lsNotebooks') ?
    { notebooks: [{ id: 'box', encrypted: true, unlocked: true }] } : { rootID: source.id, box: 'box', path: '/x.sy' } }));
  await assert.rejects(enumerate({ ids: [source.id], mode: 'branch' }));
  const { docs } = await enumerate({ ids: [source.id], mode: 'selection', text: '选区' });
  assert.equal((await readCopies(docs))[0].markdown, '选区');
  const markdown = '## 章节\n\n{{select * from blocks}}\n\n~~~\n{{select * from blocks}}\n~~~';
  const out = format({ ...source, markdown }, { ...newScheme(), numbering: true, prefix: '前', suffix: '后' });
  assert.equal(out, '前\n\n## 1. 章节\n\n[嵌入内容已省略]\n\n~~~\n{{select * from blocks}}\n~~~\n\n后');
});

test('离线 ZIP 层级、重名、相对互链、随包附件及未选引用', async () => {
  const doc = { ...source, parents: ['分类'], markdown: '[下一篇](siyuan://blocks/next) ![封面](assets/a.png) [不选](assets/x.pdf)' };
  const blob = await archive([doc, { ...doc, id: 'next', markdown: '第二篇' }], new Map([['assets/a.png', new Blob(['image'])]]));
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const contents = await zip.file('分类/文章.md')!.async('string');
  assert.equal(contents, '[下一篇](%E6%96%87%E7%AB%A0-2.md) ![封面](../assets/a.png) [不选](assets/x.pdf)');
  assert.equal(await zip.file('分类/文章-2.md')!.async('string'), '第二篇');
  assert.equal(zip.file('assets/x.pdf'), null);
});

test('部分失败阻止交付，保留已完成项；仅重试未交付附件', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const vault = new Vault(() => ''); vault.session.set(binding(prefs.targets[0]), creds);
  const writes: string[] = [];
  const [g] = await prepare([{ ...source, markdown: '![1](assets/x.png) ![2](assets/y.png)' }], newScheme(), prefs, async p => new Blob([p]));
  let reject: string | undefined = 'assets/y.png';
  const transfers = new Transfers(store, vault, () => {}, () => mockStorage(writes, reject));
  await assert.rejects(uploadGroup(g, transfers, () => {}));
  assert.ok(g.assets[0].url && g.assets[1].error);
  reject = undefined;
  await uploadGroup(g, transfers, () => {});
  assert.deepEqual(writes, ['assets/x.png', 'assets/y.png', 'assets/y.png']);
});

test('PicList 直接提交浏览器 Blob，保留文件名和类型，服务声明失败不当成功', async t => {
  const { prefs } = await loadSettings(memory());
  const target = { ...prefs.targets[0], provider: 'piclist', endpoint: 'https://pic.example.test/' };
  const file = new Blob(['data'], { type: 'image/png' });
  let success = true;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://pic.example.test/upload');
    const item = (init.body as FormData).get('image') as File;
    assert.equal(item.name, '图片.png'); assert.equal(item.type, 'image/png'); assert.equal(await item.text(), 'data');
    return Response.json({ success, result: ['https://example.test/file.png'] });
  });
  const upload = () => picList(target, file, '图片.png', '', new AbortController().signal);
  assert.equal(await upload(), 'https://example.test/file.png');
  success = false; await assert.rejects(upload(), /上传失败/);
});

test('目标冲突不能猜收件人；切换到本地后不再上传', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const scheme = { ...newScheme(), targetId: prefs.defaultTarget };
  prefs.notebooks.box = 'other';
  const [g] = await prepare([{ ...source, markdown: '![1](assets/x.png)' }], scheme, prefs, async p => new Blob([p]));
  assert.equal(g.target, undefined);
  assert.equal(g.conflict, true);
  assert.equal(g.assets[0].selected, false);
});

test('同一清单上传结果未知时不允许第二次写入', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const vault = new Vault(() => ''); vault.session.set(binding(prefs.targets[0]), creds);
  let attempts = 0;
  const transfers = new Transfers(store, vault, () => {}, () => ({ ...mockStorage([]),
    async upload() { attempts++; throw Object.assign(new Error('timeout'), { name: 'UncertainUpload' }); } }));
  const [g] = await prepare([{ ...source, markdown: '![1](assets/x.png)' }], newScheme(), prefs, async p => new Blob([p]));
  await assert.rejects(uploadGroup(g, transfers, () => {}));
  await assert.rejects(uploadGroup(g, transfers, () => {}));
  assert.equal(attempts, 1);
  assert.equal([...transfers.rows.values()][0].state, 'unknown');
});
