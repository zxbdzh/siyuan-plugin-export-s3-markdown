<script lang="ts">
  import type { Preferences } from './types.ts';
  import { readAsset, checkAccess, type Source } from '../host.ts';
  import { message, objectKey, type Transfers } from '../storage/transfers.ts';
  import { prepare, uploadGroup, fetchImage, setKeys, remoteUrl, type Group } from '../export/plan.ts';
  import type { DocumentCopy } from '../export/markdown.ts';
  import { download, copy, product, conversions, type Format, type Confirm } from '../export/deliver.ts';
  import { kernel } from '../host.ts';
  import { destination as describe, validateBm } from '../config.ts';

  export let prefs: Preferences;
  export let sources: Source[];
  export let docs: DocumentCopy[];
  export let groups: Group[];
  export let transfers: Transfers;
  export let confirm: Confirm;
  export let check: () => void;
  export let finish: (note: string) => void;
  export let en: boolean;
  export let native: boolean;
  export let desktop: boolean;
  export let initial: Format;
  const t = (zh: string, english: string) => en ? english : zh;
  let scheme = prefs.schemes.find(s => s.id === prefs.defaultScheme)!;
  let format = initial;
  let busy = false, error = '', progress = '', cloud = false, directory = '';
  let attempted = false;
  // 同一清单重试复用已生成的字节和任务路径，不能把结果未知的 ZIP 变成一次新上传。
  const products = new Map<Group, { selection: string; out: { file: Blob; name: string }; key: string; sent: boolean }>();
  $: managed = ['md', 'html', 'zip', 'bm', 'assets'].includes(format);
  $: pack = format === 'zip';
  $: canCopy = ['md', 'html', 'bm'].includes(format);
  const size = (file: Blob) => file.size.toLocaleString() + ' B';
  const warning = t('上传不保证读者可访问。私有地址需要授权。S3 单文件满 16 MiB 才用分片；未完成分片可能计费。',
    'Reader access is unverified. Private URLs require authorization. S3 multipart starts at 16 MiB; unfinished parts may incur costs.');
  const destination = (g: Group) => g.target ? describe(g.target, t) : '—';
  function eligible(group: Group, index: number) {
    const a = group.assets[index];
    return !!group.target && (!a.remote || !!remoteUrl(a.path)) && (group.target.provider !== 'piclist' || (a.image && !a.remote));
  }
  async function changeScheme(id: string) {
    busy = true;
    try {
      const next = prefs.schemes.find(s => s.id === id)!;
      groups = await prepare(docs, next, prefs, readAsset);
      scheme = next;
      format = docs.length > 1 ? 'zip' : next.format;
      cloud = false;
      products.clear();
    } catch (e) { error = message(e); } finally { busy = false; }
  }
  function changeTarget(g: Group, id: string) {
    products.delete(g);
    g.target = prefs.targets.find(t => t.id === id);
    g.conflict = false;
    setKeys(g, scheme);
    groups = groups;
  }
  function all(g: Group, selected: boolean) {
    g.assets.forEach((a, i) => { if (!a.remote && !a.url) a.selected = selected && eligible(g, i); });
    groups = groups;
  }
  async function approve(title: string, detail: string) {
    await confirm(title, detail);
    check();
    await checkAccess(sources);
    check();
  }
  async function reread(a: Group['assets'][number]) {
    busy = true;
    try {
      check();
      a.file = await readAsset(a.path);
      a.error = undefined;
    } catch (e) { a.error = message(e); } finally { groups = groups; busy = false; }
  }
  async function send(g: Group) {
    const remote = g.assets.filter(a => a.remote && a.selected && !a.file);
    if (remote.length) {
      await approve(t('从这些站点读取图片？', 'Fetch these images?'), remote.map(a => remoteUrl(a.path)?.href).join('\n'));
      for (const a of remote) {
        check();
        try {
          await fetchImage(a);
          a.key = objectKey(g.target!, a.name, scheme.naming);
          a.error = undefined;
        } catch { a.error = t('转存读取失败，请取消勾选以保留原链。', 'Fetch failed. Deselect to keep the URL.'); throw new Error(a.error); }
      }
    }
    const items = g.assets.filter(a => a.selected && !a.url);
    if (!items.length) return;
    if (!g.target || items.some(a => !a.file)) throw new Error(t('请检查目标和缺失的附件。', 'Check destination and missing files.'));
    await approve(t('只发送以下附件？', 'Send only these attachments?'), [destination(g), warning,
      t('按同内容复用，不能复用时写入：', 'Reuse matching content or write to:'),
      ...items.map(a => a.name + ' · ' + size(a.file!) + ' → ' + a.key)].join('\n'));
    attempted = true;
    await uploadGroup(g, transfers, check, name => approve(t('已核对图床，仍要重传？', 'Checked the image host? Upload again?'),
      name + '\n' + t('PicList 上次未返回结果。请先核对图床；确认会再次发送这张图片，可能产生副本。',
        'PicList did not confirm the last upload. Check the host first. Confirming may create a duplicate.')));
  }
  async function run(clipboard: boolean) {
    if (busy) return;
    error = ''; busy = true;
    try {
      check();
      await checkAccess(sources);
      check();
      // 先检查排版配置，避免不可交付的任务提前上传附件。
      if (format === 'bm') validateBm(prefs.bm);
      const names = docs.map(d => d.title).join('\n');
      if (!managed) {
        if (!native || docs.length !== 1) throw new Error(t('只支持单篇完整文档。', 'One complete document only.'));
        if (format === 'docx' && (!desktop || !/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(directory.trim()))) {
          throw new Error(t('请输入本机绝对目录。', 'Enter an absolute local folder.'));
        }
        const scope = format === 'docx'
          ? t('Word 不合并子文档。保存目录为 ', 'Word excludes subdocuments. Save to ') + directory.trim()
          : t('思源 3.2.1 会打包子文档，3.9.0 按思源导出设置决定。请在分享前检查 ZIP。',
            'SiYuan 3.2.1 includes subdocuments. In 3.9.0 this depends on your export settings. Check the ZIP before sharing.');
        await approve(t('交给思源原样导出？', 'Export via SiYuan?'), [names, scope,
          t('仅保存到本地，不改写附件。引用和嵌入可能展开。转换需要 Pandoc。',
            'Local only. Attachment links stay unchanged. References and embeds may expand. Requires Pandoc.')].join('\n'));
        if (format === 'docx') {
          const r = await kernel<{ path: string }>('export/exportDocx', { id: docs[0].id, savePath: directory.trim(), merge: false, removeAssets: true });
          if (!r.path) throw new Error('Word: ' + t('请检查 Pandoc 和目录权限。', 'Check Pandoc and folder permissions.'));
          finish(t('Word 已保存到所选目录。', 'Word document saved.')); return;
        }
      }
      if (managed && groups.some(g => g.conflict)) throw new Error(t('请为冲突的目标明确选择去向。', 'Choose a destination for each conflict.'));
      if (managed && cloud && groups.some(g => !g.target || g.target.provider === 'piclist')) {
        throw new Error(t('成品上传需选择 S3 目标。', 'Choose S3 for finished files.'));
      }
      if (format === 'assets' && !groups.some(g => g.assets.some(a => a.selected))) throw new Error(t('请先选择附件。', 'Select files first.'));
      if (managed && format !== 'assets') {
        const omitted = groups.flatMap(g => g.assets.filter(a => !a.remote && !a.selected && (!pack || !a.pack || (cloud && !a.cloudPack))));
        if (omitted.length) await approve(t('保留未交付的本地链接？', 'Keep unresolved local links?'),
          t('读者可能打不开这些附件。可取消并选用 ZIP。', 'Readers may not be able to open these files. Cancel to use ZIP.') + '\n' + omitted.map(a => a.path).join('\n'));
      }
      if (pack && groups.some(g => g.assets.some(a => (a.pack || (cloud && a.cloudPack)) && !a.file))) {
        throw new Error(t('有随包附件无法读取，请重开清单或取消勾选。', 'A bundled file is missing. Reopen or uncheck it.'));
      }
      if (managed) for (const g of groups) {
        progress = g.target?.name || '';
        await send(g);
      }
      check();
      if (format === 'bm') await approve(t('发送正文到排版服务？', 'Send body to typesetter?'), prefs.bm.url + ' · ' + [prefs.bm.platform, prefs.bm.markdownStyle, prefs.bm.codeTheme].join(' · ') + '\n' + names + '\n' +
        t('包含所选正文、链接、方案前后缀及排版配置，不投稿。', 'Includes text, links, prefix, suffix and style settings. Does not publish.'));
      if (format !== 'assets') {
        const local = await product(groups, format, scheme, prefs.bm, check);
        check();
        if (cloud && managed) for (const g of groups) {
          if (!g.target || g.target.provider === 'piclist') throw new Error(t('成品上传需选择 S3 目标。', 'Choose S3 for finished files.'));
          const selection = JSON.stringify([format, g.assets.map(a => [a.selected && a.url, pack && a.cloudPack])]);
          let item = products.get(g);
          if (!item || item.selection !== selection) {
            const out = pack ? await product([g], format, scheme, prefs.bm, check, true) : local;
            item = { selection, out, key: objectKey(g.target, out.name, scheme.naming), sent: false };
            products.set(g, item);
          }
          if (item.sent) continue;
          check();
          const manifest = g.docs.map(d => [...d.parents, d].map(node => node.title).join(' / ') + ' · ' + d.id);
          if (pack) manifest.push(...g.assets.filter(a => a.cloudPack && !a.remote).map(a => a.path + ' · ' + size(a.file!)));
          await approve(t('另外上传成品及以下内容？', 'Also upload this file and its contents?'),
            [destination(g), item.key, size(item.out.file), warning, ...manifest].join('\n'));
          attempted = true;
          await transfers.send(g.target, { ...item.out, key: item.key, source: g.docs.map(d => d.id).join(', '), check });
          item.sent = true;
        }
        check();
        if (clipboard) {
          const body = await local.file.text();
          check();
          await copy(body, format !== 'md');
        } else download(local.name, local.file);
      }
      finish(format === 'assets' ? t('所选附件已处理，未发送正文。', 'Selected files processed. No document sent.') :
        clipboard ? t('已复制副本。', 'Copy ready.') : t('已发起下载。', 'Download requested.'));
    } catch (e) { error = message(e); } finally { groups = groups; progress = ''; busy = false; }
  }
