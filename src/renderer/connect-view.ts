// 左側: 接続画面（接続先・ユーザー名・認証方式を入力する）

import { h, svg } from './dom';
import { icons } from './icons';
import { t } from '../shared/i18n';
import type { ConnectParams, HistoryEntry, Settings } from '../shared/types';

export class ConnectView {
  readonly el = h('div', { class: 'view connect-view' });
  private busy = false;
  /** 接続ボタンが押されたとき。エラーがあればメッセージを返す。 */
  onConnect: (p: Omit<ConnectParams, 'cols' | 'rows'>) => Promise<string | null> = async () => null;
  onDeleteHistory: (entry: HistoryEntry) => void = () => {};

  render(settings: Settings): void {
    const history = h('select', { class: 'input' }, h('option', { value: '' }, t('connect.historyNone')));
    settings.history.forEach((e, i) => {
      const label = `${e.username}@${e.host}${e.port !== 22 ? ':' + e.port : ''}`;
      history.append(h('option', { value: String(i) }, label));
    });
    const deleteHistory = h('button', { class: 'btn btn-small', type: 'button', disabled: true }, t('connect.deleteHistory'));

    const host = h('input', { class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off' });
    const port = h('input', { class: 'input short', type: 'number', min: '1', max: '65535', value: '22' });
    const user = h('input', { class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off' });
    const authPw = h('input', { type: 'radio', name: 'auth', value: 'password', checked: true });
    const authKey = h('input', { type: 'radio', name: 'auth', value: 'key' });
    const password = h('input', { class: 'input', type: 'password', autocomplete: 'off' });
    const keyPath = h('input', { class: 'input', type: 'text', spellcheck: 'false' });
    const browse = h('button', { class: 'btn', type: 'button' }, t('connect.browse'));
    const passphrase = h('input', { class: 'input', type: 'password', autocomplete: 'off' });
    const error = h('div', { class: 'field-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, t('connect.submit'));

    const pwRow = h('label', { class: 'label' }, t('connect.password'), password);
    const keyRows = h(
      'div',
      { class: 'key-rows' },
      h('label', { class: 'label' }, t('connect.keyPath'), h('div', { class: 'row' }, keyPath, browse)),
      h('label', { class: 'label' }, t('connect.passphrase'), passphrase),
    );
    const updateAuth = () => {
      pwRow.hidden = !authPw.checked;
      keyRows.hidden = authPw.checked;
    };
    authPw.addEventListener('change', updateAuth);
    authKey.addEventListener('change', updateAuth);
    updateAuth();

    // 履歴を選ぶと、接続先・ユーザー名などを入力する（パスワードは保存していない）
    history.addEventListener('change', () => {
      const e = settings.history[Number(history.value)];
      deleteHistory.disabled = !e;
      if (!e) return;
      host.value = e.host;
      port.value = String(e.port);
      user.value = e.username;
      authKey.checked = e.authType === 'key';
      authPw.checked = e.authType !== 'key';
      keyPath.value = e.keyPath ?? '';
      updateAuth();
      (e.authType === 'key' ? passphrase : password).focus();
    });
    deleteHistory.addEventListener('click', () => {
      const e = settings.history[Number(history.value)];
      if (e) this.onDeleteHistory(e);
    });
    browse.addEventListener('click', async () => {
      const p = await window.api.chooseKeyFile();
      if (p) keyPath.value = p;
    });

    const form = h(
      'form',
      { class: 'connect-card' },
      h('div', { class: 'connect-head' }, svg(icons.server), h('h1', {}, t('connect.title'))),
      settings.history.length > 0 &&
        h('label', { class: 'label' }, t('connect.history'), h('div', { class: 'row' }, history, deleteHistory)),
      h('div', { class: 'row' }, h('label', { class: 'label grow' }, t('connect.host'), host), h('label', { class: 'label' }, t('connect.port'), port)),
      h('label', { class: 'label' }, t('connect.username'), user),
      h(
        'fieldset',
        { class: 'fieldset' },
        h('legend', {}, t('connect.auth')),
        h('label', { class: 'radio' }, authPw, t('connect.authPassword')),
        h('label', { class: 'radio' }, authKey, t('connect.authKey')),
      ),
      pwRow,
      keyRows,
      error,
      submit,
      h('p', { class: 'note' }, t('connect.note')),
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (this.busy) return;
      error.textContent = '';
      if (!host.value.trim() || !user.value.trim()) {
        error.textContent = t('connect.required');
        return;
      }
      if (authKey.checked && !keyPath.value.trim()) {
        error.textContent = t('connect.keyRequired');
        return;
      }
      this.busy = true;
      submit.disabled = true;
      submit.textContent = t('connect.connecting');
      const msg = await this.onConnect({
        host: host.value.trim(),
        port: Number(port.value) || 22,
        username: user.value.trim(),
        authType: authKey.checked ? 'key' : 'password',
        password: authPw.checked ? password.value : undefined,
        keyPath: authKey.checked ? keyPath.value.trim() : undefined,
        passphrase: authKey.checked && passphrase.value ? passphrase.value : undefined,
      });
      this.busy = false;
      submit.disabled = false;
      submit.textContent = t('connect.submit');
      // 失敗した場合はパスワード欄を空にせず、エラーを表示する
      if (msg) error.textContent = msg;
      else password.value = passphrase.value = '';
    });

    this.el.replaceChildren(form);
    // 履歴がある場合は最新の接続先を入力しておく
    if (settings.history.length > 0) {
      history.value = '0';
      history.dispatchEvent(new Event('change'));
    } else {
      setTimeout(() => host.focus());
    }
  }
}
