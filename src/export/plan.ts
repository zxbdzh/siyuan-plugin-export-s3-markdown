import { format, references, rewrite, type DocumentCopy } from './markdown.ts';
import { objectKey, message, type Transfers } from '../storage/transfers.ts';
import type { Target } from '../storage/types.ts';
import type { Preferences, Scheme } from '../ui/types.ts';
import { validate } from '../config.ts';

export interface Asset {
  path: string; name: string; file?: Blob; remote: boolean; image: boolean;
  selected: boolean; pack: boolean; cloudPack: boolean; key: string; error?: string; uncertain?: boolean; url?: string;
}
export interface Group { docs: DocumentCopy[]; target?: Target; assets: Asset[]; conflict?: boolean }

export async function prepare(docs: DocumentCopy[], scheme: Scheme, prefs: Preferences, read: (path: string) => Promise<Blob>) {
  const groups = new Map<string, Group>();
  const files = new Map<string, Promise<Blob>>();
  for (const doc of docs) {
    const book = prefs.notebooks[doc.box];
    const conflict = !!(scheme.targetId && book && scheme.targetId !== book);
    const id = conflict ? 'conflict:' + doc.box : scheme.targetId || book || prefs.defaultTarget;
    const target = prefs.targets.find(t => t.id === id && t.endpoint);
    if (!groups.has(id)) groups.set(id, { docs: [], target, assets: [], conflict });
    const group = groups.get(id)!;
    const markdown = format(doc, scheme);
    group.docs.push({ ...doc, markdown });
    for (const { path, kind } of references(markdown)) {
      if (kind === 'doc' || group.assets.some(a => a.path === path)) continue;
      const remote = kind === 'remote', image = kind === 'image' || remote;
      const name = remote ? 'image' : path.split('/').pop()!;
      const asset: Asset = { path, name, remote, image, selected: false, pack: !remote, cloudPack: false, key: '' };
      if (!remote) {
        try {
          if (!files.has(path)) files.set(path, read(path));
          asset.file = await files.get(path);
        }
        catch { asset.error = '无法读取附件 / Cannot read file'; }
      }
      group.assets.push(asset);
    }
  }
  for (const g of groups.values()) setKeys(g, scheme);
  return [...groups.values()];
}
export function setKeys(group: Group, scheme: Scheme) {
  const t = group.target;
  for (const a of group.assets) {
    a.key = t && t.provider !== 'piclist' ? objectKey(t, a.name, scheme.naming) : a.name;
    const rule = t?.provider === 'piclist' ? scheme.attachments : t?.attachments ?? scheme.attachments;
    a.selected = !!t && !a.remote && (a.image ? rule !== 'none' : t.provider !== 'piclist' && rule === 'all');
  }
}

export function remoteUrl(path: string) {
  try {
    const url = new URL(path);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
      url.hostname.includes('.') && !/^(?:\d+\.){3}\d+$|\.(?:local|localhost|internal)$/.test(url.hostname)) return url;
  } catch { /* 不展示夹带授权的外部地址。 */ }
}

export async function fetchImage(a: Asset) {
  const url = remoteUrl(a.path);
  if (!url) throw new Error('只能转存无授权参数的公开 HTTPS 图片 / Public HTTPS images only.');
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', mode: 'cors' });
  const type = response.headers.get('content-type')?.split(';')[0] || '';
  if (!response.ok || !/^image\/(?:jpeg|png|gif|webp|bmp|avif)$/i.test(type)) throw new Error('不是可转存的公开图片 / Not a supported public image.');
  a.file = await response.blob();
  a.name = 'image.' + type.slice(6);
}

// 每次只接受已确认的一个目标；已成功项保留在本次副本中，重试时不再提交。
export async function uploadGroup(group: Group, transfers: Transfers, check: () => void, confirmPicRetry?: (name: string) => Promise<void>) {
  const selected = group.assets.filter(a => a.selected && !a.url);
  if (!selected.length) return;
  const target = group.target;
  if (!target) throw new Error('请选择存储目标 / Choose a destination.');
  validate(target);
  for (const a of selected) {
    if (target.provider === 'piclist' && (!a.image || a.remote)) throw new Error('PicList 仅支持本地图片。');
    if (a.uncertain) throw new Error(a.error);
    if (!a.file) throw new Error('请先处理无法读取的附件 / Resolve unavailable files first.');
  }
  for (const a of selected) {
    check();
    try {
      const source = group.docs.filter(d => references(d.markdown).some(r => r.path === a.path)).map(d => d.id).join(', ');
      a.url = await transfers.send(target, { source, file: a.file!, name: a.name, key: a.key, check, confirmPicRetry });
      a.error = undefined;
    } catch (e) {
      a.error = message(e);
      a.uncertain = e instanceof Error && e.name === 'UncertainUpload';
    }
  }
  if (selected.some(a => !a.url)) throw new Error('部分文件未交付，未复制或下载。请查看失败项。 / Incomplete; no output delivered.');
}

export function rewritten(group: Group) {
  const links = new Map(group.assets.filter(a => a.selected && a.url).map(a => [a.path, a.url!]));
  return group.docs.map(d => ({ ...d, markdown: rewrite(d.markdown, links) }));
}
