// preload: 画面（renderer）に、メインプロセスの機能を限られた形で公開する。
// 画面からは Node.js の機能を直接使えないようにし（安全のため）、
// ここで定義した window.api の関数だけを使えるようにしている。

import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ShellLensApi } from '../shared/types';

const api: ShellLensApi = {
  getVersion: () => ipcRenderer.invoke('app:version'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),

  connect: (p) => ipcRenderer.invoke('ssh:connect', p),
  disconnect: () => ipcRenderer.invoke('ssh:disconnect'),
  chooseKeyFile: () => ipcRenderer.invoke('dialog:chooseKey'),

  terminalWrite: (data) => ipcRenderer.send('term:write', data),
  terminalResize: (cols, rows) => ipcRenderer.send('term:resize', cols, rows),

  list: (p) => ipcRenderer.invoke('fs:list', p),
  mkdir: (dir, name) => ipcRenderer.invoke('fs:mkdir', dir, name),
  newFile: (dir, name) => ipcRenderer.invoke('fs:newFile', dir, name),
  rename: (dir, a, b) => ipcRenderer.invoke('fs:rename', dir, a, b),
  copy: (src, dest) => ipcRenderer.invoke('fs:copy', src, dest),
  remove: (dir, items) => ipcRenderer.invoke('fs:remove', dir, items),
  chmod: (dir, names, mode, rec) => ipcRenderer.invoke('fs:chmod', dir, names, mode, rec),
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  writeFile: (p, c, m, f) => ipcRenderer.invoke('fs:write', p, c, m, f),

  download: (dir, names) => ipcRenderer.invoke('fs:download', dir, names),
  upload: (dest, paths) => ipcRenderer.invoke('fs:upload', dest, paths),
  saveLocalCopy: (name, content) => ipcRenderer.invoke('editor:saveLocal', name, content),
  getPathForFile: (file) => webUtils.getPathForFile(file),

  clipboardRead: () => ipcRenderer.invoke('clipboard:read'),
  clipboardWrite: (text) => ipcRenderer.invoke('clipboard:write', text),
  setEditorDirty: (dirty) => ipcRenderer.send('editor:dirty', dirty),

  onTerminalData: (cb) => {
    ipcRenderer.on('term:data', (_e, d: Uint8Array) => cb(d));
  },
  onConnectionClosed: (cb) => {
    ipcRenderer.on('ssh:closed', () => cb());
  },
  onMenu: (cb) => {
    ipcRenderer.on('menu', (_e, action) => cb(action));
  },
  onTransferProgress: (cb) => {
    ipcRenderer.on('transfer:progress', (_e, p) => cb(p));
  },
};

contextBridge.exposeInMainWorld('api', api);
