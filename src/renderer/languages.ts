// ファイル名（拡張子）から、エディタのシンタックスハイライトの種類を決める。

import type { Extension } from '@codemirror/state';
import { StreamLanguage } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { xml } from '@codemirror/lang-xml';
import { markdown } from '@codemirror/lang-markdown';
import { sql } from '@codemirror/lang-sql';
import { yaml } from '@codemirror/lang-yaml';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { nginx } from '@codemirror/legacy-modes/mode/nginx';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { perl } from '@codemirror/legacy-modes/mode/perl';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { go } from '@codemirror/legacy-modes/mode/go';

export interface LanguageInfo {
  name: string;
  extension: Extension;
}

const byExt: Record<string, () => LanguageInfo> = {
  js: () => ({ name: 'JavaScript', extension: javascript() }),
  mjs: () => ({ name: 'JavaScript', extension: javascript() }),
  cjs: () => ({ name: 'JavaScript', extension: javascript() }),
  jsx: () => ({ name: 'JavaScript (JSX)', extension: javascript({ jsx: true }) }),
  ts: () => ({ name: 'TypeScript', extension: javascript({ typescript: true }) }),
  tsx: () => ({ name: 'TypeScript (TSX)', extension: javascript({ typescript: true, jsx: true }) }),
  py: () => ({ name: 'Python', extension: python() }),
  json: () => ({ name: 'JSON', extension: json() }),
  html: () => ({ name: 'HTML', extension: html() }),
  htm: () => ({ name: 'HTML', extension: html() }),
  css: () => ({ name: 'CSS', extension: css() }),
  xml: () => ({ name: 'XML', extension: xml() }),
  svg: () => ({ name: 'SVG', extension: xml() }),
  md: () => ({ name: 'Markdown', extension: markdown() }),
  sql: () => ({ name: 'SQL', extension: sql() }),
  yml: () => ({ name: 'YAML', extension: yaml() }),
  yaml: () => ({ name: 'YAML', extension: yaml() }),
  sh: () => legacy('Shell', shell),
  bash: () => legacy('Shell', shell),
  zsh: () => legacy('Shell', shell),
  conf: () => legacy('Config', properties),
  cnf: () => legacy('Config', properties),
  cfg: () => legacy('Config', properties),
  ini: () => legacy('INI', properties),
  properties: () => legacy('Properties', properties),
  env: () => legacy('Config', properties),
  service: () => legacy('systemd', properties),
  toml: () => legacy('TOML', toml),
  pl: () => legacy('Perl', perl),
  rb: () => legacy('Ruby', ruby),
  lua: () => legacy('Lua', lua),
  go: () => legacy('Go', go),
};

/** 拡張子がなくても判別できる有名なファイル名 */
const byName: Record<string, () => LanguageInfo> = {
  '.bashrc': () => legacy('Shell', shell),
  '.bash_profile': () => legacy('Shell', shell),
  '.profile': () => legacy('Shell', shell),
  '.zshrc': () => legacy('Shell', shell),
  dockerfile: () => legacy('Dockerfile', dockerFile),
};

function legacy(name: string, mode: Parameters<typeof StreamLanguage.define>[0]): LanguageInfo {
  return { name, extension: StreamLanguage.define(mode) };
}

export function languageFor(path: string): LanguageInfo {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const lower = name.toLowerCase();
  // nginx の設定ファイルは専用のハイライトを使う
  if (path.includes('/nginx/') && lower.endsWith('.conf')) return legacy('nginx', nginx);
  if (byName[lower]) return byName[lower]();
  const dot = lower.lastIndexOf('.');
  const ext = dot > 0 ? lower.slice(dot + 1) : '';
  if (byExt[ext]) return byExt[ext]();
  return { name: 'Text', extension: [] };
}
