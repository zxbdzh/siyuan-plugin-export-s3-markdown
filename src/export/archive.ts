import JSZip from 'jszip';
import { rewrite, type DocumentCopy } from './markdown.ts';

export function safeName(name: string) {
  const result = Array.from(name.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')).slice(0, 64).join('').trim().replace(/[. ]+$/, '');
  return !result || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(result) ? '_' + result : result;
}

function relative(from: string, to: string) {
  const src = from.split('/').slice(0, -1), dest = to.split('/');
  while (src.length && src[0] === dest[0]) { src.shift(); dest.shift(); }
  return '../'.repeat(src.length) + dest.map(p => encodeURIComponent(p).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/');
}

export async function archive(docs: DocumentCopy[], files: Map<string, Blob>) {
  const zip = new JSZip();
  const used = new Set<string>();
  function unique(base: string, ext: string) {
    let path = base + ext;
    for (let i = 2; used.has(path.toLowerCase()); i++) path = base + '-' + i + ext;
    used.add(path.toLowerCase());
    return path;
  }
  const names = new Map(docs.map(d => [d.id, unique([...d.parents, d.title].map(safeName).join('/'), '.md')]));
  const assets = new Map<string, string>();
  for (const [path, file] of files) {
    const name = path.split('/').pop()!;
    const ext = /\.[a-zA-Z0-9]{1,12}$/.exec(name)?.[0] || '';
    const dest = unique('assets/' + safeName(name.slice(0, name.length - ext.length)), ext);
    assets.set(path, dest);
    zip.file(dest, await file.arrayBuffer());
  }
  for (const doc of docs) {
    const here = names.get(doc.id)!;
    const links = (map: Map<string, string>) => new Map([...map].map(([k, v]) => [k, relative(here, v)]));
    zip.file(here, rewrite(doc.markdown, links(assets), links(names)));
  }
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })], { type: 'application/zip' });
}
