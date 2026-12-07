// Shell-Lens のメインプロセス（アプリ本体）。
// ウインドウとメニューバーの作成、画面からの要求（IPC）の受け付けを行う。
// SSH の処理は ssh-session.ts / remote-fs.ts / transfer.ts に分けている。

import { app, BrowserWindow, Menu, dialog, ipcMain, clipboard, session as electronSession } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as dns from 'node:dns/promises';
import * as crypto from 'node:crypto';
import type { ConnectConfig } from 'ssh2';
import { SshSession } from './ssh-session';
import * as rfs from './remote-fs';
import { downloadItem, uploadItem, scpCommands, remoteSpec, winPath } from './transfer';
import { loadSettings, saveSettings, addHistory, getKnownHostKey, setKnownHostKey } from './settings';
import { t, setLanguage } from '../shared/i18n';
import { q, joinPath, baseName } from '../shared/shell';
import type { CommandLog, ConnectParams, ConnectionInfo, MenuAction, OpResult, Settings, TransferProgress } from '../shared/types';

let win: BrowserWindow | null = null;
let ssh: SshSession | null = null;
let conn: ConnectionInfo | null = null;
/** エディタに未保存の変更があるか（ウインドウを閉じるときの確認に使う） */
let editorDirty = false;

function fail<T = undefined>(error: string, commands: CommandLog[] = []): OpResult<T> {
  return { ok: false, error, commands };
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------- ウインドウとメニュー ----------------

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 880,
    minWidth: 960,
    minHeight: 600,
    title: 'Shell-Lens',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, '../renderer/index.html'));

  // 安全のため、アプリ内で別のページへの移動や新しいウインドウを開くことを禁止する
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // 未保存の編集内容がある場合は、閉じる前に確認する
  win.on('close', (e) => {
    if (!editorDirty || !win) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: 'Shell-Lens',
      message: t('dlg.disconnectDirty'),
      buttons: [t('menu.exit'), t('dlg.cancel')],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice !== 0) e.preventDefault();
  });
  win.on('closed', () => {
    ssh?.disconnect();
    win = null;
  });
}

