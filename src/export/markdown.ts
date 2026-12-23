import { micromark, parse, postprocess, preprocess } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { decodeString } from 'micromark-util-decode-string';
import type { Scheme } from '../ui/types.ts';

export interface DocumentCopy {
  id: string;
  title: string;
  box: string;
  parents: { id: string; title: string }[];
  markdown: string;
  encrypted?: boolean;
}
export interface Reference {
  start: number;
  end: number;
  path: string;
  suffix: string;
  kind: 'image' | 'file' | 'remote' | 'doc';
}

const syntax = { extensions: [gfm()] };
function tokens(text: string) {
  return postprocess(parse(syntax).document().write(preprocess()(text, undefined, true)));
}

export const imageName = (path: string) => /\.(?:avif|bmp|gif|jpe?g|png|svg|webp|ico|tiff?|heic|apng)$/i.test(path);

export function localPath(path: string) {
  if (!path.startsWith('assets/') || /[\\\x00-\x1f\x7f]/.test(path)) return false;
  return path.split('/').every(part => part && part !== '.' && part !== '..');
}

function reference(raw: string, start: number, image: boolean): Reference | undefined {
  const url = decodeString(raw);
  const base = { start, end: start + raw.length, suffix: '' };
  const doc = /^siyuan:\/\/blocks\/([\w-]+)(?:[?#].*)?$/.exec(url);
  if (doc) return { ...base, kind: 'doc', path: doc[1] };
  if (image && /^https?:\/\//i.test(url)) return { ...base, kind: 'remote', path: url };
  const [head] = url.split(/[?#]/);
  try {
    const path = decodeURIComponent(head).replace(/^(?:\.\/|\/)+/, '');
    if (localPath(path)) return { ...base, path, kind: imageName(path) ? 'image' : 'file', suffix: url.slice(head.length) };
  } catch { /* 非法转义不是可信的本地路径。 */ }
}

// 只修改解析器认定的目标区间：反引号、围栏、普通文本和链接标题一律不参与替换。
export function references(text: string) {
  const result: Reference[] = [];
  const defs = new Map<string, { raw: string; start: number }>();
  const used = new Map<string, boolean>();
  const labels: { image: boolean; label: string; inline: boolean }[] = [];
  let definition = '';
  const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  function add(raw: string, start: number, image: boolean) {
    const ref = reference(raw, start, image);
    if (ref) result.push(ref);
  }
  for (const [event, token] of tokens(text)) {
    const { type, start, end } = token;
    if (type === 'link' || type === 'image') {
      if (event === 'enter') labels.push({ image: type === 'image', label: '', inline: false });
      else {
        const item = labels.pop()!;
        if (!item.inline) used.set(item.label, item.image || !!used.get(item.label));
      }
      continue;
    }
    if (event !== 'enter') continue;
    const node = labels.at(-1);
    const raw = text.slice(start.offset, end.offset);
    if (node && (type === 'labelText' || type === 'referenceString')) node.label = normalize(raw);
    if (node && type === 'resource') node.inline = true;
    if (type === 'resourceDestinationString') add(raw, start.offset, !!node?.image);
    if (type === 'definitionLabelString') definition = normalize(raw);
    if (type === 'definitionDestinationString' && !defs.has(definition)) defs.set(definition, { raw, start: start.offset });
    if (type === 'htmlText' || type === 'htmlFlow') {
      // 思源音视频和内嵌图片可能是 HTML。忽略注释和可执行内容，不向页面注入原文。
      for (const tag of raw.matchAll(/<!--[\s\S]*?-->|<(script|style|pre|code)\b[^>]*>[\s\S]*?<\/\1>|<(img|a|audio|video|source)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
        if (!tag[2]) continue;
        for (const attr of tag[0].matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
          if (!/^(?:src|href|poster)$/i.test(attr[1])) continue;
          const dest = attr[2] ?? attr[3] ?? attr[4];
          add(dest, start.offset + tag.index! + attr.index! + attr[0].length - dest.length - (attr[4] ? 0 : 1), /img/i.test(tag[2]));
        }
      }
    }
  }
  for (const [id, image] of used) {
    const def = defs.get(id);
    if (def) add(def.raw, def.start, image);
  }
  return result.sort((a, b) => a.start - b.start);
}

export function rewrite(text: string, urls: Map<string, string>, docs = new Map<string, string>()) {
  let out = '', cursor = 0;
  for (const r of references(text)) {
    const dest = (r.kind === 'doc' ? docs : urls).get(r.path);
    if (!dest) continue;
    out += text.slice(cursor, r.start) + dest + r.suffix;
    cursor = r.end;
  }
  return out + text.slice(cursor);
}

export function format(doc: DocumentCopy, scheme: Scheme) {
  const input = doc.markdown;
  const edits: { start: number; end: number; value: string }[] = [];
  const headings: number[] = [];
  let cursor = 0;
  function plain(end: number) {
    const original = input.slice(cursor, end);
    // 只处理宿主标记，不执行查询；保留普通模板文字和示例代码。
    const value = original.replace(/\(\((\d{14}-\w{7})(?:\s+["'](.*?)["'])?\)\)/g, (_, id, label) =>
      scheme.refs === 'text' ? label || id : '[' + (label || id) + '](siyuan://blocks/' + id + ')')
      .replace(/^(\s*)\{\{(\s*(?:select\s|WITH\s|!js\s)[\s\S]*?)\}\}/gim, (_, indent, query) => {
        const id = query.match(/\d{14}-\w{7}/)?.[0];
        return indent + (scheme.embeds === 'link' && id ? '[嵌入](siyuan://blocks/' + id + ')' : '[嵌入内容已省略]');
      })
      .replace(/\{:\s+(?=[^{}]*\bid="\d{14}-\w{7}")(?:[\w-]+="[^"]*"\s*)+\}/g, '')
      // 部分版本返回未编码空格的本地链接，先规范为合法的 Markdown 目标。
      .replace(/(\]\()((?:\.\/)?assets\/(?:[^()<>"'\r\n]|\([^()<>"'\r\n]*\))+)(\))/g, (_, open, path, close) => open + path.replace(/ /g, '%20') + close);
    if (value !== original) edits.push({ start: cursor, end, value });
  }
  for (const [event, token] of tokens(input)) {
    const { type, start, end } = token;
    if (event !== 'enter' || start.offset < cursor) continue;
    if (['codeFenced', 'codeIndented', 'codeText', 'resource', 'htmlFlow', 'htmlText', 'definition'].includes(type)) {
      plain(start.offset);
      cursor = end.offset;
      continue;
    }
    if (scheme.numbering && type === 'atxHeading') {
      const match = /^#{1,6}[ \t]+/.exec(input.slice(start.offset, end.offset));
      if (!match) continue;
      const level = match[0].trim().length;
      headings.length = level;
      headings[level - 1] = (headings[level - 1] || 0) + 1;
      const pos = start.offset + match[0].length;
      plain(pos);
      cursor = pos;
      edits.push({ start: pos, end: pos, value: headings.filter(Boolean).join('.') + '. ' });
    }
  }
  plain(input.length);
  let body = input;
  for (const edit of edits.reverse()) body = body.slice(0, edit.start) + edit.value + body.slice(edit.end);
  const title = doc.title.replace(/[\r\n]+/g, ' ');
  return [scheme.frontMatter ? '---\ntitle: ' + JSON.stringify(title) + '\n---' : '', scheme.prefix,
    scheme.title ? '# ' + title.replace(/([\\[\]<>*_])/g, '\\$1') : '', body, scheme.suffix].filter(Boolean).join('\n\n');
}

export function renderHtml(markdown: string, article: boolean) {
  // HTML 副本只在清理后交付，不把原始标签挂到宿主 DOM。
  const content = micromark(markdown, { ...syntax, htmlExtensions: [gfmHtml()], allowDangerousHtml: true });
  const style = article ? 'max-width:42em;margin:auto;padding:2em;line-height:1.85' : '';
  return '<article style="' + style + '">' + content + '</article>';
}
