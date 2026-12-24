import { Dialog, Menu, Plugin, getActiveEditor, getAllEditor, getFrontend, openTab, showMessage } from 'siyuan';
import type { IEventBusMap, IMenu, IProtyle } from 'siyuan';
import { manager, settings, type Context } from './actions.ts';
import { loadSettings, Vault } from './config.ts';
import { enumerate, journal, notebooks, readAsset, readCopies, type Selection } from './host.ts';
import { prepare } from './export/plan.ts';
import type { Format } from './export/deliver.ts';
import { localPath } from './export/markdown.ts';
import { message, Transfers } from './storage/transfers.ts';
import Export from './ui/Export.svelte';
import Manager from './ui/Manager.svelte';
import Settings from './ui/Settings.svelte';

const tabType = 's3-resources';
const icon = 'iconCloud';

function selectedMarkdown({ protyle, range }: IEventBusMap['open-menu-content']) {
  if (!range || range.collapsed) return undefined;
  const root = protyle.wysiwyg?.element ?? protyle.element;
  if (!root.contains(range.commonAncestorContainer)) return '';
  try {
    // cloneContents 不包含公共祖先。只补选区外壳，绝不把相邻的正文或附件交给转换器。
    let fragment: Node = range.cloneContents();
    const common = range.commonAncestorContainer;
    for (let el = common instanceof Element ? common : common.parentElement; el && el !== root; el = el.parentElement) {
      const shell = el.cloneNode(false);
      shell.appendChild(fragment);
      fragment = shell;
    }
    const box = document.createElement('div');
    box.appendChild(fragment);
    if (box.querySelector('[data-type="NodeBlockQueryEmbed"], [data-type="NodeWidget"], iframe')) return '';
    const lute = protyle.lute ?? window.Lute?.New();
    return lute?.BlockDOM2StdMd(box.innerHTML) || '';
  } catch { return ''; }
}

function currentEditor() {
  if (typeof getActiveEditor === 'function') return getActiveEditor()?.protyle;
  // 旧版无活动编辑器接口时，不在分屏窗口里猜测用户要导出的那一篇。
  const visible = getAllEditor().filter(e => e.protyle?.element?.getClientRects().length);
  if (visible.length === 1) return visible[0].protyle;
}

export default class ExportPlugin extends Plugin {
  private ctx!: Context;
  private en = false;
  private mobile = false;
  private stopped = false;
  private dialogs = new Set<Dialog>();
  private managers = new Map<Element, Manager>();
  private unsubscribe: (() => void)[] = [];
  private t = (zh: string, en: string) => this.en ? en : zh;

  async onload() {
    this.stopped = false;
    this.en = !(window.siyuan?.config?.lang || navigator.language).startsWith('zh');
    this.mobile = getFrontend().includes('mobile');
    const self = this;
    if (!this.mobile) this.addTab({ type: tabType,
      init() { self.mountManager(this.element); },
      destroy() { self.unmountManager(this.element); },
    });
    const store = journal(this.name, (key, value) => this.saveData(key, value));
    const vault = new Vault(name => this.getSecret?.(name) || '');
    const transfers = new Transfers(store, vault, () => this.refresh());
    const config = await loadSettings(store);
    if (this.stopped) return;
    this.ctx = { ...config, store, vault, transfers, confirm: this.confirmList, t: this.t,
      update: prefs => {
        this.ctx.prefs = prefs;
        for (const view of this.managers.values()) view.$set({ prefs });
      },
    };
    await transfers.restore();
    if (this.stopped) return;
    this.menus();
    this.addCommand({ langKey: 'copyMarkdown', hotkey: '⇧⌘M', callback: () => this.current('md') });
    this.addCommand({ langKey: 'exportDocument', callback: () => this.current() });
    this.addCommand({ langKey: 'uploadAttachments', callback: () => this.current('assets') });
    this.addCommand({ langKey: 'manageResources', callback: () => this.openManager() });
    const button = this.addTopBar({ icon, title: this.displayName, position: 'right', callback: () => {
      const menu = new Menu(this.name);
      const editor = currentEditor();
      const items = this.items({ mode: 'current', ids: [editor?.block.rootID || ''], notebookId: editor?.notebookId }, true);
      for (const item of items) menu.addItem(item);
      menu.addSeparator();
      menu.addItem({ label: this.t('资源与任务', 'Resources and tasks'), icon: 'iconFiles', click: () => this.openManager() });
      menu.addItem({ label: this.t('设置', 'Settings'), icon: 'iconSettings', click: () => this.openSetting() });
      const rect = button.getBoundingClientRect();
      if (this.mobile) menu.fullscreen('bottom');
      else menu.open({ x: rect.right, y: rect.bottom, isLeft: true });
    } });
  }