</script>

<div class="s3x">
  <fieldset disabled={busy} class="s3x-form">
    <section class="s3x-section">
      <h2 class="s3x-h">{docs[0].title}{docs.length > 1 ? ' · ' + docs.length + t(' 篇', ' docs') : ''}</h2>
      <div class="s3x-field">
        <label for="s3x-scheme">{t('导出方案', 'Scheme')}</label>
        <select class="s3x-select" id="s3x-scheme" value={scheme.id} disabled={attempted} on:change={e => changeScheme(e.currentTarget.value)}>
          {#each prefs.schemes as s}<option value={s.id}>{s.name}</option>{/each}
        </select>
      </div>
      <div class="s3x-field">
        <label for="s3x-format">{t('输出', 'Output')}</label>
        <select class="s3x-select" id="s3x-format" bind:value={format} on:change={() => cloud = false}>
          {#if docs.length === 1}
            <option value="md">Markdown</option><option value="html">HTML</option>
            <option value="bm">bm.md · {prefs.bm.platform}</option>
          {/if}
          <option value="zip">ZIP · Markdown</option>
          <option value="assets">{t('仅上传附件', 'Upload attachments only')}</option>
          {#if native}
            <optgroup label={t('思源原生 · 仅本地', 'SiYuan · local only')}>
              {#if desktop}<option value="docx">Word · DOCX</option>{/if}
              {#each Object.keys(conversions) as name}<option value={name}>{name}</option>{/each}
            </optgroup>
          {/if}
        </select>
      </div>
      {#if format === 'docx'}
        <label>{t('思源所在电脑的保存目录', 'Output folder on this computer')}<input class="s3x-input" bind:value={directory} /></label>
      {/if}
    </section>
    {#if managed}
      {#each groups as g}
        <section class="s3x-section">
          <div class="s3x-field">
            <label for={'s3x-to-' + g.docs[0].id}>{t('附件去向', 'Destination')}</label>
            <select class="s3x-select" id={'s3x-to-' + g.docs[0].id} disabled={attempted} value={g.conflict ? 'conflict' : g.target?.id || ''} on:change={e => changeTarget(g, e.currentTarget.value)}>
              {#if g.conflict}<option disabled value="conflict">{t('方案与笔记本目标不同，请选择', 'Scheme and notebook disagree. Select one.')}</option>{/if}
              <option value="">{t('不上传', 'Local only')}</option>
              {#each prefs.targets as dest}<option value={dest.id}>{dest.name} · {dest.bucket || dest.provider}</option>{/each}
            </select>
          </div>
          {#if docs.length > 1}<p class="s3x-help">{g.docs.map(d => d.title).join(' · ')}</p>{/if}
          {#if g.target}<p class="s3x-help">{destination(g)}</p>{/if}
          {#if g.assets.length}
            <div class="s3x-actions s3x-spaced">
              <strong>{t('附件清单', 'Files')}</strong>
              <button type="button" class="s3x-ghost" on:click={() => all(g, true)}>{t('全选本地', 'Select local')}</button>
              <button type="button" class="s3x-ghost" on:click={() => all(g, false)}>{t('取消上传', 'Deselect local')}</button>
            </div>
            {#each g.assets as a, i}
              <div class="s3x-asset">
                <div>
                  <strong>{a.remote ? remoteUrl(a.path)?.hostname || t('受限外链', 'Restricted URL') : a.path}</strong>
                  <span class="s3x-muted">{a.file ? size(a.file) : ''}</span>
                  {#if a.selected && g.target}<div class="s3x-mono">{a.url || a.key}</div>{/if}
                  {#if a.error}<p class="s3x-err">{a.error}</p>{/if}
                  {#if !a.file && !a.remote}<button type="button" class="s3x-ghost" on:click={() => reread(a)}>{t('重新读取', 'Read again')}</button>{/if}
                </div>
                <div class="s3x-actions">
                  {#if pack && !a.remote}
                    <label class="s3x-check"><input type="checkbox" bind:checked={a.pack} />{t('本地包', 'Local ZIP')}</label>
                    {#if cloud}<label class="s3x-check"><input type="checkbox" bind:checked={a.cloudPack} />{t('上云包', 'Cloud ZIP')}</label>{/if}
                  {/if}
                  <label class="s3x-check"><input type="checkbox" disabled={!eligible(g, i) || !!a.url} bind:checked={a.selected}/>{a.url ? t('已上传', 'Sent') : a.remote ? t('转存', 'Import') : t('上传', 'Upload')}</label>
                </div>
              </div>
            {/each}
          {:else}<p class="s3x-help">{t('没有引用附件。', 'No attachments.')}</p>{/if}
        </section>
      {/each}
      {#if format !== 'assets'}
        <label class="s3x-check"><input type="checkbox" bind:checked={cloud} />{t('另外上传成品（含正文，按目标分别确认）', 'Also upload output including text; confirm each destination')}</label>
      {/if}
      <p class="s3x-help">{warning}</p>
    {/if}
  </fieldset>
  {#if error}<p class="s3x-err" role="alert">{error}</p>{/if}
  <div class="s3x-actions s3x-spaced">
    <button type="button" class="s3x-btn" disabled={busy} on:click={() => run(canCopy)}>{busy ? t('处理中… ', 'Working… ') + progress : canCopy ? t('复制', 'Copy') : format === 'assets' ? t('上传所选', 'Upload selected') : t('导出', 'Export')}</button>
    {#if canCopy}<button type="button" class="s3x-ghost" disabled={busy} on:click={() => run(false)}>{t('下载', 'Download')}</button>{/if}
  </div>
</div>
