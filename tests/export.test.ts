import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSZip from 'jszip';
import { binding, clearLegacy, destination, loadSettings, newScheme, SETTINGS, Vault } from '../src/config.ts';
import { enumerate, journal, readCopies, readAsset } from '../src/host.ts';
import { manager, settings } from '../src/actions.ts';
import { format, references, rewrite } from '../src/export/markdown.ts';
import { prepare, rewritten, uploadGroup } from '../src/export/plan.ts';
import { archive } from '../src/export/archive.ts';
import { product } from '../src/export/deliver.ts';
import { renderSample } from '../src/export/preview.ts';
import { Transfers } from '../src/storage/transfers.ts';
import type { Storage } from '../src/storage/types.ts';
import { picList } from '../src/storage/piclist.ts';
import { S3Client } from '@aws-sdk/client-s3';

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
  first.prefs.targets[0].name = '已修改';
  first.prefs.targets.push({ ...first.prefs.targets[0], id: 'new', name: '第二个目标' });
  await store.write(SETTINGS, { version: 2, prefs: first.prefs });
  assert.deepEqual((await loadSettings(store)).prefs, first.prefs);
  await clearLegacy(store);
  assert.equal((await loadSettings(store)).legacy, false);
  assert.equal((await store.read('s3-config.json') as typeof old).bucket, 'media');
  store.values.set(SETTINGS, { version: 99 });
  await assert.rejects(loadSettings(store));
  assert.deepEqual(store.values.get(SETTINGS), { version: 99 });
});

test('损坏的思源配置不回显响应内容，也不按首次使用覆盖原文件', async t => {
  let writes = 0;
  const store = journal('fixture', async () => { writes++; });
  t.mock.method(globalThis, 'fetch', async () => new Response('PRIVATE-KEY: invalid JSON'));
  await assert.rejects(loadSettings(store), (error: Error) => {
    assert.doesNotMatch(error.message, /PRIVATE/);
    assert.match(error.message, /思源/);
    return true;
  });
  assert.equal(writes, 0);
});

test('bm.md 兼容旧版和已升级配置：只替换官方失效值，不改自建地址或主题', async () => {
  const store = memory();
  store.values.set('bmmd-config.json', { platform: 'zhihu', markdownStyle: 'ayu-light', codeTheme: 'catppuccin-mocha', customCss: '#bm-md p {color: navy}' });
  const first = (await loadSettings(store)).prefs;
  assert.deepEqual(first.bm, {
    url: 'https://bm.md/api', platform: 'html', markdownStyle: 'kami', codeTheme: 'catppuccin-mocha',
    customCss: '#bm-md p {color: navy}', enableLint: false, enableFootnoteLinks: true, openLinksInNewWindow: true,
    footnoteLabel: 'Footnotes', referenceTitle: 'References', breaks: false, mermaidTheme: '',
    infographicTheme: 'default', infographicPalette: 'antv',
  });
  const oldBm = { url: 'https://BM.md/api/', platform: 'wechat', markdownStyle: 'blueprint', codeTheme: 'catppuccin-mocha' };
  const saved = { version: 2, prefs: { ...first, bm: oldBm } };
  await store.write(SETTINGS, saved);
  const next = (await loadSettings(store)).prefs.bm;
  assert.deepEqual(next, { ...first.bm, ...oldBm, url: 'https://bm.md/api', customCss: '' });
  assert.deepEqual(store.values.get(SETTINGS), saved, '读取 v2 时不应覆盖配置');
  Object.assign(oldBm, { platform: 'juejin', markdownStyle: 'retired', codeTheme: 'old' });
  await store.write(SETTINGS, saved);
  const fallback = (await loadSettings(store)).prefs.bm;
  assert.deepEqual([fallback.platform, fallback.markdownStyle, fallback.codeTheme], ['html', 'kami', 'kimbie-light']);
  oldBm.url = 'https://typeset.example.test/api';
  await store.write(SETTINGS, saved);
  const custom = (await loadSettings(store)).prefs.bm;
  assert.deepEqual(custom, { ...first.bm, ...oldBm, customCss: '' });
});

