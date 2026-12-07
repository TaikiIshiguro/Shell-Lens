// SSH 接続を1本管理するクラス。
//
// 1つの SSH 接続の中で、次の3種類の「チャネル」を使い分ける。
//   - shell : 右側のターミナル画面につながる対話シェル（ユーザーが自由に操作する）
//   - exec  : GUI 操作（一覧取得・コピー・削除など）を裏側で1回ずつ実行する
//   - sftp  : PC とサーバの間のファイル転送
// GUI 操作を対話シェルに直接打ち込まないのは、ユーザーが nano などを
// 使っている最中に入力が割り込んで事故になるのを防ぐため。

import { EventEmitter } from 'node:events';
import { Client, ClientChannel, ConnectConfig, SFTPWrapper } from 'ssh2';

export interface ExecResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

/**
 * シェル連携用のコマンド。プロンプトが表示されるたびに現在のフォルダを
 * OSC 7 というエスケープシーケンスでターミナルに通知させる
 * （VS Code などのターミナルと同じ仕組み）。bash と zsh に対応。
 * 先頭の空白は、多くの環境でコマンド履歴に残さないため。
 */
const SHELL_INTEGRATION =
  " __sl_p(){ printf '\\033]7;file://%s\\007' \"$PWD\"; };" +
  ' if [ -n "$BASH_VERSION" ]; then PROMPT_COMMAND="__sl_p;$PROMPT_COMMAND";' +
  ' elif [ -n "$ZSH_VERSION" ]; then precmd_functions+=(__sl_p); fi;' +
  " printf '\\033]7770;SL_%s\\007' READY\r";

/** 上のコマンドの実行が終わった印。これより前の出力（コマンドの入力表示）は画面に出さない */
const READY_MARKER = '\x1b]7770;SL_READY\x07';

export class SshSession extends EventEmitter {
  private client = new Client();
  private shell: ClientChannel | null = null;
  private sftpPromise: Promise<SFTPWrapper> | null = null;
  private filtering = false;
  private filterBuf: Buffer[] = [];
  closed = false;

  /** SSH 接続を確立する */
  connect(config: ConnectConfig, password?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let ready = false;
      this.client.on('ready', () => {
        ready = true;
        resolve();
      });
      this.client.on('error', (err) => {
        if (!ready) reject(err);
      });
      this.client.on('close', () => {
        this.closed = true;
        if (ready) this.emit('closed');
      });
      // パスワード認証を「キーボードインタラクティブ認証」として要求するサーバへの対応
      this.client.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
        finish(prompts.map(() => password ?? ''));
      });
      this.client.connect({ ...config, tryKeyboard: password !== undefined });
    });
  }

  /** ターミナル画面用の対話シェルを開く */
  openShell(cols: number, rows: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) return reject(err);
        this.shell = stream;
        let lastData = 0;
        let gotData = false;
        const started = Date.now();

        stream.on('data', (d: Buffer) => {
          lastData = Date.now();
          gotData = true;
          this.onShellData(d);
        });
        stream.stderr.on('data', (d: Buffer) => this.emit('data', d));
        stream.on('close', () => {
          this.shell = null;
          this.client.end();
        });

        // ログイン直後のメッセージとプロンプトの表示が落ち着いてから、シェル連携を設定する
        const timer = setInterval(() => {
          const quiet = gotData && Date.now() - lastData > 400;
          if (quiet || Date.now() - started > 3000) {
            clearInterval(timer);
            this.injectIntegration();
          }
        }, 100);
        resolve();
      });
    });
  }

  private injectIntegration(): void {
    if (!this.shell) return;
    this.filtering = true;
    this.shell.write(SHELL_INTEGRATION);
    // bash/zsh 以外のシェルで印が返ってこない場合も、3秒後には通常表示に戻す
    setTimeout(() => {
      if (this.filtering) {
        this.filtering = false;
        this.emit('data', Buffer.concat(this.filterBuf));
        this.filterBuf = [];
      }
    }, 3000);
  }

  private onShellData(d: Buffer): void {
    if (!this.filtering) {
      this.emit('data', d);
      return;
    }
    this.filterBuf.push(d);
    const all = Buffer.concat(this.filterBuf);
    const idx = all.toString('latin1').indexOf(READY_MARKER);
    if (idx >= 0) {
      this.filtering = false;
      this.filterBuf = [];
      // 連携コマンドの入力表示は捨て、元のプロンプト行を消してから続きを表示する
      const rest = all.subarray(idx + READY_MARKER.length);
      this.emit('data', Buffer.concat([Buffer.from('\r\x1b[K'), rest]));
    }
  }

  writeShell(data: string): void {
    this.shell?.write(data);
  }

  resizeShell(cols: number, rows: number): void {
    this.shell?.setWindow(rows, cols, 0, 0);
  }

  /**
   * コマンドを1回実行して結果を受け取る（GUI 操作用）。
   * stdin を渡すと、コマンドの標準入力に送る（ファイル保存に使用）。
   */
  exec(command: string, stdin?: Buffer): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      this.client.exec(command, (err, stream) => {
        if (err) return reject(err);
        const out: Buffer[] = [];
        const errOut: Buffer[] = [];
        let code = -1;
        stream.on('data', (d: Buffer) => out.push(d));
        stream.stderr.on('data', (d: Buffer) => errOut.push(d));
        stream.on('exit', (c: number | null) => {
          code = c ?? -1;
        });
        stream.on('close', () => {
          resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(errOut).toString('utf8').trim() });
        });
        if (stdin) stream.end(stdin);
        else stream.end();
      });
    });
  }

  /** ファイル転送用の SFTP チャネル（初回だけ開いて使い回す） */
  sftp(): Promise<SFTPWrapper> {
    if (!this.sftpPromise) {
      this.sftpPromise = new Promise((resolve, reject) => {
        this.client.sftp((err, sftp) => {
          if (err) {
            this.sftpPromise = null;
            reject(err);
          } else {
            sftp.on('close', () => {
              this.sftpPromise = null;
            });
            resolve(sftp);
          }
        });
      });
    }
    return this.sftpPromise;
  }

  disconnect(): void {
    this.closed = true;
    this.client.end();
  }
}
