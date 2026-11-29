import { sound } from './audio.js';

/**
 * PCデスクトップ風ウィンドウ管理（ドラッグ移動・最小化・タスクバー連動・前面化）
 * 派手なアニメーションは一切使用しない。
 */
export class DesktopWindowManager {
  constructor(desktopEl, taskbarWindowsEl) {
    this.desktopEl = desktopEl;
    this.taskbarWindowsEl = taskbarWindowsEl;
    this.windows = new Map();
    this.topZ = 10;
    this.dragState = null;

    window.addEventListener('mousemove', (e) => this._onMouseMove(e));
    window.addEventListener('mouseup', () => this._onMouseUp());
  }

  registerWindow(winEl) {
    const id = winEl.dataset.winId;
    const title = winEl.dataset.winTitle || id;
    const header = winEl.querySelector('.os-win-header');
    const minBtn = winEl.querySelector('[data-action="minimize"]');

    winEl.addEventListener('mousedown', () => this.focus(id));

    if (header) {
      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return;
        this.focus(id);
        const rect = winEl.getBoundingClientRect();
        const parentRect = this.desktopEl.getBoundingClientRect();
        this.dragState = {
          id,
          offsetX: e.clientX - rect.left,
          offsetY: e.clientY - rect.top,
          parentLeft: parentRect.left,
          parentTop: parentRect.top,
        };
      });
    }

    if (minBtn) {
      minBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sound.uiClick();
        this.toggleMinimize(id);
      });
    }

    this.windows.set(id, { id, title, el: winEl, minimized: false });
    this.renderTaskbar();
  }

  focus(id) {
    const win = this.windows.get(id);
    if (!win) return;
    this.topZ += 1;
    win.el.style.zIndex = String(this.topZ);
    for (const [otherId, item] of this.windows.entries()) {
      item.el.classList.toggle('active-window', otherId === id);
    }
    this.renderTaskbar();
  }

  toggleMinimize(id) {
    const win = this.windows.get(id);
    if (!win) return;
    win.minimized = !win.minimized;
    win.el.classList.toggle('minimized', win.minimized);
    if (!win.minimized) {
      this.focus(id);
    } else {
      this.renderTaskbar();
    }
  }

  restore(id) {
    const win = this.windows.get(id);
    if (!win) return;
    win.minimized = false;
    win.el.classList.remove('minimized');
    this.focus(id);
  }

  renderTaskbar() {
    if (!this.taskbarWindowsEl) return;
    this.taskbarWindowsEl.innerHTML = '';
    for (const win of this.windows.values()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'taskbar-win-btn' + (win.minimized ? ' is-minimized' : '');
      btn.textContent = `[ ${win.title} ]`;
      btn.addEventListener('click', () => {
        sound.uiClick();
        if (win.minimized) {
          this.restore(win.id);
        } else {
          this.toggleMinimize(win.id);
        }
      });
      this.taskbarWindowsEl.appendChild(btn);
    }
  }

  _onMouseMove(e) {
    if (!this.dragState) return;
    const win = this.windows.get(this.dragState.id);
    if (!win) return;
    const maxX = Math.max(0, this.desktopEl.clientWidth - win.el.offsetWidth);
    const maxY = Math.max(0, this.desktopEl.clientHeight - win.el.offsetHeight);
    const x = Math.min(maxX, Math.max(0, e.clientX - this.dragState.parentLeft - this.dragState.offsetX));
    const y = Math.min(maxY, Math.max(0, e.clientY - this.dragState.parentTop - this.dragState.offsetY));
    win.el.style.left = `${x}px`;
    win.el.style.top = `${y}px`;
  }

  _onMouseUp() {
    this.dragState = null;
  }
}
