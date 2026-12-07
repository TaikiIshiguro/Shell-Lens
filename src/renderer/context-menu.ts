// 右クリックメニュー（Windows 11 のメニューに似せた見た目）

import { h, svg } from './dom';
import { icons } from './icons';

export type MenuItem =
  | 'sep'
  | {
      label: string;
      action?: () => void;
      submenu?: MenuItem[];
      icon?: string;
      disabled?: boolean;
      bold?: boolean;
      shortcut?: string;
    };

export class ContextMenu {
  private el: HTMLElement | null = null;

  constructor() {
    // メニューの外をクリック・Esc・画面サイズ変更で閉じる
    document.addEventListener('mousedown', (e) => {
      if (this.el && !this.el.contains(e.target as Node)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });
    window.addEventListener('resize', () => this.close());
    window.addEventListener('blur', () => this.close());
  }

  show(x: number, y: number, items: MenuItem[]): void {
    this.close();
    this.el = this.buildList(items);
    this.el.classList.add('context-menu');
    document.body.append(this.el);
    // 画面からはみ出さないように位置を調整する
    const r = this.el.getBoundingClientRect();
    this.el.style.left = Math.min(x, window.innerWidth - r.width - 4) + 'px';
    this.el.style.top = Math.min(y, window.innerHeight - r.height - 4) + 'px';
  }

  close(): void {
    this.el?.remove();
    this.el = null;
  }

  private buildList(items: MenuItem[]): HTMLElement {
    const ul = h('ul', { class: 'menu-list', role: 'menu' });
    for (const item of items) {
      if (item === 'sep') {
        ul.append(h('li', { class: 'menu-sep', role: 'separator' }));
        continue;
      }
      const li = h(
        'li',
        {
          class: `menu-item${item.disabled ? ' disabled' : ''}${item.bold ? ' bold' : ''}${item.submenu ? ' has-sub' : ''}`,
          role: 'menuitem',
          'aria-disabled': item.disabled ? 'true' : undefined,
        },
        item.icon ? svg(item.icon) : h('span', { class: 'icon' }),
        h('span', { class: 'menu-label' }, item.label),
        item.shortcut && h('span', { class: 'menu-shortcut' }, item.shortcut),
        item.submenu && svg(icons.chevron),
      );
      if (item.submenu) {
        const sub = this.buildList(item.submenu);
        sub.classList.add('submenu');
        li.append(sub);
      } else if (!item.disabled && item.action) {
        const action = item.action;
        li.addEventListener('click', () => {
          this.close();
          action();
        });
      }
      ul.append(li);
    }
    return ul;
  }
}
