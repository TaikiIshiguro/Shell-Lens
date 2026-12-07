// 画面全体のとりまとめ（renderer のエントリーポイント）。
//
// 画面構成:
//   ┌ 接続情報バー（サーバ名・IPアドレス・ユーザー） ┐
//   ├ 左: 接続画面 / エクスプローラー / エディタ │ 右: ターミナル ┤
//   └ ステータスバー（転送状況など）               ┘
// メニューバーは Windows 標準のもの（main.ts で作成）を使う。

import '@xterm/xterm/css/xterm.css';
import './styles/app.css';
import { h, svg } from './dom';
import { icons } from './icons';
import { TerminalView } from './terminal-view';
import { ConnectView } from './connect-view';
import { ExplorerView } from './explorer-view';
import { EditorPane } from './editor-view';
import { confirmDialog, showInfo, settingsDialog } from './dialogs';
import { t, setLanguage } from '../shared/i18n';
import type { ConnectionInfo, Settings, ShellLensApi } from '../shared/types';

declare global {
  interface Window {
    api: ShellLensApi;
  }
}

async function main(): Promise<void> {
  let settings: Settings = await window.api.getSettings();
  setLanguage(settings.language);
  document.documentElement.lang = settings.language;
  const version = await window.api.getVersion();

  // ---------------- 画面の骨組み ----------------
  const barState = h('span', { class: 'state-dot' });
  const barFields = h('div', { class: 'bar-fields' });
  const connbar = h('header', { class: 'connbar' }, svg(icons.server), barState, barFields);

  const left = h('section', { class: 'pane-left' });
  const termHost = h('div', { class: 'term-host' });
  const right = h('section', { class: 'pane-right' }, termHost);
  const splitter = h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'vertical' });
  const statusMsg = h('span', { class: 'status-msg' });
  const transferMsg = h('span', { class: 'transfer-msg' });
  const statusbar = h('footer', { class: 'statusbar' }, statusMsg, transferMsg);
  document.body.append(connbar, h('main', { class: 'split' }, left, splitter, right), statusbar);

  const terminal = new TerminalView(termHost, settings);
  const connectView = new ConnectView();
  const explorer = new ExplorerView(terminal, settings);
  const editor = new EditorPane(terminal, () => settings.editorFontSize);
  left.append(connectView.el, explorer.el, editor.el);

  let conn: ConnectionInfo | null = null;

  function show(view: 'connect' | 'explorer' | 'editor'): void {
    connectView.el.hidden = view !== 'connect';
    explorer.el.hidden = view !== 'explorer';
    editor.el.hidden = view !== 'editor';
    if (view === 'explorer') explorer.focus();
  }

  function updateBar(): void {
    barState.classList.toggle('on', conn !== null);
    const field = (label: string, value: string) => h('span', { class: 'bar-field' }, h('span', { class: 'bar-label' }, label), h('span', { class: 'bar-value' }, value));
    if (conn) {
      barFields.replaceChildren(
        field(t('bar.server'), conn.serverName),
        field(t('bar.ip'), conn.ip + (conn.port !== 22 ? `:${conn.port}` : '')),
        field(t('bar.user'), conn.username),
      );
    } else {
      barFields.replaceChildren(h('span', { class: 'bar-value muted' }, t('bar.notConnected')));
    }
  }

  async function saveSettings(next: Settings): Promise<void> {
    settings = next;
    await window.api.saveSettings(settings);
  }

  // ---------------- 接続・切断 ----------------

  connectView.onConnect = async (p) => {
    // 接続前にターミナルを初期化し、対応する ssh コマンドを表示する（パスワードは表示しない）
    terminal.startSession();
    const portOpt = p.port !== 22 ? `-p ${p.port} ` : '';
    const keyOpt = p.authType === 'key' ? `-i "${p.keyPath}" ` : '';
    terminal.log([{ command: `ssh ${portOpt}${keyOpt}${p.username}@${p.host}` }]);

    const res = await window.api.connect({ ...p, cols: terminal.cols, rows: terminal.rows });
    if (!res.ok || !res.value) {
      terminal.endSession(false);
      terminal.log([{ command: '', output: res.error, isError: true }]);
      return res.error ?? '';
    }
    conn = res.value;
    settings = await window.api.getSettings(); // 接続履歴が更新されている
    updateBar();
    explorer.reset();
    show('explorer');
    await explorer.navigate(null, { fromGui: false });
    return null;
  };

  connectView.onDeleteHistory = async (entry) => {
    await saveSettings({ ...settings, history: settings.history.filter((x) => x !== entry) });
    connectView.render(settings);
  };

  /** 接続が終わったときの画面の後始末 */
  function onClosed(): void {
    conn = null;
    updateBar();
    terminal.endSession();
    if (editor.isDirty) {
      // 未保存の編集内容は消さずに残す
      editor.setDisconnected();
    } else {
      if (editor.isOpen) editor.forceClose();
      connectView.render(settings);
      show('connect');
    }
  }

  /** 切断する（未保存の編集内容があれば確認する）。切断した場合は true。 */
  async function disconnect(): Promise<boolean> {
    if (conn) {
      if (editor.isDirty && !(await confirmDialog(t('menu.disconnect'), t('dlg.disconnectDirty'), t('dlg.disconnectBtn'), true))) {
        return false;
      }
      if (editor.isOpen) editor.forceClose();
      await window.api.disconnect();
      onClosed();
    } else if (editor.isOpen) {
      // 接続が切れた後もエディタが残っている場合
      if (!(await editor.requestClose())) return false;
    }
    return true;
  }

  window.api.onConnectionClosed(() => onClosed());

  // ---------------- 画面同士の連動 ----------------

  // ターミナルで cd などをしたら、エクスプローラーの表示を合わせる（CLI → GUI）
  terminal.onCwd = (path) => {
    if (conn && !editor.isOpen) explorer.syncFromCli(path);
  };

  explorer.onOpenFile = async (path) => {
    if (await editor.open(path)) show('editor');
  };
  explorer.onSettingsChange = (patch) => {
    saveSettings({ ...settings, ...patch });
  };

  editor.onClose = () => {
    if (conn) {
      show('explorer');
      explorer.refresh();
    } else {
      connectView.render(settings);
      show('connect');
    }
  };

  window.api.onTransferProgress((p) => {
    const percent = p.total > 0 ? Math.floor((p.transferred / p.total) * 100) : 100;
    transferMsg.textContent = p.done ? t('status.transferDone', { name: p.name }) : t('status.transfer', { name: p.name, percent });
  });

  // ---------------- メニューバー ----------------

  window.api.onMenu(async (action) => {
    if (action === 'new-connection' || action === 'disconnect') {
      if (await disconnect()) {
        connectView.render(settings);
        show('connect');
      }
    } else if (action === 'settings') {
      const next = await settingsDialog(settings);
      if (!next) return;
      const langChanged = next.language !== settings.language;
      await saveSettings(next);
      terminal.applySettings(settings);
      editor.applyFontSize(settings.editorFontSize);
      if (langChanged) {
        setLanguage(settings.language);
        document.documentElement.lang = settings.language;
        explorer.rebuild();
        editor.rebuild();
        if (!connectView.el.hidden) connectView.render(settings);
        updateBar();
      }
    } else if (action === 'about') {
      await showInfo(t('dlg.aboutTitle'), t('dlg.about', { version }));
    }
  });

  // ---------------- 左右の境界線のドラッグ ----------------

  splitter.addEventListener('pointerdown', (e) => {
    splitter.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const w = Math.min(Math.max(ev.clientX, 420), window.innerWidth - 320);
      left.style.flexBasis = w + 'px';
    };
    const up = () => {
      splitter.removeEventListener('pointermove', move);
      splitter.removeEventListener('pointerup', up);
    };
    splitter.addEventListener('pointermove', move);
    splitter.addEventListener('pointerup', up);
  });

  // ---------------- 起動時の表示 ----------------
  updateBar();
  connectView.render(settings);
  show('connect');
  terminal.fitNow();
}

main();
