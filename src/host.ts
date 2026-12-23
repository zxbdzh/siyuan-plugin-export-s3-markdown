import type { Journal } from './storage/transfers.ts';
import { localPath, type DocumentCopy } from './export/markdown.ts';

async function post(api: string, body: object) {
  const r = await fetch('/api/' + api, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error',
  });
  if (!r.ok) throw new Error('思源请求失败 / SiYuan request failed: ' + api + ' (' + r.status + ')');
  // JSON 解析错误可能包含配置或笔记原文，只标明发生错误的接口。
  return r.json().catch(() => { throw new Error('思源响应格式异常 / Invalid SiYuan response: ' + api); });
}

export async function kernel<T>(api: string, body: object): Promise<T> {
  const result = await post(api, body);
  if (result?.code !== 0 || result.data == null) throw new Error('思源未返回可用内容，请检查权限和版本 / Check access and version: ' + api);
  return result.data;
}

// loadData 在请求失败时可能返回旧缓存或空字符串。只有确认不存在才允许首次迁移。
export function journal(name: string, save: (key: string, value: object) => Promise<unknown>): Journal {
  const base = '/data/storage/petal/' + name + '/';
  return {
    async read(key) {
      const value = await post('file/getFile', { path: base + key });
      if (value?.code === 404) return undefined;
      if (!value || typeof value !== 'object' || 'code' in value) throw new Error('读取插件设置或索引失败，未覆盖已有数据。');
      return value;
    },
    async write(key, value) {
      const result = await save(key, value) as { code?: number } | undefined;
      if (result?.code) throw new Error('无法保存插件数据 / Cannot save plugin data.');
    },
    async list() {
      const entries = await kernel<{ name: string; isDir: boolean }[]>('file/readDir', { path: base });
      return entries.filter(e => !e.isDir).map(e => e.name);
    },
  };
}

export interface Notebook { id: string; name: string; closed: boolean; encrypted?: boolean; unlocked?: boolean }
export async function notebooks() {
  return (await kernel<{ notebooks: Notebook[] }>('notebook/lsNotebooks', {})).notebooks || [];
}
interface Info { box: string; rootID: string; rootTitle: string; path: string; publishAccessRequired?: boolean }
export interface Selection {
  ids: string[];
  mode: 'current' | 'blocks' | 'branch' | 'notebook' | 'selection' | 'attachment';
  text?: string;
  notebookId?: string;
}
export interface Source extends Omit<DocumentCopy, 'markdown'> { path: string; blockIds?: string[]; text?: string }
const info = (id: string, notebook?: string) => kernel<Info>('block/getBlockInfo', { id, notebook });
function allowed(books: Notebook[], box: string, batch: boolean) {
  const book = books.find(b => b.id === box);
  return book && !book.closed && (!book.encrypted || (book.unlocked && !batch)) ? book : undefined;
}
const denied = '无法确认访问权限。请单独打开已解锁的文档。 / Open an unlocked document individually.';

export async function enumerate(input: Selection) {
  const books = await notebooks();
  const docs = new Map<string, Source>();
  const batch = input.mode === 'branch' || input.mode === 'notebook' || (input.mode !== 'blocks' && input.ids.length > 1);
  let skipped = 0;
  async function children(box: string, path: string, parents: Source['parents']) {
    const data = await kernel<{ files: { id: string; name: string; path: string; subFileCount: number }[] }>(
      'filetree/listDocsByPath', { notebook: box, path, maxListCount: 0 });
    for (const f of data.files || []) {
      if (!f.id || docs.has(f.id)) continue;
      // 树列表只负责枚举，不能用可见的标题代替文档访问权限。
      const meta = await info(f.id, box).catch(() => undefined);
      if (!meta || meta.box !== box || meta.rootID !== f.id || meta.path !== f.path || meta.publishAccessRequired) {
        skipped++;
        continue;
      }
      const title = f.name.replace(/\.sy$/, '');
      docs.set(f.id, { id: f.id, title, box, path: f.path, parents });
      if (f.subFileCount > 0) await children(box, f.path, [...parents, { id: f.id, title }]);
    }
  }
  if (input.mode === 'notebook') {
    const box = input.notebookId || (await info(input.ids[0])).box;
    if (!allowed(books, box, true)) throw new Error(denied);
    await children(box, '/', []);
  } else {
    for (const id of input.ids) {
      let meta: Info;
      try { meta = await info(id, input.notebookId); } catch (e) { if (!batch) throw e; skipped++; continue; }
      const book = allowed(books, meta.box, batch);
      if (!book || !meta.rootID || meta.publishAccessRequired) { skipped++; continue; }
      const { rootID, box, path } = meta;
      if (!docs.has(rootID)) docs.set(rootID, { id: rootID, box, path, parents: [], title: meta.rootTitle || rootID, encrypted: book.encrypted });
      const source = docs.get(rootID)!;
      if (input.mode === 'blocks') (source.blockIds ??= []).push(id);
      if (input.mode === 'selection' || input.mode === 'attachment') {
        if (!input.text?.trim()) throw new Error('选区已失效 / Selection expired.');
        source.text = input.text;
      }
      if (input.mode === 'branch') await children(box, path, [{ id: rootID, title: source.title }]);
    }
  }
  if (!docs.size) throw new Error(skipped ? denied : '没有可导出的文档 / No documents to export.');
  return { docs: [...docs.values()], skipped };
}

export async function checkAccess(sources: Source[]) {
  const books = await notebooks();
  for (const d of sources) {
    const book = allowed(books, d.box, sources.length > 1);
    if (!book || !!book.encrypted !== !!d.encrypted) throw new Error(denied);
    const meta = await info(d.id, d.box);
    if (meta.box !== d.box || meta.rootID !== d.id || meta.publishAccessRequired || meta.path !== d.path) throw new Error(denied);
  }
}

export async function readCopies(sources: Source[]) {
  await checkAccess(sources);
  const docs: DocumentCopy[] = [];
  for (const d of sources) {
    const parts: string[] = [];
    if (d.text !== undefined) parts.push(d.text);
    else for (const id of d.blockIds || [d.id]) {
      if (d.blockIds && (await info(id, d.box)).rootID !== d.id) throw new Error(denied);
      // 原生整篇 Markdown 导出可能展开 SQL 嵌入，不用它替代范围明确的块读取。
      const block = await kernel<{ id: string; kramdown: string }>('block/getBlockKramdown', { id, notebook: d.box, mode: 'md' });
      if (block.id !== id || !block.kramdown) throw new Error('未取得选定内容 / Selected content not available.');
      parts.push(block.kramdown);
    }
    docs.push({ ...d, markdown: parts.join('\n\n') });
  }
  return docs;
}

export async function readAsset(path: string) {
  if (!localPath(path)) throw new Error('附件路径无效 / Invalid asset path.');
  const r = await fetch('/' + path.split('/').map(encodeURIComponent).join('/'), { redirect: 'error' });
  if (!r.ok || (r.headers.get('Content-Type')?.startsWith('text/html') && !/\.html?$/i.test(path))) throw new Error('请检查附件权限 / Check file access.');
  return r.blob();
}
