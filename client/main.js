import {
  APPS,
  BALANCE,
  COMMAND_TYPES,
  CYBER_ACTIONS,
  DIFFICULTIES,
  GAME_MODES,
  MATCH_FORMATS,
  MINIGAME_GRADES,
  MINIGAME_TYPES,
  ROLES,
  TEAMS,
  TICK_INTERVAL_MS,
} from '../shared/constants.js';
import { GameEngine } from '../shared/engine.js';
import { CpuController } from '../shared/cpu.js';
import { sound } from './audio.js';
import { DesktopWindowManager } from './windowManager.js';
import { MinigameRenderer } from './minigameRenderer.js';
import { SKINS, loadProfile, saveProfile } from './storage.js';
import { SERVER_URL } from './config.js';

const NL = String.fromCharCode(10);

const DESKTOP_APPS = [
  { winId: 'win-console', appId: APPS.ATTACK_CONSOLE, glyph: '💻', label: 'Attack Console' },
  { winId: 'win-malware', appId: APPS.MALWARE_LAB, glyph: '🦠', label: 'Cyber Weapons' },
  { winId: 'win-threat', appId: APPS.THREAT_ANALYZER, glyph: '🛡️', label: 'Security Center' },
  { winId: 'win-explorer', appId: 'EXPLORER', glyph: '📁', label: 'エクスプローラー' },
  { winId: 'win-edge', appId: 'EDGE', glyph: '🌐', label: 'Microsoft Edge' },
  { winId: 'win-notepad', appId: 'NOTEPAD', glyph: '📝', label: 'メモ帳' },
  { winId: 'win-calc', appId: 'CALC', glyph: '🧮', label: '電卓' },
  { winId: 'win-taskmgr', appId: APPS.TASK_MANAGER, glyph: '📊', label: 'タスク マネージャー' },
  { winId: 'win-assist', appId: APPS.TECH_ASSIST, glyph: '💬', label: 'トラブル相談' },
  { winId: 'win-mail', appId: APPS.TEAM_MAIL, glyph: '✉️', label: 'メール' },
  { winId: 'win-settings', appId: 'SETTINGS', glyph: '⚙️', label: '設定' },
];

class ZeroTrustApp {
  constructor() {
    this.profile = loadProfile();

    this.state = {
      screen: 'TITLE',
      nickname: this.profile.nickname || 'Operator',
      playMode: 'PRACTICE',
      format: MATCH_FORMATS.ONE_V_ONE,
      gameMode: GAME_MODES.DATA_EXFILTRATION,
      teamChoice: TEAMS.HACKER,
      difficulty: DIFFICULTIES.NORMAL,
      customSeed: '',
      selectedNodeId: 'web-01',
      stance: 'NORMAL',
      pendingAction: null,
      seenEventSeq: 0,
      seenNotifIds: new Set(),
      consoleLines: ['Windows 11 ZERO TRUST 環境を起動しました。左上の MISSION OBJECTIVES を見ながら、Attack Console の入力欄にコマンドを打って進めてください。'],
      calcExpr: '',
      ws: null,
      roomCode: '',
      onlinePlayerId: null,
      onlineView: null,
    };

    this.cache = {
      iconsMounted: false,
      mapSig: '',
      missionSig: '',
      procsSig: '',
      mailsSig: '',
      incidentsSig: '',
      logsSig: '',
    };

    this.engine = null;
    this.cpuList = [];
    this.loopTimer = null;
    this.clockTimer = null;
    this.winManager = null;
    this.mgRenderer = null;

    this._initDom();
    this._bindEvents();
    this._showScreen('TITLE');
  }

  _initDom() {
    this.screens = {
      TITLE: document.getElementById('screen-title'),
      MODE: document.getElementById('screen-mode'),
      ROOM: document.getElementById('screen-room'),
      BRIEFING: document.getElementById('screen-briefing'),
      GAME: document.getElementById('screen-game'),
      RESULT: document.getElementById('screen-result'),
      SKINS: document.getElementById('screen-skins'),
    };

    const desktopEl = document.getElementById('desktop-workspace');
    const taskbarWinsEl = document.getElementById('taskbar-windows');
    this.winManager = new DesktopWindowManager(desktopEl, taskbarWinsEl);
    desktopEl.querySelectorAll('.os-window').forEach((w) => this.winManager.registerWindow(w));

    this._initMissionHudDrag();
    this._initWindowsDesktopFeatures();

    const mgModalEl = document.getElementById('mg-modal');
    this.mgRenderer = new MinigameRenderer(mgModalEl, {
      onSubmit: (mgId, ans) => this._handleMinigameSubmit(mgId, ans),
      onStepAction: (mgId, payload) => this._handleMinigameStep(mgId, payload),
      onCancel: () => {
        this.state.pendingAction = null;
        this._sendCommand(COMMAND_TYPES.CANCEL_MINIGAME, {});
        this._renderGame();
      },
    });
  }

