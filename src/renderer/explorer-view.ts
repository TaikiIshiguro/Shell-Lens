// 左側: エクスプローラー風の画面（サーバ上のフォルダ・ファイルの一覧と操作）

import { h, svg } from './dom';
import { icons } from './icons';
import { showError, confirmDialog, promptName, chmodDialog } from './dialogs';
import { ContextMenu, MenuItem } from './context-menu';
import { TerminalView } from './terminal-view';
import { t, getLanguage } from '../shared/i18n';
import { dq, joinPath, parentPath, baseName } from '../shared/shell';
import type { FileEntry, OpResult, Settings } from '../shared/types';

type SortKey = 'name' | 'mtime' | 'type' | 'size' | 'mode' | 'owner';

/** アプリ内のクリップボード（コピーしたサーバ上のパス） */
let clipboardPaths: string[] = [];

export class ExplorerView {
  readonly el = h('div', { class: 'view explorer-view' });
  cwd = '/';
  private entries: FileEntry[] = [];
  private visible: FileEntry[] = [];
  private selected = new Set<string>();
  private anchor: string | null = null;
  private sortKey: SortKey = 'name';
  private sortAsc = true;
  private backStack: string[] = [];
  private forwardStack: string[] = [];
  private lastLoaded = 0;
  /** 接続後に一度でも一覧を読み込んだか（最初の表示は「戻る」の履歴に入れない） */
  private hasLoaded = false;
  private loading: Promise<void> | null = null;
  private menu = new ContextMenu();

  // 画面部品
  private address = h('input', { class: 'address', type: 'text', spellcheck: 'false', 'aria-label': 'path' });
  private tbody = h('tbody');
  private listWrap = h('div', { class: 'list-wrap', tabindex: '0' });
  private statusText = h('span');
  private toolbarButtons: Record<string, HTMLButtonElement> = {};
  private hiddenToggle = h('input', { type: 'checkbox' });

  /** ファイルをエディタで開くとき */
  onOpenFile: (path: string) => void = () => {};
  /** 隠しファイル表示の切り替えを保存するとき */
  onSettingsChange: (patch: Partial<Settings>) => void = () => {};

  constructor(
    private terminal: TerminalView,
    private settings: Settings,
  ) {
    this.build();
  }

  // ---------------- 画面の組み立て ----------------

