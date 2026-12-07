// 右側のターミナル画面（xterm.js）。
//
// GUI と CLI の連動のしくみ:
//   - サーバのシェルはプロンプトを出すたびに「現在のフォルダ」を OSC 7 で知らせてくる
//     （ssh-session.ts で設定）。これを受け取ると onCwd が呼ばれ、GUI の表示を更新する。
//   - プロンプトが出ていて、利用者がまだ何も入力していない状態を「待機中（idle）」とする。
//     待機中のときだけ、GUI のフォルダ移動に合わせて cd / ls を実際にシェルへ入力する。
//   - GUI で行ったコピーや削除などのコマンドは、待機中になるのを待ってから
//     「[GUI] $ コマンド」の形で画面に表示する（nano などの画面を崩さないため）。

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { t } from '../shared/i18n';
import type { CommandLog, Settings } from '../shared/types';

const C = {
  gui: '\x1b[1;38;5;75m', // 明るい青（GUI 操作の印）
  cmd: '\x1b[38;5;229m', // 薄い黄（コマンド）
  comment: '\x1b[38;5;245m', // 灰色（説明）
  error: '\x1b[38;5;203m', // 赤（エラー）
  reset: '\x1b[0m',
};

export class TerminalView {
  readonly term: Terminal;
  private fit = new FitAddon();
  /** シェル連携が動いているか（OSC 7 を一度でも受け取ったか） */
  private integration = false;
  private promptReady = false;
  private userTyped = false;
  /** 待機中になったらシェルに入力するコマンド */
  private pendingInput: string[] = [];
  /** 待機中になったら表示する GUI 操作のログ */
  private pendingLog: string[] = [];
  connected = false;

  /** シェルの現在のフォルダが通知されたとき */
  onCwd: (path: string) => void = () => {};

