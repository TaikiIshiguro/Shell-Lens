// サードパーティーライセンス一覧（THIRD_PARTY_LICENSES.txt）を作るスクリプト。
//
// 配布物（EXE）に含まれるライブラリだけを対象にする。
//   1. esbuild でまとめて同梱されるライブラリ（xterm.js、CodeMirror など）
//   2. node_modules のまま同梱されるライブラリ（ssh2 とその依存）
//   3. Electron 本体
// 各ライブラリの package.json とライセンスファイルを読み、全文を書き出す。
// 依存ライブラリを追加・更新したら `npm run licenses` で作り直す。

import { build } from 'esbuild';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const nm = join(root, 'node_modules');

/** node_modules/... のパスからパッケージ名を取り出す（@scope/name にも対応） */
function packageNameFromPath(p) {
  const parts = p.replace(/\\/g, '/').split('node_modules/');
  const rest = parts[parts.length - 1].split('/');
  return rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
}

/** 1. esbuild のバンドルに実際に含まれたパッケージ */
async function bundledPackages() {
  const names = new Set();
  const targets = [
    { entryPoints: ['src/renderer/app.ts'], platform: 'browser' },
    { entryPoints: ['src/main/main.ts'], platform: 'node', external: ['electron', 'ssh2'] },
    { entryPoints: ['src/preload/preload.ts'], platform: 'node', external: ['electron'] },
  ];
  for (const t of targets) {
    const r = await build({ ...t, bundle: true, write: false, metafile: true, logLevel: 'silent', outdir: 'out' });
    for (const input of Object.keys(r.metafile.inputs)) {
      if (input.includes('node_modules/')) names.add(packageNameFromPath(input));
    }
  }
  return names;
}

/** 2. 実行時に node_modules から読み込むパッケージ（package.json の dependencies を再帰的にたどる） */
function runtimePackages() {
  const names = new Set();
  const visit = (name) => {
    if (names.has(name) || !existsSync(join(nm, name, 'package.json'))) return;
    names.add(name);
    const pkg = JSON.parse(readFileSync(join(nm, name, 'package.json'), 'utf8'));
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) visit(dep);
  };
  const own = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  Object.keys(own.dependencies ?? {}).forEach(visit);
  return names;
}

function licenseText(name) {
  const dir = join(nm, name);
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|-|$)/i.test(f));
  return file ? readFileSync(join(dir, file), 'utf8').trim() : null;
}

/** package.json のライセンス名（古い形式の "licenses": [{ type }] にも対応） */
function licenseName(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type ?? l).join(' OR ');
  return 'UNKNOWN';
}

function repoUrl(pkg) {
  const r = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  return (pkg.homepage || r || '').replace(/^git\+/, '').replace(/\.git$/, '');
}

const names = new Set([...(await bundledPackages()), ...runtimePackages(), 'electron']);
const sorted = [...names].sort((a, b) => a.localeCompare(b));

const rule = '='.repeat(78);
const out = [
  'Shell-Lens - Third-Party Licenses / サードパーティーライセンス',
  rule,
  '',
  'Shell-Lens は以下のオープンソースソフトウェアを使用しています。',
  'Shell-Lens uses the following open source software.',
  '',
  'Electron に含まれる Chromium などのライセンスは、配布物に同梱される',
  'LICENSES.chromium.html に記載されています。',
  'Licenses of Chromium and other components included in Electron are listed in',
  'LICENSES.chromium.html, which is distributed with the application.',
  '',
];

const missing = [];
for (const name of sorted) {
  const pkg = JSON.parse(readFileSync(join(nm, name, 'package.json'), 'utf8'));
  out.push(`- ${name} ${pkg.version} (${licenseName(pkg)})`);
}
out.push('');

for (const name of sorted) {
  const pkg = JSON.parse(readFileSync(join(nm, name, 'package.json'), 'utf8'));
  const text = licenseText(name);
  if (!text) missing.push(name);
  out.push(rule, `${name} ${pkg.version}`, `License: ${licenseName(pkg)}`);
  const url = repoUrl(pkg);
  if (url) out.push(`Source: ${url}`);
  out.push(rule, '', text ?? `(No license file found in the package. License: ${licenseName(pkg)})`, '', '');
}

writeFileSync(join(root, 'THIRD_PARTY_LICENSES.txt'), out.join('\n'), 'utf8');
console.log(`THIRD_PARTY_LICENSES.txt: ${sorted.length} packages`);
if (missing.length) console.warn(`License file not found: ${missing.join(', ')}`);
