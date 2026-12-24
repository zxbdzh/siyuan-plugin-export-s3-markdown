import DOMPurify from 'dompurify';
import JSZip from 'jszip';
import { bmSettings, validateBm } from '../config.ts';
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

export async function typeset(markdown: string, bm: Preferences['bm'], check: () => void, signal?: AbortSignal) {
  validateBm(bm);
  const { url: base, enableLint, ...options } = bmSettings(bm);
  async function post(action: string, body: object) {
    check();
    const r = await fetch(base + '/markdown/' + action, { method: 'POST', signal, credentials: 'omit', redirect: 'error',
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
  // 旧自建服务可能转义整段 HTML。新版直接返回 HTML，再解码会吞掉代码示例中的标签。
  if (!/^\s*&lt;/i.test(result)) return result;
  const field = document.createElement('textarea');
  field.innerHTML = result;
  return field.value;
}

// bm.md 信息图把标签放在 foreignObject 中。只取纯文字和位置，仍不放行 SVG 内嵌 HTML。
function staticLabels(raw: string) {
  if (!/<foreignObject\b/i.test(raw)) return raw;
  const source = document.createElement('template');
  source.innerHTML = raw;
  for (const box of source.content.querySelectorAll('svg foreignObject')) {
    const label = box.firstElementChild;
    if (!(label instanceof HTMLSpanElement) || label.childElementCount || !label.textContent) continue;
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(k => Number(box.getAttribute(k)));
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    const { color, fontSize, fontWeight, alignItems } = label.style;
    const halfLine = (parseFloat(fontSize) || 14) * 0.7;
    const middle = alignItems === 'flex-end' ? h - halfLine : alignItems === 'flex-start' ? halfLine : h / 2;
    text.setAttribute('x', String(x + w / 2));
    text.setAttribute('y', String(y + middle));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    text.style.fill = color;
    text.style.fontSize = fontSize;
    text.style.fontWeight = fontWeight;
    text.textContent = label.textContent;
    box.replaceWith(text);
  }
  return source.innerHTML;
}

export function safeHtml(raw: string, bm?: Preferences['bm'], previewImage?: string) {
  // 仅外部排版需要静态 SVG 图表。继续禁止脚本、外嵌文档、SVG 动画和外部图像引用。
  const fragment = DOMPurify.sanitize(bm ? staticLabels(raw) : raw, {
    USE_PROFILES: { html: true, svg: !!bm }, RETURN_DOM_FRAGMENT: true,
    FORBID_ATTR: previewImage ? ['href', 'xlink:href', 'srcset', 'ping', 'autofocus'] : [],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'foreignObject', 'image', 'animate', 'set', 'animateColor', 'animateMotion', 'animateTransform'],
  });
  if (!fragment?.hasChildNodes()) throw new Error('清理后没有可导出的内容。 / No content left after sanitization.');
  if (previewImage) {
    // 样文只展示内置图片，不加载服务返回的任意图片地址。
    for (const image of fragment.querySelectorAll('img')) {
      if (image.getAttribute('src') === 'shore.svg') image.src = previewImage;
      else image.remove();
    }
  }
  // 清理器默认移除 target；只给外部网页链接恢复固定的新窗口行为。
  if (bm?.openLinksInNewWindow) {
    for (const link of fragment.querySelectorAll('a[href]')) {
      if (link instanceof HTMLAnchorElement && /^https?:\/\//i.test(link.getAttribute('href')!)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    }
  }
  // 在惰性模板中序列化，不让远程图片在导出时就开始加载。
  const wrapper = document.createElement('template');
  wrapper.content.append(fragment);
  return wrapper.innerHTML;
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
    const html = safeHtml(raw, format === 'bm' ? bm : undefined);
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
