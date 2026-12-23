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

export async function archive(groups: { docs: DocumentCopy[]; files: Map<string, Blob> }[], cloud = false) {
  const zip = new JSZip();
  // 只固定上云包的条目时间；隐式目录也会写入当前时间，让相同内容重开后指纹变化。
  const options = cloud ? { date: new Date('1980-01-01T00:00:00Z'), createFolders: false } : {};
  const used = new Set(['assets']);
  function unique(base: string, ext = '') {
    let path = base + ext;
    for (let i = 2; used.has(path.toLowerCase()); i++) path = base + '-' + i + ext;
    used.add(path.toLowerCase());
    return path;
  }
  // 文件和目录共用命名空间，避免解压到不区分大小写的文件系统时冲突。
  const dirs = new Map<string, string>();
  const names = new Map<string, string>();
  for (const { docs } of groups) for (const doc of docs) {
    let parent = '';
    for (const { id, title } of doc.parents) {
      // 同名父文档有不同的 ID；优先沿用父文件已经消歧的名字。
      if (!dirs.has(id)) dirs.set(id, unique(names.get(id)?.slice(0, -3) ?? parent + safeName(title)) + '/');
      parent = dirs.get(id)!;
    }
    names.set(doc.id, unique(parent + safeName(doc.title), '.md'));
  }
  const packed = new Map<Blob, string>();
  for (const { docs, files } of groups) {
    // 两组笔记可能引用同一路径，但用户只在其中一组勾选了随包。
    const assets = new Map<string, string>();
    for (const [path, file] of files) {
      let dest = packed.get(file);
      if (!dest) {
        const name = path.split('/').pop()!;
        const ext = /\.[a-zA-Z0-9]{1,12}$/.exec(name)?.[0] || '';
        dest = unique('assets/' + safeName(name.slice(0, name.length - ext.length)), ext);
        packed.set(file, dest);
        zip.file(dest, await file.arrayBuffer(), options);
      }
      assets.set(path, dest);
    }
    for (const doc of docs) {
      const here = names.get(doc.id)!;
      const links = (map: Map<string, string>) => new Map([...map].map(([k, v]) => [k, relative(here, v)]));
      zip.file(here, rewrite(doc.markdown, links(assets), links(names)), options);
    }
  }
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })], { type: 'application/zip' });
}
