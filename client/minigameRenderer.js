import { MINIGAME_TYPES } from '../shared/constants.js';
import { sound } from './audio.js';

/**
 * 12種類の直感＆コマンドミニゲームUI
 * - 独立した requestAnimationFrame タイマーで秒数・バーが確実に滑らかに減少する
 * - HACKING_DEVICE は3マス囲い枠＋矢印キー移動＋Enter決定＋1秒ごとの全記号右シフト（右下→左上ラップ）
 */
export class MinigameRenderer {
  constructor(modalEl, handlers) {
    this.modalEl = modalEl;
    this.handlers = handlers; // { onSubmit(minigameId, answer), onStepAction(minigameId, payload), onCancel() }
    this.currentId = null;
    this.currentMg = null;
    this.lastStepSig = '';
    this.timerRafId = null;
    this.syncRafId = null;
    this.revealTimer = null;
    this.shiftTimer = null;
    this.keydownArmTimer = null;
    this.boundKeydown = null;
    this.localStartTime = 0;
    this.timedOutFired = false;

    this.syncPos = 0;
    this.syncDir = 1;
    this.hdState = null;
  }

  clear() {
    this.currentId = null;
    this.currentMg = null;
    this.lastStepSig = '';
    this.hdState = null;
    this.timedOutFired = false;

    if (this.timerRafId) {
      cancelAnimationFrame(this.timerRafId);
      this.timerRafId = null;
    }
    if (this.syncRafId) {
      cancelAnimationFrame(this.syncRafId);
      this.syncRafId = null;
    }
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    if (this.shiftTimer) {
      clearInterval(this.shiftTimer);
      this.shiftTimer = null;
    }
    if (this.keydownArmTimer) {
      clearTimeout(this.keydownArmTimer);
      this.keydownArmTimer = null;
    }
    if (this.boundKeydown) {
      window.removeEventListener('keydown', this.boundKeydown, true);
      this.boundKeydown = null;
    }

    this.modalEl.classList.add('hidden');
    this.modalEl.innerHTML = '';
  }

