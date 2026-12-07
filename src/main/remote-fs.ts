// サーバ上のファイル操作（GUI の各ボタン・右クリックメニューの中身）。
//
// どの操作もシェルコマンドを exec で実行する。
// 戻り値の commands には「ターミナル画面に表示する、対応するコマンド」を入れる。
// 表示用コマンドは学習しやすいシンプルな形（例: rm -r name）にし、
// 実際に実行するコマンドは安全のための確認処理（同名チェックなど）を加えている。

import { SshSession } from './ssh-session';
import { q, dq, joinPath, baseName, parentPath } from '../shared/shell';
import { t } from '../shared/i18n';
import type { CommandLog, DirListing, FileEntry, OpResult, TextFile } from '../shared/types';

/** エディタで開けるファイルの上限サイズ */
const MAX_EDIT_SIZE = 5 * 1024 * 1024;

function fail<T = undefined>(error: string, commands: CommandLog[] = []): OpResult<T> {
  return { ok: false, error, commands };
}

/** 同名の項目が存在するかを確認するシェル断片（存在すればエラー終了） */
function guardNotExists(path: string): string {
  return `if [ -e ${q(path)} ] || [ -L ${q(path)} ]; then echo ${q(t('dlg.exists') + ' ' + baseName(path))} >&2; exit 17; fi; `;
}

/** フォルダの一覧を取得する。path が null ならホームフォルダ。 */
export async function list(s: SshSession, path: string | null): Promise<OpResult<DirListing>> {
  // find -printf で、名前に空白や改行が含まれても正しく区切れるよう NUL 文字で区切って出力する。
  // 項目ごとに 9 フィールド: 種類, リンク先の種類, サイズ, 更新日時, 権限, 所有者, グループ, 名前, リンク先
  const cd = path === null ? 'cd' : `cd -- ${q(path)}`;
  const cmd =
    `${cd} && pwd && LC_ALL=C find . -mindepth 1 -maxdepth 1 ` +
    `-printf '%y\\0%Y\\0%s\\0%T@\\0%m\\0%u\\0%g\\0%f\\0%l\\0'`;
  const r = await s.exec(cmd);
  if (r.code !== 0 && r.stdout.length === 0) return fail(r.stderr || `exit ${r.code}`);

  const nl = r.stdout.indexOf(0x0a);
  const cwd = r.stdout.subarray(0, nl).toString('utf8');
  const fields = r.stdout.subarray(nl + 1).toString('utf8').split('\0');
  const entries: FileEntry[] = [];
  for (let i = 0; i + 8 < fields.length; i += 9) {
    const [y, Y, size, mtime, mode, owner, group, name, link] = fields.slice(i, i + 9);
    entries.push({
      name,
      type: y === 'd' ? 'dir' : y === 'f' ? 'file' : y === 'l' ? 'link' : 'other',
      linkToDir: y === 'l' && Y === 'd',
      linkTarget: link,
      size: Number(size) || 0,
      mtime: Math.floor(Number(mtime) || 0),
      mode: mode.padStart(3, '0'),
      owner,
      group,
    });
  }
  return { ok: true, value: { path: cwd, entries }, commands: [] };
}

export async function mkdir(s: SshSession, dir: string, name: string): Promise<OpResult> {
  const target = joinPath(dir, name);
  const r = await s.exec(`mkdir -- ${q(target)}`);
  return result(r.code, r.stderr, [`mkdir ${dq(name)}`]);
}

export async function newFile(s: SshSession, dir: string, name: string): Promise<OpResult> {
  // touch は既存ファイルを壊さないが、同名がある場合は分かるようにエラーにする
  const target = joinPath(dir, name);
  const r = await s.exec(guardNotExists(target) + `touch -- ${q(target)}`);
  return result(r.code, r.stderr, [`touch ${dq(name)}`]);
}

export async function rename(s: SshSession, dir: string, oldName: string, newName: string): Promise<OpResult> {
  const from = joinPath(dir, oldName);
  const to = joinPath(dir, newName);
  // mv は同名があると黙って上書きするため、事前に存在を確認する
  const r = await s.exec(guardNotExists(to) + `mv -- ${q(from)} ${q(to)}`);
  return result(r.code, r.stderr, [`mv ${dq(oldName)} ${dq(newName)}`]);
}

/**
 * コピー＆貼り付け。貼り付け先に同名がある場合は Windows と同様に
 * 「名前 - コピー」のような別名にして、既存ファイルを上書きしない。
 */
export async function copy(s: SshSession, sources: string[], destDir: string): Promise<OpResult> {
  const listing = await list(s, destDir);
  if (!listing.ok || !listing.value) return fail(listing.error ?? '');
  const taken = new Set(listing.value.entries.map((e) => e.name));
  const cwd = listing.value.path;
  const commands: CommandLog[] = [];

  for (const src of sources) {
    if (cwd === src || cwd.startsWith(src.endsWith('/') ? src : src + '/')) {
      return fail(t('dlg.selfCopy'), commands);
    }
    const name = uniqueName(baseName(src), taken);
    taken.add(name);
    const dest = joinPath(cwd, name);
    const display =
      parentPath(src) === cwd ? `cp -r ${dq(baseName(src))} ${dq(name)}` : `cp -r ${dq(src)} ${dq(dest)}`;
    const r = await s.exec(guardNotExists(dest) + `cp -r -- ${q(src)} ${q(dest)}`);
    commands.push({ command: display, output: r.stderr || undefined, isError: r.code !== 0 });
    if (r.code !== 0) return fail(r.stderr, commands);
  }
  return { ok: true, commands };
}

