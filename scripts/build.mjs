// Shell-Lens のビルドスクリプト
// esbuild で main / preload / renderer の3つを dist/ 以下にまとめる。
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer', { recursive: true });

const common = { bundle: true, sourcemap: false, minify: false, logLevel: 'info' };

// メインプロセス（Node.js 側）。ssh2 は node_modules から読み込む（パッケージに同梱される）。
await build({
  ...common,
  entryPoints: ['src/main/main.ts'],
  outfile: 'dist/main/main.js',
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'ssh2'],
});

// preload（画面とメインプロセスの橋渡し）
await build({
  ...common,
  entryPoints: ['src/preload/preload.ts'],
  outfile: 'dist/preload/preload.js',
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
});

// 画面（ブラウザ側）。xterm.js / CodeMirror もここに同梱する。
await build({
  ...common,
  entryPoints: ['src/renderer/app.ts'],
  outfile: 'dist/renderer/app.js',
  platform: 'browser',
  format: 'iife',
  target: 'chrome130',
});

cpSync('src/renderer/index.html', 'dist/renderer/index.html');
console.log('build finished');
