import type { Credentials, Preset, Target } from '../storage/types.ts';

export interface Scheme {
  id: string;
  name: string;
  targetId: string;
  format: 'md' | 'html' | 'zip';
  attachments: 'images' | 'all' | 'none';
  prefix: string;
  suffix: string;
  title: boolean;
  numbering: boolean;
  frontMatter: boolean;
  refs: 'link' | 'text';
  embeds: 'link' | 'text';
  naming: string;
  style: 'plain' | 'article';
}

export interface Preferences {
  targets: Target[];
  schemes: Scheme[];
  defaultTarget: string;
  defaultScheme: string;
  notebooks: Record<string, string>;
  bm: {
    url: string; platform: string; enableLint: boolean; enableFootnoteLinks: boolean;
    footnoteLabel: string; openLinksInNewWindow: boolean; referenceTitle: string;
    markdownStyle: string; codeTheme: string; customCss: string;
  };
}

export interface Resource {
  id: string;
  name: string;
  key: string;
  size: number;
  source: string;
  targetId: string;
  targetName: string;
  date: number;
  claimed: boolean;
}

export interface Transfer extends Resource {
  state: 'uploading' | 'paused' | 'failed' | 'unknown' | 'waiting' | 'done';
  bytes: number;
  message?: string;
  needsFile?: boolean;
  resumable?: boolean;
}

export interface SettingsActions {
  presets: Preset[];
  notebooks: { id: string; name: string }[];
  legacy: boolean;
  newTarget(): Target;
  newScheme(): Scheme;
  preview(target: Target): string;
  // 临时凭据按目标 id 提供，仅传本次填写的条目。PicList 的 API key 用 secretAccessKey。
  save(prefs: Preferences, session: Record<string, Credentials>): Promise<void>;
  check(target: Target, session?: Credentials): Promise<string>;
  clearLegacy(): Promise<void>;
}

export interface ManagerActions {
  settings(): void;
  upload(files: File[], targetId: string): Promise<void>;
  exportCurrent(scope: 'current' | 'branch' | 'notebook'): Promise<void>;
  copy(id: string, seconds?: number): Promise<void>;
  download(id: string): Promise<void>;
  forget(id: string): Promise<void>;
  list(targetId: string, prefix: string, cursor?: string): Promise<{ items: { key: string; size: number }[]; cursor?: string }>;
  claim(targetId: string, keys: string[]): Promise<void>;
  pause(id: string): void;
  resume(id: string, file?: File): Promise<void>;
  verify(id: string): Promise<void>;
  abandon(id: string): Promise<void>;
}
