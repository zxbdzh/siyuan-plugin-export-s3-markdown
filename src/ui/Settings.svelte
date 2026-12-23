<script lang="ts">
  import "./ui.css";
  import type { Credentials, Target } from "../storage/types.ts";
  import type { Preferences, Scheme, SettingsActions } from "./types.ts";

  export let prefs: Preferences;
  export let actions: SettingsActions;
  export let en = false;

  // 写成响应式，语言切换后已渲染的文案才会跟着更新。
  let t = (zh: string, enText: string) => (en ? enText : zh);
  $: t = (zh: string, enText: string) => (en ? enText : zh);
  // 父级会 $set 最新数据；这里只取一次副本，避免编辑中被打断。
  let draft: Preferences = clone(prefs);
  let session: Record<string, Credentials> = {};
  let metaText: Record<string, string> = {};
  let activeId = draft.targets[0]?.id ?? "";
  let activeSchemeId = draft.schemes[0]?.id ?? "";
  let busy = false;
  let saveError = "";
  let savedNote = "";
  let checkResult: Record<string, { text: string; failed: boolean }> = {};
  let legacyError = "";
  let legacy = actions.legacy;

  function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value));
  }

  $: active = draft.targets.find((item) => item.id === activeId) ?? null;
  $: activeScheme = draft.schemes.find((item) => item.id === activeSchemeId) ?? null;
  $: providers = [...new Set([...actions.presets.map(p => p.id), ...draft.targets.map(t => t.provider)])];
  $: preview = active ? safePreview(active) : "";

  function unbind(target: Target) {
    // 改收件地址时清掉还未保存的输入，不能把上一个服务的授权送给新地址。
    delete session[target.id];
    session = { ...session };
    target.secretName = "";
    draft = draft;
  }

  function safePreview(target: Target): string {
    try {
      return actions.preview(target);
    } catch (error) {
      return t("预览不可用：", "Preview unavailable: ") + message(error);
    }
  }

  function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  function presetName(id: string): string {
    return actions.presets.find((item) => item.id === id)?.name ?? id;
  }

  function applyPreset(target: Target, provider: string) {
    const before = actions.presets.find(item => item.id === target.provider);
    target.provider = provider;
    const preset = actions.presets.find(item => item.id === provider);
    if (preset) {
      // 只跟随预设替换未自定义的字段。切换服务时不带上旧授权。
      if (!target.endpoint || target.endpoint === before?.endpoint) target.endpoint = preset.endpoint;
      if (!target.region || target.region === before?.region) target.region = preset.region;
      unbind(target);
      target.pathStyle = preset.pathStyle;
    }
    draft = draft;
  }

  function addTarget() {
    const target = actions.newTarget();
    draft.targets = [...draft.targets, target];
    activeId = target.id;
  }

  function removeTarget(id: string) {
    draft.targets = draft.targets.filter((item) => item.id !== id);
    // 目标被删后，指向它的方案和笔记本默认必须改成空/回退，否则保存出悬空引用。
    for (const scheme of draft.schemes) {
      if (scheme.targetId === id) scheme.targetId = "";
    }
    for (const notebook of Object.keys(draft.notebooks)) {
      if (draft.notebooks[notebook] === id) delete draft.notebooks[notebook];
    }
    if (draft.defaultTarget === id) draft.defaultTarget = "";
    // 会话凭据、编辑中的元数据文本和检查结果都属于该目标，一并清掉。
    session = { ...session };
    delete session[id];
    metaText = { ...metaText };
    delete metaText[id];
    checkResult = { ...checkResult };
    delete checkResult[id];
    metaError = { ...metaError };
    delete metaError[id];
    if (activeId === id) activeId = draft.targets[0]?.id ?? "";
  }

  function addScheme() {
    const scheme = actions.newScheme();
    draft.schemes = [...draft.schemes, scheme];
    activeSchemeId = scheme.id;
  }

  function removeScheme(id: string) {
    draft.schemes = draft.schemes.filter((item) => item.id !== id);
    if (draft.defaultScheme === id) draft.defaultScheme = "";
    if (activeSchemeId === id) activeSchemeId = draft.schemes[0]?.id ?? "";
  }

  function sessionOf(id: string): Credentials {
    return session[id] ?? { accessKeyId: "", secretAccessKey: "" };
  }

  function patchSession(id: string, patch: Partial<Credentials>) {
    session = { ...session, [id]: { ...sessionOf(id), ...patch } };
  }

  function isPicList(target: Target): boolean {
    return target.provider === "piclist";
  }

  function formatMeta(metadata: Record<string, string> | undefined): string {
    return Object.entries(metadata ?? {})
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");
  }

  // 未编辑过时显示目标上的已有元数据；一旦输入就以输入为准。
  $: metaShown = active ? metaText[active.id] ?? formatMeta(active.metadata) : "";

  let metaError: Record<string, string> = {};

  // 有坏行时保留上一版有效值，只把错误显示在字段下方，避免半截元数据被保存。
  function setMeta(target: Target, text: string) {
    metaText = { ...metaText, [target.id]: text };
    const metadata: Record<string, string> = {};
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const at = line.indexOf("=");
      if (at <= 0) {
        metaError = { ...metaError, [target.id]: t(`这一行缺少「=」：${line}`, `This line has no "=": ${line}`) };
        return;
      }
      metadata[line.slice(0, at).trim()] = line.slice(at + 1);
    }
    target.metadata = Object.keys(metadata).length ? metadata : undefined;
    metaError = { ...metaError, [target.id]: "" };
    draft = draft;
  }


  function filledSession(): Record<string, Credentials> {
    const result: Record<string, Credentials> = {};
    for (const [id, creds] of Object.entries(session)) {
      if (creds.accessKeyId || creds.secretAccessKey || creds.sessionToken) {
        result[id] = { ...creds };
      }
    }
    return result;
  }

  async function save() {
    busy = true;
    saveError = "";
    savedNote = "";
    try {
      if (Object.values(metaError).some(Boolean)) throw new Error(t("请修正元数据格式。", "Fix metadata before saving."));
      await actions.save(clone(draft), filledSession());
      session = {};
      savedNote = t("已保存。会话内填写的凭据不写入配置。", "Saved. Session credentials are not written to config.");
    } catch (error) {
      saveError = message(error);
    } finally {
      busy = false;
    }
  }

  async function check(target: Target) {
    const pending = { text: t("检查中…", "Checking…"), failed: false };
    checkResult = { ...checkResult, [target.id]: pending };
    try {
      const creds = session[target.id];
      const filled = creds && (creds.accessKeyId || creds.secretAccessKey);
      const text = await actions.check(clone(target), filled ? { ...creds } : undefined);
      if (checkResult[target.id] === pending) checkResult = { ...checkResult, [target.id]: { text, failed: false } };
    } catch (error) {
      if (checkResult[target.id] === pending) checkResult = { ...checkResult, [target.id]: { text: message(error), failed: true } };
    }
  }

  async function clearLegacy() {
    legacyError = "";
    try {
      await actions.clearLegacy();
      legacy = false;
    } catch (error) {
      legacyError = message(error);
    }
  }

  function targetLabel(target: Target): string {
    return target.name || t("（未命名目标）", "(unnamed target)");
  }

  function schemeLabel(scheme: Scheme): string {
    return scheme.name || t("（未命名方案）", "(unnamed scheme)");
  }