  _initWindowsDesktopFeatures() {
    const startMenu = document.getElementById('start-menu');
    const ctxMenu = document.getElementById('desktop-context-menu');
    const desktopEl = document.getElementById('desktop-workspace');

    // スタートメニュー開閉
    document.getElementById('btn-win11-start').addEventListener('click', (e) => {
      e.stopPropagation();
      sound.uiClick();
      startMenu.classList.toggle('hidden');
      ctxMenu.classList.add('hidden');
    });

    // デスクトップ右クリックメニュー
    desktopEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.os-window') || e.target.closest('.mission-hud-panel')) return;
      e.preventDefault();
      ctxMenu.style.left = `${Math.min(window.innerWidth - 220, e.clientX)}px`;
      ctxMenu.style.top = `${Math.min(window.innerHeight - 180, e.clientY)}px`;
      ctxMenu.classList.remove('hidden');
      startMenu.classList.add('hidden');
    });

    window.addEventListener('click', (e) => {
      if (!e.target.closest('#start-menu') && !e.target.closest('#btn-win11-start')) {
        startMenu.classList.add('hidden');
      }
      if (!e.target.closest('#desktop-context-menu')) {
        ctxMenu.classList.add('hidden');
      }
    });

    ctxMenu.querySelectorAll('[data-ctx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.ctx;
        ctxMenu.classList.add('hidden');
        if (act === 'notepad') this.winManager.open('win-notepad');
        else if (act === 'settings') this.winManager.open('win-settings');
        else if (act === 'taskmgr') this.winManager.open('win-taskmgr');
        else if (act === 'refresh') this._pushToast('デスクトップを最新の情報に更新しました。', false);
      });
    });

    // タスクバー検索でアプリを起動
    const searchInput = document.getElementById('taskbar-search');
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const q = searchInput.value.trim().toLowerCase();
      if (!q) return;
      const found = DESKTOP_APPS.find((a) => a.label.toLowerCase().includes(q));
      if (found) {
        this.winManager.open(found.winId);
        searchInput.value = '';
      } else {
        this._pushToast(`「${q}」に一致するアプリが見つかりませんでした。`, false);
      }
    });

    // スタートメニューから試合終了
    document.getElementById('btn-start-exit').addEventListener('click', () => {
      startMenu.classList.add('hidden');
      this._stopDesktopLoop();
      this._showScreen('MODE');
    });

    // 壁紙切替（設定アプリ）
    document.querySelectorAll('[data-wp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wp = btn.dataset.wp;
        desktopEl.classList.remove('wp-bloom', 'wp-sunset', 'wp-dark');
        desktopEl.classList.add(wp);
        document.body.classList.remove('wp-bloom', 'wp-sunset', 'wp-dark');
        document.body.classList.add(wp);
        this._pushToast('デスクトップ壁紙を変更しました。', false);
      });
    });

    // 電卓ロジック
    const calcDisp = document.getElementById('calc-display');
    document.getElementById('calc-grid').querySelectorAll('[data-calc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        const k = btn.dataset.calc;
        if (k === 'C') {
          this.state.calcExpr = '';
          calcDisp.textContent = '0';
        } else if (k === '=') {
          try {
            if (/^[0-9+\-*/.() ]+$/.test(this.state.calcExpr)) {
              const val = Function(`"use strict"; return (${this.state.calcExpr})`)();
              this.state.calcExpr = String(val);
              calcDisp.textContent = this.state.calcExpr;
            }
          } catch {
            this.state.calcExpr = '';
            calcDisp.textContent = 'Error';
          }
        } else {
          this.state.calcExpr += k;
          calcDisp.textContent = this.state.calcExpr;
        }
      });
    });

    // Edge ブラウザ
    document.getElementById('btn-edge-go').addEventListener('click', () => {
      const url = document.getElementById('edge-url-input').value.trim();
      const body = document.getElementById('edge-page-body');
      if (url.includes('corp.local')) {
        body.innerHTML = '<strong>CORP.LOCAL 社内ポータル</strong><p class="jp-guide">全サーバー稼働中。入口サーバー <code>web-01 (10.0.1.10)</code> から内部ネットワークへ接続されています。</p>';
      } else {
        body.innerHTML = '<strong>404 Not Found</strong><p class="jp-guide">指定された仮想ページは見つかりませんでした。</p>';
      }
    });

    // エクスプローラー
    document.querySelectorAll('[data-exp-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.expDir;
        const box = document.getElementById('explorer-file-list');
        if (dir === 'desktop') {
          box.innerHTML = '<div>📄 mission_memo.txt (2 KB)</div><div>💻 Attack Console.lnk</div><div>🛡️ Security Center.lnk</div>';
        } else if (dir === 'docs') {
          box.innerHTML = '<div>📄 cyber_commands_guide.txt — scan / exploit / pivot / query / exfil</div><div>📄 defense_manual.txt — audit / patch / isolate</div>';
        } else {
          const v = this._currentView();
          const f = v?.hackerFiles?.targetProgress;
          box.innerHTML = f
            ? `<div><strong>🔐 ${escapeHtml(f.name)}</strong> — 持ち出し進捗: ${f.exfiltratedChunks} / ${f.totalChunks}</div>`
            : '<div>まだ機密ファイルは取得されていません。Attack Console で「SQL Injection」または「query」を実行してください。</div>';
        }
      });
    });
  }

  _initMissionHudDrag() {
    const hud = document.getElementById('mission-hud');
    const header = document.getElementById('mission-hud-header');
    const toggleBtn = document.getElementById('btn-collapse-mission');
    const desktopEl = document.getElementById('desktop-workspace');

    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.uiClick();
      hud.classList.toggle('is-collapsed');
      toggleBtn.textContent = hud.classList.contains('is-collapsed') ? '+' : '—';
    });

    let drag = null;
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const rect = hud.getBoundingClientRect();
      const parentRect = desktopEl.getBoundingClientRect();
      drag = { ox: e.clientX - rect.left, oy: e.clientY - rect.top, pl: parentRect.left, pt: parentRect.top };
    });

    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const maxX = Math.max(0, desktopEl.clientWidth - hud.offsetWidth);
      const maxY = Math.max(0, desktopEl.clientHeight - hud.offsetHeight);
      hud.style.left = `${Math.min(maxX, Math.max(0, e.clientX - drag.pl - drag.ox))}px`;
      hud.style.top = `${Math.min(maxY, Math.max(0, e.clientY - drag.pt - drag.oy))}px`;
    });

    window.addEventListener('mouseup', () => {
      drag = null;
    });
  }

  _bindEvents() {
    document.getElementById('btn-to-mode').addEventListener('click', () => {
      sound.uiClick();
      const nick = document.getElementById('input-nickname').value.trim();
      if (nick) {
        this.state.nickname = nick;
        this.profile.nickname = nick;
        saveProfile(this.profile);
      }
      this._showScreen('MODE');
    });

    document.getElementById('btn-open-skins-title').addEventListener('click', () => {
      sound.uiClick();
      this._renderSkinsScreen();
      this._showScreen('SKINS');
    });

    document.getElementById('btn-back-title').addEventListener('click', () => {
      sound.uiClick();
      this._showScreen('TITLE');
    });

    document.getElementById('btn-to-room').addEventListener('click', () => {
      sound.uiClick();
      this.state.playMode = document.getElementById('select-play-mode').value;
      this.state.format = document.getElementById('select-format').value;
      this.state.gameMode = document.getElementById('select-game-mode').value;
      this.state.teamChoice = document.getElementById('select-team').value;
      this.state.difficulty = document.getElementById('select-difficulty').value;
      this.state.customSeed = document.getElementById('input-seed').value.trim();
      this._setupRoomScreen();
      this._showScreen('ROOM');
    });

    document.getElementById('btn-back-mode').addEventListener('click', () => {
      sound.uiClick();
      this._showScreen('MODE');
    });

    document.getElementById('btn-create-online-room').addEventListener('click', () => {
      sound.uiClick();
      this._connectWebSocket('CREATE_ROOM');
    });

    document.getElementById('btn-join-online-room').addEventListener('click', () => {
      sound.uiClick();
      this._connectWebSocket('JOIN_ROOM', document.getElementById('input-room-code').value.trim().toUpperCase());
    });

    document.getElementById('btn-enter-briefing').addEventListener('click', () => {
      sound.uiClick();
      if (this.state.playMode === 'PRACTICE' || !this.engine) {
        this._initPracticeMatch();
      }
      this._showScreen('BRIEFING');
      this._playBriefing();
    });

    document.getElementById('btn-launch-desktop').addEventListener('click', () => {
      sound.success();
      this._showScreen('GAME');
      this._startDesktopLoop();
    });


    document.getElementById('form-console-cmd').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('input-console-cmd');
      const raw = input.value.trim();
      input.value = '';
      if (!raw) return;
      sound.keyClick();
      this._handleConsoleCommand(raw);
    });

    document.querySelectorAll('[data-stance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this.state.stance = btn.dataset.stance;
        document.querySelectorAll('[data-stance]').forEach((b) => {
          b.classList.toggle('selected', b.dataset.stance === this.state.stance);
        });
      });
    });

    document.querySelectorAll('[data-launch-cyber]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this._triggerCyberAction(btn.dataset.launchCyber);
      });
    });

    document.querySelectorAll('[data-symptom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this._handleSymptomConsult(btn.dataset.symptom);
      });
    });

    document.getElementById('form-send-mail').addEventListener('submit', (e) => {
      e.preventDefault();
      const subj = document.getElementById('input-mail-subj').value.trim() || '作戦連絡';
      const body = document.getElementById('input-mail-body').value.trim();
      if (!body) return;
      document.getElementById('input-mail-body').value = '';
      sound.uiClick();
      this._sendCommand(COMMAND_TYPES.SEND_TEAM_MAIL, { subject: subj, body });
      this._renderGame();
    });

    document.getElementById('btn-spoof-mail').addEventListener('click', () => {
      sound.uiClick();
      const res = this._sendCommand(COMMAND_TYPES.SPOOF_TEAM_MAIL, {
        subject: '【緊急】担当変更の連絡',
        body: '今のターゲットは罠の可能性あり。別の端末へ切り替えて！',
      });
      this._pushToast(res?.ok ? '相手チームへなりすましメールを送信しました。' : `送信不可: ${res?.error}`, !res?.ok);
      this._renderGame();
    });

    document.getElementById('btn-run-verify-scan').addEventListener('click', () => {
      sound.uiClick();
      const startRes = this._sendCommand(COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN, {});
      if (!startRes?.ok) {
        this._pushToast(`検証開始不可: ${startRes?.error || 'クールダウン中'}`, true);
        return;
      }
      this.state.pendingAction = { isVerificationScan: true };
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: MINIGAME_TYPES.LIGHTS_OUT });
      this._renderGame();
    });

    document.querySelectorAll('.btn-mute-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const muted = sound.toggleMute();
        document.querySelectorAll('.btn-mute-toggle').forEach((b) => {
          b.textContent = b.textContent.includes('SOUND') ? (muted ? 'SOUND: OFF' : 'SOUND: ON') : (muted ? '🔇' : '🔊');
        });
      });
    });

    document.getElementById('btn-result-skins').addEventListener('click', () => {
      this._stopDesktopLoop();
      this._renderSkinsScreen();
      this._showScreen('SKINS');
    });

    document.getElementById('btn-result-mode').addEventListener('click', () => {
      this._stopDesktopLoop();
      this._showScreen('MODE');
    });

    document.getElementById('btn-close-skins').addEventListener('click', () => {
      this._showScreen('TITLE');
    });

    document.getElementById('btn-roll-gacha').addEventListener('click', () => {
      this._rollSkinGacha();
    });
  }

  _triggerCyberAction(actionId) {
    const res = this._sendCommand(COMMAND_TYPES.LAUNCH_CYBER_ACTION, {
      actionId,
      nodeId: this.state.selectedNodeId,
    });
    if (!res?.ok) {
      this._pushToast(`実行不可: ${res?.error || 'クールダウンまたはCPU余力不足'}`, true);
    } else {
      const spec = CYBER_ACTIONS[actionId];
      this.state.consoleLines.push(`[OK] ${spec?.titleJp || actionId} を実行しました！`);
      this._pushToast(`⚡ ${spec?.titleJp || actionId} を実行しました！`, false);
    }
    this.cache.mapSig = '';
    this.cache.missionSig = '';
    this._renderGame();
  }

  _showScreen(name) {
    this.state.screen = name;
    for (const [k, el] of Object.entries(this.screens)) {
      el.classList.toggle('hidden', k !== name);
    }
  }

  _setupRoomScreen() {
    document.getElementById('online-room-controls').classList.toggle('hidden', this.state.playMode !== 'ONLINE');
    document.getElementById('room-summary-text').textContent =
      `モード: ${this.state.playMode} | 形式: ${this.state.format} | 陣営: ${this.state.teamChoice} | CPU難易度: ${this.state.difficulty}`;
  }

  _connectWebSocket(actionType, roomCode = '') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = SERVER_URL || `${proto}//${window.location.host}`;
    try {
      const ws = new WebSocket(url);
      this.state.ws = ws;
      ws.addEventListener('open', () => {
        if (actionType === 'CREATE_ROOM') {
          ws.send(JSON.stringify({ type: 'CREATE_ROOM', name: this.state.nickname, format: this.state.format, mode: this.state.gameMode }));
        } else {
          ws.send(JSON.stringify({ type: 'JOIN_ROOM', name: this.state.nickname, code: roomCode }));
        }
      });
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === 'JOINED_ROOM') {
          this.state.roomCode = msg.code;
          this.state.onlinePlayerId = msg.playerId;
          document.getElementById('online-room-status').textContent = `ルーム接続完了: [${msg.code}]`;
          ws.send(JSON.stringify({ type: 'TOGGLE_READY' }));
        } else if (msg.type === 'VIEW_UPDATE') {
          this.state.onlineView = msg.view;
          if (this.state.screen === 'GAME') this._renderGame();
        }
      });
      ws.addEventListener('error', () => {
        document.getElementById('online-room-status').textContent = 'サーバー未起動のためPracticeモードで開始できます。';
      });
    } catch {
      document.getElementById('online-room-status').textContent = 'WebSocket未接続。次へ進むとPracticeで起動します。';
    }
  }

  _initPracticeMatch() {
    const seed = this.state.customSeed || `zt-${Date.now().toString(36)}`;
    this.state.selectedNodeId = 'web-01';
    this.state.stance = 'NORMAL';
    this.state.pendingAction = null;
    this.state.seenEventSeq = 0;
    this.state.seenNotifIds.clear();
    this.state.onlineView = null;
    this.cache.mapSig = '';
    this.cache.missionSig = '';
    this.cache.procsSig = '';
    this.cache.mailsSig = '';
    this.cache.incidentsSig = '';

    const isHacker = this.state.teamChoice === TEAMS.HACKER;
    const myId = isHacker ? 'p-hacker' : 'p-defender';
    const cpuId = isHacker ? 'p-defender' : 'p-hacker';

    const players = [
      { id: myId, name: this.state.nickname, role: isHacker ? ROLES.OPERATOR : ROLES.RESPONDER, isCpu: false },
      { id: cpuId, name: `CPU_${this.state.difficulty}`, role: isHacker ? ROLES.RESPONDER : ROLES.OPERATOR, isCpu: true },
    ];

    if (this.state.format === MATCH_FORMATS.TWO_V_TWO) {
      players.push(
        { id: 'p-ally-sup', name: 'Ally_Sup', role: isHacker ? ROLES.ANALYST : ROLES.MONITOR, isCpu: true },
        { id: 'p-enemy-sup', name: 'Enemy_Sup', role: isHacker ? ROLES.MONITOR : ROLES.ANALYST, isCpu: true }
      );
    }

    this.engine = new GameEngine({ seed, format: this.state.format, mode: this.state.gameMode, players });
    this.cpuList = players
      .filter((p) => p.isCpu)
      .map((p) => new CpuController({ playerId: p.id, role: p.role, difficulty: this.state.difficulty, seed }));
  }

  _myPlayerId() {
    if (this.state.onlineView && this.state.onlinePlayerId) return this.state.onlinePlayerId;
    return this.state.teamChoice === TEAMS.HACKER ? 'p-hacker' : 'p-defender';
  }

  _currentView() {
    if (this.state.onlineView) return this.state.onlineView;
    return this.engine ? this.engine.getViewFor(this._myPlayerId()) : null;
  }

  _sendCommand(type, payload = {}) {
    if (this.state.ws && this.state.ws.readyState === 1 && this.state.onlinePlayerId) {
      this.state.ws.send(JSON.stringify({ type: 'COMMAND', commandType: type, payload }));
      return { ok: true };
    }
    if (!this.engine) return { ok: false, error: 'NO_ENGINE' };
    return this.engine.dispatch({ playerId: this._myPlayerId(), type, payload });
  }

  _playBriefing() {
    const term = document.getElementById('briefing-term-text');
    const dir = document.getElementById('briefing-directive');
    const btn = document.getElementById('btn-launch-desktop');
    const view = this._currentView();
    dir.classList.add('hidden');
    btn.disabled = true;

    const text = [
      '> BOOTING WINDOWS 11 VIRTUAL DESKTOP...',
      `> USER: ${this.state.nickname} | ROLE: ${this.state.teamChoice}`,
      '> LOADING MISSION OBJECTIVES... [OK]',
    ].join(NL);

    term.textContent = '';
    let i = 0;
    const timer = setInterval(() => {
      if (this.state.screen !== 'BRIEFING') {
        clearInterval(timer);
        return;
      }
      i += 4;
      term.textContent = text.slice(0, i);
      if (i >= text.length) {
        clearInterval(timer);
        document.getElementById('brief-mission-text').textContent = view?.mission?.briefingJp || '';
        document.getElementById('brief-restriction-text').textContent = view?.mission?.restrictionJp || 'ルール遵守';
        document.getElementById('brief-bonus-text').textContent = view?.mission?.bonusJp || '高評価を狙え';
        dir.classList.remove('hidden');
        btn.disabled = false;
      }
    }, 15);
  }

  _startDesktopLoop() {
    this._stopDesktopLoop();
    this._mountDesktopIconsAndApps();
    document.getElementById('start-user-label').textContent = `👤 ${this.state.nickname}`;
    this.winManager.open(this.state.teamChoice === TEAMS.HACKER ? 'win-console' : 'win-threat');
    this._renderGame();

    this.loopTimer = setInterval(() => {
      try {
        if (this.engine && this.engine.status === 'RUNNING') {
          this.engine.step(TICK_INTERVAL_MS);
          for (const cpu of this.cpuList) cpu.update(this.engine);
          this._processEngineEvents();
        }
        this._renderGame();
        const v = this._currentView();
        if (v && v.status === 'FINISHED') this._finishMatch(v);
      } catch (err) {
        console.error('ZERO TRUST loop error:', err);
      }
    }, TICK_INTERVAL_MS);

    const updateClock = () => {
      const now = new Date();
      const clock = document.getElementById('taskbar-clock');
      const dateEl = document.getElementById('taskbar-date');
      if (clock) clock.textContent = now.toTimeString().slice(0, 5);
      if (dateEl) dateEl.textContent = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}`;
    };
    updateClock();
    this.clockTimer = setInterval(updateClock, 5000);
  }

  _stopDesktopLoop() {
    if (this.loopTimer) clearInterval(this.loopTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.loopTimer = null;
    this.clockTimer = null;
    this.mgRenderer.clear();
  }

  _mountDesktopIconsAndApps() {
    if (this.cache.iconsMounted) return;
    this.cache.iconsMounted = true;

    const iconsEl = document.getElementById('desktop-icons');
    const startGrid = document.getElementById('start-pinned-grid');

    iconsEl.innerHTML = DESKTOP_APPS.map(
      (a) => `
      <button type="button" class="desktop-icon" data-open-win="${a.winId}" data-app-id="${a.appId}">
        <span class="desktop-icon-badge hidden" id="badge-${a.appId}">!</span>
        <span class="desktop-icon-glyph">${a.glyph}</span>
        <span>${a.label}</span>
      </button>
    `
    ).join('');

    startGrid.innerHTML = DESKTOP_APPS.map(
      (a) => `
      <button type="button" class="start-app-btn" data-open-win="${a.winId}">
        <div style="font-size:22px;">${a.glyph}</div>
        <div>${a.label}</div>
      </button>
    `
    ).join('');

    document.querySelectorAll('[data-open-win]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        document.getElementById('start-menu').classList.add('hidden');
        this.winManager.open(btn.dataset.openWin);
      });
    });

    // Cyber Weapons Lab の攻撃カード一覧
    const cwIds = ['PORT_HACK', 'SQL_INJECTION', 'BRUTE_FORCE', 'PACKET_SNIFF', 'MALWARE_INJECT', 'STEALTH_TROJAN', 'TRAFFIC_FLOOD', 'ACCESS_DISRUPTOR'];
    const cwBody = document.getElementById('app-cyber-weapons-body');
    cwBody.innerHTML = `
      <div class="card-grid">
        ${cwIds
          .map((id) => {
            const s = CYBER_ACTIONS[id];
            return `
            <div class="mini-card">
              <div><strong>${s.label}</strong></div>
              <div class="jp-guide" style="font-size:11px;">${s.titleJp}</div>
              <div style="font-size:11px; color:var(--win-warn);">CPU余力: ${s.resourceCost} / CD: ${Math.round(s.cooldownMs / 1000)}s</div>
              <button type="button" class="os-btn primary" style="margin-top:6px; width:100%;" data-cw-exec="${id}">攻撃実行</button>
            </div>
          `;
          })
          .join('')}
      </div>
    `;
    cwBody.querySelectorAll('[data-cw-exec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this._triggerCyberAction(btn.dataset.cwExec);
      });
    });

    // Security Center の防衛コントロール
    const defBox = document.getElementById('defender-controls-box');
    defBox.innerHTML = `
      <div style="font-weight:700; margin-bottom:6px;">防衛アクション（選択中: <span id="def-sel-node">web-01</span>）</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button type="button" class="os-btn primary" id="btn-def-audit">監査 (Audit)</button>
        <button type="button" class="os-btn primary" id="btn-def-patch">修正 (Patch)</button>
        <button type="button" class="os-btn danger-btn" id="btn-def-isolate">隔離 (Isolate)</button>
        <button type="button" class="os-btn" id="btn-def-restore">復旧 (Restore)</button>
        <button type="button" class="os-btn" id="btn-def-trace">逆探知 (Trace)</button>
        <button type="button" class="os-btn" id="btn-def-lock">保護 (Lockdown)</button>
      </div>
    `;
    defBox.querySelector('#btn-def-audit').addEventListener('click', () => this._handleConsoleCommand(`audit ${this.state.selectedNodeId}`));
    defBox.querySelector('#btn-def-patch').addEventListener('click', () => this._handleConsoleCommand(`patch ${this.state.selectedNodeId}`));
    defBox.querySelector('#btn-def-isolate').addEventListener('click', () => {
      const res = this._sendCommand(COMMAND_TYPES.DEFENDER_ISOLATE_NODE, { nodeId: this.state.selectedNodeId });
      this._pushToast(res?.ok ? `${this.state.selectedNodeId} を隔離しました` : `隔離不可: ${res?.error}`, !res?.ok);
    });
    defBox.querySelector('#btn-def-restore').addEventListener('click', () => {
      const res = this._sendCommand(COMMAND_TYPES.DEFENDER_RESTORE_NODE, { nodeId: this.state.selectedNodeId });
      this._pushToast(res?.ok ? `${this.state.selectedNodeId} を復旧しました` : `復旧不可: ${res?.error}`, !res?.ok);
    });
    defBox.querySelector('#btn-def-trace').addEventListener('click', () => this._triggerCyberAction('SKILL_TRACE'));
    defBox.querySelector('#btn-def-lock').addEventListener('click', () => this._triggerCyberAction('SKILL_LOCKDOWN'));
  }

  _handleConsoleCommand(raw) {
    this.state.consoleLines.push(`> ${raw}`);
    const parts = raw.trim().split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const arg1 = parts[1];

    if (cmd === 'help') {
      this.state.consoleLines.push('コマンド一覧: scan [node] | exploit [node] | pivot [node] | query | exfil | scrub | audit [node] | patch [node]');
      this._renderGame();
      return;
    }

    const view = this._currentView();
    if (!view) return;

    let actionPlan = null;
    if (cmd === 'scan') {
      actionPlan = { commandType: COMMAND_TYPES.HACKER_RECON, payload: { nodeId: arg1 || this.state.selectedNodeId, stance: this.state.stance }, minigameType: MINIGAME_TYPES.HACKING_DEVICE };
    } else if (cmd === 'exploit') {
      actionPlan = { commandType: COMMAND_TYPES.HACKER_INITIAL_ACCESS, payload: { nodeId: arg1 || this.state.selectedNodeId, stance: this.state.stance }, minigameType: MINIGAME_TYPES.LAPTOP_HACK };
    } else if (cmd === 'pivot') {
      actionPlan = { commandType: COMMAND_TYPES.HACKER_LATERAL_MOVE, payload: { targetNodeId: arg1 || this.state.selectedNodeId, stance: this.state.stance }, minigameType: MINIGAME_TYPES.LIGHTS_OUT };
    } else if (cmd === 'query') {
      actionPlan = { commandType: COMMAND_TYPES.HACKER_FILE_SEARCH, payload: { stance: this.state.stance }, minigameType: MINIGAME_TYPES.GRID_MEMORY };
    } else if (cmd === 'exfil') {
      actionPlan = { commandType: COMMAND_TYPES.HACKER_EXFILTRATE, payload: { stance: this.state.stance }, minigameType: MINIGAME_TYPES.SYNC_TIMING };
    } else if (cmd === 'scrub') {
      actionPlan = { commandType: COMMAND_TYPES.HACKER_COVER_TRACKS, payload: { stance: this.state.stance }, minigameType: MINIGAME_TYPES.KEYPAD_HACK };
    } else if (cmd === 'audit') {
      actionPlan = { commandType: COMMAND_TYPES.DEFENDER_AUDIT_NODE, payload: { nodeId: arg1 || this.state.selectedNodeId }, minigameType: MINIGAME_TYPES.HACKING_DEVICE };
    } else if (cmd === 'patch') {
      const nodeId = arg1 || this.state.selectedNodeId;
      const targetNode = view.nodes.find((n) => n.id === nodeId);
      const holeId = targetNode?.holes?.[0]?.id;
      if (!holeId) {
        this.state.consoleLines.push(`[ヒント] 先に "audit ${nodeId}" で弱点を見つけてください。`);
        this._renderGame();
        return;
      }
      actionPlan = { commandType: COMMAND_TYPES.DEFENDER_PATCH_HOLE, payload: { nodeId, holeId }, minigameType: MINIGAME_TYPES.LIGHTS_OUT };
    } else {
      this.state.consoleLines.push(`[エラー] 不明なコマンド "${cmd}"。`);
      this._renderGame();
      return;
    }

    this.state.pendingAction = actionPlan;
    const res = this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: actionPlan.minigameType });
    if (!res?.ok) {
      this.state.pendingAction = null;
      this.state.consoleLines.push(`[エラー] ${res?.error}`);
    }
    this._renderGame();
  }

  _handleMinigameStep(mgId, payload) {
    const res = this._sendCommand(COMMAND_TYPES.MINIGAME_ACTION, { minigameId: mgId, ...payload });
    if (res?.ok && res.result?.completed) this._applyPendingAction(res.result.grade);
    this._renderGame();
  }

  _handleMinigameSubmit(mgId, answer) {
    const res = this._sendCommand(COMMAND_TYPES.SUBMIT_MINIGAME, { minigameId: mgId, answer });
    if (res?.ok) this._applyPendingAction(res.result.grade);
    this._renderGame();
  }

  _applyPendingAction(grade) {
    const pending = this.state.pendingAction;
    this.state.pendingAction = null;
    if (!pending) return;

    if (pending.isVerificationScan) {
      const vsRes = this._sendCommand(COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN, { passedTasks: grade !== MINIGAME_GRADES.FAIL });
      if (vsRes?.result?.status === 'NOT_CLEAN') {
        const r = vsRes.result;
        this._pushToast(`NOT CLEAN: 残セッション=${r.sessions}, 残裏口=${r.footholds}, 未修正ホール=${r.unpatchedHoles}`, true);
      }
      return;
    }

    if (grade === MINIGAME_GRADES.FAIL) {
      sound.warning();
      this._pushToast('ギミック失敗（FAIL）。もう一度挑戦してください！', true);
      return;
    }

    sound.success();
    const cmdRes = this._sendCommand(pending.commandType, { ...pending.payload, grade });
    if (!cmdRes?.ok) {
      this._pushToast(`実行不可: ${cmdRes?.error}`, true);
    } else {
      this.state.consoleLines.push(`[成功] ${pending.commandType} 完了！`);
      this.cache.mapSig = '';
      this.cache.missionSig = '';
    }
  }

  _handleSymptomConsult(key) {
    const view = this._currentView();
    let msg = '';
    if (key === 'LAG') {
      this.winManager.open('win-taskmgr');
      msg = 'PCが重いときは「タスク マネージャー」を開き、赤文字の怪しいプロセスを「タスクの終了」で消してください！';
    } else if (key === 'ALERT') {
      this.winManager.open('win-threat');
      msg = '警告通知が来たら「Security Center」を開き、調査→防御ミニゲームで撃退できます。';
    } else {
      const next = this._computeNextStepGuide(view);
      msg = `今やるべきこと：${next.textJp}（Attack Console の入力欄にコマンドを入力して実行してください）`;
    }
    document.getElementById('assist-answer-box').textContent = msg;
  }

  _computeNextStepGuide(view) {
    if (!view) return { textJp: '待機中...', cmdHint: '-', execCmd: null, openWin: null };

    if (view.self.lagActive) {
      return {
        textJp: '【緊急】敵の偽プロセスでPCが重くなっています！タスク マネージャーで赤文字を終了してください。',
        cmdHint: 'タスク マネージャー → 赤文字 → タスクの終了',
        execCmd: null,
        openWin: 'win-taskmgr',
      };
    }

    if (view.incidents && view.incidents.length > 0) {
      return {
        textJp: `【警告】敵から ${view.incidents[0].type} 攻撃を受けています！Security Center で防御してください。`,
        cmdHint: 'Security Center → 調査する → 防御実行',
        execCmd: null,
        openWin: 'win-threat',
      };
    }

    if (view.self.team === TEAMS.HACKER) {
      if (!view.hackerCurrentNodeId) {
        const entryWithHole = view.nodes.find((n) => n.entryPoint && n.holes.length > 0);
        if (entryWithHole) {
          return {
            textJp: `STEP 2: ${entryWithHole.id} に弱点を発見！初期侵入（exploit）を実行しましょう。`,
            cmdHint: `exploit ${entryWithHole.id}`,
            execCmd: `exploit ${entryWithHole.id}`,
            openWin: 'win-console',
          };
        }
        const web01 = view.nodes.find((n) => n.id === 'web-01');
        if (web01 && web01.scannedByHacker && web01.holes.length === 0) {
          return {
            textJp: 'STEP 1: web-01 には弱点がありませんでした。もう1つの入口（mail-01）をスキャンしましょう。',
            cmdHint: 'scan mail-01',
            execCmd: 'scan mail-01',
            openWin: 'win-console',
          };
        }
        return {
          textJp: 'STEP 1: Attack Console の入力欄にコマンドを打って入口サーバー（web-01）をスキャンしましょう。',
          cmdHint: 'scan web-01',
          execCmd: 'scan web-01',
          openWin: 'win-console',
        };
      }
      const fileNode = view.nodes.find((n) => n.id === 'file-01');
      if (fileNode && fileNode.activeSessions > 0) {
        if (!view.hackerFiles?.locatedTargetFile) {
          return {
            textJp: 'STEP 4: file-01 に侵入成功！機密ファイルを検索（query）しましょう。',
            cmdHint: 'query',
            execCmd: 'query',
            openWin: 'win-console',
          };
        }
        return {
          textJp: 'STEP 5: 機密ファイルを特定済み！外部へデータ持ち出し（exfil）を4回完了すれば勝利です！',
          cmdHint: 'exfil',
          execCmd: 'exfil',
          openWin: 'win-console',
        };
      }
      const cur = view.nodes.find((n) => n.id === view.hackerCurrentNodeId);
      const nextId = cur?.neighbors?.includes('file-01') ? 'file-01' : (cur?.neighbors?.includes('pc-01') ? 'pc-01' : cur?.neighbors?.[0] || 'pc-01');
      return {
        textJp: `STEP 3: 現在 ${view.hackerCurrentNodeId} に侵入中。隣のサーバー（${nextId}）へ横展開（pivot）しましょう。`,
        cmdHint: `pivot ${nextId}`,
        execCmd: `pivot ${nextId}`,
        openWin: 'win-console',
      };
    }

    const unpatched = view.nodes.find((n) => n.holes && n.holes.length > 0);
    if (unpatched) {
      return {
        textJp: `${unpatched.id} の弱点にパッチ（patch）を当てて塞ぎましょう。`,
        cmdHint: `patch ${unpatched.id}`,
        execCmd: `patch ${unpatched.id}`,
        openWin: 'win-threat',
      };
    }
    return {
      textJp: `サーバー（${this.state.selectedNodeId}）を監査（audit）して弱点や裏口を探しましょう。`,
      cmdHint: `audit ${this.state.selectedNodeId}`,
      execCmd: `audit ${this.state.selectedNodeId}`,
      openWin: 'win-threat',
    };
  }

  _processEngineEvents() {
    if (!this.engine) return;
    const events = this.engine.consumeEvents();
    const myTeam = this.state.teamChoice;
    for (const ev of events) {
      if (ev.seq <= this.state.seenEventSeq) continue;
      this.state.seenEventSeq = ev.seq;
      if (ev.type === 'MINIGAME_TIMEOUT' && ev.payload.playerId === this._myPlayerId() && this.state.pendingAction) {
        this._applyPendingAction(MINIGAME_GRADES.FAIL);
      } else if (ev.type === 'OS_NOTIFICATION' && ev.payload.team === myTeam) {
        const n = ev.payload.notification;
        if (!this.state.seenNotifIds.has(n.id)) {
          this.state.seenNotifIds.add(n.id);
          sound.notify();
          this._pushToast(`[${n.sourceApp}] ${n.messageJp}`, true, n.targetAppId);
        }
      }
    }
  }

  _renderGame() {
    const view = this._currentView();
    if (!view) return;

    const bsodEl = document.getElementById('bsod-overlay');
    if (view.self.bsodRemainingMs > 0) {
      bsodEl.classList.remove('hidden');
      document.getElementById('bsod-countdown').textContent = `${(view.self.bsodRemainingMs / 1000).toFixed(1)}s`;
    } else {
      bsodEl.classList.add('hidden');
    }

    this.winManager.setLagEnabled(view.self.lagActive);
    const lagEl = document.getElementById('hud-lag-status');
    lagEl.textContent = view.self.lagActive ? '⚠ PC重い（偽プロセス）' : 'PC状態: 正常';
    lagEl.className = view.self.lagActive ? 'log-danger' : '';

    document.getElementById('hud-noise-val').textContent = `${view.noise.toFixed(0)}%`;
    const nb = document.getElementById('hud-noise-fill');
    nb.style.width = `${Math.min(100, view.noise)}%`;
    nb.className = 'meter-fill' + (view.noise >= 70 ? ' danger' : view.noise >= 35 ? ' warn' : '');

    document.getElementById('hud-res-val').textContent = `${view.self.resource}`;
    document.getElementById('hud-res-fill').style.width = `${Math.max(0, Math.min(100, (view.self.resource / view.self.maxResource) * 100))}%`;

    const defSel = document.getElementById('def-sel-node');
    if (defSel) defSel.textContent = this.state.selectedNodeId;

    this._renderMissionHud(view);
    this._renderMap(view);
    this._renderTaskManager(view);
    this._renderThreatAnalyzer(view);
    this._renderTeamMails(view);

    const lastLogId = view.logs && view.logs.length > 0 ? view.logs[view.logs.length - 1].id : 'none';
    const logsSig = `${this.state.consoleLines.length}:${lastLogId}`;
    if (logsSig !== this.cache.logsSig) {
      this.cache.logsSig = logsSig;
      const termOut = document.getElementById('console-log-output');
      if (termOut) {
        termOut.innerHTML = [
          ...this.state.consoleLines.slice(-12).map((l) => `<div>${escapeHtml(l)}</div>`),
          ...(view.logs || []).slice(-12).map((l) => `<div class="${l.level === 'WARN' ? 'log-warn' : l.level === 'ERROR' ? 'log-danger' : ''}">[${l.nodeId}] ${escapeHtml(l.text)}</div>`),
        ].join('');
        termOut.scrollTop = termOut.scrollHeight;
      }
    }

    this.mgRenderer.render(view.activeMinigame, view.elapsedMs);
  }

  _renderMissionHud(view) {
    const step = this._computeNextStepGuide(view);
    const sig = JSON.stringify(view.mission?.objectives || []) + '|' + step.cmdHint;
    if (sig === this.cache.missionSig) return;
    this.cache.missionSig = sig;

    document.getElementById('mission-next-text').textContent = step.textJp;
    document.getElementById('mission-next-cmd').textContent = step.cmdHint;

    const objs = view.mission?.objectives || [];
    const done = objs.filter((o) => o.completed).length;
    document.getElementById('mission-progress-text').textContent = `進行度: ${done} / ${objs.length}`;
    document.getElementById('mission-obj-list').innerHTML = objs
      .map((o) => `<div class="objective-item ${o.completed ? 'done' : ''}">${o.completed ? '✅' : '⬜'} ${escapeHtml(o.labelJp)}</div>`)
      .join('');
  }

  _renderMap(view) {
    const sig =
      this.state.selectedNodeId +
      '|' +
      (view.hackerCurrentNodeId || '') +
      '|' +
      (view.nodes || []).map((n) => `${n.id}:${n.isolated ? 1 : 0}:${n.activeSessions || 0}:${n.holes.length}`).join(',');
    if (sig === this.cache.mapSig) return;
    this.cache.mapSig = sig;

    const svg = document.getElementById('network-svg');
    const nodeMap = new Map((view.nodes || []).map((n) => [n.id, n]));
    const drawn = new Set();
    let edges = '';
    for (const n of view.nodes || []) {
      for (const nbId of n.neighbors || []) {
        const key = [n.id, nbId].sort().join('--');
        if (drawn.has(key)) continue;
        drawn.add(key);
        const nb = nodeMap.get(nbId);
        if (nb) edges += `<line class="net-edge" x1="${n.x}" y1="${n.y}" x2="${nb.x}" y2="${nb.y}" />`;
      }
    }

    let nodesHtml = '';
    for (const n of view.nodes || []) {
      const sel = n.id === this.state.selectedNodeId ? 'is-selected' : '';
      const cur = n.id === view.hackerCurrentNodeId ? 'is-current' : '';
      const iso = n.isolated ? 'is-isolated' : '';
      nodesHtml += `
        <g class="net-node ${sel} ${cur} ${iso}" data-node-id="${n.id}" transform="translate(${n.x - 58}, ${n.y - 22})">
          <rect class="net-node-rect" width="116" height="44" />
          <text class="net-node-label" x="6" y="16">${n.id} (${n.zone})</text>
          <text class="net-node-sub" x="6" y="31">${n.ip} ${n.holes.length ? '弱点:' + n.holes.length : ''}</text>
        </g>
      `;
    }
    svg.innerHTML = edges + nodesHtml;
    svg.querySelectorAll('.net-node').forEach((g) => {
      g.addEventListener('click', () => {
        sound.uiClick();
        this.state.selectedNodeId = g.dataset.nodeId;
        this.cache.mapSig = '';
        this._renderGame();
      });
    });

    const selNode = nodeMap.get(this.state.selectedNodeId);
    if (selNode) {
      document.getElementById('selected-node-text').textContent =
        `選択中サーバー: ${selNode.id} (${selNode.ip}) ${selNode.isolated ? '[隔離中]' : selNode.activeSessions ? '[侵入済み]' : ''}`;
    }
  }

  _renderTaskManager(view) {
    const procs = view.processes || [];
    const sig = JSON.stringify(procs);
    if (sig === this.cache.procsSig) return;
    this.cache.procsSig = sig;

    const tbody = document.getElementById('taskmgr-tbody');
    tbody.innerHTML = procs
      .map(
        (p) => `
        <tr class="${p.isRogue ? 'proc-rogue' : ''}">
          <td>${p.pid}</td>
          <td>${escapeHtml(p.name)}${p.isRogue ? ' [不審なプロセス]' : ''}</td>
          <td>${p.cpu}%</td>
          <td><button type="button" class="os-btn ${p.isRogue ? 'danger-btn' : ''}" data-kill-pid="${p.pid}">タスクの終了</button></td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('[data-kill-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        const res = this._sendCommand(COMMAND_TYPES.KILL_PROCESS, { pid: Number(btn.dataset.killPid) });
        this._pushToast(res?.result?.killedRogue ? '偽プロセスを駆除し、PCの動作が回復しました！' : '通常プロセスでした。赤文字を探してください。', !res?.result?.killedRogue);
        this._renderGame();
      });
    });
  }

  _renderThreatAnalyzer(view) {
    const list = view.incidents || [];
    const sig = JSON.stringify(list);
    if (sig === this.cache.incidentsSig) return;
    this.cache.incidentsSig = sig;

    const box = document.getElementById('threat-incidents-list');
    if (list.length === 0) {
      box.innerHTML = '<div class="jp-guide">✅ 現在、システムへの進行中の攻撃はありません。</div>';
      return;
    }

    box.innerHTML = list
      .map(
        (inc) => `
        <div class="mini-card" style="margin-bottom:6px;">
          <div><strong>⚠ [${inc.type}]</strong></div>
          <div class="jp-guide" style="font-size:12px;">${inc.investigated ? escapeHtml(inc.clueJp || '') : '未調査：「調査する」を押すと原因が分かります。'}</div>
          <div style="display:flex; gap:6px; margin-top:6px;">
            <button type="button" class="os-btn" data-inv-inc="${inc.id}">調査する</button>
            <button type="button" class="os-btn primary" data-res-inc="${inc.id}" data-res-mg="${inc.recommendedDefenseMinigame}">防御ミニゲーム実行</button>
          </div>
        </div>
      `
      )
      .join('');

    box.querySelectorAll('[data-inv-inc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._sendCommand(COMMAND_TYPES.INVESTIGATE_INCIDENT, { incidentId: btn.dataset.invInc });
        this.cache.incidentsSig = '';
        this._renderGame();
      });
    });

    box.querySelectorAll('[data-res-inc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.pendingAction = {
          commandType: COMMAND_TYPES.RESOLVE_INCIDENT,
          payload: { incidentId: btn.dataset.resInc },
          minigameType: btn.dataset.resMg,
        };
        this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: btn.dataset.resMg });
        this._renderGame();
      });
    });
  }

  _renderTeamMails(view) {
    const mails = view.teamMails || [];
    const sig = JSON.stringify(mails);
    if (sig === this.cache.mailsSig) return;
    this.cache.mailsSig = sig;

    const listEl = document.getElementById('mail-inbox-list');
    if (mails.length === 0) {
      listEl.innerHTML = '<div class="jp-guide">受信メールはありません。</div>';
      return;
    }
    listEl.innerHTML = mails
      .map(
        (m) => `
        <div class="mini-card" style="margin-bottom:6px;">
          <div style="font-size:11px; color:var(--win-text-muted);">From: ${escapeHtml(m.senderName)} &lt;${escapeHtml(m.senderAddr)}&gt;</div>
          <div><strong>${escapeHtml(m.subject)}</strong></div>
          <div class="jp-guide" style="font-size:12px;">${escapeHtml(m.body)}</div>
        </div>
      `
      )
      .join('');
  }

  _pushToast(text, isDanger = false, targetAppId = null) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'os-toast' + (isDanger ? ' danger' : '');
    el.textContent = text;
    if (targetAppId) {
      el.addEventListener('click', () => {
        const iconBtn = document.querySelector(`[data-app-id="${targetAppId}"]`);
        if (iconBtn) iconBtn.click();
      });
    }
    container.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  _finishMatch(view) {
    this._stopDesktopLoop();
    const isWin = view.winner === view.self.team;
    document.getElementById('result-title').textContent = isWin ? '🏆 VICTORY // 勝利！' : 'DEFEAT // 任務終了';
    document.getElementById('result-reason').textContent = `勝因: ${view.winReason} | 経過時間: ${Math.floor(view.elapsedMs / 1000)}秒`;
    const reward = isWin ? BALANCE.REWARD_WIN_COINS : 25;
    this.profile.coins += reward;
    saveProfile(this.profile);
    document.getElementById('result-coins').textContent = `+${reward} COINS（所持: ${this.profile.coins} COINS）`;
    this._showScreen('RESULT');
  }

  _renderSkinsScreen() {
    document.getElementById('skins-coins-val').textContent = String(this.profile.coins);
    document.getElementById('skins-list').innerHTML = SKINS.map((s) => {
      const owned = this.profile.ownedSkins.includes(s.id);
      return `<div class="mini-card"><div><strong>${escapeHtml(s.name)}</strong> [${s.rarity}]</div><div style="font-size:11px;">${owned ? '所持済み' : '未所持'}</div></div>`;
    }).join('');
  }

  _rollSkinGacha() {
    if (this.profile.coins < 300) {
      document.getElementById('gacha-result-text').textContent = 'コインが足りません（1回 300 COINS）。';
      return;
    }
    this.profile.coins -= 300;
    const picked = SKINS[Math.floor(Math.random() * SKINS.length)];
    if (!this.profile.ownedSkins.includes(picked.id)) this.profile.ownedSkins.push(picked.id);
    else this.profile.coins += 75;
    saveProfile(this.profile);
    document.getElementById('gacha-result-text').textContent = `獲得: ${picked.name} (${picked.rarity})`;
    this._renderSkinsScreen();
  }
}

function escapeHtml(str) {
  return String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

window.addEventListener('DOMContentLoaded', () => {
  new ZeroTrustApp();
});
