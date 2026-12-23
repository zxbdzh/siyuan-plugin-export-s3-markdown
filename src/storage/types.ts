// 目标只包含可同步设置，访问凭据必须由启动上传的会话另行提供。
export interface Target {
  id: string;
  name: string;
  provider: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  publicBase: string;
  visibility: 'public' | 'private' | 'unknown';
  secretName: string;
  attachments?: 'images' | 'all' | 'none';
  fileField?: string;
  cacheControl?: string;
  contentType?: string;
  disposition?: 'inline' | 'attachment';
  storageClass?: string;
  encryption?: 'AES256' | 'aws:kms';
  metadata?: Record<string, string>;
}

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface Preset {
  id: string;
  name: string;
  endpoint: string;
  region: string;
  pathStyle: boolean;
  hint: string;
  options: (keyof Target)[];
}

export interface Checkpoint {
  uploadId: string;
  key: string;
  size: number;
  fingerprint: string;
  partSize: number;
  parts: { number: number; etag: string }[];
  completing?: boolean;
}

export interface UploadOptions {
  check?: () => void;
  signal: AbortSignal;
  fingerprint: string;
  progress: (bytes: number) => void;
  resume?: Checkpoint;
  checkpoint: (value: Checkpoint) => Promise<void>;
}

export interface Storage {
  upload(key: string, file: Blob, options: UploadOptions): Promise<{ etag?: string }>;
  // 不确定是否存在时禁止复用。
  exists(key: string, etag: string): Promise<boolean>;
  check(): Promise<string>;
  list(prefix: string, cursor?: string): Promise<{ items: { key: string; size: number }[]; cursor?: string }>;
  download(key: string): Promise<{ file: Blob; etag?: string; encryption?: string }>;
  share(key: string, seconds: number): Promise<string>;
  abandon(checkpoint: Checkpoint): Promise<void>;
  close(): void;
}