  private build(): void {
    const tb = (key: string, icon: string, label: string, action: () => void, showLabel = true) => {
      const b = h('button', { class: 'tool', title: label, 'aria-label': label, onclick: action }, svg(icon), showLabel && h('span', {}, label));
      this.toolbarButtons[key] = b;
      return b;
    };

    const nav = h(
      'div',
      { class: 'nav-bar' },
      tb('back', icons.back, t('ex.back'), () => this.goBack(), false),
      tb('forward', icons.forward, t('ex.forward'), () => this.goForward(), false),
      tb('up', icons.up, t('ex.up'), () => this.navigate(parentPath(this.cwd)), false),
      tb('refresh', icons.refresh, t('ex.refresh'), () => this.refresh(), false),
      this.address,
    );
    this.address.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const p = this.address.value.trim();
        if (p) this.navigate(p.startsWith('/') ? p : joinPath(this.cwd, p));
      } else if (e.key === 'Escape') {
        this.address.value = this.cwd;
        this.listWrap.focus();
      }
    });

    this.hiddenToggle.checked = this.settings.showHiddenFiles;
    this.hiddenToggle.addEventListener('change', () => {
      this.onSettingsChange({ showHiddenFiles: this.hiddenToggle.checked });
      this.renderList();
    });

    const commands = h(
      'div',
      { class: 'command-bar' },
      tb('newFolder', icons.newFolder, t('ex.newFolder'), () => this.newFolder()),
      tb('newFile', icons.newFile, t('ex.newFile'), () => this.newFile()),
      h('span', { class: 'sep' }),
      tb('copy', icons.copy, t('ex.copy'), () => this.copy()),
      tb('paste', icons.paste, t('ex.paste'), () => this.paste()),
      tb('rename', icons.rename, t('ex.rename'), () => this.rename()),
      tb('delete', icons.delete, t('ex.delete'), () => this.remove()),
      tb('chmod', icons.chmod, t('ex.chmod'), () => this.chmod()),
      h('span', { class: 'sep' }),
      tb('download', icons.download, t('ex.download'), () => this.download()),
      tb('upload', icons.upload, t('ex.upload'), () => this.upload()),
      h('span', { class: 'spacer' }),
      h('label', { class: 'check small' }, this.hiddenToggle, t('ex.hidden')),
    );

    const col = (key: SortKey, label: string, cls: string) =>
      h('th', { class: cls, onclick: () => this.sortBy(key), 'data-key': key }, label, h('span', { class: 'sort-mark' }));
    const table = h(
      'table',
      { class: 'file-table' },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          col('name', t('ex.colName'), 'c-name'),
          col('mtime', t('ex.colDate'), 'c-date'),
          col('type', t('ex.colType'), 'c-type'),
          col('size', t('ex.colSize'), 'c-size'),
          col('mode', t('ex.colMode'), 'c-mode'),
          col('owner', t('ex.colOwner'), 'c-owner'),
        ),
      ),
      this.tbody,
    );
    this.listWrap.replaceChildren(table);
    this.bindListEvents();

    this.el.replaceChildren(nav, commands, this.listWrap, h('div', { class: 'ex-status' }, this.statusText));
  }

  /** 言語変更時に作り直す */
  rebuild(): void {
    this.build();
    this.renderList();
  }

  private bindListEvents(): void {
    const rowName = (e: Event) => (e.target as HTMLElement).closest('tr')?.dataset.name;

    this.tbody.addEventListener('mousedown', (e) => {
      const name = rowName(e);
      if (name === undefined) return;
      if (e.button === 2 && this.selected.has(name)) return; // 右クリックは選択を保つ
      this.clickSelect(name, e.ctrlKey, e.shiftKey);
    });
    this.listWrap.addEventListener('mousedown', (e) => {
      if (!(e.target as HTMLElement).closest('tr[data-name]') && !(e.target as HTMLElement).closest('thead')) {
        this.selected.clear();
        this.updateSelection();
      }
    });
    this.tbody.addEventListener('dblclick', (e) => {
      const name = rowName(e);
      const entry = this.entries.find((x) => x.name === name);
      if (entry) this.open(entry);
    });
    this.listWrap.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.showContextMenu(e.clientX, e.clientY, rowName(e) !== undefined);
    });
    this.listWrap.addEventListener('keydown', (e) => this.onKey(e));

    // Windows のエクスプローラーからファイルをドロップしてサーバへ送信する
    this.listWrap.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        this.listWrap.classList.add('drop-target');
      }
    });
    this.listWrap.addEventListener('dragleave', () => this.listWrap.classList.remove('drop-target'));
    this.listWrap.addEventListener('drop', (e) => {
      e.preventDefault();
      this.listWrap.classList.remove('drop-target');
      const files = Array.from(e.dataTransfer?.files ?? []);
      const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean);
      if (paths.length > 0) this.upload(paths);
    });
  }

  // ---------------- 一覧の表示 ----------------

  private renderList(): void {
    const showHidden = this.hiddenToggle.checked;
    this.visible = this.entries.filter((e) => showHidden || !e.name.startsWith('.'));
    const dir = (e: FileEntry) => (e.type === 'dir' || e.linkToDir ? 0 : 1);
    const cmp = (a: FileEntry, b: FileEntry): number => {
      switch (this.sortKey) {
        case 'mtime':
          return a.mtime - b.mtime;
        case 'size':
          return a.size - b.size;
        case 'type':
          return typeLabel(a).localeCompare(typeLabel(b));
        case 'mode':
          return a.mode.localeCompare(b.mode);
        case 'owner':
          return a.owner.localeCompare(b.owner);
        default:
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      }
    };
    // フォルダを先に並べる（Windows と同じ）
    this.visible.sort((a, b) => dir(a) - dir(b) || (this.sortAsc ? 1 : -1) * cmp(a, b) || a.name.localeCompare(b.name));

    const rows = this.visible.map((e) => {
      const isDir = e.type === 'dir' || e.linkToDir;
      const icon = svg(isDir ? icons.folder : e.type === 'other' ? icons.other : icons.file);
      if (e.type === 'link') icon.insertAdjacentHTML('beforeend', icons.linkBadge);
      return h(
        'tr',
        { 'data-name': e.name, class: this.selected.has(e.name) ? 'selected' : '' },
        h('td', { class: 'c-name', title: e.type === 'link' ? `${e.name} → ${e.linkTarget}` : e.name }, icon, h('span', {}, e.name)),
        h('td', { class: 'c-date' }, formatDate(e.mtime)),
        h('td', { class: 'c-type' }, typeLabel(e)),
        h('td', { class: 'c-size' }, isDir ? '' : formatSize(e.size)),
        h('td', { class: 'c-mode', title: e.mode }, modeString(e)),
        h('td', { class: 'c-owner' }, `${e.owner}:${e.group}`),
      );
    });
    if (rows.length === 0) {
      rows.push(h('tr', { class: 'empty' }, h('td', { colspan: '6' }, t('ex.empty'))));
    }
    this.tbody.replaceChildren(...rows);
    this.listWrap.querySelectorAll('th').forEach((th) => {
      const mark = th.querySelector('.sort-mark');
      if (mark) mark.textContent = th.dataset.key === this.sortKey ? (this.sortAsc ? ' ▲' : ' ▼') : '';
    });
    this.address.value = this.cwd;
    this.updateSelection();
  }

  private updateSelection(): void {
    this.tbody.querySelectorAll('tr[data-name]').forEach((tr) => {
      tr.classList.toggle('selected', this.selected.has((tr as HTMLElement).dataset.name!));
    });
    const n = this.selected.size;
    this.statusText.textContent = t('ex.items', { n: this.visible.length }) + (n > 0 ? '　' + t('ex.selected', { n }) : '');
    const b = this.toolbarButtons;
    b.back.disabled = this.backStack.length === 0;
    b.forward.disabled = this.forwardStack.length === 0;
    b.up.disabled = this.cwd === '/';
    b.copy.disabled = n === 0;
    b.paste.disabled = clipboardPaths.length === 0;
    b.rename.disabled = n !== 1;
    b.delete.disabled = n === 0;
    b.chmod.disabled = n === 0;
    b.download.disabled = n === 0;
  }

  private sortBy(key: SortKey): void {
    if (this.sortKey === key) this.sortAsc = !this.sortAsc;
    else {
      this.sortKey = key;
      this.sortAsc = true;
    }
    this.renderList();
  }

  // ---------------- 選択 ----------------

  private clickSelect(name: string, ctrl: boolean, shift: boolean): void {
    if (shift && this.anchor) {
      const names = this.visible.map((e) => e.name);
      const [a, b] = [names.indexOf(this.anchor), names.indexOf(name)].sort((x, y) => x - y);
      if (!ctrl) this.selected.clear();
      names.slice(a, b + 1).forEach((n) => this.selected.add(n));
    } else if (ctrl) {
      if (this.selected.has(name)) this.selected.delete(name);
      else this.selected.add(name);
      this.anchor = name;
    } else {
      this.selected = new Set([name]);
      this.anchor = name;
    }
    this.updateSelection();
  }

  private selectedEntries(): FileEntry[] {
    return this.visible.filter((e) => this.selected.has(e.name));
  }

  private onKey(e: KeyboardEvent): void {
    const names = this.visible.map((x) => x.name);
    const current = this.anchor ? names.indexOf(this.anchor) : -1;
    const move = (i: number) => {
      const idx = Math.max(0, Math.min(names.length - 1, i));
      if (names[idx] === undefined) return;
      this.clickSelect(names[idx], false, e.shiftKey);
      if (!e.shiftKey) this.anchor = names[idx];
      this.tbody.querySelector(`tr[data-name="${CSS.escape(names[idx])}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    const key = e.key;
    if (key === 'ArrowDown') move(current + 1);
    else if (key === 'ArrowUp') move(current - 1);
    else if (key === 'Home') move(0);
    else if (key === 'End') move(names.length - 1);
    else if (key === 'Enter') {
      const sel = this.selectedEntries();
      if (sel.length === 1) this.open(sel[0]);
    } else if (key === 'Delete') this.remove();
    else if (key === 'F2') this.rename();
    else if (key === 'F5') this.refresh();
    else if (key === 'Backspace' || (e.altKey && key === 'ArrowLeft')) this.goBack();
    else if (e.altKey && key === 'ArrowRight') this.goForward();
    else if (e.altKey && key === 'ArrowUp') this.navigate(parentPath(this.cwd));
    else if (e.ctrlKey && key.toLowerCase() === 'c') this.copy();
    else if (e.ctrlKey && key.toLowerCase() === 'v') this.paste();
    else if (e.ctrlKey && key.toLowerCase() === 'a') {
      this.selected = new Set(names);
      this.updateSelection();
    } else return;
    e.preventDefault();
  }

  // ---------------- フォルダ移動 ----------------

  /**
   * フォルダを表示する。
   * fromGui が true のときは、ターミナルにも cd と ls を入力する（GUI → CLI の連動）。
   */
  async navigate(path: string | null, opts: { fromGui?: boolean; history?: boolean } = {}): Promise<boolean> {
    const fromGui = opts.fromGui ?? true;
    const prev = this.cwd;
    const res = await window.api.list(path);
    if (!res.ok || !res.value) {
      await showError(res.error ?? '');
      this.address.value = this.cwd;
      return false;
    }
    const next = res.value.path;
    if (next !== prev && opts.history !== false && this.hasLoaded) {
      this.backStack.push(prev);
      this.forwardStack = [];
    }
    const samePlace = next === prev && this.hasLoaded;
    this.hasLoaded = true;
    this.cwd = next;
    this.entries = res.value.entries;
    this.lastLoaded = Date.now();
    if (!samePlace) {
      this.selected.clear();
      this.anchor = null;
    } else {
      // 再読み込み後も、まだ存在する項目の選択は保つ
      const names = new Set(this.entries.map((e) => e.name));
      this.selected.forEach((n) => names.has(n) || this.selected.delete(n));
    }
    this.renderList();

    if (fromGui && !samePlace) {
      const cmd = cdCommand(prev, next);
      if (!this.terminal.typeCommands([cmd, 'ls'])) {
        this.setStatusNote(t('status.termBusy'));
      }
    }
    return true;
  }

  refresh(): Promise<boolean> {
    return this.navigate(this.cwd, { fromGui: false });
  }

  /** ターミナル側でフォルダが変わった・コマンドが実行されたとき（CLI → GUI の連動） */
  syncFromCli(path: string): void {
    if (this.loading) return;
    // GUI 操作の直後に通知が来た場合は、読み直しを省略する
    if (path === this.cwd && Date.now() - this.lastLoaded < 1000) return;
    this.loading = this.navigate(path, { fromGui: false }).then(() => {
      this.loading = null;
    });
  }

  private goBack(): void {
    const p = this.backStack.pop();
    if (p === undefined) return;
    this.forwardStack.push(this.cwd);
    this.navigate(p, { history: false });
  }

  private goForward(): void {
    const p = this.forwardStack.pop();
    if (p === undefined) return;
    this.backStack.push(this.cwd);
    this.navigate(p, { history: false });
  }

  /** 接続直後の初期化 */
  reset(): void {
    this.cwd = '/';
    this.hasLoaded = false;
    this.entries = [];
    this.backStack = [];
    this.forwardStack = [];
    this.selected.clear();
    this.renderList();
  }

  private open(entry: FileEntry): void {
    const p = joinPath(this.cwd, entry.name);
    if (entry.type === 'dir' || entry.linkToDir) this.navigate(p);
    else if (entry.type === 'file' || entry.type === 'link') this.onOpenFile(p);
  }

  private noteTimer = 0;
  private setStatusNote(text: string): void {
    const note = h('span', { class: 'status-note' }, '　' + text);
    this.statusText.after(note);
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => note.remove(), 5000);
  }

  // ---------------- 操作（ツールバー・右クリックメニュー） ----------------

  /** 操作結果をターミナルに表示し、エラーなら知らせ、一覧を更新する */
  private async after(res: OpResult): Promise<boolean> {
    this.terminal.log(res.commands);
    if (!res.ok && res.error) await showError(res.error);
    await this.refresh();
    this.listWrap.focus();
    return res.ok;
  }

  private names(): Set<string> {
    return new Set(this.entries.map((e) => e.name));
  }

  async newFolder(): Promise<void> {
    const name = await promptName(t('dlg.newFolderTitle'), uniqueDefault(t('dlg.defaultFolder'), this.names()), this.names());
    if (!name) return;
    if (await this.after(await window.api.mkdir(this.cwd, name))) this.selectOnly(name);
  }

  async newFile(): Promise<void> {
    const name = await promptName(t('dlg.newFileTitle'), uniqueDefault(t('dlg.defaultFile'), this.names()), this.names());
    if (!name) return;
    if (await this.after(await window.api.newFile(this.cwd, name))) this.selectOnly(name);
  }

  async rename(): Promise<void> {
    const [entry] = this.selectedEntries();
    if (!entry || this.selected.size !== 1) return;
    const name = await promptName(t('dlg.renameTitle'), entry.name, this.names());
    if (!name || name === entry.name) return;
    if (await this.after(await window.api.rename(this.cwd, entry.name, name))) this.selectOnly(name);
  }

  copy(): void {
    const sel = this.selectedEntries();
    if (sel.length === 0) return;
    clipboardPaths = sel.map((e) => joinPath(this.cwd, e.name));
    this.updateSelection();
  }

  async paste(): Promise<void> {
    if (clipboardPaths.length === 0) return;
    await this.after(await window.api.copy(clipboardPaths, this.cwd));
  }

  /** 削除。必ず確認ダイアログを表示する（サーバにはごみ箱がないため） */
  async remove(): Promise<void> {
    const sel = this.selectedEntries();
    if (sel.length === 0) return;
    const message = h(
      'div',
      {},
      h('p', { class: 'dialog-message' }, sel.length === 1 ? t('dlg.deleteOne', { name: sel[0].name }) : t('dlg.deleteMany', { n: sel.length })),
      sel.length > 1 && h('ul', { class: 'name-list' }, ...sel.slice(0, 10).map((e) => h('li', {}, e.name)), sel.length > 10 && h('li', {}, '…')),
      h('p', { class: 'warn-text' }, t('dlg.deleteWarn')),
    );
    if (!(await confirmDialog(t('dlg.deleteTitle'), message, t('dlg.deleteBtn'), true))) return;
    const items = sel.map((e) => ({ name: e.name, isDir: e.type === 'dir' }));
    await this.after(await window.api.remove(this.cwd, items));
  }

  async chmod(): Promise<void> {
    const sel = this.selectedEntries();
    if (sel.length === 0) return;
    const label = sel.length === 1 ? sel[0].name : t('ex.selected', { n: sel.length });
    const r = await chmodDialog(label, sel[0].mode, sel.some((e) => e.type === 'dir'));
    if (!r) return;
    await this.after(await window.api.chmod(this.cwd, sel.map((e) => e.name), r.mode, r.recursive));
  }

  async download(): Promise<void> {
    const sel = this.selectedEntries();
    if (sel.length === 0) return;
    const res = await window.api.download(this.cwd, sel.map((e) => e.name));
    this.terminal.log(res.commands);
    if (!res.ok && res.error) await showError(res.error);
  }

  async upload(paths: string[] | null = null): Promise<void> {
    await this.after(await window.api.upload(this.cwd, paths));
  }

  private selectOnly(name: string): void {
    this.selected = new Set([name]);
    this.anchor = name;
    this.updateSelection();
    this.tbody.querySelector(`tr[data-name="${CSS.escape(name)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  private showContextMenu(x: number, y: number, onItem: boolean): void {
    const n = this.selected.size;
    const sel = this.selectedEntries();
    const items: MenuItem[] = [];
    if (onItem) {
      items.push({ label: t('ex.open'), action: () => sel[0] && this.open(sel[0]), disabled: n !== 1, bold: true }, 'sep');
    }
    items.push(
      {
        label: t('ex.new'),
        submenu: [
          { label: t('ex.newFolder'), icon: icons.newFolder, action: () => this.newFolder() },
          { label: t('ex.newFile'), icon: icons.newFile, action: () => this.newFile() },
        ],
      },
      'sep',
      { label: t('ex.copy'), icon: icons.copy, action: () => this.copy(), disabled: n === 0, shortcut: 'Ctrl+C' },
      { label: t('ex.paste'), icon: icons.paste, action: () => this.paste(), disabled: clipboardPaths.length === 0, shortcut: 'Ctrl+V' },
      { label: t('ex.rename'), icon: icons.rename, action: () => this.rename(), disabled: n !== 1, shortcut: 'F2' },
      { label: t('ex.delete'), icon: icons.delete, action: () => this.remove(), disabled: n === 0, shortcut: 'Delete' },
      'sep',
      { label: t('ex.download'), icon: icons.download, action: () => this.download(), disabled: n === 0 },
      { label: t('ex.upload'), icon: icons.upload, action: () => this.upload() },
      'sep',
      { label: t('ex.chmod'), icon: icons.chmod, action: () => this.chmod(), disabled: n === 0 },
      'sep',
      { label: t('ex.refresh'), icon: icons.refresh, action: () => this.refresh(), shortcut: 'F5' },
    );
    this.menu.show(x, y, items);
  }

  focus(): void {
    this.listWrap.focus();
  }
}

// ---------------- 表示用の補助関数 ----------------

/** GUI のフォルダ移動に対応する cd コマンド（なるべく短い形にする） */
function cdCommand(from: string, to: string): string {
  if (to === parentPath(from) && from !== '/') return 'cd ..';
  if (parentPath(to) === from && to !== '/') return `cd ${dq(baseName(to))}`;
  return `cd ${dq(to)}`;
}

function uniqueDefault(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  for (let i = 2; ; i++) {
    const c = `${stem} (${i})${ext}`;
    if (!taken.has(c)) return c;
  }
}

function typeLabel(e: FileEntry): string {
  if (e.type === 'dir' || e.linkToDir) return t('ex.typeDir') + (e.type === 'link' ? ` (${t('ex.typeLink')})` : '');
  if (e.type === 'other') return t('ex.typeOther');
  const dot = e.name.lastIndexOf('.');
  const ext = dot > 0 ? e.name.slice(dot + 1).toUpperCase() + ' ' : '';
  return ext + t('ex.typeFile') + (e.type === 'link' ? ` (${t('ex.typeLink')})` : '');
}

/** ls -l と同じ形式の権限表示（例: drwxr-xr-x） */
function modeString(e: FileEntry): string {
  const head = e.type === 'dir' ? 'd' : e.type === 'link' ? 'l' : '-';
  const digits = e.mode.slice(-3).split('').map(Number);
  return head + digits.map((d) => (d & 4 ? 'r' : '-') + (d & 2 ? 'w' : '-') + (d & 1 ? 'x' : '-')).join('');
}

function formatDate(sec: number): string {
  const d = new Date(sec * 1000);
  return d.toLocaleString(getLanguage() === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.ceil(n / 1024).toLocaleString()} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