test('bm.md 只把校正后的正文和允许的排版参数发给确认的服务，校正后仍复查授权', async t => {
  const { prefs } = await loadSettings(memory());
  const bm = { ...prefs.bm, enableLint: true, breaks: true, platform: 'wechat', markdownStyle: 'blueprint',
    codeTheme: 'catppuccin-mocha', mermaidTheme: 'dark', infographicTheme: 'hand-drawn', infographicPalette: 'spectral' };
  const sent: {url: string; body: object}[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return url.endsWith('/lint') ? Response.json({ result: '校正稿' }) : new Response('', { status: 400 });
  });
  const run = (check: () => void, url = bm.url) => product([{ docs: [{ ...source, markdown: '原稿' }], assets: [] }], 'bm',
    prefs.schemes[0], Object.assign({ ...bm, url }, { privateField: '不应外发' }), check);
  await assert.rejects(run(() => {}), /排版失败/);
  assert.deepEqual(sent, [
    { url: 'https://bm.md/api/markdown/lint', body: { markdown: '原稿' } },
    { url: 'https://bm.md/api/markdown/render', body: { markdown: '校正稿', markdownStyle: 'blueprint', codeTheme: 'catppuccin-mocha',
      platform: 'wechat', enableFootnoteLinks: true, openLinksInNewWindow: true, footnoteLabel: 'Footnotes', referenceTitle: 'References',
      customCss: '', breaks: true, mermaidTheme: 'dark', infographicTheme: 'hand-drawn', infographicPalette: 'spectral' } },
  ]);
  sent.length = 0;
  await assert.rejects(run(() => { if (sent.length) throw Error('已取消'); }, 'https://local.example.test/v2/'), /已取消/);
  assert.deepEqual(sent, [{ url: 'https://local.example.test/v2/markdown/lint', body: { markdown: '原稿' } }]);
  await assert.rejects(run(() => {}, ''), /排版地址无效/);
  const limited = { ...bm, referenceTitle: '长'.repeat(51) };
  await assert.rejects(product([{ docs: [source], assets: [] }], 'bm', prefs.schemes[0], limited, () => {}), /50/);
  assert.equal(sent.length, 1);
});

test('bm.md 预览只发送内置样文和排版参数，撤销后不再请求下一步', async t => {
  const { prefs } = await loadSettings(memory());
  const bm = { ...prefs.bm, url: 'https://preview.example.test/api', markdown: 'PRIVATE', customCss: '#bm-md h1 {color:teal}', token: 'PRIVATE' };
  const controller = new AbortController();
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.signal, controller.signal);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    const body = JSON.parse(String(init.body));
    assert.doesNotMatch(String(init.body), /PRIVATE|assets\//);
    if (url.endsWith('/lint')) {
      assert.match(body.markdown, /^# Birds by the shore/);
      controller.abort(); // 即使校正响应晚到，也不能再发送 render。
      return Response.json({ result: 'late' });
    }
    assert.equal(body.customCss, bm.customCss);
    assert.match(body.markdown, /^# 海岸观鸟笔记/);
    for (const part of ['## ', '> ', '- ', '| ---', '```ts', 'shore.svg', '$$', '```mermaid', '```infographic', '[^1]']) {
      assert.ok(body.markdown.includes(part), part);
    }
    return Response.json({ result: '<h1>样文</h1>' });
  });
  assert.equal(await renderSample(bm, false, controller.signal), '<h1>样文</h1>');
  await assert.rejects(renderSample({ ...bm, enableLint: true }, true, controller.signal), { name: 'AbortError' });
  await assert.rejects(renderSample({ ...bm, url: '' }, true, new AbortController().signal), /排版地址无效/);
  assert.deepEqual(calls, [bm.url + '/markdown/render', bm.url + '/markdown/lint']);
});