function buildMenu(): void {
  const send = (action: MenuAction) => () => win?.webContents.send('menu', action);
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: t('menu.connection'),
      submenu: [
        { label: t('menu.newConnection'), accelerator: 'CmdOrCtrl+Shift+N', click: send('new-connection') },
        { label: t('menu.disconnect'), click: send('disconnect') },
        { type: 'separator' },
        { label: t('menu.exit'), role: 'quit' },
      ],
    },
    {
      label: t('menu.settings'),
      submenu: [{ label: t('menu.preferences'), accelerator: 'CmdOrCtrl+,', click: send('settings') }],
    },
    {
      label: t('menu.help'),
      submenu: [
        { label: t('menu.about'), click: send('about') },
        ...(app.isPackaged ? [] : [{ label: t('menu.devtools'), role: 'toggleDevTools' as const }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------- サーバの鍵の確認 ----------------

/**
 * 接続先サーバの鍵（フィンガープリント）を確認する。
 * 初回は利用者に確認し、前回と異なる場合は警告して接続を止める（なりすまし対策）。
 */
async function verifyHostKey(host: string, port: number, key: Buffer): Promise<boolean> {
  const fp = 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
  const type = key.subarray(4, 4 + key.readUInt32BE(0)).toString('latin1');
  const known = getKnownHostKey(host, port);
  if (known === fp) return true;
  if (!win) return false;
  const hostLabel = port === 22 ? host : `${host}:${port}`;

  if (!known) {
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      title: t('hostkey.title'),
      message: t('hostkey.new', { host: hostLabel, type, fp }),
      buttons: [t('hostkey.connect'), t('hostkey.cancel')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (r.response !== 0) return false;
  } else {
    const r = await dialog.showMessageBox(win, {
      type: 'warning',
      title: t('hostkey.title'),
      message: t('hostkey.changed', { host: hostLabel, old: known, fp }),
      buttons: [t('hostkey.cancel'), t('hostkey.update')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (r.response !== 1) return false;
  }
  setKnownHostKey(host, port, fp);
  return true;
}

// ---------------- 接続・切断 ----------------

async function connect(p: ConnectParams): Promise<OpResult<ConnectionInfo>> {
  ssh?.disconnect();
  ssh = null;
  conn = null;

  const config: ConnectConfig = {
    host: p.host,
    port: p.port,
    username: p.username,
    readyTimeout: 20000,
    keepaliveInterval: 30000,
  };
  if (p.authType === 'password') {
    config.password = p.password ?? '';
  } else {
    try {
      config.privateKey = fs.readFileSync(p.keyPath ?? '');
    } catch (e) {
      return fail(t('err.keyRead', { msg: errMsg(e) }));
    }
    if (p.passphrase) config.passphrase = p.passphrase;
  }
  let hostRejected = false;
  config.hostVerifier = (key: Buffer, verify: (ok: boolean) => void) => {
    verifyHostKey(p.host, p.port, key).then((ok) => {
      hostRejected = !ok;
      verify(ok);
    });
  };

  const s = new SshSession();
  try {
    await s.connect(config, p.authType === 'password' ? p.password ?? '' : undefined);
  } catch (e) {
    if (hostRejected) return fail(t('hostkey.rejected'));
    const level = (e as { level?: string }).level;
    if (level === 'client-authentication') return fail(t('err.auth'));
    if (/passphrase|private key|parse/i.test(errMsg(e))) return fail(t('err.keyRead', { msg: errMsg(e) }));
    return fail(t('err.connect', { msg: errMsg(e) }));
  }

  // 接続情報バーに表示するサーバ名・IPアドレス・ホームフォルダを取得する
  const info = await s.exec('hostname; printf %s "$HOME"');
  const [serverName = p.host, homeDir = '/'] = info.stdout.toString('utf8').split('\n');
  let ip = p.host;
  try {
    ip = (await dns.lookup(p.host)).address;
  } catch {
    /* 名前解決できなくても接続はできているので、入力値をそのまま表示する */
  }

  s.on('data', (d: Buffer) => win?.webContents.send('term:data', d));
  // サーバ側から接続が切れたときだけ画面に知らせる（自分で切断・再接続した場合は画面側で処理済み）
  s.on('closed', () => {
    if (ssh === s) {
      ssh = null;
      conn = null;
      win?.webContents.send('ssh:closed');
    }
  });
  try {
    await s.openShell(p.cols, p.rows);
  } catch (e) {
    s.disconnect();
    return fail(t('err.connect', { msg: errMsg(e) }));
  }

  ssh = s;
  conn = { host: p.host, port: p.port, ip, serverName: serverName.trim(), username: p.username, homeDir };
  addHistory({ host: p.host, port: p.port, username: p.username, authType: p.authType, keyPath: p.keyPath });
  // 対応する ssh コマンドは、接続開始時に画面側で表示している
  return { ok: true, value: conn, commands: [] };
}

// ---------------- ファイル転送 ----------------

function sendProgress(p: TransferProgress): void {
  win?.webContents.send('transfer:progress', p);
}

async function confirmOverwrite(names: string[]): Promise<boolean> {
  if (names.length === 0 || !win) return true;
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    title: t('err.overwriteTitle'),
    message: t('err.overwrite', { names: names.join('\n') }),
    buttons: [t('err.overwriteBtn'), t('dlg.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return r.response === 0;
}

async function download(dir: string, names: string[]): Promise<OpResult> {
  if (!ssh || !conn || !win) return fail(t('err.notConnected'));
  const s = ssh;
  const remotePaths = names.map((n) => joinPath(dir, n));
  // フォルダが含まれるかどうかを確認する
  const dirCheck = await s.exec(remotePaths.map((p) => `[ -d ${q(p)} ] && echo d || echo f`).join('; '));
  const isDir = dirCheck.stdout.toString().split('\n').map((x) => x === 'd');
  const recursive = isDir.some(Boolean);

  let targets: { remote: string; local: string }[];
  let localDisplay: string;
  if (names.length === 1 && !isDir[0]) {
    // ファイル1つ: 保存先のファイル名を選ぶ（既存ファイルの上書き確認は Windows のダイアログが行う）
    const r = await dialog.showSaveDialog(win, { defaultPath: names[0] });
    if (r.canceled || !r.filePath) return { ok: true, commands: [] };
    targets = [{ remote: remotePaths[0], local: r.filePath }];
    localDisplay = winPath(r.filePath);
  } else {
    // フォルダや複数項目: 保存先のフォルダを選ぶ
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || r.filePaths.length === 0) return { ok: true, commands: [] };
    const localDir = r.filePaths[0];
    targets = names.map((n, i) => ({ remote: remotePaths[i], local: path.join(localDir, n) }));
    const conflicts = targets.filter((x) => fs.existsSync(x.local)).map((x) => path.basename(x.local));
    if (!(await confirmOverwrite(conflicts))) return { ok: true, commands: [] };
    localDisplay = winPath(localDir);
  }

  const commands = scpCommands(conn, `${targets.map((x) => remoteSpec(conn!, x.remote)).join(' ')} ${localDisplay}`, recursive);
  commands.push({ command: t('term.scpNote') });
  try {
    for (const x of targets) await downloadItem(s, x.remote, x.local, sendProgress);
  } catch (e) {
    return fail(errMsg(e), [...commands, { command: '', output: errMsg(e), isError: true }]);
  }
  return { ok: true, commands };
}

async function upload(destDir: string, localPaths: string[] | null): Promise<OpResult> {
  if (!ssh || !conn || !win) return fail(t('err.notConnected'));
  const s = ssh;
  if (!localPaths) {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    if (r.canceled || r.filePaths.length === 0) return { ok: true, commands: [] };
    localPaths = r.filePaths;
  }
  const listing = await rfs.list(s, destDir);
  if (!listing.ok || !listing.value) return fail(listing.error ?? '');
  const existing = new Set(listing.value.entries.map((e) => e.name));
  const conflicts = localPaths.map((p) => path.basename(p)).filter((n) => existing.has(n));
  if (!(await confirmOverwrite(conflicts))) return { ok: true, commands: [] };

  const recursive = localPaths.some((p) => fs.statSync(p).isDirectory());
  const dest = listing.value.path;
  const commands = scpCommands(conn, `${localPaths.map(winPath).join(' ')} ${remoteSpec(conn, dest.endsWith('/') ? dest : dest + '/')}`, recursive);
  commands.push({ command: t('term.scpNote') });
  try {
    for (const p of localPaths) await uploadItem(s, p, joinPath(dest, path.basename(p)), sendProgress);
  } catch (e) {
    return fail(errMsg(e), [...commands, { command: '', output: errMsg(e), isError: true }]);
  }
  return { ok: true, commands };
}

// ---------------- 画面からの要求（IPC）の登録 ----------------

/** 接続中のときだけ処理を実行する */
function withSsh<T>(fn: (s: SshSession) => Promise<OpResult<T>>): Promise<OpResult<T>> {
  if (!ssh) return Promise.resolve(fail<T>(t('err.notConnected')));
  return fn(ssh).catch((e) => fail<T>(errMsg(e)));
}

function registerIpc(): void {
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:save', (_e, s: Settings) => {
    saveSettings(s);
    setLanguage(s.language);
    buildMenu();
  });

  ipcMain.handle('ssh:connect', (_e, p: ConnectParams) => connect(p).catch((e) => fail(errMsg(e))));
  ipcMain.handle('ssh:disconnect', () => {
    ssh?.disconnect();
    ssh = null;
    conn = null;
  });
  ipcMain.handle('dialog:chooseKey', async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'showHiddenFiles'] });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.on('term:write', (_e, data: string) => ssh?.writeShell(data));
  ipcMain.on('term:resize', (_e, cols: number, rows: number) => ssh?.resizeShell(cols, rows));

  ipcMain.handle('fs:list', (_e, p: string | null) => withSsh((s) => rfs.list(s, p)));
  ipcMain.handle('fs:mkdir', (_e, dir: string, name: string) => withSsh((s) => rfs.mkdir(s, dir, name)));
  ipcMain.handle('fs:newFile', (_e, dir: string, name: string) => withSsh((s) => rfs.newFile(s, dir, name)));
  ipcMain.handle('fs:rename', (_e, dir: string, a: string, b: string) => withSsh((s) => rfs.rename(s, dir, a, b)));
  ipcMain.handle('fs:copy', (_e, src: string[], dest: string) => withSsh((s) => rfs.copy(s, src, dest)));
  ipcMain.handle('fs:remove', (_e, dir: string, items: { name: string; isDir: boolean }[]) => withSsh((s) => rfs.remove(s, dir, items)));
  ipcMain.handle('fs:chmod', (_e, dir: string, names: string[], mode: string, rec: boolean) =>
    withSsh((s) => rfs.chmod(s, dir, names, mode, rec)),
  );
  ipcMain.handle('fs:read', (_e, p: string) => withSsh((s) => rfs.readFile(s, p)));
  ipcMain.handle('fs:write', (_e, p: string, c: string, m: number, f: boolean) => withSsh((s) => rfs.writeFile(s, p, c, m, f)));

  ipcMain.handle('fs:download', (_e, dir: string, names: string[]) => download(dir, names).catch((e) => fail(errMsg(e))));
  ipcMain.handle('fs:upload', (_e, dest: string, paths: string[] | null) => upload(dest, paths).catch((e) => fail(errMsg(e))));

  // 接続が切れたときなどに、エディタの内容を PC に保存する
  ipcMain.handle('editor:saveLocal', async (_e, name: string, content: string) => {
    if (!win) return false;
    const r = await dialog.showSaveDialog(win, { defaultPath: baseName(name) });
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, content, 'utf8');
    return true;
  });
  ipcMain.on('editor:dirty', (_e, dirty: boolean) => {
    editorDirty = dirty;
  });

  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text));
}

// ---------------- 起動 ----------------

app.whenReady().then(() => {
  setLanguage(loadSettings().language);
  // 画面からカメラ・通知などの権限を要求されても許可しない
  electronSession.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  registerIpc();
  buildMenu();
  createWindow();
});

app.on('window-all-closed', () => app.quit());