  async onDataChanged() {
    const next = await loadSettings(this.ctx.store);
    this.ctx.legacy = next.legacy;
    if (JSON.stringify(this.ctx.prefs) !== JSON.stringify(next.prefs)) {
      this.ctx.vault.session.clear();
      this.ctx.update(next.prefs);
    }
    await this.ctx.transfers.restore();
  }

  onunload() {
    this.stopped = true;
    for (const off of this.unsubscribe.splice(0)) off();
    this.ctx?.transfers.stop();
    for (const dialog of this.dialogs) dialog.destroy();
    for (const el of this.managers.keys()) this.unmountManager(el);
  }

  private report = (error: unknown) => {
    // showMessage 按 HTML 解释文本，错误不能拼入宿主标记。
    const text = document.createElement('span');
    text.textContent = message(error);
    if (!this.stopped) showMessage(text.innerHTML, 5000, 'error');
  };

  // small 用于确认框；large 只给内容较宽的设置页，其余对话框保持原尺寸。
  private dialog(title: string, close: () => void, size: 'small' | 'medium' | 'large' = 'medium') {
    if (this.stopped) throw new Error(this.t('插件已停用。', 'Plugin disabled.'));
    const dialog = new Dialog({ title, content: '<div class="s3x-host"></div>',
      width: this.mobile ? '94vw' : { small: 'min(540px, 94vw)', medium: 'min(790px, 94vw)', large: 'min(1120px, 96vw)' }[size],
      height: size === 'small' ? undefined : size === 'large' ? 'min(880px, 92vh)' : 'min(740px, 86vh)',
      destroyCallback: () => { this.dialogs.delete(dialog); close(); },
    });
    this.dialogs.add(dialog);
    return { dialog, target: dialog.element.querySelector<HTMLElement>('.s3x-host')! };
  }

  private confirmList = (title: string, detail: string) => new Promise<void>((resolve, reject) => {
    let accepted = false;
    const { dialog, target } = this.dialog(title, () => {
      if (!accepted) reject(new Error(this.t('已取消。', 'Cancelled.')));
    }, 'small');
    const body = document.createElement('div');
    body.className = 's3x-confirm';
    body.textContent = detail;
    const actions = document.createElement('div');
    actions.className = 's3x-actions';
    const cancel = document.createElement('button'), accept = document.createElement('button');
    cancel.className = 's3x-ghost'; accept.className = 's3x-btn';
    cancel.textContent = this.t('取消', 'Cancel'); accept.textContent = this.t('确认', 'Confirm');
    cancel.onclick = () => dialog.destroy();
    accept.onclick = () => { accepted = true; dialog.destroy(); resolve(); };
    actions.append(cancel, accept);
    target.append(body, actions);
    cancel.focus();
  });

  openSetting() {
    void notebooks().then(books => {
      let panel: Settings;
      const { target } = this.dialog(this.t('S3 导出设置', 'S3 export settings'), () => panel?.$destroy(), 'large');
      panel = new Settings({ target, props: { en: this.en, prefs: this.ctx.prefs,
        actions: settings(this.ctx, books.filter(b => !b.closed && !b.encrypted)) } });
    }).catch(this.report);
  }

