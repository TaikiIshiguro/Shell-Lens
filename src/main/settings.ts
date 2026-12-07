// ユーザー設定と「既知のサーバ鍵」を JSON ファイルで保存・読み込みする。
// 保存先: %APPDATA%\Shell-Lens\（app.getPath('userData')）

import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DEFAULT_SETTINGS, HistoryEntry, Settings } from '../shared/types';

const MAX_HISTORY = 20;

function dataDir(): string {
  return app.getPath('userData');
}

function readJson<T>(file: string, fallback: T): T {
  try {
    const text = fs.readFileSync(path.join(dataDir(), file), 'utf8');
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/**
 * 一時ファイルに書いてから名前を変えることで、書き込み途中に
 * アプリが終了しても設定ファイルが壊れないようにする。
 */
function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(dataDir(), { recursive: true });
  const target = path.join(dataDir(), file);
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

export function loadSettings(): Settings {
  const loaded = readJson<Partial<Settings>>('settings.json', {});
  return { ...DEFAULT_SETTINGS, ...loaded, history: Array.isArray(loaded.history) ? loaded.history : [] };
}

export function saveSettings(s: Settings): void {
  writeJson('settings.json', s);
}

/** 接続に成功した接続先を履歴の先頭に追加する（パスワードは保存しない） */
export function addHistory(entry: Omit<HistoryEntry, 'lastUsed'>): void {
  const s = loadSettings();
  const others = s.history.filter(
    (h) => !(h.host === entry.host && h.port === entry.port && h.username === entry.username),
  );
  s.history = [{ ...entry, lastUsed: new Date().toISOString() }, ...others].slice(0, MAX_HISTORY);
  saveSettings(s);
}

// ---- 既知のサーバ鍵（OpenSSH の known_hosts に相当） ----

type KnownHosts = Record<string, string>;

function hostId(host: string, port: number): string {
  return port === 22 ? host : `[${host}]:${port}`;
}

export function getKnownHostKey(host: string, port: number): string | undefined {
  return readJson<KnownHosts>('known-hosts.json', {})[hostId(host, port)];
}

export function setKnownHostKey(host: string, port: number, fingerprint: string): void {
  const all = readJson<KnownHosts>('known-hosts.json', {});
  all[hostId(host, port)] = fingerprint;
  writeJson('known-hosts.json', all);
}