test('bm.md 手绘样文让图中文字继承字体，保留手绘主题与正文排版', async t => {
  const { prefs } = await loadSettings(memory());
  const bm = { ...prefs.bm, infographicTheme: 'hand-drawn', infographicPalette: 'spectral', mermaidTheme: 'dark' };
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.equal(body.infographicTheme, 'hand-drawn');
    assert.equal(body.infographicPalette, 'spectral');
    const chart = body.markdown.split('```infographic\n')[1].split('```')[0];
    assert.match(chart, /\ntheme\n  base\n    text\n      font-family inherit\n/);
    return Response.json({ result: '<section>Birds</section>' });
  });
  await renderSample(bm, true, new AbortController().signal);
});

test('外部排版响应损坏时不把正文片段带入错误提示', async t => {
  const { prefs } = await loadSettings(memory());
  t.mock.method(globalThis, 'fetch', async () => new Response('PRIVATE-TEXT: invalid JSON'));
  const docs = [{ ...source, markdown: 'PRIVATE-TEXT' }];
  await assert.rejects(product([{ docs, assets: [] }], 'bm', prefs.schemes[0], prefs.bm, () => {}), (error: Error) => {
    assert.doesNotMatch(error.message, /PRIVATE/);
    assert.match(error.message, /本地 HTML/);
    return true;
  });
});

test('确认清单明确区分私有、未知和用户声明公开，访问域名不代表已验证', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const [target] = (await loadSettings(store)).prefs.targets;
  const describe = (visibility: 'private' | 'unknown' | 'public') => destination({ ...target, visibility }, zh => zh);
  assert.match(describe('private'), /私有.*授权/);
  assert.match(describe('unknown'), /未确认/);
  assert.match(describe('public'), /公开.*未验证/);
});

