// メインプロセスと画面（renderer）の間でやり取りするデータの型定義。
// 両方から import されるので、ここには「型」と「定数」だけを置く。

export type Language = 'ja' | 'en';

/** 接続画面で入力する接続情報 */
export interface ConnectParams {
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  password?: string;
  keyPath?: string;
  passphrase?: string;
  /** ターミナルの初期サイズ */
  cols: number;
  rows: number;
}

/** 接続履歴（パスワードは保存しない） */
export interface HistoryEntry {
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  keyPath?: string;
  lastUsed: string;
}

/** ユーザー設定（%APPDATA%\Shell-Lens\settings.json に保存） */
export interface Settings {
  language: Language;
  terminalFontFamily: string;
  terminalFontSize: number;
  editorFontSize: number;
  showHiddenFiles: boolean;
  history: HistoryEntry[];
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'ja',
  terminalFontFamily: "'BIZ UDGothic', Consolas, 'MS Gothic', monospace",
  terminalFontSize: 14,
  editorFontSize: 14,
  showHiddenFiles: false,
  history: [],
};

/** 接続完了後に接続情報バーへ表示する情報 */
export interface ConnectionInfo {
  host: string;
  port: number;
  ip: string;
  serverName: string;
  username: string;
  homeDir: string;
}

/** サーバ上のファイル1件 */
export interface FileEntry {
  name: string;
  type: 'dir' | 'file' | 'link' | 'other';
  /** シンボリックリンクの場合、リンク先がフォルダかどうか */
  linkToDir: boolean;
  linkTarget: string;
  size: number;
  /** 更新日時（UNIX秒） */
  mtime: number;
  /** 権限（8進数の文字列。例: "755"） */
  mode: string;
  owner: string;
  group: string;
}

export interface DirListing {
  path: string;
  entries: FileEntry[];
}

/** テキストエディタで開いたファイル */
export interface TextFile {
  path: string;
  content: string;
  mtime: number;
  size: number;
}

/**
 * GUI操作の結果。
 * display: ターミナル画面に表示する「対応するコマンド」
 * output:  そのコマンドの結果（エラーメッセージなど）
 */
export interface OpResult<T = undefined> {
  ok: boolean;
  value?: T;
  error?: string;
  /** 保存時に、開いた後でサーバ側のファイルが変更されていた場合 true */
  conflict?: boolean;
  commands: CommandLog[];
}

export interface CommandLog {
  command: string;
  output?: string;
  isError?: boolean;
}

/** ファイル転送の進行状況 */
export interface TransferProgress {
  name: string;
  transferred: number;
  total: number;
  done: boolean;
}

/** メニューバーから画面に送られる操作 */
export type MenuAction = 'new-connection' | 'disconnect' | 'settings' | 'about';

/** preload が画面に公開する API（window.api） */
export interface ShellLensApi {
  getVersion(): Promise<string>;
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;

  connect(p: ConnectParams): Promise<OpResult<ConnectionInfo>>;
  disconnect(): Promise<void>;
  chooseKeyFile(): Promise<string | null>;

  terminalWrite(data: string): void;
  terminalResize(cols: number, rows: number): void;

  list(path: string | null): Promise<OpResult<DirListing>>;
  mkdir(dir: string, name: string): Promise<OpResult>;
  newFile(dir: string, name: string): Promise<OpResult>;
  rename(dir: string, oldName: string, newName: string): Promise<OpResult>;
  copy(sources: string[], destDir: string): Promise<OpResult>;
  remove(dir: string, items: { name: string; isDir: boolean }[]): Promise<OpResult>;
  chmod(dir: string, names: string[], mode: string, recursive: boolean): Promise<OpResult>;
  readFile(path: string): Promise<OpResult<TextFile>>;
  writeFile(path: string, content: string, expectedMtime: number, force: boolean): Promise<OpResult<TextFile>>;

  download(dir: string, names: string[]): Promise<OpResult>;
  upload(destDir: string, localPaths: string[] | null): Promise<OpResult>;
  saveLocalCopy(defaultName: string, content: string): Promise<boolean>;
  getPathForFile(file: File): string;

  clipboardRead(): Promise<string>;
  clipboardWrite(text: string): Promise<void>;
  setEditorDirty(dirty: boolean): void;

  onTerminalData(cb: (data: Uint8Array) => void): void;
  onConnectionClosed(cb: () => void): void;
  onMenu(cb: (action: MenuAction) => void): void;
  onTransferProgress(cb: (p: TransferProgress) => void): void;
}
