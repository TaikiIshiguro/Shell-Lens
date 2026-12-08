# Shell-Lens

Linux サーバに対する SSH / SCP 操作を、GUI（エクスプローラー風の画面）と CLI（ターミナル）の両方で行える Windows 向けデスクトップアプリです。
GUI で操作すると、対応するコマンドがターミナルに表示されるので、操作しながらコマンドを学べます。

- 左: エクスプローラー風の画面（右クリックメニュー、メモ帳風エディタ、PC とのファイル転送）
- 右: 本物のシェルにつながったターミナル（ターミナルでの操作も左の画面に反映）

構成の詳しい説明は [docs/構成説明.md](docs/構成説明.md) を参照してください。

## 動作環境

- Windows 11（64bit）。管理者権限は不要です。
- 接続先: AlmaLinux、Ubuntu Server など一般的な Linux サーバ

## 使い方（配布された EXE）

`Shell-Lens-<バージョン>-portable.exe` をダブルクリックするだけで起動します。インストールは不要です。

## 開発者向け

Node.js 22 以上が必要です。

```powershell
npm install
```

```powershell
npm start
```

単体 EXE（`release\Shell-Lens-<バージョン>-portable.exe`）を作るには:

```powershell
npm run dist
```

> `npm install` 後に Electron 本体がダウンロードされていない場合は、`node node_modules/electron/install.js` を実行してください。

| コマンド | 内容 |
|--|--|
| `npm run build` | `src/` を `dist/` にビルド |
| `npm run typecheck` | 型チェック |
| `npm run licenses` | サードパーティーライセンス一覧（`THIRD_PARTY_LICENSES.txt`）を作り直す |
| `npm start` | ビルドして起動 |
| `npm run dist` | 型チェック・ライセンス一覧の更新・ビルドを行い、単体 EXE を作成 |

## ライセンス

Shell-Lens は [MIT License](LICENSE) で公開しています。

Shell-Lens が使用しているサードパーティーのソフトウェア（Electron、ssh2、xterm.js、CodeMirror など）のライセンスは、
[THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) に全文を記載しています。
Electron に含まれる Chromium などのライセンスは、Electron が配布物に同梱する `LICENSES.chromium.html` に記載されています。

依存ライブラリを追加・更新した場合は `npm run licenses` で一覧を作り直してください（`npm run dist` でも自動で更新されます）。