</script>

<div class="s3x">
  <div class="s3x-top">
    <div class="s3x-actions">
      {#if savedNote}<span class="s3x-muted" role="status">{savedNote}</span>{/if}
      <button class="s3x-btn" type="button" disabled={busy} on:click={save}>
        {busy ? t("保存中…", "Saving…") : t("保存设置", "Save settings")}
      </button>
    </div>
  </div>
  {#if saveError}<p class="s3x-err" role="alert">{saveError}</p>{/if}

  {#if legacy}
    <section class="s3x-section">
      <div class="s3x-warn">
        <p>
          {t(
            "旧配置里还有明文凭据。旧明文不会被当作新授权继续使用。",
            "Plaintext credentials remain in the old config. They are not reused as authorization."
          )}
        </p>
        <p class="s3x-muted">
          {t(
            "清理会删除本工作空间旧配置中的明文凭据；不删除云端文件，也不清理备份和其他设备里的旧副本；清理后无法从插件内恢复。",
            "Clearing deletes plaintext credentials from the old config in this workspace; it does not delete cloud files or copies in backups and other devices; it cannot be undone from the plugin."
          )}
        </p>
        <div class="s3x-actions">
          <button class="s3x-danger" type="button" on:click={clearLegacy}>
            {t("清理旧明文凭据", "Clear old plaintext credentials")}
          </button>
        </div>
        {#if legacyError}<p class="s3x-err" role="alert">{legacyError}</p>{/if}
      </div>
    </section>
  {/if}

  <section class="s3x-section">
    <h2 class="s3x-h">{t("存储目标", "Storage targets")}</h2>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-target">{t("当前目标", "Current target")}</label>
      <div class="s3x-ctl s3x-actions">
        <select class="s3x-select" id="s3x-target" bind:value={activeId}>
          {#each draft.targets as target (target.id)}
            <option value={target.id}>{targetLabel(target)} · {presetName(target.provider)}</option>
          {/each}
        </select>
        <button class="s3x-ghost" type="button" on:click={addTarget}>{t("新增目标", "Add target")}</button>
        <button
          class="s3x-danger"
          type="button"
          disabled={!active}
          on:click={() => active && removeTarget(active.id)}
        >
          {t("删除此目标", "Delete target")}
        </button>
      </div>
    </div>
    {#if draft.targets.length === 0}
      <div class="s3x-empty">
        <p>{t("还没有存储目标。", "No storage target yet.")}</p>
        <p>{t("先新增一个目标，再填写地址和桶。", "Add one, then fill in the endpoint and bucket.")}</p>
      </div>
    {/if}
  </section>

  {#if active}
    <section class="s3x-section" on:input={() => { delete checkResult[activeId]; checkResult = { ...checkResult }; }}>
      <h2 class="s3x-h">{targetLabel(active)}</h2>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-name">{t("名称", "Name")}</label>
        <div class="s3x-ctl">
          <!-- 手写事件而不是 bind：名称同时出现在目标下拉里，需要让 draft 整体失效才会同步。 -->
          <input
            class="s3x-input"
            id="s3x-name"
            value={active.name}
            on:input={(event) => {
              if (!active) return;
              active.name = event.currentTarget.value;
              draft = draft;
            }}
          />
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-provider">{t("服务预设", "Provider preset")}</label>
        <div class="s3x-ctl">
          <select
            class="s3x-select"
            id="s3x-provider"
            value={active.provider}
            on:change={(event) => active && applyPreset(active, event.currentTarget.value)}
          >
            {#each providers as provider (provider)}
              <option value={provider}>{presetName(provider)}</option>
            {/each}
          </select>
          <p class="s3x-help">{actions.presets.find(item => item.id === active?.provider)?.hint}</p>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-endpoint">{t("上传地址", "Endpoint")}</label>
        <div class="s3x-ctl">
          <input class="s3x-input" id="s3x-endpoint" value={active.endpoint}
            on:input={(event) => {
              if (!active) return;
              // 先写回输入值，再刷新凭据；否则重绘会用旧地址覆盖本次输入。
              active.endpoint = event.currentTarget.value;
              unbind(active);
            }} />
        </div>
      </div>
      {#if !isPicList(active)}
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-region">{t("区域", "Region")}</label>
        <div class="s3x-ctl"><input class="s3x-input" id="s3x-region" bind:value={active.region} /></div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-bucket">{t("桶", "Bucket")}</label>
        <div class="s3x-ctl"><input class="s3x-input" id="s3x-bucket" bind:value={active.bucket} /></div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-prefix">{t("云端前缀", "Cloud prefix")}</label>
        <div class="s3x-ctl">
          <input class="s3x-input" id="s3x-prefix" bind:value={active.prefix} />
          <p class="s3x-help">
            {t("只指云端路径前缀，不含笔记标题或笔记本层级。", "Cloud path prefix only; no note title or notebook path.")}
          </p>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-pathstyle">{t("寻址方式", "Addressing")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-pathstyle" bind:value={active.pathStyle}>
            <option value={false}>{t("虚拟主机式（桶名在域名中）", "Virtual-hosted (bucket in host)")}</option>
            <option value={true}>{t("路径式（桶名在路径中）", "Path style (bucket in path)")}</option>
          </select>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-public">{t("访问域名", "Public base")}</label>
        <div class="s3x-ctl">
          <input class="s3x-input" id="s3x-public" bind:value={active.publicBase} />
          <p class="s3x-help">
            {t(
              "上传地址只用于请求；访问链接按这里的域名生成。示例预览不代表读者能访问。",
              "The endpoint is for requests only; access links use this domain. A preview does not prove readers can reach it."
            )}
          </p>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-visibility">{t("访问范围", "Visibility")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-visibility" bind:value={active.visibility}>
            <option value="public">{t("公开", "Public")}</option>
            <option value="private">{t("私有", "Private")}</option>
            <option value="unknown">{t("未知", "Unknown")}</option>
          </select>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-file-rule">{t("默认勾选", "Preselect files")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-file-rule" value={active.attachments ?? ""} on:change={event => {
            if (!active) return;
            const value = event.currentTarget.value;
            active.attachments = value === 'images' || value === 'all' || value === 'none' ? value : undefined;
          }}>
            <option value="">{t("跟随导出方案", "Use export scheme")}</option>
            <option value="images">{t("仅本地图片", "Local images only")}</option>
            <option value="all">{t("所有本地附件", "All local attachments")}</option>
            <option value="none">{t("不勾选", "None")}</option>
          </select>
        </div>
      </div>
      {/if}
      <div class="s3x-field s3x-field--top">
        <label class="s3x-label" for="s3x-secret">{t("密钥库条目名", "Key store entry")}</label>
        <div class="s3x-ctl">
          <input class="s3x-input" id="s3x-secret" bind:value={active.secretName} />
          <p class="s3x-help">
            {t(
              "思源密钥库中一个条目名，该条目内容是 JSON（含 accessKeyId、secretAccessKey，可选 sessionToken）。不填则每次上传前在下方会话内填写。",
              "Name of one Siyuan key store entry whose content is JSON (accessKeyId, secretAccessKey, optional sessionToken). Leave empty to fill credentials per session below."
            )}
          </p>
        </div>
      </div>
      <div class="s3x-field s3x-field--top">
        <span class="s3x-label">{t("会话内凭据", "Session credentials")}</span>
        <div class="s3x-ctl">
          {#if isPicList(active)}
            <label class="s3x-help" for="s3x-session-secret">
              {t("PicList 的 API key（仅这一项）", "PicList API key (this item only)")}
            </label>
            <input
              class="s3x-input"
              id="s3x-session-secret"
              type="password"
              autocomplete="off"
              value={session[active.id]?.secretAccessKey ?? ""}
              on:input={(event) => patchSession(active.id, { secretAccessKey: event.currentTarget.value })}
            />
          {:else}
            <label class="s3x-help" for="s3x-session-id">{t("Access key ID", "Access key ID")}</label>
            <input
              class="s3x-input"
              id="s3x-session-id"
              autocomplete="off"
              value={session[active.id]?.accessKeyId ?? ""}
              on:input={(event) => patchSession(active.id, { accessKeyId: event.currentTarget.value })}
            />
            <label class="s3x-help" for="s3x-session-secret">{t("Secret access key", "Secret access key")}</label>
            <input
              class="s3x-input"
              id="s3x-session-secret"
              type="password"
              autocomplete="off"
              value={session[active.id]?.secretAccessKey ?? ""}
              on:input={(event) => patchSession(active.id, { secretAccessKey: event.currentTarget.value })}
            />
            <label class="s3x-help" for="s3x-session-token">
              {t("临时令牌（可选）", "Session token (optional)")}
            </label>
            <input
              class="s3x-input"
              id="s3x-session-token"
              type="password"
              autocomplete="off"
              value={session[active.id]?.sessionToken ?? ""}
              on:input={(event) => patchSession(active.id, { sessionToken: event.currentTarget.value })}
            />
          {/if}
          <p class="s3x-help">
            {t("保存后仅本次插件会话可用，重开思源需重填。", "Kept for this plugin session only. Re-enter after restarting SiYuan.")}
          </p>
        </div>
      </div>
      <div class="s3x-field s3x-field--top">
        <span class="s3x-label">{t("地址预览", "Address preview")}</span>
        <div class="s3x-ctl">
          <p class="s3x-preview s3x-mono">{preview}</p>
          <p class="s3x-help">
            {t("只读检查不写入或删除文件，也不能证明有上传权限。", "Read-only. No writes or deletions. Does not test upload permission.")}
          </p>
          <p class="s3x-help">
            {#if isPicList(active)}
              {t("网页端需允许思源来源的跨域请求。仅支持图片，不能续传。", "Allow the SiYuan origin in CORS. Images only; no resume.")}
            {:else}
              {t("网页端跨域（CORS）：只允许你的思源来源。检查用 HEAD，上传用 PUT；分片还需 GET、POST、中止用 DELETE，并向浏览器公开 ETag 响应头。",
                "CORS: allow only your SiYuan origin. Check: HEAD; upload: PUT. Multipart also needs GET, POST, DELETE for abort, and an exposed ETag header.")}
            {/if}
          </p>
          <div class="s3x-actions">
            <button class="s3x-ghost" type="button" on:click={() => active && check(active)}>
              {t("检查连接", "Check connection")}
            </button>
          </div>
          {#if checkResult[active.id]}
            <p class={checkResult[active.id].failed ? "s3x-err" : "s3x-ok"} role="status">
              {checkResult[active.id].text}
            </p>
          {/if}
        </div>
      </div>
      <details class="s3x-adv">
        <summary>{t("高级选项（默认遵从桶配置）", "Advanced options (default: follow bucket config)")}</summary>
        {#if isPicList(active)}
        <div class="s3x-field">
          <label class="s3x-label" for="s3x-filefield">{t("表单文件字段", "File field")}</label>
          <div class="s3x-ctl"><input class="s3x-input" id="s3x-filefield" bind:value={active.fileField} /></div>
        </div>
        {:else}
        <div class="s3x-field">
          <label class="s3x-label" for="s3x-cache">{t("缓存控制", "Cache control")}</label>
          <div class="s3x-ctl"><input class="s3x-input" id="s3x-cache" bind:value={active.cacheControl} /></div>
        </div>
        <div class="s3x-field">
          <label class="s3x-label" for="s3x-ctype">{t("内容类型", "Content type")}</label>
          <div class="s3x-ctl"><input class="s3x-input" id="s3x-ctype" bind:value={active.contentType} /></div>
        </div>
        <div class="s3x-field">
          <label class="s3x-label" for="s3x-disposition">{t("展示方式", "Disposition")}</label>
          <div class="s3x-ctl">
            <!-- 空值代表遵从桶配置；不能把 "" 写进契约字段，所以手写 change。 -->
            <select
              class="s3x-select"
              id="s3x-disposition"
              value={active.disposition ?? ""}
              on:change={(event) => {
                if (!active) return;
                const value = event.currentTarget.value;
                active.disposition = value === "inline" || value === "attachment" ? value : undefined;
                draft = draft;
              }}
            >
              <option value="">{t("遵从桶配置", "Follow bucket config")}</option>
              <option value="inline">{t("内联预览", "Inline")}</option>
              <option value="attachment">{t("下载", "Attachment")}</option>
            </select>
          </div>
        </div>
        {#if active.storageClass || actions.presets.find(p => p.id === active?.provider)?.options.includes('storageClass')}
        <div class="s3x-field">
          <label class="s3x-label" for="s3x-storage">{t("存储类型", "Storage class")}</label>
          <div class="s3x-ctl"><input class="s3x-input" id="s3x-storage" bind:value={active.storageClass} /></div>
        </div>
        {/if}
        {#if active.encryption || actions.presets.find(p => p.id === active?.provider)?.options.includes('encryption')}
        <div class="s3x-field">
          <label class="s3x-label" for="s3x-encryption">{t("服务端加密", "Server-side encryption")}</label>
          <div class="s3x-ctl">
            <select
              class="s3x-select"
              id="s3x-encryption"
              value={active.encryption ?? ""}
              on:change={(event) => {
                if (!active) return;
                const value = event.currentTarget.value;
                active.encryption = value === "AES256" || value === "aws:kms" ? value : undefined;
                draft = draft;
              }}
            >
              <option value="">{t("遵从桶配置", "Follow bucket config")}</option>
              <option value="AES256">AES256</option>
              <option value="aws:kms">aws:kms</option>
            </select>
          </div>
        </div>
        {/if}
        <div class="s3x-field s3x-field--top">
          <label class="s3x-label" for="s3x-meta">{t("用户元数据", "User metadata")}</label>
          <div class="s3x-ctl">
            <textarea
              class="s3x-textarea"
              id="s3x-meta"
              value={metaShown}
              on:input={(event) => active && setMeta(active, event.currentTarget.value)}
            ></textarea>
            <p class="s3x-help">{t("每行一条，格式 key=value。", "One per line, key=value.")}</p>
            {#if metaError[active.id]}
              <p class="s3x-err" role="alert">{metaError[active.id]}</p>
            {/if}
          </div>
        </div>
        {/if}
      </details>
    </section>
  {/if}

  <section class="s3x-section">
    <h2 class="s3x-h">{t("默认去向", "Default destination")}</h2>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-default-target">{t("默认目标", "Default target")}</label>
      <div class="s3x-ctl">
        <select class="s3x-select" id="s3x-default-target" bind:value={draft.defaultTarget}>
          <option value="">{t("（未设置）", "(not set)")}</option>
          {#each draft.targets as target (target.id)}
            <option value={target.id}>{targetLabel(target)}</option>
          {/each}
        </select>
      </div>
    </div>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-default-scheme">{t("默认方案", "Default scheme")}</label>
      <div class="s3x-ctl">
        <select class="s3x-select" id="s3x-default-scheme" bind:value={draft.defaultScheme}>
          <option value="">{t("（未设置）", "(not set)")}</option>
          {#each draft.schemes as scheme (scheme.id)}
            <option value={scheme.id}>{schemeLabel(scheme)}</option>
          {/each}
        </select>
      </div>
    </div>
    {#each actions.notebooks as notebook (notebook.id)}
      <div class="s3x-field">
        <label class="s3x-label" for={`s3x-nb-${notebook.id}`}>{notebook.name}</label>
        <div class="s3x-ctl">
          <select
            class="s3x-select"
            id={`s3x-nb-${notebook.id}`}
            value={draft.notebooks[notebook.id] ?? ""}
            on:change={(event) => {
              const value = event.currentTarget.value;
              if (value) draft.notebooks[notebook.id] = value;
              else delete draft.notebooks[notebook.id];
              draft = draft;
            }}
          >
            <option value="">{t("跟随默认目标", "Use default target")}</option>
            {#each draft.targets as target (target.id)}
              <option value={target.id}>{targetLabel(target)}</option>
            {/each}
          </select>
        </div>
      </div>
    {/each}
  </section>

  <section class="s3x-section">
    <h2 class="s3x-h">{t("导出方案", "Export schemes")}</h2>
    <div class="s3x-field">
      <label class="s3x-label" for="s3x-scheme">{t("当前方案", "Current scheme")}</label>
      <div class="s3x-ctl s3x-actions">
        <select class="s3x-select" id="s3x-scheme" bind:value={activeSchemeId}>
          {#each draft.schemes as scheme (scheme.id)}
            <option value={scheme.id}>{schemeLabel(scheme)}</option>
          {/each}
        </select>
        <button class="s3x-ghost" type="button" on:click={addScheme}>{t("新增方案", "Add scheme")}</button>
        <button
          class="s3x-danger"
          type="button"
          disabled={!activeScheme}
          on:click={() => activeScheme && removeScheme(activeScheme.id)}
        >
          {t("删除此方案", "Delete scheme")}
        </button>
      </div>
    </div>
    {#if draft.schemes.length === 0}
      <div class="s3x-empty">
        <p>{t("还没有导出方案。", "No export scheme yet.")}</p>
        <p>{t("新增一个方案来保存格式、附件和命名规则。", "Add one to store format, attachments and naming.")}</p>
      </div>
    {/if}
  </section>

  {#if activeScheme}
    <section class="s3x-section">
      <h2 class="s3x-h">{schemeLabel(activeScheme)}</h2>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-name">{t("名称", "Name")}</label>
        <div class="s3x-ctl">
          <!-- 同上：方案名称同时出现在方案下拉里。 -->
          <input
            class="s3x-input"
            id="s3x-s-name"
            value={activeScheme.name}
            on:input={(event) => {
              if (!activeScheme) return;
              activeScheme.name = event.currentTarget.value;
              draft = draft;
            }}
          />
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-target">{t("目标", "Target")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-s-target" bind:value={activeScheme.targetId}>
            <option value="">{t("按笔记本默认，未设置则用默认目标", "Notebook default, then default target")}</option>
            {#each draft.targets as target (target.id)}
              <option value={target.id}>{targetLabel(target)}</option>
            {/each}
          </select>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-format">{t("输出格式", "Format")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-s-format" bind:value={activeScheme.format}>
            <option value="md">Markdown</option>
            <option value="html">HTML</option>
            <option value="zip">ZIP</option>
          </select>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-attach">{t("附件", "Attachments")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-s-attach" bind:value={activeScheme.attachments}>
            <option value="images">{t("仅本地图片", "Local images only")}</option>
            <option value="all">{t("所有本地附件", "All local attachments")}</option>
            <option value="none">{t("不上传附件", "No attachments")}</option>
          </select>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-prefix">{t("文头前缀", "Prefix")}</label>
        <div class="s3x-ctl"><textarea class="s3x-textarea" id="s3x-s-prefix" bind:value={activeScheme.prefix}></textarea></div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-suffix">{t("文末后缀", "Suffix")}</label>
        <div class="s3x-ctl"><textarea class="s3x-textarea" id="s3x-s-suffix" bind:value={activeScheme.suffix}></textarea></div>
      </div>
      <div class="s3x-field">
        <span class="s3x-label">{t("正文处理", "Body")}</span>
        <div class="s3x-ctl s3x-actions">
          <label class="s3x-check"><input type="checkbox" bind:checked={activeScheme.title} />{t("保留标题", "Keep title")}</label>
          <label class="s3x-check"><input type="checkbox" bind:checked={activeScheme.numbering} />{t("保留编号", "Keep numbering")}</label>
          <label class="s3x-check"><input type="checkbox" bind:checked={activeScheme.frontMatter} />{t("文头元数据", "Front matter")}</label>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-refs">{t("引用", "References")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-s-refs" bind:value={activeScheme.refs}>
            <option value="link">{t("保留链接", "Keep link")}</option>
            <option value="text">{t("改为文字", "As text")}</option>
          </select>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-embeds">{t("嵌入", "Embeds")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-s-embeds" bind:value={activeScheme.embeds}>
            <option value="link">{t("保留链接", "Keep link")}</option>
            <option value="text">{t("改为文字", "As text")}</option>
          </select>
        </div>
      </div>
      <div class="s3x-field s3x-field--top">
        <label class="s3x-label" for="s3x-s-naming">{t("命名规则", "Naming")}</label>
        <div class="s3x-ctl">
          <input class="s3x-input" id="s3x-s-naming" bind:value={activeScheme.naming} />
          <p class="s3x-help">
            {t(
              "可用 {date}、{name}、{id}。{name} 不含扩展名；无论怎么写都会保留原扩展名，并额外防重名。",
              "Use {date}, {name}, {id}. {name} has no extension; the original extension is always kept and duplicates are always avoided."
            )}
          </p>
        </div>
      </div>
      <div class="s3x-field">
        <label class="s3x-label" for="s3x-s-style">{t("排版样式", "Style")}</label>
        <div class="s3x-ctl">
          <select class="s3x-select" id="s3x-s-style" bind:value={activeScheme.style}>
            <option value="plain">{t("原样", "Plain")}</option>
            <option value="article">{t("文章排版", "Article")}</option>
          </select>
        </div>
      </div>
    </section>
  {/if}
  <section class="s3x-section">
    <h2 class="s3x-h">{t('外部排版', 'External typesetting')} · bm.md</h2>
    <p class="s3x-help">{t('仅在导出时选择 bm.md 并确认后发送正文。', 'Only sends text after selecting bm.md and confirming.')}</p>
    <label class="s3x-field">{t('服务地址', 'Service URL')}<input class="s3x-input" bind:value={draft.bm.url} /></label>
    <label class="s3x-field">{t('平台', 'Platform')}
      <select class="s3x-select" bind:value={draft.bm.platform}>
        <option value="html">HTML</option><option value="wechat">{t('微信公众号', 'WeChat')}</option>
        <option value="zhihu">{t('知乎', 'Zhihu')}</option><option value="juejin">{t('掘金', 'Juejin')}</option>
      </select>
    </label>
    <details class="s3x-adv">
      <summary>{t('排版选项', 'Formatting options')}</summary>
      <label class="s3x-field">{t('预先校正', 'Lint first')}<input type="checkbox" bind:checked={draft.bm.enableLint}/></label>
      <label class="s3x-field">{t('链接转脚注', 'Footnote links')}<input type="checkbox" bind:checked={draft.bm.enableFootnoteLinks}/></label>
      <label class="s3x-field">{t('新窗口打开', 'Open in new tab')}<input type="checkbox" bind:checked={draft.bm.openLinksInNewWindow}/></label>
      <label class="s3x-field">{t('脚注标签', 'Footnote label')}<input class="s3x-input" bind:value={draft.bm.footnoteLabel}/></label>
      <label class="s3x-field">{t('引用标题', 'References')}<input class="s3x-input" bind:value={draft.bm.referenceTitle}/></label>
      <label class="s3x-field">{t('排版主题', 'Markdown theme')}<input class="s3x-input" bind:value={draft.bm.markdownStyle}/></label>
      <label class="s3x-field">{t('代码主题', 'Code theme')}<input class="s3x-input" bind:value={draft.bm.codeTheme}/></label>
      <label class="s3x-field">CSS<textarea class="s3x-textarea" bind:value={draft.bm.customCss}></textarea></label>
    </details>
  </section>
</div>
