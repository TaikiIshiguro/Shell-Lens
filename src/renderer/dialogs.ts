// アプリ内のダイアログ（確認・入力・権限変更・設定）。
// どのダイアログも Promise を返し、ボタンが押されると結果が返る。

import { h } from './dom';
import { t } from '../shared/i18n';
import { isValidName } from '../shared/shell';
import type { Language, Settings } from '../shared/types';

interface Button {
  label: string;
  value: string;
  kind?: 'primary' | 'danger' | 'normal';
}

/**
 * 基本のダイアログ。Esc キーまたは × で閉じると null を返す。
 * beforeClose が false を返すと閉じない（入力チェック用）。
 */
export function modal(
  title: string,
  body: HTMLElement | string,
  buttons: Button[],
  beforeClose?: (value: string) => boolean,
): Promise<string | null> {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const close = (value: string | null) => {
      if (value !== null && beforeClose && !beforeClose(value)) return;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      previousFocus?.focus();
      resolve(value);
    };
    const bodyEl = typeof body === 'string' ? h('div', { class: 'dialog-message' }, body) : body;
    const btnEls = buttons.map((b) =>
      h('button', { class: `btn ${b.kind === 'primary' ? 'btn-primary' : b.kind === 'danger' ? 'btn-danger' : ''}`, onclick: () => close(b.value) }, b.label),
    );
    const dialog = h(
      'div',
      { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'dialog-title' }, h('span', {}, title), h('button', { class: 'dialog-x', 'aria-label': t('dlg.close'), onclick: () => close(null) }, '×')),
      h('div', { class: 'dialog-body' }, bodyEl),
      h('div', { class: 'dialog-buttons' }, ...btnEls),
    );
    const overlay = h('div', { class: 'overlay' }, dialog);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(null);
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        const primary = buttons.find((b) => b.kind === 'primary');
        if (primary) {
          e.preventDefault();
          close(primary.value);
        }
      }
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    const firstInput = dialog.querySelector<HTMLElement>('input, select, textarea');
    (firstInput ?? btnEls.find((_, i) => buttons[i].kind !== 'danger') ?? btnEls[0])?.focus();
  });
}

export async function showError(message: string): Promise<void> {
  await modal(t('dlg.errorTitle'), h('div', { class: 'dialog-message error-text' }, message), [{ label: t('dlg.ok'), value: 'ok', kind: 'primary' }]);
}

export async function showInfo(title: string, message: string): Promise<void> {
  await modal(title, message, [{ label: t('dlg.ok'), value: 'ok', kind: 'primary' }]);
}

/** 確認ダイアログ。danger のときは「キャンセル」側を既定にする */
export async function confirmDialog(title: string, message: string | HTMLElement, okLabel: string, danger = false): Promise<boolean> {
  const r = await modal(title, message, [
    { label: okLabel, value: 'ok', kind: danger ? 'danger' : 'primary' },
    { label: t('dlg.cancel'), value: 'cancel' },
  ]);
  return r === 'ok';
}

/**
 * 名前の入力ダイアログ。Windows と同様に、拡張子の前までを選択した状態で開く。
 * existing に含まれる名前は「既にある」としてエラーにする。
 */
export async function promptName(title: string, initial: string, existing: Set<string>): Promise<string | null> {
  const input = h('input', { type: 'text', class: 'input', value: initial, spellcheck: 'false' });
  const error = h('div', { class: 'field-error' });
  const body = h('div', {}, h('label', { class: 'label' }, t('dlg.nameLabel'), input), error);
  setTimeout(() => {
    const dot = initial.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  });
  const r = await modal(
    title,
    body,
    [
      { label: t('dlg.ok'), value: 'ok', kind: 'primary' },
      { label: t('dlg.cancel'), value: 'cancel' },
    ],
    (v) => {
      if (v !== 'ok') return true;
      const name = input.value.trim();
      if (!isValidName(name)) error.textContent = t('dlg.invalidName');
      else if (name !== initial && existing.has(name)) error.textContent = t('dlg.exists');
      else return true;
      input.focus();
      return false;
    },
  );
  return r === 'ok' ? input.value.trim() : null;
}