test('英文设置覆盖所有预设和 PicList，切换语言不改变目标和能力开关', async () => {
  const store = memory(), vault = new Vault(() => '');
  const ctx = { ...await loadSettings(store), store, vault, transfers: new Transfers(store, vault, () => {}),
    async confirm() {}, update() {} };
  const zh = settings({ ...ctx, t: text => text }, []).presets;
  const en = settings({ ...ctx, t: (_, text) => text }, []).presets;
  assert.equal(en.length, 11);
  for (const [i, { name, hint, ...preset }] of en.entries()) {
    assert.ok(name && hint);
    assert.doesNotMatch(name + hint, /\p{Script=Han}/u);
    assert.deepEqual({ ...preset, name: zh[i].name, hint: zh[i].hint }, zh[i]);
  }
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
    '[音频](assets/x.mp3) [视频](assets/x.mp4) [压缩包](assets/a.zip) ![外](https://example.test/x.jpg)',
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
    assert.ok(out.includes('[音频](assets/x.mp3) [视频](assets/x.mp4) [压缩包](assets/a.zip)'));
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

test('原生转换仅下载思源返回的本地包，缺少对应格式、路径越界或清单失效时停止', async t => {
  const { prefs } = await loadSettings(memory());
  const scheme = prefs.schemes[0];
  const groups = [{ docs: [source], assets: [] }];
  const requested: string[] = [];
  let path = '/export/%E6%96%87.epub.zip', expired = false;
  const zip = new JSZip();
  zip.file('文章/笔记.epub', 'sample');
  let bytes = await zip.generateAsync({ type: 'arraybuffer' });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requested.push(url);
    assert.equal(init.redirect, 'error');
    if (url === '/api/export/exportEPUB') {
      assert.deepEqual(JSON.parse(String(init.body)), { id: source.id });
      return Response.json({ code: 0, data: { zip: path } });
    }
    assert.equal(url, path);
    return new Response(bytes);
  });
  const run = (cloud = false) => product(groups, 'EPUB', scheme, prefs.bm, () => {
    if (expired && requested.length) throw Error('清单失效');
  }, cloud);
  await assert.rejects(run(true), /仅本地/);
  assert.deepEqual(requested, []);
  const out = await run();
  assert.equal(out.name, '文章-EPUB.zip');
  assert.deepEqual(await out.file.arrayBuffer(), bytes);
  assert.deepEqual(requested, ['/api/export/exportEPUB', path]);
  for (const invalid of [new ArrayBuffer(0), await new JSZip().file('assets/a.png', 'pic').generateAsync({ type: 'arraybuffer' })]) {
    bytes = invalid;
    await assert.rejects(run(), /原生 ZIP/);
  }
  for (const invalid of ['https://example.test/export/x.zip', '/export/../data/x.zip', '/export/%2e%2e/x.zip', '']) {
    path = invalid;
    requested.length = 0;
    await assert.rejects(run(), /未生成/);
    assert.deepEqual(requested, ['/api/export/exportEPUB']);
  }
  path = '/export/ok.zip';
  expired = true;
  requested.length = 0;
  await assert.rejects(run(), /清单失效/);
  assert.deepEqual(requested, ['/api/export/exportEPUB']);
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

test('整本分层导出只打包可访问的文档：不读受限正文和附件，不展开范围外嵌入', async t => {
  const { prefs } = await loadSettings(memory());
  const files = [
    { id: 'root', name: '分类.sy', path: '/root.sy', subFileCount: 2 },
    { id: 'child', name: '例子.sy', path: '/root/child.sy', subFileCount: 0 },
    { id: 'other', name: '分类.sy', path: '/other.sy', subFileCount: 1 },
    { id: 'next', name: '例子.sy', path: '/other/next.sy', subFileCount: 0 },
    { id: 'locked', name: '受限.sy', path: '/root/locked.sy', subFileCount: 0 },
  ];
  let locked = false;
  const reads: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { id, path, notebook, maxListCount } = JSON.parse(String(init.body));
    const ok = (data: object) => Response.json({ code: 0, data });
    if (url.endsWith('lsNotebooks')) return ok({ notebooks: [{ id: 'box', closed: false }, { id: 'secret', encrypted: true, unlocked: true }] });
    if (url.endsWith('listDocsByPath')) {
      assert.equal(notebook, 'box'); assert.equal(maxListCount, 0);
      return ok({ files: files.filter(f => f.path === (path === '/' ? '/' : path.slice(0, -3) + '/') + f.id + '.sy') });
    }
    if (url.endsWith('getBlockInfo')) return ok({ box: id === 'hidden' ? 'secret' : 'box', rootID: id,
      path: files.find(f => f.id === id)?.path || '/hidden.sy', publishAccessRequired: id === 'locked' || locked });
    assert.ok(url.endsWith('getBlockKramdown'));
    reads.push(id);
    return ok({ id, kramdown: id === 'root' ? '[下篇](siyuan://blocks/child)' : id === 'child' ?
      '正文\n\n{{select * from blocks}}' : id === 'other' ? '第二组' : id === 'next' ? '[第一组](siyuan://blocks/child)' : '![](assets/private.png)' });
  });
  await assert.rejects(enumerate({ mode: 'notebook', notebookId: 'secret', ids: [] }));
  assert.equal((await enumerate({ mode: 'current', ids: ['root', 'hidden'] })).skipped, 1);
  const { docs, skipped } = await enumerate({ mode: 'notebook', notebookId: 'box', ids: [] });
  assert.equal(skipped, 1);
  const scheme = { ...newScheme(), title: true, frontMatter: true, prefix: '前言', suffix: '尾注' };
  const groups = await prepare(await readCopies(docs), scheme, prefs, async () => { throw Error('禁止读取附件'); });
  assert.deepEqual(reads, ['root', 'child', 'other', 'next']);
  assert.deepEqual(groups[0].assets, []);
  const out = await product(groups, 'zip', scheme, prefs.bm, () => {}, true);
  const zip = await JSZip.loadAsync(await out.file.arrayBuffer());
  assert.deepEqual(Object.values(zip.files).filter(f => !f.dir).map(f => f.name),
    ['分类.md', '分类/例子.md', '分类-2.md', '分类-2/例子.md']);
  assert.ok((await zip.file('分类-2/例子.md')!.async('string')).includes(encodeURI('../分类/例子.md')));
  assert.ok((await zip.file('分类.md')!.async('string')).includes(encodeURI('分类/例子.md')));
  assert.equal(await zip.file('分类/例子.md')!.async('string'), '---\ntitle: "例子"\n---\n\n前言\n\n# 例子\n\n正文\n\n[嵌入内容已省略]\n\n尾注');
  locked = true;
  await assert.rejects(readCopies(docs), /访问权限/);
  assert.deepEqual(reads, ['root', 'child', 'other', 'next']);
});