  private openManager() {
    const title = this.t('S3 资源与任务', 'S3 resources and tasks');
    if (this.mobile) {
      const { target } = this.dialog(title, () => this.unmountManager(target));
      this.mountManager(target);
    } else {
      void openTab({ app: this.app, custom: { id: this.name + tabType, icon, title } }).catch(this.report);
    }
  }

  private mountManager(target: Element) {
    if (this.stopped || this.managers.has(target)) return;
    target.classList.add('s3x-host');
    const actions = manager(this.ctx, { settings: () => this.openSetting(),
      exportCurrent: mode => this.exportCurrent(mode),
    });
    const view = new Manager({ target, props: { actions, en: this.en, prefs: this.ctx.prefs } });
    this.managers.set(target, view);
    this.refresh();
  }

  private unmountManager(target: Element) {
    this.managers.get(target)?.$destroy();
    this.managers.delete(target);
  }

  private refresh() {
    if (!this.managers.size) return;
    const rows = [...this.ctx.transfers.rows.values()].sort((a, b) => b.date - a.date);
    for (const view of this.managers.values()) view.$set({
      resources: rows.filter(r => r.state === 'done'), tasks: rows.filter(r => r.state !== 'done'),
    });
  }

  private current(format?: Format) { void this.exportCurrent('current', format).catch(this.report); }
  private async exportCurrent(mode: 'current' | 'branch' | 'notebook', format?: Format) {
    const editor = currentEditor();
    return this.start({ mode, ids: [editor?.block.rootID || ''], notebookId: editor?.notebookId }, format, true);
  }

  private async start(input: Selection, format?: Format, track = false) {
    const { prefs, transfers } = this.ctx;
    if (input.mode === 'selection' && !input.text?.trim()) {
      throw new Error(this.t('无法安全转换选区，请改用块菜单导出。', 'Cannot convert the selection. Export from the block menu instead.'));
    }
    if (!input.ids[0] && !input.notebookId) throw new Error(this.t('请打开一篇文档，或从文档树右键导出。', 'Open a document or use the document tree menu.'));
    let closed = false;
    const check = () => {
      if (closed || this.stopped || prefs !== this.ctx.prefs || (track && currentEditor()?.block.rootID !== input.ids[0])) {
        throw new Error(this.t('文档或设置已变化，请重新打开导出清单。', 'Document or settings changed. Reopen the export.'));
      }
    };
    check();
    const { docs: sources, skipped } = await enumerate(input);
    check();
    if (skipped || sources.length > 1 || sources[0].encrypted || ['branch', 'notebook'].includes(input.mode)) {
      const title = sources[0].encrypted ? this.t('单独导出已解锁内容？', 'Export unlocked content?') : this.t('核对导出范围', 'Review scope');
      await this.confirmList(title, [this.t('将读取以下文档，暂不上传。已排除：', 'Read locally first. Excluded: ') + skipped,
        ...sources.map(d => [...d.parents, d].map(node => node.title).join(' / '))].join('\n'));
      check();
    }
    const scheme = prefs.schemes.find(s => s.id === prefs.defaultScheme);
    if (!scheme) throw new Error(this.t('请先设置默认导出方案。', 'Select a default scheme in settings.'));
    const docs = await readCopies(sources);
    const groups = await prepare(docs, scheme, prefs, readAsset);
    check();
    if (input.mode === 'attachment') {
      const g = groups[0];
      if (g.assets.length !== 1 || g.assets[0].remote) throw new Error(this.t('请选择一个本地附件。', 'Select one local file.'));
      const a = g.assets[0];
      a.selected = !!g.target && (g.target.provider !== 'piclist' || a.image);
    }
    let panel: Export;
    const { target, dialog } = this.dialog(this.t('导出副本', 'Export a copy'), () => { closed = true; panel?.$destroy(); });
    const native = docs.length === 1 && input.mode === 'current' && !sources[0].encrypted;
    const initial = docs.length > 1 && format !== 'assets' ? 'zip' : format || scheme.format;
    panel = new Export({ target, props: { prefs, sources, docs, groups, transfers, check, initial, native,
      desktop: getFrontend().startsWith('desktop'), en: this.en, confirm: this.confirmList,
      finish: note => { check(); dialog.destroy(); showMessage(note); },
    } });
  }

