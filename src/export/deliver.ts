import DOMPurify from 'dompurify';
import JSZip from 'jszip';
import { cleanBase } from '../config.ts';
import { archive, safeName } from './archive.ts';
import { renderHtml } from './markdown.ts';
import { rewritten, type Group } from './plan.ts';
import type { Preferences, Scheme } from '../ui/types.ts';
import { kernel } from '../host.ts';

export const conversions = {
  EPUB: '.epub', RTF: '.rtf', ODT: '.odt', MediaWiki: '.wiki', OrgMode: '.org',
  OPML: '.opml', Textile: '.textile', AsciiDoc: '.adoc', ReStructuredText: '.rst',
};
export type Format = Scheme['format'] | 'bm' | 'assets' | 'docx' | keyof typeof conversions;
export type Confirm = (title: string, body: string) => Promise<void>;
export function download(name: string, file: Blob) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export async function copy(text: string, html = false) {
  if (html && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([text], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }),
    })]);
    return;
  }
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  // 局域网 HTTP 没有 Clipboard API；只有宿主确实接受复制才算成功。
  const field = document.createElement('textarea');
  field.value = text;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('复制被拒绝，请改用下载。 / Copy denied. Download instead.');
  } finally { field.remove(); }
}

async function typeset(markdown: string, bm: Preferences['bm'], check: () => void) {
  const { url, enableLint, ...options } = bm;
  const base = cleanBase(url);
  if (!base) throw new Error('排版地址无效 / Invalid typesetting URL.');
  async function post(action: string, body: object) {
    check();
    const r = await fetch(base + '/markdown/' + action, { method: 'POST', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) {
      // 服务可能原样回显正文，禁止把解析器的响应片段带入提示。
      const result = (await r.json().catch(() => null))?.result;
      if (typeof result === 'string' && result.trim()) return result;
    }
    throw new Error('排版失败，请改为本地 HTML。 / Formatting failed. Try local HTML.');
  }
  if (enableLint) markdown = await post('lint', { markdown });
  const result = await post('render', { markdown, ...options });
  const field = document.createElement('textarea');
  field.innerHTML = result;
  return field.value;
}

export async function product(groups: Group[], format: Format, scheme: Scheme, bm: Preferences['bm'], check: () => void, cloud = false) {
  const name = safeName(groups[0].docs[0].title);
  if (format === 'zip') {
    if (cloud && groups.length !== 1) throw new Error('上云 ZIP 不能跨目标。 / One destination per cloud ZIP.');
    const bundles = groups.map(group => {
      const files = new Map<string, Blob>();
      for (const a of group.assets) if (!a.remote && (cloud ? a.cloudPack : a.pack)) {
        if (!a.file) throw new Error('缺少随包附件 / Missing bundled file: ' + a.name);
        files.set(a.path, a.file);
      }
      const docs = rewritten({ docs: group.docs, assets: group.assets.filter(a => !files.has(a.path)) });
      return { docs, files };
    });
    return { name: name + '.zip', file: await archive(bundles, cloud) };
  }
  const docs = groups.flatMap(rewritten);
  if (docs.length !== 1) throw new Error('多篇文档请选择 ZIP / Select ZIP for multiple documents.');
  if (format === 'md') return { name: name + '.md', file: new Blob([docs[0].markdown], { type: 'text/markdown' }) };
  if (format === 'html' || format === 'bm') {
    const raw = format === 'bm' ? await typeset(docs[0].markdown, bm, check) : renderHtml(docs[0].markdown, scheme.style === 'article');
    const html = DOMPurify.sanitize(raw, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button'] });
    return { name: name + '.html', file: new Blob(['<!doctype html><meta charset="utf-8">', html], { type: 'text/html' }) };
  }
  if (format === 'assets' || format === 'docx' || !Object.hasOwn(conversions, format)) throw new Error('不支持的格式 / Unsupported format.');
  if (cloud) throw new Error('思源原生导出仅本地交付 / Native exports are local only.');
  check();
  const { zip } = await kernel<{ zip: string }>('export/export' + format, { id: docs[0].id });
  check();
  // 两版思源都返回 /export/ 下的单个 ZIP 文件名，不接受其他目录或绝对网址。
  if (typeof zip !== 'string' || !/^\/export\/[^/\\?#\x00-\x1f]+\.zip$/.test(zip) || /%2f|%5c/i.test(zip)) {
    throw new Error('思源未生成可下载的文件，请检查 Pandoc。 / Check Pandoc.');
  }
  const response = await fetch(zip, { redirect: 'error' });
  if (!response.ok) throw new Error('原生成品下载失败 / Native download failed.');
  const file = await response.blob();
  // Pandoc 失败时思源仍可能返回只有附件的包。只读目录，不解压或改写原件。
  const nativeZip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => undefined);
  if (!nativeZip || !Object.values(nativeZip.files).some(f => !f.dir && !f.name.startsWith('assets/') && f.name.endsWith(conversions[format]))) {
    throw new Error('原生 ZIP 中找不到所选格式的文件，请检查 Pandoc。 / Missing converted file in SiYuan ZIP. Check Pandoc.');
  }
  return { name: name + '-' + format + '.zip', file };
}