test('同名非法字符、带空格与括号的重复引用，解压后指向同一份附件', async () => {
  const name = 'assets/手 册(1).pdf';
  const markdown = '[甲](assets/手 册(1).pdf#page=1) [乙](<assets/手 册(1).pdf#page=2>)';
  const { prefs } = await loadSettings(memory());
  let reads = 0;
  const groups = await prepare([{ ...source, title: '文?档', markdown }, { ...source, id: 'next', title: '文:档', markdown }],
    newScheme(), prefs, async path => { reads++; return new Blob([path]); });
  const out = await product(groups, 'zip', newScheme(), prefs.bm, () => {});
  const zip = await JSZip.loadAsync(await out.file.arrayBuffer());
  assert.equal(reads, 1);
  assert.equal(await zip.file(name)!.async('string'), name);
  const link = 'assets/%E6%89%8B%20%E5%86%8C%281%29.pdf';
  for (const path of ['文-档.md', '文-档-2.md']) {
    assert.equal(await zip.file(path)!.async('string'), `[甲](${link}#page=1) [乙](<${link}#page=2>)`);
  }
});

test('离线 ZIP 层级、重名、相对互链、随包附件及未选引用', async () => {
  const doc = { ...source, parents: [{ id: 'category', title: '分类' }], markdown: '[下一篇](siyuan://blocks/next) ![封面](assets/a.png) [不选](assets/x.pdf)' };
  const blob = await archive([{ docs: [doc, { ...doc, id: 'next', markdown: '第二篇' }], files: new Map([['assets/a.png', new Blob(['image'])]]) }]);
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

test('管理页已登记的失败只留在任务行，未建任务的错误仍反馈到选文件处', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const vault = new Vault(() => ''); vault.session.set(binding(prefs.targets[0]), creds);
  let puts = 0;
  const transfers = new Transfers(store, vault, () => {}, () => ({ ...mockStorage([]),
    async upload() { puts++; throw Object.assign(new Error('timeout'), { name: 'UncertainUpload' }); },
    async download() { return { file: new Blob(['pdf']), etag: 'confirmed' }; },
  }));
  const actions = manager({ prefs, vault, store, transfers, legacy: false, t: zh => zh,
    async confirm() {}, update() {} }, { settings() {}, async exportCurrent() {} });
  const files = [new File(['pdf'], 'manual.pdf')];
  await actions.upload(files, prefs.defaultTarget);
  const [task] = transfers.rows.values();
  assert.equal(task.state, 'unknown');
  assert.match(task.message!, /timeout/);
  await assert.rejects(actions.upload(files, prefs.defaultTarget), /manual.pdf.*核对云端文件/);
  await actions.verify(task.id);
  assert.equal(transfers.get(task.id).state, 'done');
  assert.equal(transfers.get(task.id).message, undefined);
  assert.equal(puts, 1);
});

test('丢失回执后重开清单仍阻止重发，核对成功后新旧清单都复用原路径', async () => {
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
  const dest = prefs.targets[0], key = g.assets[0].key;
  const [id] = transfers.rows.keys();
  let remote = 'assets/y.png';
  const restarted = new Transfers(store, vault, () => {}, () => ({ ...mockStorage([]),
    async upload() { attempts++; throw new Error('unexpected upload'); },
    async download(path) {
      assert.equal(path, key);
      if (!remote) throw new Error('denied');
      return { file: new Blob([remote]), etag: 'ok-' + path };
    },
  }));
  await restarted.restore();
  await assert.rejects(restarted.verify(dest, id), /不符/);
  remote = '';
  await assert.rejects(restarted.verify(dest, id), /denied/);
  assert.equal(restarted.get(id).state, 'unknown');
  await assert.rejects(uploadGroup(g, restarted, () => {}));
  const [fresh] = await prepare([{ ...source, markdown: '![1](assets/x.png)' }], newScheme(), prefs, async p => new Blob([p]));
  assert.notEqual(fresh.assets[0].key, key);
  await assert.rejects(uploadGroup(fresh, restarted, () => {}));
  assert.match(fresh.assets[0].error!, /核对云端文件/);
  const changed = { ...dest, cacheControl: 'max-age=60', publicBase: 'https://new.example.test' };
  await assert.rejects(restarted.send(changed, { key: 'new.png', source: 'doc', name: 'x.png', file: new Blob(['assets/x.png']) }), /核对云端文件/);
  assert.throws(() => restarted.get(id, changed), /目标已变化/);
  assert.equal(restarted.rows.size, 1);
  assert.equal(attempts, 1);
  remote = 'assets/x.png';
  await restarted.verify(dest, id);
  await restarted.restore();
  assert.equal(restarted.get(id).state, 'done');
  await uploadGroup(g, restarted, () => {});
  assert.ok(g.assets[0].url?.endsWith(key));
  await uploadGroup(fresh, restarted, () => {});
  assert.equal(fresh.assets[0].url, g.assets[0].url);
  assert.equal(attempts, 1);
});

test('合并请求发出后停用插件，重启时先核对对象而非新建分片会话', async t => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const dest = prefs.targets[0];
  const vault = new Vault(() => ''); vault.session.set(binding(dest), creds);
  const live = new Transfers(store, vault, () => {});
  const calls: string[] = [];
  t.mock.method(S3Client.prototype, 'send', async (cmd: object) => {
    const op = cmd.constructor.name;
    calls.push(op);
    if (op === 'CreateMultipartUploadCommand') return { UploadId: 'upload-id' };
    if (op === 'UploadPartCommand') return { ETag: 'part' };
    assert.equal(op, 'CompleteMultipartUploadCommand');
    live.stop();
    throw new Error('response lost');
  });
  const item = { key: 'one', name: 'video.mp4', source: 'doc', file: new Blob([new Uint8Array(16 * 1024 ** 2)]) };
  await assert.rejects(live.send(dest, item), /合并分片结果未确认/);
  const restored = new Transfers(store, vault, () => {});
  await restored.restore();
  assert.equal([...restored.rows.values()][0].state, 'unknown');
  vault.session.set(binding(dest), creds);
  await assert.rejects(restored.send(dest, { ...item, key: 'two' }), /核对云端文件/);
  assert.deepEqual(calls, ['CreateMultipartUploadCommand', 'UploadPartCommand', 'UploadPartCommand', 'CompleteMultipartUploadCommand']);
});