  private items(input: Selection, track = false): IMenu[] {
    const item = (label: string, format?: Format, mode = input.mode): IMenu => ({ label,
      click: () => this.start({ ...input, mode }, format, track).catch(this.report),
    });
    if (input.mode === 'attachment') return [item(this.t('上传此附件', 'Upload this attachment'), 'assets')];
    if (input.mode === 'notebook') return [item(this.t('导出整本笔记本', 'Export notebook'), 'zip')];
    const items = [item(this.t('导出副本…', 'Export a copy…')), item(this.t('仅上传附件', 'Upload attachments only'), 'assets')];
    if (input.ids.length === 1 || input.mode === 'blocks') {
      items.unshift(item(this.t('复制 Markdown', 'Copy Markdown'), 'md'));
      items.push(item(this.t('外部排版 · bm.md', 'Typeset · bm.md'), 'bm'));
    }
    if (input.mode === 'current') items.push(item(this.t('包含子文档', 'Include subdocuments'), 'zip', 'branch'));
    return items;
  }

  private menus() {
    const on = <K extends keyof IEventBusMap>(key: K, fn: (detail: IEventBusMap[K]) => void) => {
      const handle = (e: CustomEvent<IEventBusMap[K]>) => fn(e.detail);
      this.eventBus.on(key, handle);
      this.unsubscribe.push(() => this.eventBus.off(key, handle));
    };
    const add = (menu: { addItem(item: IMenu): void }, selection: Selection, track = false) => {
      if (selection.ids.length || selection.notebookId) menu.addItem({ icon, label: this.displayName, submenu: this.items(selection, track) });
    };
    on('open-menu-doctree', ({ menu, elements, type, items }) => {
      const ids = items?.length ? items.map(i => i.id) : Array.from(elements, el => el.dataset.nodeId || '');
      if (type === 'notebook') add(menu, { ids: [], mode: 'notebook', notebookId: items?.[0]?.notebookId || ids[0] });
      else if (type !== 'notebooks' && type !== 'items' && ids.every(Boolean)) add(menu, { ids, mode: 'current', notebookId: items?.length === 1 ? items[0].notebookId : undefined });
    });
    const editorMenu = (detail: IEventBusMap['click-editortitleicon'] | IEventBusMap['open-menu-content'], text?: string) => {
      const { protyle, menu } = detail;
      if (protyle.block.rootID) add(menu, { ids: [protyle.block.rootID], notebookId: protyle.notebookId,
        mode: text === undefined ? 'current' : 'selection', text }, true);
    };
    on('click-editortitleicon', detail => editorMenu(detail));
    on('open-menu-content', detail => editorMenu(detail, selectedMarkdown(detail)));
    on('click-blockicon', ({ menu, blockElements, protyle }) => {
      const ids = Array.from(blockElements, b => b.dataset.nodeId || '');
      if (ids.every(Boolean)) add(menu, { ids, mode: 'blocks', notebookId: protyle.notebookId });
    });
    const asset = ({ menu, protyle, element }: { menu: IEventBusMap['open-menu-image']['menu']; protyle: IProtyle; element: HTMLElement }) => {
      const node = element.querySelector('img') || element;
      const raw = node.getAttribute('data-src') || node.getAttribute('data-href') || node.getAttribute('src') || node.getAttribute('href') || '';
      if (!protyle.block.rootID || !localPath(raw.replace(/^\.?\//, '')) || /[<>\r\n]/.test(raw)) return;
      add(menu, { ids: [protyle.block.rootID], mode: 'attachment', notebookId: protyle.notebookId, text: '[file](<' + raw + '>)' }, true);
    };
    on('open-menu-image', asset);
    on('open-menu-link', asset);
  }
}
