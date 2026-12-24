<script context="module" lang="ts">
  // 只在插件内存保留最近的样文，不把地址、CSS 或 HTML 写入工作空间。
  const samples = new Map<string, string>();
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { bmSettings, cleanBase } from '../config.ts';
  import type { BmSettings } from '../bm.ts';
  import { renderSample } from '../export/preview.ts';
  import { safeHtml } from '../export/deliver.ts';
  import shore from './shore.svg?inline';

  export let bm: BmSettings;
  export let en: boolean;
  export let themes: string;

  // 即使服务返回带 url() 的内联 CSS，也不能从预览加载外部资源或操作思源页面。
  const head = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>body{margin:0}a{pointer-events:none}</style>`;
  let enabledFor = '';
  let state: 'off' | 'loading' | 'ready' | 'cached' | 'error' = 'off';
  let sample = '';
  let viewer: HTMLDialogElement;
  let expanded = false;
  let cancel = () => {};

  $: t = (zh: string, english: string) => en ? english : zh;
  $: base = cleanBase(bm.url);
  // 仅授权当前窗口中明确选定的地址。编辑时先撤销，不能把上个服务的许可交给新地址。
  $: if (enabledFor !== bm.url) enabledFor = '';
  $: key = JSON.stringify([en, bmSettings(bm)]);
  $: update(key, enabledFor);
  onDestroy(() => cancel());

  function update(id: string, approved: string) {
    cancel();
    sample = samples.get(id) ?? '';
    if (sample) { state = 'cached'; return; }
    if (!approved || approved !== bm.url) { state = 'off'; return; }
    state = 'loading';
    const options = bmSettings(bm);
    const controller = new AbortController();
    let timeout: number;
    const timer = window.setTimeout(async () => {
      timeout = window.setTimeout(() => {
        state = 'error';
        controller.abort();
      }, 15_000);
      try {
        const raw = await renderSample(options, en, controller.signal);
        if (controller.signal.aborted) return;
        sample = head + safeHtml(raw, options, shore);
        state = 'ready';
        if (id.length + sample.length < 250_000) {
          if (samples.size >= 24) samples.delete(samples.keys().next().value!);
          samples.set(id, sample);
        }
      } catch {
        if (!controller.signal.aborted) state = 'error';
      } finally { clearTimeout(timeout); }
    }, 350);
    cancel = () => { clearTimeout(timer); clearTimeout(timeout); controller.abort(); };
  }
</script>

<div class="preview" data-state={state}>
  <div class="caption">
    <span role="status">{state === 'loading' ? t('正在排版…', 'Rendering…') : state === 'cached' ? t('样文缓存', 'Cached sample') :
      state === 'ready' ? t('在线样文', 'Live sample') : state === 'error' ? t('排版失败', 'Preview failed') : t('主题截图', 'Theme samples')}</span>
    {#if sample}
      <button class="s3x-ghost" type="button" on:click={() => { viewer.showModal(); expanded = true; }}>{t('放大', 'Expand')}</button>
    {:else if state === 'error'}
      <button class="s3x-ghost" type="button" on:click={() => update(key, enabledFor)}>{t('重试', 'Retry')}</button>
    {/if}
    <span class="s3x-muted">{themes}</span>
  </div>
  {#if sample}
    <iframe title={t('排版样文', 'Formatted sample')} sandbox="" referrerpolicy="no-referrer" srcdoc={sample}></iframe>
  {:else}
    {#if state === 'error'}
      <p class="s3x-err" role="alert">{t('这组设置没有缓存。请检查网络、服务地址和参数后重试。', 'No cached sample. Check the connection, URL and options, then retry.')}</p>
    {/if}
    <slot />
  {/if}
  <div class="consent">
    <button class="s3x-ghost" id="s3x-bm-online" type="button" aria-pressed={!!enabledFor} disabled={!base}
      on:click={() => enabledFor = enabledFor ? '' : bm.url}>
      {enabledFor ? t('关闭在线预览', 'Stop live preview') : t('开启在线预览', 'Enable live preview')}
    </button>
    {#if base}
      <p class="s3x-help">{t('本次开启后，更改设置时只发送内置样文和排版参数（含 CSS）到 ', 'For this window, send only the built-in sample and styles (including CSS) to ')}<bdi>{base}</bdi>{t('，不读取笔记。', ' as you edit. No notes are read.')}</p>
    {/if}
  </div>
  <dialog bind:this={viewer} aria-label={t('放大样文', 'Expanded sample')} on:cancel|stopPropagation on:close={() => expanded = false}>
    <div class="s3x-actions s3x-heading">
      <strong>{themes}</strong>
      <button class="s3x-ghost" type="button" on:click={() => viewer.close()}>{t('关闭', 'Close')}</button>
    </div>
    {#if sample && expanded}
      <iframe title={t('完整排版样文', 'Full formatted sample')} sandbox="" referrerpolicy="no-referrer" srcdoc={sample}></iframe>
    {/if}
  </dialog>
</div>

<style>
  .preview { min-width: 0; }
  .caption { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; min-height: 36px; gap: 4px; margin-bottom: 8px; font-weight: 600; }
  .caption .s3x-muted { flex-basis: 100%; font-size: 12px; font-weight: 400; }
  .consent { margin-top: 12px; }
  .s3x-err { margin-bottom: 8px; }
  iframe { display: block; width: 100%; height: clamp(220px, 36vh, 308px); border: 1px solid var(--line); border-radius: var(--radius); background: white; }
  dialog { color: inherit; background: var(--b3-theme-background, #fff); width: min(820px, 94vw); height: 90vh; max-width: 96vw; max-height: 94vh; border: 0; border-radius: var(--radius); padding: 0; }
  dialog[open] { display: flex; flex-direction: column; }
  dialog::backdrop { background: #16171a66; }
  dialog .s3x-actions { padding: 8px 16px; flex-wrap: nowrap; }
  dialog iframe { flex: 1; min-height: 0; border: 0; border-radius: 0; }
  @container (max-width: 575px) {
    button { min-height: 44px; }
    .caption { min-height: 44px; }
  }
</style>
