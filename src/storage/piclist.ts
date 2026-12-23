import type { Target } from './types.ts';
import { cleanBase, validate } from '../config.ts';

export async function picList(target: Target, file: Blob, name: string, apiKey: string, signal: AbortSignal) {
  validate(target);
  if (!file.type.startsWith('image/')) throw new Error('PicList 仅支持图片。');
  const url = new URL(cleanBase(target.endpoint) + '/upload');
  if (apiKey) url.searchParams.set('key', apiKey);
  const form = new FormData();
  form.append(target.fileField || 'image', file, name);
  const unknown = new Error('PicList 上传结果未知，请先核对图床。');
  unknown.name = 'UncertainUpload';
  const response = await fetch(url, { method: 'POST', body: form, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal })
    .catch(() => { throw unknown; });
  if (response.status === 408 || response.status === 499 || response.status >= 500) throw unknown;
  if (!response.ok) throw new Error('PicList 拒绝上传，请检查地址、授权及表单字段。');
  const data = await response.json().catch(() => { throw unknown; });
  if (data?.success === false) throw new Error('PicList 上传失败。');
  const result = data?.result?.[0];
  if (data?.success !== true || typeof result !== 'string' || !cleanBase(result)) throw unknown;
  return new URL(result).href.replace(/[()]/g, c => c === '(' ? '%28' : '%29');
}
