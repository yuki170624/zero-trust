import { sound } from './audio.js';

/**
 * Windows 11 風デスクトップウィンドウ管理
 * - ドラッグ移動（ステルス負荷プロセス感染時は意図的に遅延・カクつきを再現）
 * - 最小化 / 最大化・元に戻す / 閉じる（再起動可能）
 * - タスクバー連動・前面化
 */
export class DesktopWindowManager {
  constructor(desktopEl, taskbarWindowsEl) {
    this.desktopEl = desktopEl;
    this.taskbarWindowsEl = taskbarWindowsEl;
    this.windows = new Map();
    this.topZ = 20;
    this.dragState = null;
    this.lagEnabled = false;
    this.lastLagApplyMs = 0;

    window.addEventListener('mousemove', (e) => this._onMouseMove(e));
    window.addEventListener('mouseup', () => this._onMouseUp());
  }

  setLagEnabled(flag) {
    this.lagEnabled = Boolean(flag);
    this.desktopEl.classList.toggle('is-lagging', this.lagEnabled);
  }

  registerWindow(winEl) {
    const id = winEl.dataset.winId;
    const title = winEl.dataset.winTitle || id;
    const header = winEl.querySelector('.os-win-header');
    const minBtn = winEl.querySelector('[data-action="minimize"]');
    const maxBtn = winEl.querySelector('[data-action="maximize"]');
    const closeBtn = winEl.querySelector('[data-action="close"]');

    winEl.addEventListener('mousedown', () => this.focus(id));

    if (header) {
      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return;
        const win = this.windows.get(id);
        if (!win || win.maximized) return;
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

    if (maxBtn) {
      maxBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sound.uiClick();
        this.toggleMaximize(id);
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sound.uiClick();
        this.close(id);
      });
    }

    const closedInitially = winEl.classList.contains('closed');
    const minimizedInitially = winEl.classList.contains('minimized');

    this.windows.set(id, {
      id,
      title,
      el: winEl,
      minimized: minimizedInitially,
      maximized: false,
      closed: closedInitially,
      savedBounds: null,
      hasAlertBadge: false,
    });
    this.renderTaskbar();
  }

  open(id) {
    const win = this.windows.get(id);
    if (!win) return;
    win.closed = false;
    win.minimized = false;
    win.el.classList.remove('closed', 'minimized');
    this.focus(id);
  }

  close(id) {
    const win = this.windows.get(id);
    if (!win) return;
    win.closed = true;
    win.minimized = false;
    win.el.classList.add('closed');
    win.el.classList.remove('minimized');
    this.renderTaskbar();
  }

  focus(id) {
    const win = this.windows.get(id);
    if (!win || win.closed) return;
    this.topZ += 1;
    win.el.style.zIndex = String(this.topZ);
    for (const [otherId, item] of this.windows.entries()) {
      item.el.classList.toggle('active-window', otherId === id);
    }
    this.renderTaskbar();
  }

  toggleMinimize(id) {
    const win = this.windows.get(id);
    if (!win || win.closed) return;
    win.minimized = !win.minimized;
    win.el.classList.toggle('minimized', win.minimized);
    if (!win.minimized) {
      this.focus(id);
    } else {
      this.renderTaskbar();
    }
  }

  toggleMaximize(id) {
    const win = this.windows.get(id);
    if (!win || win.closed) return;
    if (!win.maximized) {
      win.savedBounds = {
        left: win.el.style.left,
        top: win.el.style.top,
        width: win.el.style.width,
        height: win.el.style.height,
      };
      win.maximized = true;
      win.el.classList.add('maximized');
    } else {
      win.maximized = false;
      win.el.classList.remove('maximized');
      if (win.savedBounds) {
        win.el.style.left = win.savedBounds.left;
        win.el.style.top = win.savedBounds.top;
        win.el.style.width = win.savedBounds.width;
        win.el.style.height = win.savedBounds.height;
      }
    }
    this.focus(id);
  }

  setBadge(id, flag) {
    const win = this.windows.get(id);
    if (!win) return;
    if (win.hasAlertBadge !== flag) {
      win.hasAlertBadge = flag;
      this.renderTaskbar();
    }
  }

  renderTaskbar() {
    if (!this.taskbarWindowsEl) return;
    this.taskbarWindowsEl.innerHTML = '';
    for (const win of this.windows.values()) {
      if (win.closed) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'taskbar-win-btn' +
        (win.minimized ? ' is-minimized' : '') +
        (win.hasAlertBadge ? ' has-badge' : '');
      btn.textContent = win.hasAlertBadge ? `[! ${win.title} ]` : `[ ${win.title} ]`;
      btn.addEventListener('click', () => {
        sound.uiClick();
        if (win.minimized) {
          this.open(win.id);
        } else {
          this.toggleMinimize(win.id);
        }
      });
      this.taskbarWindowsEl.appendChild(btn);
    }
  }

  _onMouseMove(e) {
    if (!this.dragState) return;
    // ステルス負荷プロセス感染中は意図的にカクつき（フレーム間引き）を発生させる
    if (this.lagEnabled) {
      const now = performance.now();
      if (now - this.lastLagApplyMs < 160) return;
      this.lastLagApplyMs = now;
    }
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
