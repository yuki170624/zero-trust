import { MINIGAME_TYPES } from '../shared/constants.js';
import { sound } from './audio.js';

/**
 * 8種類の基本ミニゲームUI描画＆入力処理
 * 演出ルールに従い、フラットで静かなPC端末風UIで実装する。
 */
export class MinigameRenderer {
  constructor(modalEl, handlers) {
    this.modalEl = modalEl;
    this.handlers = handlers; // { onSubmit(minigameId, answer), onStepAction(minigameId, payload), onCancel() }
    this.currentId = null;
    this.lastPortMineSig = '';
    this.rafId = null;
    this.syncPos = 0;
    this.syncDir = 1;
    this.memorizeTimer = null;
  }

  clear() {
    this.currentId = null;
    this.lastPortMineSig = '';
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.memorizeTimer) {
      clearTimeout(this.memorizeTimer);
      this.memorizeTimer = null;
    }
    this.modalEl.classList.add('hidden');
    this.modalEl.innerHTML = '';
  }

  render(mg, elapsedMs) {
    if (!mg) {
      this.clear();
      return;
    }

    this.modalEl.classList.remove('hidden');

    // 同じミニゲームセッションなら経過バーと差分だけ更新（クリックや入力フォーカスを邪魔しない）
    if (this.currentId === mg.id) {
      const bar = this.modalEl.querySelector('.mg-timer-fill');
      const timeText = this.modalEl.querySelector('.mg-timer-text');
      if (bar && timeText) {
        const rem = Math.max(0, mg.timeLimitMs - (elapsedMs - mg.startedAtMs));
        const pct = Math.max(0, Math.min(100, (rem / mg.timeLimitMs) * 100));
        bar.style.width = `${pct}%`;
        timeText.textContent = `${(rem / 1000).toFixed(1)}s`;
      }
      if (mg.type === MINIGAME_TYPES.PORT_MINE) {
        this._updatePortMineGrid(mg);
      }
      return;
    }

    this.currentId = mg.id;
    this.lastPortMineSig = '';
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.memorizeTimer) clearTimeout(this.memorizeTimer);

    const payload = mg.clientPayload || {};
    this.modalEl.innerHTML = `
      <div class="mg-dialog">
        <div class="os-win-header">
          <span>TASK_EXECUTION // ${mg.type}</span>
          <button type="button" class="os-win-btn" id="mg-cancel-btn">[ABORT]</button>
        </div>
        <div class="mg-body">
          <p class="jp-guide">${escapeHtml(payload.instructionJp || '')}</p>
          <div class="mg-timer-row">
            <div class="mg-timer-track"><div class="mg-timer-fill" style="width:100%"></div></div>
            <span class="mg-timer-text">${(mg.timeLimitMs / 1000).toFixed(1)}s</span>
          </div>
          <div id="mg-stage"></div>
        </div>
      </div>
    `;

    this.modalEl.querySelector('#mg-cancel-btn').addEventListener('click', () => {
      sound.uiClick();
      this.handlers.onCancel();
    });

    const stage = this.modalEl.querySelector('#mg-stage');
    this._mountStage(stage, mg);
  }

  _mountStage(stage, mg) {
    const p = mg.clientPayload || {};

    switch (mg.type) {
      case MINIGAME_TYPES.COMMAND_TYPING: {
        stage.innerHTML = `
          <div class="mg-code-box" id="mg-cmd-target">${escapeHtml(p.commandText)}</div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" spellcheck="false" placeholder="コマンドを入力..." />
            <button type="submit" class="os-btn primary">EXECUTE</button>
          </form>
        `;
        this._bindTextForm(stage, mg.id);
        break;
      }

      case MINIGAME_TYPES.STREAM_TYPING: {
        const linesHtml = (p.lines || []).map((l) => `<div class="mg-log-line">${escapeHtml(l)}</div>`).join('');
        stage.innerHTML = `
          <div class="mg-log-box">${linesHtml}</div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(p.targetPrefix)}..." />
            <button type="submit" class="os-btn primary">SUBMIT</button>
          </form>
        `;
        this._bindTextForm(stage, mg.id);
        break;
      }

      case MINIGAME_TYPES.MEMORIZE_TYPE: {
        stage.innerHTML = `
          <div class="mg-code-box mg-secret-box" id="mg-secret">${escapeHtml(p.secretKey)}</div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" spellcheck="false" placeholder="記憶したキーを入力..." disabled />
            <button type="submit" class="os-btn primary" id="mg-submit-btn" disabled>VERIFY</button>
          </form>
        `;
        const secretBox = stage.querySelector('#mg-secret');
        const input = stage.querySelector('#mg-input');
        const submitBtn = stage.querySelector('#mg-submit-btn');

        this.memorizeTimer = setTimeout(() => {
          if (this.currentId !== mg.id) return;
          secretBox.textContent = '****-**** [MASKED]';
          input.disabled = false;
          submitBtn.disabled = false;
          input.focus();
        }, p.revealDurationMs || 3500);

        this._bindTextForm(stage, mg.id, false);
        break;
      }

      case MINIGAME_TYPES.QUERY_CRAFTING: {
        stage.innerHTML = `
          <div class="mg-hint-box">構文例: <code>${escapeHtml(p.syntaxExample)}</code></div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" spellcheck="false" placeholder="dept=... AND year=..." />
            <button type="submit" class="os-btn primary">RUN QUERY</button>
          </form>
        `;
        this._bindTextForm(stage, mg.id);
        break;
      }

      case MINIGAME_TYPES.CIPHER_DECODE: {
        stage.innerHTML = `
          <div class="mg-code-box">ENCRYPTED: <strong>${escapeHtml(p.encodedText)}</strong> (SHIFT: ${escapeHtml(p.shiftHint)})</div>
          <div class="mg-hint-box">参照: A B C D E F G H I J K L M N O P Q R S T U V W X Y Z</div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" spellcheck="false" placeholder="復号した英単語を入力..." />
            <button type="submit" class="os-btn primary">DECODE</button>
          </form>
        `;
        this._bindTextForm(stage, mg.id);
        break;
      }

      case MINIGAME_TYPES.LOG_SPOTTING: {
        const btns = (p.lines || [])
          .map(
            (line, idx) =>
              `<button type="button" class="mg-log-choice" data-idx="${idx}">${escapeHtml(line)}</button>`
          )
          .join('');
        stage.innerHTML = `<div class="mg-log-choices">${btns}</div>`;
        stage.querySelectorAll('.mg-log-choice').forEach((btn) => {
          btn.addEventListener('click', () => {
            sound.uiClick();
            this.handlers.onSubmit(mg.id, Number(btn.dataset.idx));
          });
        });
        break;
      }

      case MINIGAME_TYPES.PORT_MINE: {
        stage.innerHTML = `
          <div class="mg-port-status" id="mg-port-status"></div>
          <div class="mg-port-grid" id="mg-port-grid"></div>
        `;
        this._updatePortMineGrid(mg);
        break;
      }

      case MINIGAME_TYPES.SYNC_TIMING:
      default: {
        stage.innerHTML = `
          <div class="mg-sync-track">
            <div class="mg-sync-zone" style="left:${p.zoneMin}%; width:${p.zoneMax - p.zoneMin}%"></div>
            <div class="mg-sync-cursor" id="mg-sync-cursor" style="left:0%"></div>
          </div>
          <div class="mg-form-row" style="justify-content:center; margin-top:12px;">
            <button type="button" class="os-btn primary" id="mg-sync-stop">STOP / LOCK</button>
          </div>
        `;
        this.syncPos = 0;
        this.syncDir = 1;
        const cursor = stage.querySelector('#mg-sync-cursor');
        let lastTime = performance.now();

        const loop = (now) => {
          if (this.currentId !== mg.id) return;
          const dt = (now - lastTime) / 1000;
          lastTime = now;
          this.syncPos += this.syncDir * 85 * dt;
          if (this.syncPos >= 100) {
            this.syncPos = 100;
            this.syncDir = -1;
          } else if (this.syncPos <= 0) {
            this.syncPos = 0;
            this.syncDir = 1;
          }
          if (cursor) cursor.style.left = `${this.syncPos}%`;
          this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);

        stage.querySelector('#mg-sync-stop').addEventListener('click', () => {
          sound.uiClick();
          this.handlers.onSubmit(mg.id, Math.round(this.syncPos));
        });
        break;
      }
    }
  }

  _updatePortMineGrid(mg) {
    const p = mg.clientPayload || {};
    const sig = JSON.stringify(p.revealedCells || []) + '|' + Boolean(p.hitMine);
    if (sig === this.lastPortMineSig) return;
    this.lastPortMineSig = sig;

    const gridEl = this.modalEl.querySelector('#mg-port-grid');
    const statusEl = this.modalEl.querySelector('#mg-port-status');
    if (!gridEl || !statusEl) return;

    const revealedMap = new Map((p.revealedCells || []).map((c) => [c.index, c.adjacentMines]));
    statusEl.textContent = `OPENED SAFE PORTS: ${revealedMap.size} / ${p.targetSafeCount}`;

    gridEl.innerHTML = '';
    const total = (p.gridSize || 4) * (p.gridSize || 4);
    for (let i = 0; i < total; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mg-port-cell';
      const portNum = 8000 + i * 17;
      if (revealedMap.has(i)) {
        btn.classList.add('is-open');
        btn.disabled = true;
        btn.textContent = `:${portNum} [${revealedMap.get(i)}]`;
      } else {
        btn.textContent = `:${portNum}`;
        btn.addEventListener('click', () => {
          sound.uiClick();
          this.handlers.onStepAction(mg.id, { cellIndex: i });
        });
      }
      gridEl.appendChild(btn);
    }
  }

  _bindTextForm(stage, minigameId, autoFocus = true) {
    const form = stage.querySelector('#mg-form');
    const input = stage.querySelector('#mg-input');
    if (autoFocus && input) {
      setTimeout(() => input.focus(), 20);
    }
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key.length === 1) sound.keyClick();
      });
    }
    if (form && input) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        sound.uiClick();
        this.handlers.onSubmit(minigameId, input.value);
      });
    }
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
