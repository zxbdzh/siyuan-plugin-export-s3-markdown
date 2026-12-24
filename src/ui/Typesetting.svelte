<script lang="ts">
  import { bmDefaults, highlights, papers, type BmSettings } from '../bm.ts';
  import { bmSettings, cleanBase, uid } from '../config.ts';
  import BmPreview from './BmPreview.svelte';

  export let bm: BmSettings;
  export let en: boolean;
  const group = uid();
  let page = 0;
  $: t = (zh: string, english: string) => en ? english : zh;
  $: sections = [t('排版主题', 'Article'), t('代码主题', 'Code'), t('正文与链接', 'Text & links'), t('图表', 'Charts')];
  $: base = cleanBase(bm.url);
  $: custom = !!base && base !== bmDefaults.url;
  $: wechat = !custom && bm.platform === 'wechat';
  $: paper = Object.keys(papers).indexOf(bm.markdownStyle);
  $: code = Object.keys(highlights).indexOf(bm.codeTheme);
  $: names = [paper < 0 ? bm.markdownStyle : papers[bm.markdownStyle], code < 0 ? bm.codeTheme : highlights[bm.codeTheme]];

  function tile(index: number, syntax: boolean) {
    const columns = syntax ? 2 : 4, rows = syntax ? 7 : 4;
    return `${index % columns * 100 / (columns - 1)}% ${Math.floor(index / columns) * 100 / (rows - 1)}%`;
  }

  function changeService() {
    // 仅在地址编辑完、切回官方服务时替换不支持的值；不要随每次输入重写自建地址。
    if (cleanBase(bm.url) === bmDefaults.url) bm = bmSettings(bm);
  }
</script>

<p class="s3x-help">{t('缩略图来自 bm.md 官方样文。在线预览只用内置示例，导出笔记时仍需单独确认。',
  'Thumbnails use official bm.md output. Live preview uses a built-in example. Exporting a note still requires confirmation.')}</p>
