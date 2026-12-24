import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import JSZip from 'jszip';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const plugin = JSON.parse(readFileSync('plugin.json', 'utf8'));
const tag = `v${plugin.version}`;
assert.equal(plugin.name, 'siyuan-plugin-export-s3-markdown');
assert.equal(pkg.name, plugin.name);
assert.equal(pkg.version, plugin.version);
assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
assert.equal(pkg.author, plugin.author);
assert.equal(pkg.repository, plugin.url.replace('https://github.com/', 'github:'));
assert.equal(plugin.minAppVersion, '3.2.1');
const heading = readFileSync('CHANGELOG.md', 'utf8').match(/^## (.+)$/m)?.[1];
assert.equal(heading?.split(' ')[0], tag, '更新日志首项必须匹配版本号');
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, tag, '标签必须匹配插件版本');
  assert.doesNotMatch(heading, /未发布|unreleased/i, '候选包不能直接发布');
}

// dist 可能保留调试文件；只收录声明的成品，避免把本地配置带入发布包。
const files = ['plugin.json', 'index.js', 'index.css', 'icon.png', 'preview.png'];
const languages = ['en_US', 'zh_CN'];
const commands = ['copyMarkdown', 'exportDocument', 'uploadAttachments', 'manageResources'];
for (const lang of languages) {
  assert.ok(plugin.displayName[lang]?.trim() && plugin.description[lang]?.trim());
  const readme = lang === 'en_US' ? 'README.md' : 'README_zh_CN.md';
  assert.equal(plugin.readme[lang], readme);
  // 集市校验要求 readme 声明 default，缺了会拒绝索引更新。
  assert.equal(plugin.readme.default, 'README.md');
  const i18n = `i18n/${lang}.json`;
  const labels = JSON.parse(readFileSync(`dist/${i18n}`, 'utf8'));
  for (const command of commands) assert.ok(labels[command]?.trim(), `${i18n}: ${command}`);
  files.push(readme, i18n);
}
const zip = new JSZip();
for (const name of files) {
  const bytes = readFileSync(`dist/${name}`);
  assert.ok(bytes.length, `空文件：${name}`);
  if (!name.startsWith('index.')) {
    const source = name.startsWith('i18n/') ? `public/${name}` : name;
    assert.deepEqual(bytes, readFileSync(source), `产物与源文件不符：${name}`);
  }
  if (name.endsWith('.png')) {
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const dimensions = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    assert.deepEqual(dimensions, name === 'icon.png' ? [160, 160] : [1024, 768], name);
  }
  zip.file(name, bytes, { createFolders: false });
}
const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
const check = await JSZip.loadAsync(bytes, { checkCRC32: true });
assert.deepEqual(Object.keys(check.files).sort(), files.sort());
assert.deepEqual(JSON.parse(await check.file('plugin.json').async('string')), plugin);
writeFileSync('package.zip', bytes);
console.log(`package.zip · ${tag} · ${bytes.length} B · ${files.join(', ')}`);