test('排队文件先落盘，重启后手动重选；同大小错误文件不发送也不改变原指纹', { timeout: 4000 }, async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const dest = prefs.targets[0];
  const vault = new Vault(() => ''); vault.session.set(binding(dest), creds);
  function gate() {
    let resolve!: () => void;
    const promise = new Promise<void>(ready => { resolve = ready; });
    return { promise, resolve };
  }
  const entered = gate(), queued = gate(), release = gate();
  const live = new Transfers(store, vault, () => {
    if ([...live.rows.values()].some(r => r.state === 'waiting' && r.key === 'two')) queued.resolve();
  }, () => ({ ...mockStorage([]), async upload(path) {
    assert.equal(path, 'one'); entered.resolve(); await release.promise; return {};
  } }));
  const item = (key: string) => ({ key, source: '本机文件', name: key, file: new Blob([key]) });
  const first = live.send(dest, item('one'));
  await entered.promise;
  const second = live.send(dest, item('two'));
  await queued.promise;
  const snapshot = memory();
  for (const [k, v] of store.values) await snapshot.write(k, v);
  live.stop(); release.resolve();
  await first; await assert.rejects(second, /暂停/);
  const writes: string[] = [];
  const next = new Transfers(snapshot, vault, () => {}, () => mockStorage(writes));
  await next.restore();
  const row = [...next.rows.values()].find(r => r.key === 'two')!;
  assert.equal(row.state, 'paused'); assert.equal(row.needsFile, true);
  vault.session.set(binding(dest), creds);
  await assert.rejects(next.send(dest, { ...item('two'), file: new Blob(['bad']) }, row.id), /内容与原任务不同/);
  await next.restore();
  assert.equal(next.get(row.id).state, 'paused'); assert.deepEqual(writes, []);
  assert.match(await next.send(dest, item('two'), row.id), /\/two$/);
  assert.deepEqual(writes, ['two']);
});