/** 権限変更（chmod）ダイアログ。チェックボックスと数値表記が連動する。 */
export async function chmodDialog(targetLabel: string, initialMode: string, hasDir: boolean): Promise<{ mode: string; recursive: boolean } | null> {
  const who = [t('dlg.chmodOwner'), t('dlg.chmodGroup'), t('dlg.chmodOthers')];
  const what = [t('dlg.chmodRead'), t('dlg.chmodWrite'), t('dlg.chmodExec')];
  const bits = [4, 2, 1];
  const boxes: HTMLInputElement[][] = [];
  const octal = h('input', { type: 'text', class: 'input octal', maxlength: '3', value: initialMode.slice(-3), spellcheck: 'false' });
  const error = h('div', { class: 'field-error' });

  const table = h('table', { class: 'chmod-table' }, h('tr', {}, h('th', {}), ...what.map((w) => h('th', {}, w))));
  who.forEach((label, i) => {
    boxes[i] = bits.map(() => h('input', { type: 'checkbox', onchange: fromBoxes }));
    table.append(h('tr', {}, h('th', { class: 'row-head' }, label), ...boxes[i].map((b) => h('td', {}, b))));
  });
  const recursive = h('input', { type: 'checkbox' });

  function fromBoxes() {
    octal.value = boxes.map((row) => row.reduce((n, b, j) => n + (b.checked ? bits[j] : 0), 0)).join('');
    error.textContent = '';
  }
  function fromOctal() {
    if (!/^[0-7]{3}$/.test(octal.value)) return;
    octal.value.split('').forEach((d, i) => boxes[i].forEach((b, j) => (b.checked = (Number(d) & bits[j]) !== 0)));
    error.textContent = '';
  }
  octal.addEventListener('input', fromOctal);
  fromOctal();

  const body = h(
    'div',
    {},
    h('div', { class: 'dialog-message' }, t('dlg.chmodTarget', { name: targetLabel })),
    table,
    h('label', { class: 'label inline' }, t('dlg.chmodOctal'), octal),
    hasDir && h('label', { class: 'check' }, recursive, t('dlg.chmodRecursive')),
    error,
  );
  const r = await modal(
    t('dlg.chmodTitle'),
    body,
    [
      { label: t('dlg.ok'), value: 'ok', kind: 'primary' },
      { label: t('dlg.cancel'), value: 'cancel' },
    ],
    (v) => {
      if (v === 'ok' && !/^[0-7]{3}$/.test(octal.value)) {
        error.textContent = t('dlg.chmodInvalid');
        return false;
      }
      return true;
    },
  );
  return r === 'ok' ? { mode: octal.value, recursive: recursive.checked } : null;
}

/** 設定ダイアログ */
export async function settingsDialog(current: Settings): Promise<Settings | null> {
  const lang = h(
    'select',
    { class: 'input' },
    h('option', { value: 'ja', selected: current.language === 'ja' }, '日本語'),
    h('option', { value: 'en', selected: current.language === 'en' }, 'English'),
  );
  const font = h('input', { type: 'text', class: 'input', value: current.terminalFontFamily, spellcheck: 'false' });
  const termSize = h('input', { type: 'number', class: 'input short', min: '8', max: '32', value: String(current.terminalFontSize) });
  const edSize = h('input', { type: 'number', class: 'input short', min: '8', max: '32', value: String(current.editorFontSize) });
  const body = h(
    'div',
    { class: 'form' },
    h('label', { class: 'label' }, t('set.language'), lang),
    h('label', { class: 'label' }, t('set.termFont'), font),
    h('label', { class: 'label' }, t('set.termSize'), termSize),
    h('label', { class: 'label' }, t('set.editorSize'), edSize),
  );
  const r = await modal(t('set.title'), body, [
    { label: t('set.save'), value: 'ok', kind: 'primary' },
    { label: t('dlg.cancel'), value: 'cancel' },
  ]);
  if (r !== 'ok') return null;
  const clamp = (v: string, d: number) => Math.min(32, Math.max(8, Number(v) || d));
  return {
    ...current,
    language: lang.value as Language,
    terminalFontFamily: font.value.trim() || current.terminalFontFamily,
    terminalFontSize: clamp(termSize.value, current.terminalFontSize),
    editorFontSize: clamp(edSize.value, current.editorFontSize),
  };
}
