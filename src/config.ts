import { validateTarget } from './storage/s3.ts';
import { bmDefaults, highlights, papers, type BmSettings } from './bm.ts';
import type { Credentials, Target } from './storage/types.ts';
import type { Preferences, Scheme } from './ui/types.ts';

export const SETTINGS = 'export-v2.json';
export interface DataStore {
  read(name: string): Promise<unknown>;
  write(name: string, value: object): Promise<void>;
}

// 非安全上下文（如局域网 Docker）没有 randomUUID，但仍提供 getRandomValues。
export function uid() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

export function newTarget(): Target {
  return { id: uid(), name: 'S3', provider: 'generic', endpoint: '', bucket: '', region: 'us-east-1',
    prefix: 'siyuan-assets', publicBase: '', pathStyle: true, visibility: 'unknown', secretName: '' };
}
export function newScheme(): Scheme {
  return { id: uid(), name: 'Markdown', targetId: '', format: 'md', attachments: 'images', prefix: '', suffix: '',
    title: false, numbering: false, frontMatter: false, refs: 'link', embeds: 'link', naming: '{date}/{id}', style: 'plain' };
}


export function cleanBase(value: string) {
  try {
    const url = new URL(value);
    if (/^https?:\/\//i.test(value) && !/[?#@\\\s]/.test(value) && !url.username && !url.password) {
      return url.href.replace(/\/+$/, '');
    }
  } catch { /* 不回显可能夹带授权信息的原地址。 */ }
  return '';
}

export function destination(t: Target, label: (zh: string, en: string) => string) {
  if (t.provider === 'piclist') return [t.name, t.endpoint, label('由图床决定访问权限', 'Access depends on the image host')].join(' · ');
  const visibility = t.visibility === 'private' ? label('私有，需授权', 'Private, authorization required') :
    t.visibility === 'public' ? label('已设为公开，未验证', 'Public setting, unverified') : label('访问权限未确认', 'Access unverified');
  return [t.name, t.endpoint, t.bucket, t.publicBase, visibility].filter(Boolean).join(' · ');
}
type Legacy = Record<string, unknown>;
const text = (v: unknown) => typeof v === 'string' ? v : '';
function legacy(v: unknown): Legacy {
  if (!v) return {};
  if (typeof v !== 'object' || Array.isArray(v) || 'code' in v) throw new Error('旧设置读取失败，未覆盖原配置。');
  return v as Legacy;
}

// 只接收排版参数；不能把损坏或留空的自建地址回退到公共服务。
export function bmSettings(input: Legacy): BmSettings {
  const bm = { ...bmDefaults };
  for (const [key, value] of Object.entries(bmDefaults)) {
    if (typeof input[key] === typeof value) Object.assign(bm, { [key]: input[key] });
  }
  bm.url = cleanBase(text(input.url));
  if (bm.url === bmDefaults.url) {
    if (!['html', 'wechat'].includes(bm.platform)) bm.platform = bmDefaults.platform;
    if (!Object.hasOwn(papers, bm.markdownStyle)) bm.markdownStyle = bmDefaults.markdownStyle;
    if (!Object.hasOwn(highlights, bm.codeTheme)) bm.codeTheme = bmDefaults.codeTheme;
    if (!['', 'dark'].includes(bm.mermaidTheme)) bm.mermaidTheme = bmDefaults.mermaidTheme;
    if (!['default', 'dark', 'hand-drawn'].includes(bm.infographicTheme)) bm.infographicTheme = bmDefaults.infographicTheme;
    if (!['antv', 'spectral'].includes(bm.infographicPalette)) bm.infographicPalette = bmDefaults.infographicPalette;
  }
  return bm;
}

