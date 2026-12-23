<script lang="ts">
  import "./ui.css";
  import type { ManagerActions, Preferences, Resource, Transfer } from "./types.ts";

  export let prefs: Preferences;
  export let actions: ManagerActions;
  export let en = false;
  export let resources: Resource[] = [];
  export let tasks: Transfer[] = [];

  // 写成响应式，语言切换后已渲染的文案才会跟着更新。
  let t = (zh: string, enText: string) => (en ? enText : zh);
  $: t = (zh: string, enText: string) => (en ? enText : zh);

  let rowError: Record<string, string> = {};
  let rowBusy: Record<string, boolean> = {};
  let resumeFile: Record<string, File | undefined> = {};
  let shareSeconds: Record<string, number> = {};

  let exportError = "";
  let exportNote = "";
  let uploadTarget = "";
  let uploadFiles: File[] = [];
  let uploadError = "";
  let uploadBusy = false;

  let keyword = "";
  let filterTarget = "";
  let fromDate = "";
  let toDate = "";

  let claimTarget = "";
  let claimPrefix = "";
  let claimItems: { key: string; size: number }[] = [];
  let claimCursor: string | undefined = undefined;
  let claimSelected: Record<string, boolean> = {};
  let claimError = "";
  let claimBusy = false;
  let claimListed = false;

  // 目标列表异步到达时仍能选到有效目标：未选或已不存在时回退到第一个。
  $: targets = prefs.targets.filter(target => target.provider !== 'piclist' && target.endpoint && target.bucket);
  $: uploadTargetId = targets.find(item => item.id === uploadTarget)?.id || targets.find(item => item.id === prefs.defaultTarget)?.id || targets[0]?.id || '';
  $: claimTargetId = targets.find(item => item.id === claimTarget)?.id || targets[0]?.id || '';
  $: resetList(claimTargetId, claimPrefix, prefs);
  function resetList(..._inputs: unknown[]) {
    claimListed = false;
    claimSelected = {};
    claimCursor = undefined;
    claimItems = [];
  }
  $: filtered = resources.filter((item) => {
    if (filterTarget && item.targetId !== filterTarget) return false;
    if (keyword) {
      const needle = keyword.toLowerCase();
      const hay = `${item.name} ${item.key} ${item.source}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    // 日期按本地自然日比较，结束日含当天。
    if (fromDate && item.date < new Date(fromDate + "T00:00:00").getTime()) return false;
    if (toDate && item.date > new Date(toDate + "T23:59:59.999").getTime()) return false;
    return true;
  });
  $: selectedKeys = claimItems.filter(item => claimSelected[item.key] === true).map(item => item.key);

  function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  function targetName(id: string): string {
    return prefs.targets.find((item) => item.id === id)?.name || id || t("（已删除的目标）", "(deleted target)");
  }

  function sizeText(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function dateText(value: number): string {
    return new Date(value).toLocaleString();
  }

  const STATE_LABELS: Record<Transfer["state"], [string, string]> = {
    waiting: ["等待中", "Waiting"],
    uploading: ["上传中", "Uploading"],
    paused: ["已暂停", "Paused"],
    failed: ["失败", "Failed"],
    unknown: ["结果未知", "Outcome unknown"],
    done: ["已完成", "Done"]
  };

  // 和 t 一样写成响应式，语言切换后已渲染的状态文字才跟着更新。
  let stateLabel = (state: Transfer["state"]) => STATE_LABELS[state][0];
  $: stateLabel = (state: Transfer["state"]) => (en ? STATE_LABELS[state][1] : STATE_LABELS[state][0]);
  function stateTone(state: Transfer["state"]): string {
    if (state === "done") return "ok";
    if (state === "failed") return "fail";
    if (state === "unknown") return "warn";
    return "";
  }

  // 每次操作都包一层：失败就地显示在对应行/区块，不靠全局提示。
  async function run(id: string, job: () => Promise<void> | void) {
    rowBusy = { ...rowBusy, [id]: true };
    rowError = { ...rowError, [id]: "" };
    try {
      await job();
    } catch (error) {
      rowError = { ...rowError, [id]: message(error) };
    } finally {
      rowBusy = { ...rowBusy, [id]: false };
    }
  }

  async function runExport(scope: "current" | "branch" | "notebook") {
    exportError = "";
    exportNote = "";
    try {
      await actions.exportCurrent(scope);
      exportNote = t("已打开清单，尚未发送。", "Review the list. Nothing sent yet.");
    } catch (error) {
      exportError = message(error);
    }
  }

  async function uploadSelected() {
    uploadError = "";
    uploadBusy = true;
    try {
      await actions.upload(uploadFiles, uploadTargetId);
      uploadFiles = [];
    } catch (error) {
      uploadError = message(error);
    } finally {
      uploadBusy = false;
    }
  }

  async function listCandidates(more = false) {
    claimError = "";
    if (!claimTargetId || !claimPrefix.trim()) return;
    claimBusy = true;
    try {
      const target = claimTargetId, prefix = claimPrefix, snapshot = prefs;
      const page = await actions.list(target, prefix, more ? claimCursor : undefined);
      if (target !== claimTargetId || prefix !== claimPrefix || snapshot !== prefs) return;
      claimItems = more ? [...claimItems, ...page.items] : page.items;
      claimCursor = page.cursor;
      if (!more) claimSelected = {};
      claimListed = true;
    } catch (error) {
      claimError = message(error);
    } finally {
      claimBusy = false;
    }
  }

  async function claimSelectedKeys() {
    claimError = "";
    claimBusy = true;
    try {
      await actions.claim(claimTargetId, selectedKeys);
      claimSelected = {};
    } catch (error) {
      claimError = message(error);
    } finally {
      claimBusy = false;
    }
  }
</script>

<div class="s3x s3x-manager">
  <section class="s3x-section">
    <div class="s3x-actions">
      <button class="s3x-ghost" type="button" on:click={() => actions.settings()}>
        {t("打开设置", "Open settings")}
      </button>
    </div>
  </section>

  <section class="s3x-section">
    <h2 class="s3x-h">{t("导出", "Export")}</h2>
    <p class="s3x-help">
      {t(
        "只在你点击时发起；发送前由宿主按接收方展示外发清单。",
        "Runs only when you click; the host shows the outbound list before anything is sent."
      )}
    </p>
    <div class="s3x-actions">
      <button class="s3x-btn" type="button" on:click={() => runExport("current")}>
        {t("导出当前文档", "Export current doc")}
      </button>
      <button class="s3x-ghost" type="button" on:click={() => runExport("branch")}>
        {t("导出当前文档及子文档", "Export current doc with children")}
      </button>
      <button class="s3x-ghost" type="button" on:click={() => runExport("notebook")}>
        {t("导出整本笔记本", "Export whole notebook")}
      </button>
    </div>
    {#if exportNote}<p class="s3x-ok" role="status">{exportNote}</p>{/if}
    {#if exportError}<p class="s3x-err" role="alert">{exportError}</p>{/if}
  </section>

  <section class="s3x-section">
    <h2 class="s3x-h">{t("上传本机文件", "Upload local files")}</h2>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-m-uptarget">{t("目标", "Target")}</label>
      <div class="s3x-ctl">
        <select class="s3x-select" id="s3x-m-uptarget" disabled={!targets.length || uploadBusy} value={uploadTargetId} on:change={e => uploadTarget = e.currentTarget.value}>
          {#if !targets.length}<option value="">{t("请先在设置中添加 S3 目标", "Configure an S3 target first")}</option>{/if}
          {#each targets as target (target.id)}
            <option value={target.id}>{target.name || target.id}</option>
          {/each}
        </select>
      </div>
    </div>
    <div class="s3x-field s3x-field--top">
      <label class="s3x-label" for="s3x-m-files">{t("文件", "Files")}</label>
      <div class="s3x-ctl s3x-file">
        <input
          id="s3x-m-files"
          type="file"
          multiple
          on:change={(event) => (uploadFiles = Array.from(event.currentTarget.files ?? []))}
        />
        <button
          class="s3x-ghost"
          type="button"
          disabled={uploadBusy || uploadFiles.length === 0 || !uploadTargetId}
          on:click={uploadSelected}
        >
          {uploadBusy ? t("上传中…", "Uploading…") : t("上传所选文件", "Upload selected files")}
        </button>
        {#if uploadFiles.length}
          <span class="s3x-muted s3x-num">{t(`已选 ${uploadFiles.length} 个`, `${uploadFiles.length} selected`)}</span>
        {/if}
        {#if uploadError}<p class="s3x-err" role="alert">{uploadError}</p>{/if}
      </div>
    </div>
  </section>

  <section class="s3x-section">
    <h2 class="s3x-h">{t("任务", "Tasks")}</h2>
    {#if tasks.length === 0}
      <div class="s3x-empty">
        <p>{t("没有进行中的任务。", "No running tasks.")}</p>
        <p>{t("导出或上传后会在这里显示进度。", "Exports and uploads show progress here.")}</p>
      </div>
    {:else}
      <div class="s3x-tablewrap">
        <table>
          <thead>
            <tr>
              <th>{t("文件", "File")}</th>
              <th>{t("目标", "Target")}</th>
              <th>{t("状态", "State")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {#each tasks as task (task.id)}
              <tr>
                <td>
                  <div>{task.name}</div>
                  <div class="s3x-mono s3x-muted">{task.key}</div>
                </td>
                <td>{task.targetName || targetName(task.targetId)}</td>
                <td>
                  <span class="s3x-status"><i data-tone={stateTone(task.state)}></i>{stateLabel(task.state)}</span>
                  <div class="s3x-muted s3x-num">{sizeText(task.bytes)} / {sizeText(task.size)}</div>
                  {#if task.size > 0}
                    <div class="s3x-bar" aria-hidden="true">
                      <span style={`width: ${Math.min(100, Math.round((task.bytes / task.size) * 100))}%`}></span>
                    </div>
                  {/if}
                  {#if task.message}<div class="s3x-err">{task.message}</div>{/if}
                  {#if task.state === "unknown"}
                    <div class="s3x-muted">
                      {t(
                        "结果未知：需先核对云端是否已有该文件，不能直接重传。",
                        "Outcome unknown: check whether the object already exists before any retry."
                      )}
                    </div>
                  {/if}
                </td>
                <td>
                  <div class="s3x-actions">
                    {#if task.state === "waiting" || task.state === "uploading"}
                      <button class="s3x-ghost" type="button" on:click={() => run(task.id, () => actions.pause(task.id))}>
                        {t("暂停", "Pause")}
                      </button>
                    {/if}
                    {#if task.state === "paused" || task.state === "failed"}
                      {#if task.needsFile}
                        <input
                          type="file"
                          aria-label={t("重新选择来源文件", "Re-select source file")}
                          on:change={(event) =>
                            (resumeFile = { ...resumeFile, [task.id]: event.currentTarget.files?.[0] })}
                        />
                      {/if}
                      <button
                        class="s3x-ghost"
                        type="button"
                        disabled={rowBusy[task.id] || (task.needsFile && !resumeFile[task.id])}
                        on:click={() => run(task.id, () => actions.resume(task.id, resumeFile[task.id]))}
                      >
                        {task.state === "failed" ? t("重试", "Retry") : t("继续", "Resume")}
                      </button>
                    {/if}
                    {#if task.state === 'unknown'}
                      <button class="s3x-ghost" type="button" disabled={rowBusy[task.id]} on:click={() => run(task.id, () => actions.verify(task.id))}>
                        {t("核对云端文件", "Verify uploaded file")}
                      </button>
                    {/if}
                    {#if task.state === 'paused' || task.state === 'failed' || task.state === 'unknown'}
                      <!-- 宿主负责最终确认；放弃只中止本任务尚未合并的分片，已完成对象不删除。 -->
                      <button class="s3x-danger" type="button" disabled={rowBusy[task.id]} on:click={() => run(task.id, () => actions.abandon(task.id))}>
                        {t("放弃上传", "Abandon")}
                      </button>
                    {/if}
                  </div>
                  {#if task.state === 'paused' || task.state === 'failed' || task.state === 'unknown'}
                    <p class="s3x-help">
                      {t(
                        "放弃只中止本任务尚未合并的分片，已完成的对象不会删除；清理失败或权限不足时可能残留分片费用。",
                        "Abandoning only aborts this task's unmerged parts; finished objects are never deleted; failed cleanup may leave billable parts."
                      )}
                    </p>
                  {/if}
                  {#if rowError[task.id]}<p class="s3x-err" role="alert">{rowError[task.id]}</p>{/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <section class="s3x-section">
    <h2 class="s3x-h">{t("资源", "Resources")}</h2>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-m-keyword">{t("关键词", "Keyword")}</label>
      <div class="s3x-ctl">
        <input
          class="s3x-input"
          id="s3x-m-keyword"
          bind:value={keyword}
          placeholder={t("文件名、云端路径或来源", "File name, cloud key or source")}
        />
      </div>
    </div>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-m-filter">{t("目标", "Target")}</label>
      <div class="s3x-ctl">
        <select class="s3x-select" id="s3x-m-filter" bind:value={filterTarget}>
          <option value="">{t("全部目标", "All targets")}</option>
          {#each prefs.targets as target (target.id)}
            <option value={target.id}>{target.name || target.id}</option>
          {/each}
        </select>
      </div>
    </div>
    <div class="s3x-field">
      <span class="s3x-label">{t("时间", "Date")}</span>
      <div class="s3x-ctl s3x-actions">
        <input type="date" aria-label={t("起始日期", "From date")} bind:value={fromDate} />
        <input type="date" aria-label={t("结束日期", "To date")} bind:value={toDate} />
      </div>
    </div>
    {#if filtered.length === 0}
      <div class="s3x-empty">
        <p>{t("没有匹配的资源记录。", "No matching resource records.")}</p>
        <p>{t("放宽关键词或时间；旧资源可在下方按前缀列出后手动认领。", "Loosen the keyword or dates; claim old files by prefix below.")}</p>
      </div>
    {:else}
      <div class="s3x-tablewrap">
        <table>
          <thead>
            <tr>
              <th>{t("文件", "File")}</th>
              <th>{t("目标", "Target")}</th>
              <th>{t("来源", "Source")}</th>
              <th>{t("时间", "Date")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {#each filtered as item (item.id)}
              <tr>
                <td>
                  <div>
                    {item.name}
                    {#if item.claimed}<span class="s3x-muted">{t("（手动认领）", "(claimed)")}</span>{/if}
                  </div>
                  <div class="s3x-mono s3x-muted">{item.key}</div>
                  <div class="s3x-muted s3x-num">{sizeText(item.size)}</div>
                </td>
                <td>{item.targetName || targetName(item.targetId)}</td>
                <td>{item.source}</td>
                <td class="s3x-num">{dateText(item.date)}</td>
                <td>
                  <div class="s3x-actions">
                    <button
                      class="s3x-ghost"
                      type="button"
                      disabled={rowBusy[item.id]}
                      on:click={() => run(item.id, () => actions.copy(item.id))}
                    >
                      {t("复制链接", "Copy link")}
                    </button>
                    <select
                      class="s3x-select"
                      aria-label={t("临时分享期限", "Temporary share duration")}
                      value={shareSeconds[item.id] ?? 3600}
                      on:change={(event) =>
                        (shareSeconds = { ...shareSeconds, [item.id]: Number(event.currentTarget.value) })}
                    >
                      <option value={3600}>{t("临时 1 小时", "1 hour")}</option>
                      <option value={86400}>{t("临时 1 天", "1 day")}</option>
                      <option value={604800}>{t("临时 7 天", "7 days")}</option>
                    </select>
                    <button
                      class="s3x-ghost"
                      type="button"
                      disabled={rowBusy[item.id]}
                      on:click={() => run(item.id, () => actions.copy(item.id, shareSeconds[item.id] ?? 3600))}
                    >
                      {t("复制临时链接", "Copy temporary link")}
                    </button>
                    <button
                      class="s3x-ghost"
                      type="button"
                      disabled={rowBusy[item.id]}
                      on:click={() => run(item.id, () => actions.download(item.id))}
                    >
                      {t("下载", "Download")}
                    </button>
                    <!-- 宿主负责最终确认；移除记录不删除云端文件。 -->
                    <button
                      class="s3x-danger"
                      type="button"
                      disabled={rowBusy[item.id]}
                      on:click={() => run(item.id, () => actions.forget(item.id))}
                    >
                      {t("移除记录", "Remove record")}
                    </button>
                  </div>
                  <p class="s3x-help">
                    {t(
                      "移除记录会随工作空间同步，不删除云端文件。临时链接到期前，持有人可访问。",
                      "Removing a synced record keeps the cloud file. Anyone with a temporary URL can access it until expiry."
                    )}
                  </p>
                  {#if rowError[item.id]}<p class="s3x-err" role="alert">{rowError[item.id]}</p>{/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <section class="s3x-section">
    <h2 class="s3x-h">{t("认领旧资源", "Claim old resources")}</h2>
    <p class="s3x-help">
      {t(
        "仅列出指定前缀下的文件。认领只补充工作空间记录，不修改云端文件。",
        "Lists only the given prefix. Claiming adds a workspace record without changing the cloud file."
      )}
    </p>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-m-ctarget">{t("目标", "Target")}</label>
      <div class="s3x-ctl">
        <select class="s3x-select" id="s3x-m-ctarget" disabled={!targets.length || claimBusy} value={claimTargetId} on:change={e => claimTarget = e.currentTarget.value}>
          {#if !targets.length}<option value="">{t("请先在设置中添加 S3 目标", "Configure an S3 target first")}</option>{/if}
          {#each targets as target (target.id)}
            <option value={target.id}>{target.name || target.id}</option>
          {/each}
        </select>
      </div>
    </div>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-m-cprefix">{t("前缀", "Prefix")}</label>
      <div class="s3x-ctl s3x-actions">
        <input class="s3x-input" id="s3x-m-cprefix" bind:value={claimPrefix} />
        <button
          class="s3x-ghost"
          type="button"
          disabled={claimBusy || !claimTargetId || !claimPrefix.trim()}
          on:click={() => listCandidates(false)}
        >
          {claimBusy ? t("列出中…", "Listing…") : t("列出候选", "List candidates")}
        </button>
      </div>
    </div>
    {#if claimError}<p class="s3x-err" role="alert">{claimError}</p>{/if}
    {#if claimListed && claimItems.length === 0 && !claimBusy}
      <div class="s3x-empty"><p>{t("这个前缀下没有文件。", "No files under this prefix.")}</p></div>
    {/if}
    {#if claimItems.length}
      <div class="s3x-tablewrap">
        <table>
          <thead>
            <tr>
              <th>{t("选择", "Pick")}</th>
              <th>{t("云端路径", "Key")}</th>
              <th>{t("大小", "Size")}</th>
            </tr>
          </thead>
          <tbody>
            {#each claimItems as item (item.key)}
              <tr>
                <td>
                  <input
                    type="checkbox"
                    aria-label={item.key}
                    checked={claimSelected[item.key] === true}
                    on:change={(event) =>
                      (claimSelected = { ...claimSelected, [item.key]: event.currentTarget.checked })}
                  />
                </td>
                <td class="s3x-mono">{item.key}</td>
                <td class="s3x-num">{sizeText(item.size)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="s3x-actions">
        <button
          class="s3x-btn"
          type="button"
          disabled={claimBusy || selectedKeys.length === 0}
          on:click={claimSelectedKeys}
        >
          {t(`认领所选（${selectedKeys.length}）`, `Claim selected (${selectedKeys.length})`)}
        </button>
        {#if claimCursor}
          <button class="s3x-ghost" type="button" disabled={claimBusy} on:click={() => listCandidates(true)}>
            {t("加载更多", "Load more")}
          </button>
        {/if}
      </div>
    {/if}
  </section>
</div>