test('两台设备各自增加上传与同名认领，同步后双方都保留，认领不作复用依据', async () => {
  const left = memory(), right = memory(); left.values.set('s3-config.json', old);
  const dest = (await loadSettings(left)).prefs.targets[0];
  const writes: string[] = [];
  const device = (store: ReturnType<typeof memory>) => {
    const vault = new Vault(() => ''); vault.session.set(binding(dest), creds);
    return new Transfers(store, vault, () => {}, () => mockStorage(writes));
  };
  const a = device(left), b = device(right);
  for (const [client, key] of [[a, 'A'], [b, 'B']] as const) {
    await client.claim(dest, 'legacy/same', 1);
    await client.send(dest, { key, name: 'same', source: source.id, file: new Blob([key]) });
  }
  const entries = [...left.values, ...right.values].filter(([k]) => /^s3-[a-f0-9]{32}\.json$/.test(k));
  assert.equal(entries.length, 4);
  assert.doesNotMatch(JSON.stringify(entries), /TEMPKEY|TESTID|OLDKEY|markdown/);
  for (const [k, v] of entries) { await left.write(k, v); await right.write(k, v); }
  for (const client of [a, b]) {
    await client.restore();
    assert.deepEqual([...client.rows.values()].map(r => r.key).sort(), ['A', 'B', 'legacy/same', 'legacy/same']);
  }
  await a.send(dest, { key: 'C', name: 'same', source: source.id, file: new Blob(['B']) });
  await a.send(dest, { key: 'D', name: 'same', source: source.id, file: new Blob(['D']) });
  assert.deepEqual(writes, ['A', 'B', 'D']);
});

