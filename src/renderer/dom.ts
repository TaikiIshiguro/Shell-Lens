// 画面部品（HTML 要素）を作るための小さな補助関数。

type Child = Node | string | null | undefined | false;

/**
 * 要素を作る。例: h('button', { class: 'btn', onclick: () => ... }, 'OK')
 * on で始まる属性はイベント、それ以外は属性（またはプロパティ）として設定する。
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'html') el.innerHTML = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2), value as EventListener);
    } else if (key in el && typeof value !== 'string') {
      (el as unknown as Record<string, unknown>)[key] = value;
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

export function append(el: HTMLElement, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
}

/** SVG 文字列から要素を作る（アイコン用） */
export function svg(markup: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = markup;
  return span;
}
