// 左側: テキストエディタ（Windows のメモ帳に似せた画面）。CodeMirror 6 を使用。
//
// データを失わないための工夫:
//   - 改行コード（LF / CRLF）と BOM は開いたときのまま保存する
//   - 保存前に、開いた後で他の操作によりファイルが変更されていないか確認する
//   - 未保存のまま閉じる・切断する・アプリを終了するときは確認する
//   - 接続が切れても内容は残し、「PCに保存」で手元に保存できる

import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  highlightSpecialChars,
} from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from '@codemirror/language';
import { h, svg } from './dom';
import { icons } from './icons';
import { modal, showError, confirmDialog } from './dialogs';
import { languageFor } from './languages';
import { TerminalView } from './terminal-view';
import { t, getLanguage } from '../shared/i18n';
import { baseName, dq } from '../shared/shell';
import type { TextFile } from '../shared/types';

/** 検索パネルの日本語表示 */
const jaPhrases = {
  Find: '検索',
  Replace: '置換',
  next: '次へ',
  previous: '前へ',
  all: 'すべて',
  'match case': '大文字と小文字を区別',
  regexp: '正規表現',
  'by word': '単語単位',
  replace: '置換',
  'replace all': 'すべて置換',
  close: '閉じる',
  'Go to line': '行へ移動',
  go: '移動',
};

export class EditorPane {
  readonly el = h('div', { class: 'view editor-view' });
  private file: TextFile | null = null;
  private view: EditorView | null = null;
  private dirty = false;
  private disconnected = false;
  private fontSize = new Compartment();
  private titleName = h('span', { class: 'ed-name' });
  private titlePath = h('span', { class: 'ed-path' });
  private banner = h('div', { class: 'ed-banner', hidden: true });
  private host = h('div', { class: 'ed-host' });
  private posLabel = h('span');
  private eolLabel = h('span');
  private langLabel = h('span');
  private saveBtn!: HTMLButtonElement;
  private savedNote = h('span', { class: 'ed-saved' });

  /** エディタを閉じたとき（エクスプローラーに戻る） */
  onClose: () => void = () => {};

  constructor(
    private terminal: TerminalView,
    private getFontSize: () => number,
  ) {
    this.build();
  }

  private build(): void {
    const btn = (icon: string, label: string, action: () => void) =>
      h('button', { class: 'tool', title: label, onclick: action }, svg(icon), h('span', {}, label));
    this.saveBtn = btn(icons.save, t('ed.save') + ' (Ctrl+S)', () => this.save());
    const toolbar = h(
      'div',
      { class: 'command-bar' },
      this.saveBtn,
      btn(icons.undo, t('ed.undo'), () => this.view && undo(this.view)),
      btn(icons.redo, t('ed.redo'), () => this.view && redo(this.view)),
      btn(icons.search, t('ed.find'), () => this.view && openSearchPanel(this.view)),
      h('span', { class: 'sep' }),
      btn(icons.download, t('ed.saveLocal'), () => this.saveLocal()),
      h('span', { class: 'spacer' }),
      this.savedNote,
      btn(icons.close, t('ed.close'), () => this.requestClose()),
    );
    this.el.replaceChildren(
      h('div', { class: 'ed-titlebar' }, svg(icons.file), this.titleName, this.titlePath),
      toolbar,
      this.banner,
      this.host,
      h('div', { class: 'ed-status' }, this.posLabel, this.eolLabel, h('span', {}, 'UTF-8'), this.langLabel),
    );
  }

  /** 言語変更時にボタンの表示を作り直す */
  rebuild(): void {
    this.build();
    this.saveBtn.disabled = this.disconnected;
    if (this.file) this.setDirty(this.dirty);
    this.updatePos();
  }

  get isOpen(): boolean {
    return this.file !== null;
  }

  get isDirty(): boolean {
    return this.isOpen && this.dirty;
  }

