// シェルコマンドの組み立てと、サーバ側パス（/区切り）の操作に使う小さな関数群。

/**
 * 実行用のクォート。必ずシングルクォートで囲み、ファイル名に含まれる記号が
 * コマンドとして解釈されないようにする（コマンドインジェクション対策）。
 */
export function q(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * 表示用のクォート。記号を含まない名前はそのまま表示し、
 * ターミナルに出すコマンドを読みやすくする。
 */
export function dq(s: string): string {
  if (s !== '' && /^[A-Za-z0-9._\-/~+@%:=,]+$/.test(s)) return s;
  return q(s);
}

/** "/a/b" + "c" → "/a/b/c" */
export function joinPath(dir: string, name: string): string {
  if (dir.endsWith('/')) return dir + name;
  return dir + '/' + name;
}

/** "/a/b/c" → "/a/b"、"/a" → "/" */
export function parentPath(p: string): string {
  const trimmed = p.length > 1 ? p.replace(/\/+$/, '') : p;
  const i = trimmed.lastIndexOf('/');
  if (i <= 0) return '/';
  return trimmed.slice(0, i);
}

/** "/a/b/c" → "c" */
export function baseName(p: string): string {
  const trimmed = p.length > 1 ? p.replace(/\/+$/, '') : p;
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/** ファイル名として使えるかどうか（/ を含む名前や "." ".." は不可） */
export function isValidName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\0');
}