function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  // 拡張子の前に「 - コピー」を付ける（例: a.txt → a - コピー.txt）
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0;
  const stem = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : '';
  const label = t('ex.copy');
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? `${stem} - ${label}${ext}` : `${stem} - ${label} (${i})${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export async function remove(s: SshSession, dir: string, items: { name: string; isDir: boolean }[]): Promise<OpResult> {
  const commands: CommandLog[] = [];
  for (const { name, isDir } of items) {
    const flag = isDir ? '-r ' : '';
    const r = await s.exec(`rm ${flag}-- ${q(joinPath(dir, name))}`);
    commands.push({ command: `rm ${flag}${dq(name)}`, output: r.stderr || undefined, isError: r.code !== 0 });
    if (r.code !== 0) return fail(r.stderr, commands);
  }
  return { ok: true, commands };
}

export async function chmod(s: SshSession, dir: string, names: string[], mode: string, recursive: boolean): Promise<OpResult> {
  if (!/^[0-7]{3,4}$/.test(mode)) return fail(t('dlg.chmodInvalid'));
  const flag = recursive ? '-R ' : '';
  const r = await s.exec(`chmod ${flag}${mode} -- ${names.map((n) => q(joinPath(dir, n))).join(' ')}`);
  return result(r.code, r.stderr, [`chmod ${flag}${mode} ${names.map(dq).join(' ')}`]);
}

/** テキストファイルを読み込む（バイナリ・UTF-8 以外・大きすぎるファイルは開かない） */
export async function readFile(s: SshSession, path: string): Promise<OpResult<TextFile>> {
  const st = await stat(s, path);
  if (!st) return fail(t('err.binary'));
  if (st.size > MAX_EDIT_SIZE) return fail(t('err.tooLarge', { size: formatSize(st.size) }));

  const r = await s.exec(`cat -- ${q(path)}`);
  if (r.code !== 0) return fail(r.stderr);
  if (r.stdout.includes(0)) return fail(t('err.binary'));
  let content: string;
  try {
    // fatal: UTF-8 として読めない場合はエラーにする / ignoreBOM: BOM を保持して保存時に戻す
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(r.stdout);
  } catch {
    return fail(t('err.encoding'));
  }
  return { ok: true, value: { path, content, mtime: st.mtime, size: st.size }, commands: [] };
}

/**
 * テキストファイルを保存する。データを失わないよう、次の手順で行う。
 *   1. 開いた後に他の操作でファイルが変更されていないか更新日時で確認する
 *   2. 内容をまずサーバの一時ファイルに書き込み、サイズが正しいか確認する
 *   3. 一時ファイルの内容を元のファイルへ書き戻す（権限・所有者は元のまま）
 * 3 で失敗した場合も一時ファイルは残すので、編集内容は失われない。
 */
export async function writeFile(
  s: SshSession,
  path: string,
  content: string,
  expectedMtime: number,
  force: boolean,
): Promise<OpResult<TextFile>> {
  const before = await stat(s, path);
  if (before && before.mtime !== expectedMtime && !force) {
    return { ok: false, conflict: true, commands: [] };
  }
  const data = Buffer.from(content, 'utf8');
  const cmd =
    `t=$(mktemp) || exit 1; cat > "$t" || { rm -f "$t"; exit 1; }; ` +
    `n=$(wc -c < "$t"); if [ "$n" -ne ${data.length} ]; then rm -f "$t"; echo 'size mismatch' >&2; exit 1; fi; ` +
    `if cat -- "$t" > ${q(path)}; then rm -f "$t"; else echo "TMP:$t" >&2; exit 2; fi`;
  const r = await s.exec(cmd, data);
  if (r.code !== 0) {
    const tmp = /TMP:(\S+)/.exec(r.stderr);
    const msg = tmp ? r.stderr.replace(/TMP:\S+/, '').trim() + '\n' + t('err.saveTmpKept', { tmp: tmp[1] }) : r.stderr;
    return fail(msg);
  }
  const after = await stat(s, path);
  return {
    ok: true,
    value: { path, content, mtime: after?.mtime ?? 0, size: after?.size ?? data.length },
    commands: [],
  };
}

async function stat(s: SshSession, path: string): Promise<{ size: number; mtime: number } | null> {
  const r = await s.exec(`LC_ALL=C stat -L -c '%s %Y %F' -- ${q(path)}`);
  if (r.code !== 0) return null;
  const [size, mtime] = r.stdout.toString('utf8').trim().split(' ');
  return { size: Number(size), mtime: Number(mtime) };
}

function result(code: number, stderr: string, display: string[]): OpResult {
  const commands = display.map((c) => ({ command: c, output: stderr || undefined, isError: code !== 0 }));
  return code === 0 ? { ok: true, commands } : fail(stderr, commands);
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}