test('跨笔记本的同一附件按各自目标改链，本地随包不会默认装入上云包', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  prefs.targets.push({ ...prefs.targets[0], id: 'other', attachments: 'all' });
  prefs.notebooks.other = 'other';
  const docs = [source, { ...source, title: '乙', id: 'second', box: 'other' }]
    .map(d => ({ ...d, markdown: '![图](assets/shared.png) [合同](assets/private.pdf)' }));
  const scheme = newScheme();
  const groups = await prepare(docs, scheme, prefs, async path => new Blob([path]));
  assert.deepEqual(groups.map(g => g.assets[1].selected), [false, true]);
  for (const [i, g] of groups.entries()) {
    g.assets[0].pack = false;
    g.assets[0].url = `https://cdn${i}.test/image`;
  }
  const build = async (batch: typeof groups, cloud: boolean) => {
    const out = await product(batch, 'zip', scheme, prefs.bm, () => {}, cloud);
    return JSZip.loadAsync(await out.file.arrayBuffer());
  };
  const local = await build(groups, false);
  assert.match(await local.file('文章.md')!.async('string'), /cdn0\.test/);
  assert.match(await local.file('乙.md')!.async('string'), /cdn1\.test/);
  assert.ok(local.file('assets/private.pdf'));
  await assert.rejects(build(groups, true));
  const first = await build([groups[0]], true);
  assert.equal(first.file('乙.md'), null);
  assert.equal(first.file('assets/private.pdf'), null);
  groups[0].assets[1].cloudPack = true;
  const bundled = await build([groups[0]], true);
  assert.ok(bundled.file('assets/private.pdf'));
  // 重开清单后上云包的时间戳不能改变内容指纹，目录项也不例外。
  for (const entry of Object.values(bundled.files)) assert.equal(entry.date.toISOString(), '1980-01-01T00:00:00.000Z');
});

test('排队后目标改变，不提交已过期的外发清单', async () => {
  const store = memory(); store.values.set('s3-config.json', old);
  const { prefs } = await loadSettings(store);
  const dest = prefs.targets[0], writes: string[] = [];
  const vault = new Vault(() => ''); vault.session.set(binding(dest), creds);
  const transfers = new Transfers(store, vault, () => {}, () => mockStorage(writes));
  let valid = true;
  const job = transfers.send(dest, { key: 'x', file: new Blob(['file']), name: 'x', source: 'test',
    check() { if (!valid) throw new Error('expired'); } });
  valid = false;
  await assert.rejects(job, /expired/);
  assert.equal(writes.length, 0);
});

test('PicList 返回结果未知时不重发清单、不留下无法操作的 S3 任务', async t => {
  const { prefs } = await loadSettings(memory());
  Object.assign(prefs.targets[0], { provider: 'piclist', endpoint: 'https://image.test' });
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async () => { sends++; throw new Error('timeout'); });
  const [g] = await prepare([{ ...source, markdown: '![X](assets/a.png)' }], newScheme(), prefs,
    async () => new Blob(['x'], { type: 'image/png' }));
  const store = memory();
  const transfers = new Transfers(store, new Vault(() => ''), () => {});
  await assert.rejects(uploadGroup(g, transfers, () => {}));
  await assert.rejects(uploadGroup(g, transfers, () => {}), /结果未知/);
  const reopened = new Transfers(store, new Vault(() => ''), () => {});
  await reopened.restore();
  const [fresh] = await prepare([{ ...source, markdown: '![Y](assets/b.png)' }], newScheme(), prefs,
    async () => new Blob(['x'], { type: 'image/png' }));
  await assert.rejects(uploadGroup(fresh, reopened, () => {}));
  assert.match(fresh.assets[0].error!, /核对图床/);
  assert.equal(reopened.rows.size, 0);
  assert.doesNotMatch(JSON.stringify([...store.values]), /image\.test|assets\/|a\.png/);
  assert.equal(sends, 1);
  assert.equal(transfers.rows.size, 0);
  await assert.rejects(uploadGroup(fresh, reopened, () => {}, async () => { throw new Error('取消'); }));
  assert.equal(sends, 1);
  let valid = true;
  await assert.rejects(uploadGroup(fresh, reopened, () => { if (!valid) throw Error('已关闭'); }, async () => { valid = false; }));
  await assert.rejects(uploadGroup(fresh, reopened, () => {}));
  assert.equal(sends, 1);
  await assert.rejects(uploadGroup(fresh, reopened, () => {}, async name => { assert.equal(name, 'b.png'); }));
  assert.equal(sends, 2);
});