export function validateBm(bm: BmSettings) {
  const base = cleanBase(bm.url);
  if (!base) throw new Error('排版地址无效，请检查设置（不含授权、查询或片段）。 / Check the typesetting URL.');
  if (base !== bmDefaults.url) return;
  if (bm.referenceTitle.length > 50 || bm.footnoteLabel.length > 50 || bm.customCss.length > 50_000) {
    throw new Error('脚注与引用标题各限 50 字符，CSS 限 50000 字符。 / Titles: 50 characters each. CSS: 50,000.');
  }
}
const oldFiles = ['s3-config.json', 'piclist-config.json', 'upload-method.json', 'bmmd-config.json'];
export async function loadSettings(store: DataStore): Promise<{ prefs: Preferences; legacy: boolean }> {
  const existing = await store.read(SETTINGS);
  const [s3, pic, method, bm] = await Promise.all(oldFiles.map(async key => legacy(await store.read(key))));
  const residue = Boolean(s3.accessKey || s3.secretKey || s3.sessionToken || pic.piclistApiKey ||
    [s3.endpoint, pic.piclistServerUrl, s3.customDomain, bm.url, bm.apiUrl].some(v => v && !cleanBase(text(v))));
  if (existing) {
    const data = existing as { version: number; prefs: Preferences };
    if (data.version !== 2 || !data.prefs?.schemes?.length || !Array.isArray(data.prefs.targets)) {
      throw new Error('设置版本不兼容，已停止迁移。');
    }
    // 已迁移的工作空间也可能是旧版字段；只更新内存，保存设置时才写回。
    data.prefs.bm = bmSettings(data.prefs.bm ?? {});
    return { prefs: data.prefs, legacy: residue };
  }
  const targets: Target[] = [];
  const schemes: Scheme[] = [];
  if (Object.keys(s3).length) {
    targets.push({ ...newTarget(), endpoint: cleanBase(text(s3.endpoint)), bucket: text(s3.bucket),
      region: text(s3.region) || 'us-east-1', publicBase: cleanBase(text(s3.customDomain)) });
    schemes.push({ ...newScheme(), prefix: text(s3.mdPrefix), suffix: text(s3.mdSuffix) });
  }
  if (Object.keys(pic).length) {
    const target = { ...newTarget(), name: 'PicList', provider: 'piclist', endpoint: cleanBase(text(pic.piclistServerUrl)),
      fileField: text(pic.piclistFileField) || 'image' };
    targets.push(target);
    schemes.push({ ...newScheme(), name: 'PicList', targetId: target.id, prefix: text(pic.piclistMdPrefix), suffix: text(pic.piclistMdSuffix) });
  }
  if (!targets.length) targets.push(newTarget());
  if (!schemes.length) schemes.push(newScheme());
  const i = method.uploadMethod === 'piclist' ? Math.max(0, targets.findIndex(t => t.provider === 'piclist')) : 0;
  const url = bm.url ?? bm.apiUrl ?? bmDefaults.url;
  const prefs = { targets, schemes, defaultTarget: targets[i].id, defaultScheme: schemes[i].id, notebooks: {}, bm: bmSettings({ ...bm, url }) };
  await store.write(SETTINGS, { version: 2, prefs });
  return { prefs, legacy: residue };
}

// 只在用户另行确认后调用，不回写旧缓存，避免误删升级后补填的普通字段。
export async function clearLegacy(store: DataStore) {
  for (const name of ['s3-config.json', 'piclist-config.json', 'bmmd-config.json']) {
    const v = { ...legacy(await store.read(name)) };
    if (!Object.keys(v).length) continue;
    for (const k of ['accessKey', 'secretKey', 'sessionToken', 'piclistApiKey']) delete v[k];
    for (const k of ['endpoint', 'piclistServerUrl', 'customDomain', 'url', 'apiUrl']) {
      if (v[k] && !cleanBase(text(v[k]))) v[k] = '';
    }
    await store.write(name, v);
  }
}

export function validate(t: Target) {
  if (t.provider !== 'piclist') return validateTarget(t);
  if (!cleanBase(t.endpoint) || !/^[\w.-]+$/.test(t.fileField || 'image')) throw new Error('请检查 PicList 地址和表单字段。');
}

export function validateSettings(p: Preferences) {
  if (!p.schemes.length || !p.schemes.some(s => s.id === p.defaultScheme)) throw new Error('请选择默认导出方案。');
  if (p.targets.length && !p.targets.some(t => t.id === p.defaultTarget)) throw new Error('请选择默认存储目标。');
  if (p.bm.url) validateBm(p.bm);
  for (const t of p.targets) {
    if (!t.name.trim()) throw new Error('请填写目标名称。');
    if (t.endpoint || t.bucket || t.publicBase) validate(t);
  }
  for (const s of p.schemes) {
    if (!s.name.trim() || !s.naming.trim() || /[{}]/.test(s.naming.replace(/\{(name|date|id)\}/g, ''))) throw new Error('请检查方案名称和命名变量。');
  }
}

export function binding(t: Target) {
  return JSON.stringify([t.id, t.provider, t.endpoint, t.region, t.bucket, t.pathStyle, t.secretName]);
}

export class Vault {
  session = new Map<string, Credentials>();
  secret: (name: string) => string;
  constructor(secret: (name: string) => string) { this.secret = secret; }

  get(t: Target, typed?: Credentials): Credentials {
    let c = typed ?? this.session.get(binding(t));
    if (!typed && t.secretName) {
      try {
        const value = this.secret(t.secretName);
        if (value) c = JSON.parse(value);
      } catch { if (!c) throw new Error('密钥库不可用或条目不是 JSON，请重新绑定或输入会话凭据。'); }
    }
    if (t.provider === 'piclist' && !t.secretName && !c) return { accessKeyId: '', secretAccessKey: '' };
    if (!c || !text(c.secretAccessKey) || (t.provider !== 'piclist' && !text(c.accessKeyId)) ||
      (c.sessionToken !== undefined && typeof c.sessionToken !== 'string')) throw new Error('请在设置中重新绑定凭据 / Bind credentials in settings.');
    return c;
  }
}