  constructor(container: HTMLElement, settings: Settings) {
    this.term = new Terminal({
      fontFamily: settings.terminalFontFamily,
      fontSize: settings.terminalFontSize,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: {
        // Windows Terminal の標準配色（Campbell）を基にした配色
        background: '#0C0C0C',
        foreground: '#F2F2F2',
        cursor: '#F2F2F2',
        selectionBackground: '#3A5BA0',
        black: '#0C0C0C',
        red: '#E74856',
        green: '#16C60C',
        yellow: '#F9F1A5',
        blue: '#3B78FF',
        magenta: '#B4009E',
        cyan: '#61D6D6',
        white: '#CCCCCC',
        brightBlack: '#767676',
        brightRed: '#E74856',
        brightGreen: '#16C60C',
        brightYellow: '#F9F1A5',
        brightBlue: '#3B78FF',
        brightMagenta: '#B4009E',
        brightCyan: '#61D6D6',
        brightWhite: '#F2F2F2',
      },
    });
    this.term.loadAddon(this.fit);
    this.term.open(container);

    // シェルからの「現在のフォルダ」通知（OSC 7: file://ホスト名/パス）
    this.term.parser.registerOscHandler(7, (data) => {
      const m = /^file:\/\/[^/]*(\/.*)$/.exec(data);
      if (m) {
        this.integration = true;
        this.promptReady = true;
        this.userTyped = false;
        this.onCwd(m[1]);
        // プロンプトの表示が終わってから続きの処理をする
        setTimeout(() => this.onIdle(), 50);
      }
      return true;
    });

    // キー入力をサーバへ送る
    this.term.onData((data) => {
      if (!this.connected) return;
      window.api.terminalWrite(data);
      if (data.includes('\r')) {
        this.promptReady = false;
        this.userTyped = false;
      } else {
        this.userTyped = true;
      }
    });
    this.term.onResize(({ cols, rows }) => window.api.terminalResize(cols, rows));

    // Windows のターミナルと同じコピー・貼り付け操作
    //   Ctrl+C: 文字を選択しているときはコピー（選択していなければ中断 ^C を送る）
    //   Ctrl+V / Ctrl+Shift+V: 貼り付け、右クリック: 選択中ならコピー、そうでなければ貼り付け
    this.term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey) return true;
      const key = e.key.toLowerCase();
      if (key === 'c' && (this.term.hasSelection() || e.shiftKey)) {
        if (this.term.hasSelection()) window.api.clipboardWrite(this.term.getSelection());
        this.term.clearSelection();
        e.preventDefault();
        return false;
      }
      if (key === 'v') {
        e.preventDefault();
        this.paste();
        return false;
      }
      return true;
    });
    container.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.term.hasSelection()) {
        window.api.clipboardWrite(this.term.getSelection());
        this.term.clearSelection();
      } else {
        this.paste();
      }
    });

    new ResizeObserver(() => this.fitNow()).observe(container);
    window.api.onTerminalData((d) => this.term.write(d));
    this.term.writeln(C.comment + t('term.welcome') + C.reset);
  }

  private paste(): void {
    if (!this.connected) return;
    window.api.clipboardRead().then((text) => text && this.term.paste(text));
  }

  fitNow(): void {
    try {
      this.fit.fit();
    } catch {
      /* 非表示のときは計算できないので無視 */
    }
  }

  get cols(): number {
    return this.term.cols;
  }
  get rows(): number {
    return this.term.rows;
  }

  applySettings(s: Settings): void {
    this.term.options.fontFamily = s.terminalFontFamily;
    this.term.options.fontSize = s.terminalFontSize;
    this.fitNow();
  }

  /** 接続開始時: 状態を初期化する */
  startSession(): void {
    this.connected = true;
    this.integration = false;
    this.promptReady = false;
    this.userTyped = false;
    this.pendingInput = [];
    this.pendingLog = [];
    this.term.reset();
    this.term.focus();
  }

  endSession(showMessage = true): void {
    if (this.connected && showMessage) this.term.writeln('\r\n' + C.comment + t('term.closed') + C.reset);
    this.connected = false;
    this.integration = false;
    this.pendingInput = [];
    this.pendingLog = [];
  }

  /** シェルがプロンプトを出していて、利用者が何も入力していない状態か */
  get idle(): boolean {
    return this.connected && this.integration && this.promptReady && !this.userTyped;
  }

  /**
   * コマンドを実際にシェルへ入力する（GUI のフォルダ移動用）。
   * 待機中でなければ何もせず false を返す。複数のコマンドは1つずつ順に入力する。
   */
  typeCommands(commands: string[]): boolean {
    if (!this.idle) return false;
    this.pendingInput = commands.slice(1);
    this.sendInput(commands[0]);
    return true;
  }

  private sendInput(command: string): void {
    this.promptReady = false;
    window.api.terminalWrite(command + '\r');
  }

  /** GUI 操作に対応するコマンドと結果を表示する */
  log(commands: CommandLog[]): void {
    if (commands.length === 0) return;
    const lines: string[] = [];
    for (const c of commands) {
      if (c.command.startsWith('#')) lines.push(C.comment + c.command + C.reset);
      else if (c.command) lines.push(`${C.gui}[${t('term.gui')}]${C.reset} $ ${C.cmd}${c.command}${C.reset}`);
      if (c.output) {
        for (const line of c.output.split('\n')) lines.push((c.isError ? C.error : '') + line + C.reset);
      }
    }
    const block = lines.join('\r\n');

    if (!this.connected || !this.integration) {
      // シェル連携が使えない場合（未接続・bash/zsh 以外）はそのまま表示する
      this.term.write('\r\n' + block + '\r\n');
      return;
    }
    this.pendingLog.push(block);
    if (this.idle) this.onIdle();
  }

  /** プロンプトが表示されたとき（待機中になったとき）の処理 */
  private onIdle(): void {
    if (!this.idle) return;
    const next = this.pendingInput.shift();
    if (next !== undefined) {
      this.sendInput(next);
      return;
    }
    if (this.pendingLog.length > 0) {
      const block = this.pendingLog.join('\r\n');
      this.pendingLog = [];
      // プロンプトの行を消してログを書き、Enter を送ってプロンプトを出し直してもらう
      this.term.write('\r\x1b[2K' + block);
      this.sendInput('');
    }
  }

  focus(): void {
    this.term.focus();
  }
}