  /** ファイルを読み込んでエディタを開く。開けなかった場合は false。 */
  async open(path: string): Promise<boolean> {
    const res = await window.api.readFile(path);
    if (!res.ok || !res.value) {
      await showError(res.error ?? '');
      return false;
    }
    this.terminal.log([{ command: `nano ${dq(baseName(path))}` }, { command: t('term.nanoOpen') }]);
    this.file = res.value;
    this.disconnected = false;
    this.banner.hidden = true;
    this.saveBtn.disabled = false;
    this.savedNote.textContent = '';
    this.setDirty(false);

    const content = res.value.content;
    // 改行コードを判定する（すべて CRLF なら CRLF、それ以外は LF として扱い、\r はそのまま残す）
    const crlf = content.includes('\r\n') && !/(^|[^\r])\n/.test(content);
    const lang = languageFor(path);
    this.eolLabel.textContent = crlf ? 'Windows (CRLF)' : 'Unix (LF)';
    this.langLabel.textContent = lang.name;
    this.titlePath.textContent = path;

    const state = EditorState.create({
      doc: content,
      extensions: [
        EditorState.lineSeparator.of(crlf ? '\r\n' : '\n'),
        getLanguage() === 'ja' ? EditorState.phrases.of(jaPhrases) : [],
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        highlightSpecialChars(),
        drawSelection(),
        history(),
        bracketMatching(),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        lang.extension,
        this.fontSize.of(fontTheme(this.getFontSize())),
        keymap.of([
          { key: 'Mod-s', run: () => (this.save(), true), preventDefault: true },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !this.dirty) this.setDirty(true);
          if (u.selectionSet || u.docChanged) this.updatePos();
        }),
      ],
    });
    this.view?.destroy();
    this.view = new EditorView({ state, parent: this.host });
    this.updatePos();
    setTimeout(() => this.view?.focus());
    return true;
  }

  private setDirty(d: boolean): void {
    this.dirty = d;
    window.api.setEditorDirty(d);
    if (this.file) this.titleName.textContent = baseName(this.file.path) + (d ? ' ' + t('ed.modified') : '');
  }

  private updatePos(): void {
    if (!this.view) return;
    const pos = this.view.state.selection.main.head;
    const line = this.view.state.doc.lineAt(pos);
    this.posLabel.textContent = t('ed.line', { line: line.number, col: pos - line.from + 1 });
  }

  /** 上書き保存。保存できたら true。 */
  async save(force = false): Promise<boolean> {
    if (!this.file || !this.view || this.disconnected) return false;
    const content = this.view.state.doc.toString();
    const res = await window.api.writeFile(this.file.path, content, this.file.mtime, force);
    if (res.conflict) {
      const ok = await confirmDialog(t('ed.save'), t('ed.conflict'), t('ed.overwriteBtn'), true);
      return ok ? this.save(true) : false;
    }
    if (!res.ok || !res.value) {
      await showError(res.error ?? '');
      return false;
    }
    this.file = res.value;
    this.setDirty(false);
    this.terminal.log([{ command: t('term.nanoSave') }]);
    this.savedNote.textContent = t('ed.saved');
    setTimeout(() => (this.savedNote.textContent = ''), 3000);
    return true;
  }

  private async saveLocal(): Promise<void> {
    if (!this.file || !this.view) return;
    await window.api.saveLocalCopy(this.file.path, this.view.state.doc.toString());
  }

  /**
   * エディタを閉じる。未保存の変更があれば「保存する／保存しない／キャンセル」を確認する。
   * 閉じた場合は true。
   */
  async requestClose(): Promise<boolean> {
    if (!this.file) return true;
    if (this.dirty) {
      const buttons = [
        ...(this.disconnected ? [] : [{ label: t('ed.saveBtn'), value: 'save', kind: 'primary' as const }]),
        { label: t('ed.discardBtn'), value: 'discard' },
        { label: t('dlg.cancel'), value: 'cancel' },
      ];
      const r = await modal(t('ed.close'), t('ed.closeDirty', { name: baseName(this.file.path) }), buttons);
      if (r === null || r === 'cancel') return false;
      if (r === 'save' && !(await this.save())) return false;
    }
    if (!this.disconnected) this.terminal.log([{ command: t('term.nanoClose') }]);
    this.forceClose();
    return true;
  }

  forceClose(): void {
    this.view?.destroy();
    this.view = null;
    this.file = null;
    this.setDirty(false);
    this.onClose();
  }

  /** 接続が切れたとき: 内容は残したまま、サーバへの保存だけできなくする */
  setDisconnected(): void {
    this.disconnected = true;
    this.saveBtn.disabled = true;
    this.banner.textContent = t('ed.disconnected');
    this.banner.hidden = false;
  }

  applyFontSize(size: number): void {
    this.view?.dispatch({ effects: this.fontSize.reconfigure(fontTheme(size)) });
  }
}

function fontTheme(size: number) {
  return EditorView.theme({ '&': { fontSize: size + 'px' } });
}
