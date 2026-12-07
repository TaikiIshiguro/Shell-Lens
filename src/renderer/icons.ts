// アイコン（SVG）。外部ファイルに頼らずアプリ内に持つ。
// 線のアイコンは currentColor を使い、文字色に合わせて色が変わる。

const stroke = (d: string) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const icons = {
  back: stroke('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  forward: stroke('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  up: stroke('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  refresh: stroke('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  newFolder: stroke('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>'),
  newFile: stroke('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 12v6M9 15h6"/>'),
  copy: stroke('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>'),
  paste: stroke('<path d="M9 4h6v3H9z"/><path d="M15 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/>'),
  rename: stroke('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>'),
  delete: stroke('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  chmod: stroke('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  download: stroke('<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>'),
  upload: stroke('<path d="M12 16V5M7 10l5-5 5 5M4 20h16"/>'),
  save: stroke('<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>'),
  close: stroke('<path d="M6 6l12 12M18 6L6 18"/>'),
  undo: stroke('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: stroke('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  search: stroke('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  server: stroke('<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>'),
  chevron: stroke('<path d="M9 6l6 6-6 6"/>'),
  // 一覧用のカラーアイコン
  folder:
    '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M2 6.5A1.5 1.5 0 0 1 3.5 5h5.2l2 2h9.8A1.5 1.5 0 0 1 22 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5z" fill="#F5C342"/><path d="M2 9h20v9.5a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5z" fill="#FAD66B"/></svg>',
  file:
    '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M5.5 2.5h9l4 4v15h-13z" fill="#fff" stroke="#8A8A8A"/><path d="M14.5 2.5v4h4" fill="#E6E6E6" stroke="#8A8A8A"/><path d="M8 11h7M8 14h7M8 17h5" stroke="#B0B0B0"/></svg>',
  other:
    '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M5.5 2.5h9l4 4v15h-13z" fill="#F2F2F2" stroke="#8A8A8A"/><circle cx="12" cy="14" r="3" fill="#949494"/></svg>',
  linkBadge:
    '<svg class="badge" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="#fff" stroke="#666"/><path d="M3 7l4-4M4 3h3v3" stroke="#0017C1" fill="none"/></svg>',
};