  render(mg, elapsedMs) {
    if (!mg) {
      if (this.currentId !== null) this.clear();
      return;
    }

    this.modalEl.classList.remove('hidden');

    if (this.currentId === mg.id) {
      this.currentMg = mg;
      this._updateIncrementalState(mg);
      return;
    }

    this.clear();
    this.modalEl.classList.remove('hidden');
    this.currentId = mg.id;
    this.currentMg = mg;
    this.localStartTime = performance.now();
    this.timedOutFired = false;

    // 入力欄にフォーカスが残っていると Enter や矢印キーが誤爆するため外す
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    const payload = mg.clientPayload || {};
    this.modalEl.innerHTML = `
      <div class="mg-dialog">
        <div class="os-win-header">
          <span>SECURITY_GIMMICK // ${mg.type}</span>
          <button type="button" class="mg-abort-btn" id="mg-cancel-btn">[ABORT]</button>
        </div>
        <div class="mg-body">
          <p class="jp-guide">${escapeHtml(payload.instructionJp || '')}</p>
          <div class="mg-timer-row">
            <div class="mg-timer-track"><div class="mg-timer-fill" style="width:100%"></div></div>
            <span class="mg-timer-text">${mg.timeLimitMs > 0 ? (mg.timeLimitMs / 1000).toFixed(1) + 's' : '∞ (時間制限なし)'}</span>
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
    this._startTimerLoop(mg);
  }

  _startTimerLoop(mg) {
    const myId = mg.id;
    const limitMs = mg.timeLimitMs;
    this.localStartTime = null;

    // HACKING_DEVICE: 厳密に1秒（1000ms）ごとに1マスだけ右へシフト
    if (this.hdState) {
      const intervalMs = this.hdState.shiftIntervalMs || 1000;
      this.shiftTimer = setInterval(() => {
        if (this.currentId !== myId || !this.hdState) return;
        this.hdState.shiftCount += 1;
        this._renderHackingDeviceCells();
      }, intervalMs);
    }

    // 時間制限なし（limitMs <= 0）の場合はカウントダウン・自動タイムアウトを行わない
    if (!limitMs || limitMs <= 0) return;

    const tick = (now) => {
      if (this.currentId !== myId) return;
      if (this.localStartTime === null) this.localStartTime = now;
      const elapsed = Math.max(0, now - this.localStartTime);
      const rem = Math.max(0, limitMs - elapsed);
      const pct = Math.max(0, Math.min(100, (rem / limitMs) * 100));

      const bar = this.modalEl.querySelector('.mg-timer-fill');
      const timeText = this.modalEl.querySelector('.mg-timer-text');
      if (bar) bar.style.width = `${pct}%`;
      if (timeText) timeText.textContent = `${(rem / 1000).toFixed(1)}s`;

      if (rem <= 0 && !this.timedOutFired) {
        this.timedOutFired = true;
        this.handlers.onSubmit(myId, '__TIMEOUT__');
        return;
      }

      this.timerRafId = requestAnimationFrame(tick);
    };

    this.timerRafId = requestAnimationFrame(tick);
  }

  _renderHackingDeviceCells() {
    const hd = this.hdState;
    if (!hd) return;
    const { cells, total, cursorIdx, shiftCount, cellEls } = hd;
    const shiftMod = ((shiftCount % total) + total) % total;

    const f0 = cursorIdx % total;
    const f1 = (cursorIdx + 1) % total;
    const f2 = (cursorIdx + 2) % total;

    for (let pos = 0; pos < total; pos++) {
      const el = cellEls[pos];
      if (!el) continue;
      // 右へ shiftMod マスずらした表示（右下は左上へ回る）
      el.textContent = cells[(pos - shiftMod + total) % total];

      const is0 = pos === f0;
      const is1 = pos === f1;
      const is2 = pos === f2;
      el.classList.toggle('is-frame-cell', is0 || is1 || is2);
      el.classList.toggle('is-frame-start', is0);
      el.classList.toggle('is-frame-mid', is1);
      el.classList.toggle('is-frame-end', is2);
    }
  }

  _updateIncrementalState(mg) {
    const p = mg.clientPayload || {};
    if (mg.type === MINIGAME_TYPES.LIGHTS_OUT) {
      const sig = JSON.stringify(p.grid || []);
      if (sig === this.lastStepSig) return;
      this.lastStepSig = sig;
      const movesEl = this.modalEl.querySelector('#mg-lo-moves');
      if (movesEl) movesEl.textContent = `手数: ${p.moves || 0} 回`;
      this.modalEl.querySelectorAll('.mg-lo-cell').forEach((btn, idx) => {
        const isOn = Boolean(p.grid[idx]);
        btn.classList.toggle('is-on', isOn);
        btn.textContent = isOn ? 'ON' : 'OFF';
      });
    } else if (mg.type === MINIGAME_TYPES.GRID_MEMORY) {
      const sig = JSON.stringify(p.selected || []);
      if (sig === this.lastStepSig) return;
      this.lastStepSig = sig;
      const selSet = new Set(p.selected || []);
      this.modalEl.querySelectorAll('.mg-gm-cell').forEach((btn, idx) => {
        if (selSet.has(idx)) {
          btn.classList.add('is-hit');
          btn.disabled = true;
          btn.textContent = 'OK';
        }
      });
    } else if (mg.type === MINIGAME_TYPES.NUMBER_SEQUENCE) {
      const sig = `${p.nextNum}:${JSON.stringify(p.solvedCells || [])}`;
      if (sig === this.lastStepSig) return;
      this.lastStepSig = sig;
      const statusEl = this.modalEl.querySelector('#mg-ns-status');
      if (statusEl) statusEl.textContent = `次に押す番号: ${p.nextNum}`;
      const solved = new Set(p.solvedCells || []);
      this.modalEl.querySelectorAll('.mg-ns-cell').forEach((btn, idx) => {
        if (solved.has(idx)) {
          btn.classList.add('is-hit');
          btn.disabled = true;
          const item = (p.items || []).find((it) => it.cellIdx === idx);
          btn.textContent = item ? String(item.num) : 'OK';
        }
      });
    } else if (mg.type === MINIGAME_TYPES.WIRE_BYPASS) {
      const sig = JSON.stringify(p.connectedIds || []);
      if (sig === this.lastStepSig) return;
      this.lastStepSig = sig;
      const done = new Set(p.connectedIds || []);
      this.modalEl.querySelectorAll('[data-wire-side]').forEach((btn) => {
        if (done.has(btn.dataset.wireId)) {
          btn.classList.add('is-connected');
          btn.disabled = true;
        }
      });
    }
  }

  _mountStage(stage, mg) {
    const p = mg.clientPayload || {};

    switch (mg.type) {
      // 1. Hacking Device（3マス枠＋矢印キー移動＋Enter決定＋1秒ごと右シフト）
      case MINIGAME_TYPES.HACKING_DEVICE: {
        const cols = p.cols || 8;
        const rows = p.rows || 5;
        const total = (p.cells || []).length || cols * rows;
        const targetHtml = (p.targetSequence || [])
          .map((tok) => `<span class="mg-hd-target-tok">${escapeHtml(tok)}</span>`)
          .join('');
        const cellsHtml = (p.cells || [])
          .map((tok, idx) => `<div class="mg-hd-cell" data-idx="${idx}">${escapeHtml(tok)}</div>`)
          .join('');

        stage.innerHTML = `
          <div class="mg-hd-banner">TARGET SEQUENCE: ${targetHtml}</div>
          <div class="mg-hd-grid" style="grid-template-columns: repeat(${cols}, 1fr);">${cellsHtml}</div>
          <div class="mg-hint-box" style="margin-top:8px; text-align:center;">
            操作: <strong>↑ ↓ ← →</strong> キーで黄色い3マス枠を移動 ／ <strong>Enter</strong> で決定（1秒ごとに右へ1マスずつ移動）
          </div>
        `;

        const cellEls = [...stage.querySelectorAll('.mg-hd-cell')];
        this.hdState = {
          cols,
          rows,
          total,
          cells: [...(p.cells || [])],
          cursorIdx: 0,
          shiftCount: 0,
          shiftIntervalMs: p.shiftIntervalMs || 1000,
          cellEls,
        };
        this._renderHackingDeviceCells();

        // クリックで枠の先頭を合わせることも可能（Enterで決定）
        cellEls.forEach((el, idx) => {
          el.addEventListener('click', () => {
            if (!this.hdState) return;
            sound.keyClick();
            this.hdState.cursorIdx = idx;
            this._renderHackingDeviceCells();
          });
        });

        // CLIのEnter押下直後の誤爆を防ぐため80ms後にキー操作を有効化
        const myId = mg.id;
        this.keydownArmTimer = setTimeout(() => {
          if (this.currentId !== myId || !this.hdState) return;
          this.boundKeydown = (e) => {
            if (this.currentId !== myId || !this.hdState) return;
            const hd = this.hdState;
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              hd.cursorIdx = (hd.cursorIdx + 1) % hd.total;
              sound.keyClick();
              this._renderHackingDeviceCells();
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              hd.cursorIdx = (hd.cursorIdx - 1 + hd.total) % hd.total;
              sound.keyClick();
              this._renderHackingDeviceCells();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              hd.cursorIdx = (hd.cursorIdx + hd.cols) % hd.total;
              sound.keyClick();
              this._renderHackingDeviceCells();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              hd.cursorIdx = (hd.cursorIdx - hd.cols + hd.total) % hd.total;
              sound.keyClick();
              this._renderHackingDeviceCells();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              sound.uiClick();
              this.handlers.onSubmit(myId, {
                cursorIdx: hd.cursorIdx,
                shiftCount: hd.shiftCount,
              });
            }
          };
          window.addEventListener('keydown', this.boundKeydown, true);
        }, 80);
        break;
      }

      // 2. Laptop Hack (番号記憶＋図形・色クイズ 日英併記)
      case MINIGAME_TYPES.LAPTOP_HACK: {
        const cards = p.cards || [];
        const phase1Html = cards
          .map(
            (c) => `
            <div class="mg-lh-card">
              <div class="mg-lh-num">${c.number}</div>
              <div class="mg-hint-box">位置 #${c.number}</div>
            </div>
          `
          )
          .join('');

        stage.innerHTML = `<div class="mg-lh-row" id="mg-lh-cards">${phase1Html}</div><div id="mg-lh-quiz" class="hidden"></div>`;

        this.revealTimer = setTimeout(() => {
          if (this.currentId !== mg.id) return;
          const cardsEl = stage.querySelector('#mg-lh-cards');
          const quizEl = stage.querySelector('#mg-lh-quiz');
          if (!cardsEl || !quizEl) return;

          cardsEl.innerHTML = cards
            .map(
              (c) => `
              <div class="mg-lh-card" style="background:${c.bgColor.css}22; border-color:${c.bgColor.css};">
                <div class="mg-lh-shape" style="color:${c.shapeColor.css};">${renderShapeGlyph(c.shape.key)}</div>
                <div style="font-size:12px; color:${c.shapeColor.css}; font-weight:bold;">
                  ${escapeHtml(c.shape.jp)} / ${escapeHtml(c.shape.en)}
                </div>
                <div style="font-size:11px; color:#1a1a1a;">
                  図形色: ${escapeHtml(c.shapeColor.jp)} (${escapeHtml(c.shapeColor.en)})<br>
                  背景色: ${escapeHtml(c.bgColor.jp)} (${escapeHtml(c.bgColor.en)})
                </div>
              </div>
            `
            )
            .join('');

          const buildSelect = (id, q) => {
            const opts = (q.options || [])
              .map((o) => `<option value="${escapeHtml(o.key)}">${escapeHtml(o.text)}</option>`)
              .join('');
            return `
              <div class="mg-lh-qblock">
                <label for="${id}"><strong>${escapeHtml(q.labelJp)}</strong></label>
                <select id="${id}" class="os-select" style="width:100%; margin-top:4px;">${opts}</select>
              </div>
            `;
          };

          quizEl.classList.remove('hidden');
          quizEl.innerHTML = `
            <div class="mg-lh-quiz-grid">
              ${buildSelect('mg-lh-a1', p.q1)}
              ${buildSelect('mg-lh-a2', p.q2)}
            </div>
            <button type="button" id="mg-lh-submit" class="os-btn primary" style="width:100%; margin-top:10px;">VERIFY ANSWERS</button>
          `;

          quizEl.querySelector('#mg-lh-submit').addEventListener('click', () => {
            sound.uiClick();
            const a1 = quizEl.querySelector('#mg-lh-a1').value;
            const a2 = quizEl.querySelector('#mg-lh-a2').value;
            this.handlers.onSubmit(mg.id, { a1, a2 });
          });
        }, p.revealMs || 3200);
        break;
      }

      // 3. 4x4 Lights Out
      case MINIGAME_TYPES.LIGHTS_OUT: {
        const size = p.size || 4;
        const grid = p.grid || [];
        const cells = grid
          .map(
            (on, idx) =>
              `<button type="button" class="mg-lo-cell ${on ? 'is-on' : ''}" data-idx="${idx}">${on ? 'ON' : 'OFF'}</button>`
          )
          .join('');
        stage.innerHTML = `
          <div id="mg-lo-moves" class="mg-hint-box">手数: ${p.moves || 0} 回（すべて OFF にすると解除）</div>
          <div class="mg-lo-grid" style="grid-template-columns: repeat(${size}, 1fr);">${cells}</div>
        `;
        stage.querySelectorAll('.mg-lo-cell').forEach((btn) => {
          btn.addEventListener('click', () => {
            sound.uiClick();
            this.handlers.onStepAction(mg.id, { cellIndex: Number(btn.dataset.idx) });
          });
        });
        break;
      }

      // 4. Grid Memory (5x5 Thermite風)
      case MINIGAME_TYPES.GRID_MEMORY: {
        const size = p.size || 5;
        const targetSet = new Set(p.targets || []);
        let cellsHtml = '';
        for (let i = 0; i < size * size; i++) {
          const lit = targetSet.has(i);
          cellsHtml += `<button type="button" class="mg-gm-cell ${lit ? 'is-preview' : ''}" data-idx="${i}" disabled>${lit ? '■' : ''}</button>`;
        }
        stage.innerHTML = `
          <div id="mg-gm-status" class="mg-hint-box">光っている場所を記憶中...</div>
          <div class="mg-gm-grid" style="grid-template-columns: repeat(${size}, 1fr);">${cellsHtml}</div>
        `;
        this.revealTimer = setTimeout(() => {
          if (this.currentId !== mg.id) return;
          const st = stage.querySelector('#mg-gm-status');
          if (st) st.textContent = '記憶した5つのマスをクリックしてください！';
          stage.querySelectorAll('.mg-gm-cell').forEach((btn) => {
            btn.classList.remove('is-preview');
            btn.textContent = '';
            btn.disabled = false;
            btn.addEventListener('click', () => {
              sound.uiClick();
              this.handlers.onStepAction(mg.id, { cellIndex: Number(btn.dataset.idx) });
            });
          });
        }, p.revealMs || 3000);
        break;
      }

      // 5. Number Sequence (1〜5 順押し)
      case MINIGAME_TYPES.NUMBER_SEQUENCE: {
        const itemMap = new Map((p.items || []).map((it) => [it.cellIdx, it.num]));
        let cellsHtml = '';
        for (let i = 0; i < 12; i++) {
          const num = itemMap.get(i);
          cellsHtml += `<button type="button" class="mg-ns-cell ${num ? 'has-num' : ''}" data-idx="${i}" disabled>${num ?? ''}</button>`;
        }
        stage.innerHTML = `
          <div id="mg-ns-status" class="mg-hint-box">1〜5の数字の場所を記憶中...</div>
          <div class="mg-ns-grid">${cellsHtml}</div>
        `;
        this.revealTimer = setTimeout(() => {
          if (this.currentId !== mg.id) return;
          const st = stage.querySelector('#mg-ns-status');
          if (st) st.textContent = '次に押す番号: 1';
          stage.querySelectorAll('.mg-ns-cell').forEach((btn) => {
            btn.classList.remove('has-num');
            btn.textContent = '?';
            btn.disabled = false;
            btn.addEventListener('click', () => {
              sound.uiClick();
              this.handlers.onStepAction(mg.id, { cellIndex: Number(btn.dataset.idx) });
            });
          });
        }, p.revealMs || 3000);
        break;
      }

      // 6. Pattern Match (3段照合)
      case MINIGAME_TYPES.PATTERN_MATCH: {
        const symbols = p.symbols || [];
        const targetRows = p.targetRows || [0, 0, 0];
        const current = [...(p.currentRows || [1, 1, 1])];

        const renderRows = () => {
          stage.innerHTML = `
            <div class="mg-pm-wrap">
              <div>
                <div class="mg-hint-box">TARGET (見本)</div>
                ${targetRows.map((idx) => `<div class="mg-pm-box">${escapeHtml(symbols[idx])}</div>`).join('')}
              </div>
              <div>
                <div class="mg-hint-box">YOUR INPUT (左右で合わせる)</div>
                ${current
                  .map(
                    (idx, r) => `
                  <div class="mg-pm-ctrl">
                    <button type="button" class="os-btn" data-dir="-1" data-row="${r}">&lt;</button>
                    <div class="mg-pm-box">${escapeHtml(symbols[idx])}</div>
                    <button type="button" class="os-btn" data-dir="1" data-row="${r}">&gt;</button>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>
            <button type="button" id="mg-pm-lock" class="os-btn primary" style="width:100%; margin-top:10px;">LOCK PATTERN</button>
          `;
          stage.querySelectorAll('[data-dir]').forEach((btn) => {
            btn.addEventListener('click', () => {
              sound.uiClick();
              const r = Number(btn.dataset.row);
              const d = Number(btn.dataset.dir);
              current[r] = (current[r] + d + symbols.length) % symbols.length;
              renderRows();
            });
          });
          stage.querySelector('#mg-pm-lock').addEventListener('click', () => {
            sound.uiClick();
            this.handlers.onSubmit(mg.id, current);
          });
        };
        renderRows();
        break;
      }

      // 7. Wire Bypass (色・記号の配線つなぎ)
      case MINIGAME_TYPES.WIRE_BYPASS: {
        let selectedLeftId = null;
        const leftHtml = (p.leftOrder || [])
          .map(
            (w) =>
              `<button type="button" class="mg-wire-btn" data-wire-side="L" data-wire-id="${w.id}" style="border-color:${w.css}; color:${w.css};">${escapeHtml(w.label)}</button>`
          )
          .join('');
        const rightHtml = (p.rightOrder || [])
          .map(
            (w) =>
              `<button type="button" class="mg-wire-btn" data-wire-side="R" data-wire-id="${w.id}" style="border-color:${w.css}; color:${w.css};">${escapeHtml(w.label)}</button>`
          )
          .join('');
        stage.innerHTML = `
          <div id="mg-wire-status" class="mg-hint-box">左側の端子を1つ選んでください</div>
          <div class="mg-wire-cols">
            <div class="mg-wire-col">${leftHtml}</div>
            <div class="mg-wire-col">${rightHtml}</div>
          </div>
        `;
        stage.querySelectorAll('[data-wire-side="L"]').forEach((btn) => {
          btn.addEventListener('click', () => {
            sound.uiClick();
            selectedLeftId = btn.dataset.wireId;
            stage.querySelectorAll('[data-wire-side="L"]').forEach((b) => b.classList.remove('is-selected'));
            btn.classList.add('is-selected');
            const st = stage.querySelector('#mg-wire-status');
            if (st) st.textContent = `選択中: [${selectedLeftId}] → 右側の同じ端子をクリック`;
          });
        });
        stage.querySelectorAll('[data-wire-side="R"]').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (!selectedLeftId) return;
            sound.uiClick();
            if (btn.dataset.wireId === selectedLeftId) {
              this.handlers.onStepAction(mg.id, { wireId: selectedLeftId });
              selectedLeftId = null;
              stage.querySelectorAll('[data-wire-side="L"]').forEach((b) => b.classList.remove('is-selected'));
            } else {
              this.handlers.onStepAction(mg.id, { wireId: 'WRONG_WIRE' });
            }
          });
        });
        break;
      }

      // 8. Keypad Hack (暗証番号メモリー)
      case MINIGAME_TYPES.KEYPAD_HACK: {
        stage.innerHTML = `
          <div class="mg-code-box" id="mg-pin-box">${escapeHtml(p.pin)}</div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" placeholder="暗証番号を入力..." disabled />
            <button type="submit" id="mg-pin-btn" class="os-btn primary" disabled>UNLOCK</button>
          </form>
        `;
        const box = stage.querySelector('#mg-pin-box');
        const input = stage.querySelector('#mg-input');
        const btn = stage.querySelector('#mg-pin-btn');
        this.revealTimer = setTimeout(() => {
          if (this.currentId !== mg.id) return;
          box.textContent = '***** [HIDDEN]';
          input.disabled = false;
          btn.disabled = false;
          input.focus();
        }, p.revealMs || 3000);
        this._bindTextForm(stage, mg.id, false);
        break;
      }

      // 9. Command Typing (ガイド付きコマンド入力)
      case MINIGAME_TYPES.COMMAND_TYPING: {
        stage.innerHTML = `
          <div class="mg-code-box">${escapeHtml(p.commandText)}</div>
          <form id="mg-form" class="mg-form-row">
            <input type="text" id="mg-input" class="os-input" autocomplete="off" spellcheck="false" placeholder="上のコマンドを入力..." />
            <button type="submit" class="os-btn primary">EXECUTE</button>
          </form>
        `;
        this._bindTextForm(stage, mg.id, true);
        break;
      }

      // 10. Log Anomaly (異常ログ行タップ)
      case MINIGAME_TYPES.LOG_ANOMALY: {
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

      // 11. Traffic Filter (異常通信の仕分け遮断)
      case MINIGAME_TYPES.TRAFFIC_FILTER: {
        const rows = (p.packets || [])
          .map(
            (pkt) => `
            <label class="mg-tf-row">
              <input type="checkbox" class="mg-tf-chk" value="${pkt.index}" />
              <span>${escapeHtml(pkt.label)}</span>
            </label>
          `
          )
          .join('');
        stage.innerHTML = `
          <div class="mg-tf-list">${rows}</div>
          <button type="button" id="mg-tf-submit" class="os-btn primary" style="width:100%; margin-top:10px;">BLOCK SELECTED</button>
        `;
        stage.querySelector('#mg-tf-submit').addEventListener('click', () => {
          sound.uiClick();
          const checked = [...stage.querySelectorAll('.mg-tf-chk:checked')].map((el) => Number(el.value));
          this.handlers.onSubmit(mg.id, checked);
        });
        break;
      }

      // 12. Sync Timing (タイミング止め)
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
          this.syncRafId = requestAnimationFrame(loop);
        };
        this.syncRafId = requestAnimationFrame(loop);

        stage.querySelector('#mg-sync-stop').addEventListener('click', () => {
          sound.uiClick();
          this.handlers.onSubmit(mg.id, Math.round(this.syncPos));
        });
        break;
      }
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

function renderShapeGlyph(key) {
  if (key === 'SQUARE') return '■';
  if (key === 'CIRCLE') return '●';
  if (key === 'TRIANGLE') return '▲';
  if (key === 'DIAMOND') return '◆';
  return '■';
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
