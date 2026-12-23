import DOMPurify from 'dompurify';
import { cleanBase } from '../config.ts';
import { archive, safeName } from './archive.ts';
import { renderHtml } from './markdown.ts';
import { rewritten, type Group } from './plan.ts';
import type { Preferences, Scheme } from '../ui/types.ts';
import { kernel } from '../host.ts';

export const conversions = ['EPUB', 'RTF', 'ODT', 'MediaWiki', 'OrgMode', 'OPML', 'Textile', 'AsciiDoc', 'ReStructuredText'] as const;
export type Format = Scheme['format'] | 'bm' | 'assets' | 'docx' | typeof conversions[number];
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
      const result = (await r.json())?.result;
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

export async function product(group: Group, format: Format, scheme: Scheme, bm: Preferences['bm'], check: () => void) {
  const docs = rewritten(group);
  const name = safeName(docs[0].title);
  if (format === 'zip') {
    const files = new Map<string, Blob>();
    for (const a of group.assets) if (a.pack && !a.remote) {
      if (!a.file) throw new Error('缺少随包附件 / Missing bundled file: ' + a.name);
      files.set(a.path, a.file);
    }
    // ZIP 的附件去向独立于单独上传。随包项优先用相对路径，即便也单独上传。
    const packed = group.docs.map((d, i) => ({ ...d, markdown: files.size ?
      rewritten({ docs: [d], assets: group.assets.filter(a => !files.has(a.path)) })[0].markdown : docs[i].markdown }));
    return { name: name + '.zip', file: await archive(packed, files) };
  }
  if (docs.length !== 1) throw new Error('多篇文档请选择 ZIP / Select ZIP for multiple documents.');
  if (format === 'md') return { name: name + '.md', file: new Blob([docs[0].markdown], { type: 'text/markdown' }) };
  if (format === 'html' || format === 'bm') {
    const raw = format === 'bm' ? await typeset(docs[0].markdown, bm, check) : renderHtml(docs[0].markdown, scheme.style === 'article');
    const html = DOMPurify.sanitize(raw, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button'] });
    return { name: name + '.html', file: new Blob(['<!doctype html><meta charset="utf-8">', html], { type: 'text/html' }) };
  }
  if (!conversions.some(c => c === format)) throw new Error('不支持的格式 / Unsupported format.');
  check();
  const { zip } = await kernel<{ zip: string }>('export/export' + format, { id: docs[0].id });
  if (!zip?.startsWith('/export/') || new URL(zip, location.origin).origin !== location.origin ||
    !new URL(zip, location.origin).pathname.startsWith('/export/')) throw new Error('思源未生成可下载的文件，请检查 Pandoc。 / Check Pandoc.');
  const response = await fetch(zip, { redirect: 'error' });
  if (!response.ok) throw new Error('原生成品下载失败 / Native download failed.');
  const file = await response.blob();
  if (await file.slice(0, 2).text() !== 'PK') throw new Error('没有取得有效的原生 ZIP / Invalid native archive.');
  return { name: name + '-' + format + '.zip', file };
}