<label class="s3x-field">{t('服务地址', 'Service URL')}
  <span>
    <input class="s3x-input" id="s3x-bm-url" type="url" spellcheck="false" placeholder={bmDefaults.url} bind:value={bm.url} on:change={changeService} />
    {#if bm.url && !base}<span class="s3x-err">{t('请输入不含密钥、查询参数和片段的 API 地址。', 'Enter an API URL without credentials, query or fragment.')}</span>{/if}
    {#if !bm.url}<span class="s3x-help">{t('留空会停用外部排版，不会自动改用官方服务。', 'An empty URL disables external formatting without falling back to the public service.')}</span>{/if}
  </span>
</label>
<label class="s3x-field">{t('发布平台', 'Platform')}
  <select class="s3x-select" id="s3x-bm-platform" bind:value={bm.platform}>
    <option value="html">{t('通用 HTML', 'General HTML')}</option>
    <option value="wechat">{t('微信公众号', 'WeChat Official Account')}</option>
    {#if custom}
      <option value="zhihu">{t('知乎', 'Zhihu')}</option><option value="juejin">{t('掘金', 'Juejin')}</option>
      {#if !['html', 'wechat', 'zhihu', 'juejin'].includes(bm.platform)}<option value={bm.platform}>{bm.platform}</option>{/if}
    {/if}
  </select>
</label>

<div class="workbench">
  <div class="editor">
    <div class="switcher" role="group" aria-label={t('排版选项', 'Formatting options')}>
      {#each sections as title, i}
        <button type="button" aria-pressed={page === i} on:click={() => page = i}>{title}</button>
      {/each}
    </div>
    {#if page < 2}
      {#if custom}
        <label class="custom">{t('自建主题 ID', 'Custom theme ID')}
          {#if page === 0}<input class="s3x-input" bind:value={bm.markdownStyle} />
          {:else}<input class="s3x-input" bind:value={bm.codeTheme} />{/if}
        </label>
      {/if}
      {#key page}
        <fieldset class="gallery" class:syntax={page === 1} aria-label={sections[page]}>
          {#each Object.entries(page === 0 ? papers : highlights) as [id, name], i}
            <label class="choice">
              <input type="radio" name={group} value={id} checked={(page === 0 ? bm.markdownStyle : bm.codeTheme) === id}
                on:change={() => { if (page === 0) bm.markdownStyle = id; else bm.codeTheme = id; }} />
              <span class="tile" class:snippet={page === 1} aria-hidden="true" style:background-position={tile(i, page === 1)}></span>
              <span>{name}</span>
            </label>
          {/each}
        </fieldset>
      {/key}
    {:else if page === 2}
      <div class="options">
        <label><input type="checkbox" bind:checked={bm.breaks} />{t('回车即换行', 'Break on Enter')}
          <span class="s3x-help">{t('保留段落内的单次换行，不影响代码块。', 'Keep single line breaks within paragraphs, not code blocks.')}</span>
        </label>
        <label><input type="checkbox" bind:checked={bm.enableLint} />{t('排版前校正', 'Lint before rendering')}
          <span class="s3x-help">{t('先将副本发到同一服务修正缩进、空行等，再排版。原笔记不变。', 'Send a copy to the same service to fix indentation and spacing first. Your note is unchanged.')}</span>
        </label>
        <label><input type="checkbox" disabled={wechat} checked={wechat || bm.enableFootnoteLinks} on:change={e => bm.enableFootnoteLinks = e.currentTarget.checked} />{t('链接转脚注', 'Footnote links')}
          <span class="s3x-help">{wechat ? t('公众号模式自动将普通外链列在文末。', 'WeChat lists regular external links at the end automatically.') : t('给外部链接编号，并在文末列出地址。', 'Number external links and list their URLs at the end.')}</span>
        </label>
        <label><input type="checkbox" bind:checked={bm.openLinksInNewWindow} />{t('在新窗口打开外部链接', 'Open external links in a new tab')}</label>
        <label class="row">{t('脚注标题', 'Footnotes')}<input class="s3x-input" bind:value={bm.footnoteLabel} maxlength={custom ? undefined : 50} placeholder={t('原文脚注', 'Markdown footnotes')} /></label>
        <label class="row">{t('引用标题', 'References')}<input class="s3x-input" bind:value={bm.referenceTitle} maxlength={custom ? undefined : 50} placeholder={t('文末外链', 'Link references')} /></label>
      </div>
    {:else}
      <div class="options">
        <label class="row">Mermaid
          <select class="s3x-select" bind:value={bm.mermaidTheme}>
            <option value="">{t('浅色（默认）', 'Light (default)')}</option><option value="dark">{t('深色', 'Dark')}</option>
          </select>
        </label>
        <p class="s3x-help">{t('用于 mermaid 代码块中的流程图、时序图等。', 'For flowcharts, sequences and other mermaid code blocks.')}</p>
        <label class="row">{t('信息图主题', 'Infographic')}
          <select class="s3x-select" bind:value={bm.infographicTheme}>
            <option value="default">{t('默认', 'Default')}</option><option value="dark">{t('暗色', 'Dark')}</option><option value="hand-drawn">{t('手绘', 'Hand-drawn')}</option>
          </select>
        </label>
        <label class="row">{t('信息图配色', 'Palette')}
          <select class="s3x-select" bind:value={bm.infographicPalette}>
            <option value="antv">AntV</option><option value="spectral">Spectral</option>
          </select>
        </label>
        <p class="s3x-help">{t('用于 infographic 代码块。粘贴到其他平台后，请检查图表是否保留。', 'For infographic code blocks. Check that the destination keeps the charts after pasting.')}</p>
      </div>
    {/if}
  </div>
  <BmPreview {bm} {en} themes={names.join(' · ')}>
    {#if paper >= 0 && code >= 0}
      <div class="stills" aria-hidden="true">
        <div class="tile" style:background-position={tile(paper, false)}></div>
        <div class="tile snippet" style:background-position={tile(code, true)}></div>
      </div>
    {:else}
      <p class="s3x-help">{t('自建主题没有内置截图。开启在线预览查看排版。', 'This custom theme has no thumbnail. Enable live preview to see it.')}</p>
    {/if}
  </BmPreview>
</div>
<details class="s3x-adv">
  <summary>{t('自定义 CSS', 'Custom CSS')}{bm.customCss ? t(' · 已填写', ' · In use') : ''}</summary>
  <p class="s3x-help">{t('排版服务会在主题之后应用这些规则。选择器以 #bm-md 开头。', 'Applied by the service after the theme. Start selectors with #bm-md.')}</p>
  <textarea class="s3x-textarea" spellcheck="false" aria-label="CSS" bind:value={bm.customCss} maxlength={custom ? undefined : 50000} placeholder={'#bm-md p { line-height: 1.8; }'}></textarea>
</details>

<style>
  .workbench {
    --line: var(--b3-theme-border, #e4e4e0);
    --primary: var(--b3-theme-primary, #2563eb);
    --radius: var(--b3-border-radius-s, 6px);
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 20px;
    margin: 12px 0 16px;
  }
  .switcher { display: flex; align-items: center; min-height: 36px; margin-bottom: 12px; border-bottom: 1px solid var(--line); gap: 16px; }
  .switcher button {
    border: 0; padding: 0 2px; margin-bottom: -1px; height: 36px; font: inherit;
    color: var(--b3-theme-on-surface-light, #5c5c56); background: none; cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .switcher button:hover { color: inherit; }
  .switcher button[aria-pressed=true] { color: inherit; border-color: var(--primary); font-weight: 600; }
  .switcher button:focus-visible, .choice:has(input:focus-visible) { outline: 2px solid var(--primary); outline-offset: 2px; }
  .gallery {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px;
    min-width: 0; margin: 0; padding: 0; border: 0;
  }
  .gallery.syntax { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .choice {
    display: flex; flex-direction: column; text-align: center; cursor: pointer;
    border: 1px solid var(--line); border-radius: var(--radius); position: relative;
    font-size: 12px; line-height: 16px;
  }
  .choice > span:last-child { margin: auto 0; padding: 4px 1px; }
  .choice:hover { border-color: currentColor; }
  .choice:has(input:checked) { box-shadow: 0 0 0 1px var(--primary); border-color: var(--primary); }
  .choice:has(input:checked) > span:last-child { font-weight: 600; }
  .choice input { position: absolute; opacity: 0; width: 1px; height: 1px; margin: 0; top: 50%; left: 50%; }
  .choice input:checked + span::after {
    content: ''; position: absolute; top: -1px; right: -1px; width: 8px; height: 8px;
    background: var(--primary); border: 2px solid var(--b3-theme-background, white); border-radius: 50%;
  }
  .tile { display: block; aspect-ratio: 320/232; background: url('./bm-article.webp') no-repeat; background-size: 400% 400%; }
  .tile.snippet { aspect-ratio: 210/44; background-image: url('./bm-code.webp'); background-size: 200% 700%; }
  .choice .tile { border-radius: var(--radius) var(--radius) 0 0; }
  .stills { border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  .stills .snippet { border-top: 1px solid var(--line); }
  .custom, .options label { display: grid; align-items: center; gap: 0 8px; grid-template-columns: auto 1fr; margin-bottom: 12px; cursor: pointer; }
  .options input[type=checkbox] { margin: 0; width: 16px; height: 16px; accent-color: var(--primary); }
  .options label .s3x-help { grid-column: 2; }
  .options .row { grid-template-columns: 96px minmax(0, 1fr); margin-bottom: 8px; }
  .options p { margin-bottom: 16px; }
  summary { padding: 4px 0; }
  textarea { margin-top: 8px; font-family: ui-monospace, monospace; }
  @container (max-width: 685px) {
    .gallery:not(.syntax) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .gallery { max-height: 388px; overflow: auto; padding: 4px; margin: -4px; }
    .switcher { justify-content: space-between; gap: 4px; }
  }
  @container (max-width: 575px) {
    .workbench { grid-template-columns: minmax(0, 1fr); gap: 12px; }
    .gallery { max-height: 270px; }
    .switcher button, .options label, summary, .s3x-select, .s3x-input { min-height: 44px; }
    .options label { margin-bottom: 8px; }
    .choice { font-size: 13px; }
  }
</style>
