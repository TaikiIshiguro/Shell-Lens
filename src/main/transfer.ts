// PC とサーバの間のファイル転送（クライアントにコピー / クライアントから送信）。
//
// 実際の転送は SSH 接続上の SFTP で行う（ssh2 の標準機能で、実績があり安全なため）。
// ターミナル画面には、同じことをコマンドで行う場合の exit → scp → ssh を表示する。
//
// データを失わないための工夫:
//   - 受信時は「名前.part」に保存してから名前を変える（途中で失敗しても既存ファイルを壊さない）
//   - 送信時もサーバ側の一時ファイルに送ってから mv で置き換える

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SFTPWrapper } from 'ssh2';
import { SshSession } from './ssh-session';
import { q, dq, joinPath } from '../shared/shell';
import type { CommandLog, ConnectionInfo, TransferProgress } from '../shared/types';

type Progress = (p: TransferProgress) => void;

/** 同じ操作を scp コマンドで行う場合の表示 */
export function scpCommands(conn: ConnectionInfo, args: string, recursive: boolean): CommandLog[] {
  const sshPort = conn.port === 22 ? '' : `-p ${conn.port} `;
  const scpPort = conn.port === 22 ? '' : `-P ${conn.port} `;
  return [
    { command: 'exit' },
    { command: `scp ${recursive ? '-r ' : ''}${scpPort}${args}` },
    { command: `ssh ${sshPort}${conn.username}@${conn.host}` },
  ];
}

/** Windows のパスを表示用にダブルクォートで囲む */
export function winPath(p: string): string {
  return /[\s&()]/.test(p) ? `"${p}"` : p;
}

export function remoteSpec(conn: ConnectionInfo, remotePath: string): string {
  return `${conn.username}@${conn.host}:${dq(remotePath)}`;
}

// ---------------- 受信（サーバ → PC） ----------------

export async function downloadItem(s: SshSession, remotePath: string, localPath: string, onProgress: Progress): Promise<void> {
  const sftp = await s.sftp();
  const st = await sftpStat(sftp, remotePath);
  if (st.isDirectory()) {
    await downloadDir(sftp, remotePath, localPath, onProgress);
  } else {
    await downloadFile(sftp, remotePath, localPath, st.size, onProgress);
  }
}

async function downloadDir(sftp: SFTPWrapper, remoteDir: string, localDir: string, onProgress: Progress): Promise<void> {
  fs.mkdirSync(localDir, { recursive: true });
  const items = await new Promise<{ filename: string; attrs: { size: number; isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean } }[]>(
    (resolve, reject) => sftp.readdir(remoteDir, (err, list) => (err ? reject(err) : resolve(list as never))),
  );
  for (const item of items) {
    const r = joinPath(remoteDir, item.filename);
    const l = path.join(localDir, item.filename);
    if (item.attrs.isDirectory()) {
      await downloadDir(sftp, r, l, onProgress);
    } else if (item.attrs.isFile()) {
      await downloadFile(sftp, r, l, item.attrs.size, onProgress);
    } else if (item.attrs.isSymbolicLink()) {
      // リンク先がファイルの場合のみ中身をコピーする（フォルダへのリンクは無限ループ防止のため省略）
      const st = await sftpStat(sftp, r).catch(() => null);
      if (st && st.isFile()) await downloadFile(sftp, r, l, st.size, onProgress);
    }
  }
}

function downloadFile(sftp: SFTPWrapper, remote: string, local: string, size: number, onProgress: Progress): Promise<void> {
  const part = local + '.part';
  const name = path.basename(local);
  return new Promise((resolve, reject) => {
    sftp.fastGet(remote, part, { step: throttle((done) => onProgress({ name, transferred: done, total: size, done: false })) }, (err) => {
      if (err) {
        fs.rmSync(part, { force: true });
        return reject(err);
      }
      try {
        fs.renameSync(part, local);
      } catch (e) {
        return reject(e);
      }
      onProgress({ name, transferred: size, total: size, done: true });
      resolve();
    });
  });
}

// ---------------- 送信（PC → サーバ） ----------------

export async function uploadItem(s: SshSession, localPath: string, remotePath: string, onProgress: Progress): Promise<void> {
  const sftp = await s.sftp();
  const st = fs.statSync(localPath);
  if (st.isDirectory()) {
    await sftpMkdir(sftp, remotePath);
    for (const name of fs.readdirSync(localPath)) {
      await uploadItem(s, path.join(localPath, name), joinPath(remotePath, name), onProgress);
    }
  } else if (st.isFile()) {
    await uploadFile(s, sftp, localPath, remotePath, st.size, onProgress);
  }
}

async function uploadFile(s: SshSession, sftp: SFTPWrapper, local: string, remote: string, size: number, onProgress: Progress): Promise<void> {
  const slash = remote.lastIndexOf('/');
  const tmp = remote.slice(0, slash + 1) + '.' + remote.slice(slash + 1) + '.shell-lens-part';
  const name = path.basename(local);
  await new Promise<void>((resolve, reject) => {
    sftp.fastPut(local, tmp, { step: throttle((done) => onProgress({ name, transferred: done, total: size, done: false })) }, (err) =>
      err ? reject(err) : resolve(),
    );
  });
  // 既存ファイルを置き換える場合は、元の権限を引き継ぐ
  const r = await s.exec(
    `if [ -e ${q(remote)} ]; then chmod --reference=${q(remote)} -- ${q(tmp)} 2>/dev/null; fi; mv -f -- ${q(tmp)} ${q(remote)}`,
  );
  if (r.code !== 0) {
    await s.exec(`rm -f -- ${q(tmp)}`);
    throw new Error(r.stderr);
  }
  onProgress({ name, transferred: size, total: size, done: true });
}

// ---------------- 補助関数 ----------------

function sftpStat(sftp: SFTPWrapper, p: string) {
  return new Promise<{ size: number; isDirectory(): boolean; isFile(): boolean }>((resolve, reject) =>
    sftp.stat(p, (err, st) => (err ? reject(err) : resolve(st))),
  );
}

function sftpMkdir(sftp: SFTPWrapper, p: string): Promise<void> {
  return new Promise((resolve) => sftp.mkdir(p, () => resolve())); // 既に存在する場合のエラーは無視
}

/** 進行状況の通知を 0.2 秒に1回までに間引く */
function throttle(fn: (done: number) => void): (done: number, chunk: number, total: number) => void {
  let last = 0;
  return (done) => {
    const now = Date.now();
    if (now - last > 200) {
      last = now;
      fn(done);
    }
  };
}
