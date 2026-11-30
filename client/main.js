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

const HACKER_ICON_DEFS = [
  { winId: 'win-console', appId: APPS.ATTACK_CONSOLE, glyph: '>_', label: 'Attack Console' },
  { winId: 'win-malware', appId: APPS.MALWARE_LAB, glyph: 'VX', label: 'Malware Lab' },
  { winId: 'win-flood', appId: APPS.TRAFFIC_FLOOD_APP, glyph: 'DD', label: 'Traffic Flood' },
  { winId: 'win-jammer', appId: APPS.NETWORK_JAMMER, glyph: 'JM', label: 'Jammer & Spoof' },
  { winId: 'win-disrupt', appId: APPS.ACCESS_DISRUPTOR, glyph: 'AD', label: 'Access Disruptor' },
  { winId: 'win-assist', appId: APPS.TECH_ASSIST, glyph: '??', label: 'Tech Assist' },
  { winId: 'win-taskmgr', appId: APPS.TASK_MANAGER, glyph: 'TM', label: 'Task Manager' },
  { winId: 'win-mail', appId: APPS.TEAM_MAIL, glyph: 'ML', label: 'Team Mail' },
];

const DEFENDER_ICON_DEFS = [
  { winId: 'win-vuln', appId: APPS.VULN_SCANNER, glyph: 'VS', label: 'Vuln Scanner' },
  { winId: 'win-threat', appId: APPS.THREAT_ANALYZER, glyph: 'TA', label: 'Threat Analyzer' },
  { winId: 'win-quarantine', appId: APPS.QUARANTINE, glyph: 'QT', label: 'Quarantine' },
  { winId: 'win-recovery', appId: APPS.RECOVERY_CENTER, glyph: 'RC', label: 'Recovery Center' },
  { winId: 'win-honeypot', appId: APPS.HONEYPOT, glyph: 'HP', label: 'Honeypot & Trace' },
  { winId: 'win-assist', appId: APPS.TECH_ASSIST, glyph: '??', label: 'Tech Assist' },
  { winId: 'win-taskmgr', appId: APPS.TASK_MANAGER, glyph: 'TM', label: 'Task Manager' },
  { winId: 'win-mail', appId: APPS.TEAM_MAIL, glyph: 'ML', label: 'Team Mail' },
];

class ZeroTrustApp {
  constructor() {
    this.profile = loadProfile();

    this.state = {
      screen: 'TITLE',
      nickname: this.profile.nickname || 'Operator',
      playMode: 'PRACTICE', // PRACTICE | ONLINE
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
      assistAnswerJp: '困った症状や現在の状況を選んでください。必要なアプリや操作を日本語で案内します。',
      consoleLines: ['ZERO_TRUST_OS v0.3.0 ready. Type "help" or follow top-left MISSION OBJECTIVES.'],
      ws: null,
      roomCode: '',
      onlinePlayerId: null,
      onlineView: null,
    };

    this.cache = {
      teamRendered: null,
      mapSig: '',
      missionSig: '',
      procsSig: '',
      mailsSig: '',
      incidentsSig: '',
    };

    this.engine = null;
    this.cpuList = [];
    this.loopTimer = null;
    this.clockTimer = null;
    this.winManager = null;
    this.mgRenderer = null;

    this._initDom();
    this._bindEvents();
    this._applySkin(this.state.teamChoice);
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

  _initMissionHudDrag() {
    const hud = document.getElementById('mission-hud');
    const header = document.getElementById('mission-hud-header');
    const toggleBtn = document.getElementById('btn-collapse-mission');
    const desktopEl = document.getElementById('desktop-workspace');

    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.uiClick();
      hud.classList.toggle('is-collapsed');
      toggleBtn.textContent = hud.classList.contains('is-collapsed') ? '[+]' : '[-]';
    });

    let drag = null;
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const rect = hud.getBoundingClientRect();
      const parentRect = desktopEl.getBoundingClientRect();
      drag = {
        ox: e.clientX - rect.left,
        oy: e.clientY - rect.top,
        pl: parentRect.left,
        pt: parentRect.top,
      };
    });

    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const maxX = Math.max(0, desktopEl.clientWidth - hud.offsetWidth);
      const maxY = Math.max(0, desktopEl.clientHeight - hud.offsetHeight);
      const x = Math.min(maxX, Math.max(0, e.clientX - drag.pl - drag.ox));
      const y = Math.min(maxY, Math.max(0, e.clientY - drag.pt - drag.oy));
      hud.style.left = `${x}px`;
      hud.style.top = `${y}px`;
    });

    window.addEventListener('mouseup', () => {
      drag = null;
    });
  }

  _bindEvents() {
    // 1. Title -> Mode Select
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

    // 2. Mode Select -> Room / Connect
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
      this._applySkin(this.state.teamChoice);
      this._setupRoomScreen();
      this._showScreen('ROOM');
    });

    // 3. Room -> Briefing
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
      const code = document.getElementById('input-room-code').value.trim().toUpperCase();
      this._connectWebSocket('JOIN_ROOM', code);
    });

    document.getElementById('btn-enter-briefing').addEventListener('click', () => {
      sound.uiClick();
      if (this.state.playMode === 'PRACTICE') {
        this._initPracticeMatch();
      } else if (!this.engine) {
        // サーバー未接続フォールバック時もローカルエンジンで遊べるようにする
        this._initPracticeMatch();
      }
      this._showScreen('BRIEFING');
      this._playBriefing();
    });

    // 4. Briefing -> Virtual Windows Desktop Game
    document.getElementById('btn-launch-desktop').addEventListener('click', () => {
      sound.success();
      this._showScreen('GAME');
      this._startDesktopLoop();
    });

    // Attack Console コマンド入力
    document.getElementById('form-console-cmd').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('input-console-cmd');
      const raw = input.value.trim();
      input.value = '';
      if (!raw) return;
      sound.keyClick();
      this._handleConsoleCommand(raw);
    });

    // スタンス切替
    document.querySelectorAll('[data-stance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this.state.stance = btn.dataset.stance;
        document.querySelectorAll('[data-stance]').forEach((b) => {
          b.classList.toggle('selected', b.dataset.stance === this.state.stance);
        });
      });
    });

    // Tech Assist 症状ボタン
    document.querySelectorAll('[data-symptom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this._handleSymptomConsult(btn.dataset.symptom);
      });
    });

    // チームメール送信＆なりすましハッキング送信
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
      if (!res?.ok) {
        this._pushToast(`なりすまし送信不可: ${res?.error || 'クールダウン/リソース不足'}`, true);
      } else {
        this._pushToast('相手チームへなりすましメールを送信しました。', false);
      }
      this._renderGame();
    });

    // Verification Scan ボタン（防衛側）
    document.getElementById('btn-run-verify-scan').addEventListener('click', () => {
      sound.uiClick();
      this._sendCommand(COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN, {});
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: MINIGAME_TYPES.LIGHTS_OUT });
      this._renderGame();
    });

    // ミュート切替
    document.querySelectorAll('.btn-mute-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const muted = sound.toggleMute();
        document.querySelectorAll('.btn-mute-toggle').forEach((b) => {
          b.textContent = muted ? 'SOUND: OFF' : 'SOUND: ON';
        });
      });
    });

    // リザルト＆スキン画面
    document.getElementById('btn-result-skins').addEventListener('click', () => {
      sound.uiClick();
      this._stopDesktopLoop();
      this._renderSkinsScreen();
      this._showScreen('SKINS');
    });

    document.getElementById('btn-result-mode').addEventListener('click', () => {
      sound.uiClick();
      this._stopDesktopLoop();
      this._showScreen('MODE');
    });

    document.getElementById('btn-close-skins').addEventListener('click', () => {
      sound.uiClick();
      this._showScreen('TITLE');
    });

    document.getElementById('btn-roll-gacha').addEventListener('click', () => {
      sound.uiClick();
      this._rollSkinGacha();
    });
  }

  _applySkin(team) {
    const skinId = team === TEAMS.DEFENDER ? this.profile.equippedDefenderSkin : this.profile.equippedHackerSkin;
    const skin = SKINS.find((s) => s.id === skinId) || SKINS[0];
    const root = document.documentElement;
    for (const [prop, val] of Object.entries(skin.vars)) {
      root.style.setProperty(prop, val);
    }
  }

  _showScreen(name) {
    this.state.screen = name;
    for (const [k, el] of Object.entries(this.screens)) {
      el.classList.toggle('hidden', k !== name);
    }
  }

  _setupRoomScreen() {
    const info = document.getElementById('room-summary-text');
    const onlineBox = document.getElementById('online-room-controls');
    const isOnline = this.state.playMode === 'ONLINE';
    onlineBox.classList.toggle('hidden', !isOnline);
    info.textContent = `モード: ${this.state.playMode} | 形式: ${this.state.format} | 陣営: ${this.state.teamChoice} | 難易度: ${this.state.difficulty}`;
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
          document.getElementById('online-room-status').textContent = `ルーム接続完了: コード [${msg.code}]`;
          ws.send(JSON.stringify({ type: 'TOGGLE_READY' }));
        } else if (msg.type === 'VIEW_UPDATE') {
          this.state.onlineView = msg.view;
          if (this.state.screen === 'GAME') {
            this._renderGame();
          }
        }
      });
      ws.addEventListener('error', () => {
        document.getElementById('online-room-status').textContent = 'サーバー未起動のためローカルPractice進行へ切替可能です。';
      });
    } catch {
      document.getElementById('online-room-status').textContent = 'WebSocket接続不可。次へ進むとPracticeで起動します。';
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
    this.cache.teamRendered = null;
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

    this.engine = new GameEngine({
      seed,
      format: this.state.format,
      mode: this.state.gameMode,
      players,
    });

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
    return this.engine.dispatch({
      playerId: this._myPlayerId(),
      type,
      payload,
    });
  }

  _playBriefing() {
    const term = document.getElementById('briefing-term-text');
    const dir = document.getElementById('briefing-directive');
    const btn = document.getElementById('btn-launch-desktop');
    const view = this._currentView();
    dir.classList.add('hidden');
    btn.disabled = true;

    const text = [
      '> INITIALIZING VIRTUAL WINDOWS 11 WORKSPACE...',
      `> ROLE: ${this.state.teamChoice} | MODE: ${view?.mission?.title || this.state.gameMode}`,
      '> DECRYPTING BOSS DIRECTIVE... [OK]',
    ].join(NL);

    term.textContent = '';
    let i = 0;
    const timer = setInterval(() => {
      if (this.state.screen !== 'BRIEFING') {
        clearInterval(timer);
        return;
      }
      i += 3;
      term.textContent = text.slice(0, i);
      if (i >= text.length) {
        clearInterval(timer);
        document.getElementById('brief-mission-text').textContent = view?.mission?.briefingJp || '';
        document.getElementById('brief-restriction-text').textContent = view?.mission?.restrictionJp || 'ルール遵守';
        document.getElementById('brief-bonus-text').textContent = view?.mission?.bonusJp || '高評価を狙え';
        dir.classList.remove('hidden');
        btn.disabled = false;
      }
    }, 16);
  }

  _startDesktopLoop() {
    this._stopDesktopLoop();
    this._setupIconsForTeam(this.state.teamChoice);
    this.winManager.open(this.state.teamChoice === TEAMS.HACKER ? 'win-console' : 'win-vuln');
    this._renderGame();

    this.loopTimer = setInterval(() => {
      if (this.engine && this.engine.status === 'RUNNING') {
        this.engine.step(TICK_INTERVAL_MS);
        for (const cpu of this.cpuList) {
          cpu.update(this.engine);
        }
        this._processEngineEvents();
      }
      this._renderGame();

      const v = this._currentView();
      if (v && v.status === 'FINISHED') {
        this._finishMatch(v);
      }
    }, TICK_INTERVAL_MS);

    this.clockTimer = setInterval(() => {
      const clock = document.getElementById('taskbar-clock');
      if (clock) clock.textContent = new Date().toTimeString().slice(0, 8);
    }, 1000);
  }

  _stopDesktopLoop() {
    if (this.loopTimer) clearInterval(this.loopTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.loopTimer = null;
    this.clockTimer = null;
    this.mgRenderer.clear();
  }

  _setupIconsForTeam(team) {
    if (this.cache.teamRendered === team) return;
    this.cache.teamRendered = team;

    const iconsEl = document.getElementById('desktop-icons');
    const defs = team === TEAMS.HACKER ? HACKER_ICON_DEFS : DEFENDER_ICON_DEFS;
    iconsEl.innerHTML = defs
      .map(
        (d) => `
        <button type="button" class="desktop-icon" data-open-win="${d.winId}" data-app-id="${d.appId}">
          <span class="desktop-icon-badge hidden" id="badge-${d.appId}">!</span>
          <span class="desktop-icon-glyph">${d.glyph}</span>
          <span>${d.label}</span>
        </button>
      `
      )
      .join('');

    iconsEl.querySelectorAll('[data-open-win]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this.winManager.open(btn.dataset.openWin);
      });
    });

    // 陣営ごとの専用アプリパネル中身を描画
    this._renderHackerOffensiveApps();
    this._renderDefenderDefenseApps();
    this._renderQuarantineAndRecoveryControls();
  }


  _renderQuarantineAndRecoveryControls() {
    const qBody = document.querySelector('[data-win-id="win-quarantine"] .os-win-body');
    if (qBody && !qBody.dataset.bound) {
      qBody.dataset.bound = '1';
      qBody.innerHTML = `
        <p class="jp-guide">選択中ノード（<span id="qt-target-node">web-01</span>）に対する隔離・復旧・セッション遮断を実行します。</p>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:8px;">
          <button type="button" class="os-btn danger-btn" id="btn-qt-isolate">Isolate Node</button>
          <button type="button" class="os-btn" id="btn-qt-restore">Restore Node</button>
          <button type="button" class="os-btn" id="btn-qt-kill-sess">Kill Session</button>
        </div>
      `;
      qBody.querySelector('#btn-qt-isolate').addEventListener('click', () => {
        sound.uiClick();
        const res = this._sendCommand(COMMAND_TYPES.DEFENDER_ISOLATE_NODE, { nodeId: this.state.selectedNodeId });
        this._pushToast(res?.ok ? `${this.state.selectedNodeId} を隔離しました` : `隔離不可: ${res?.error}`, !res?.ok);
        this.cache.mapSig = '';
        this._renderGame();
      });
      qBody.querySelector('#btn-qt-restore').addEventListener('click', () => {
        sound.uiClick();
        const res = this._sendCommand(COMMAND_TYPES.DEFENDER_RESTORE_NODE, { nodeId: this.state.selectedNodeId });
        this._pushToast(res?.ok ? `${this.state.selectedNodeId} を復旧しました` : `復旧不可: ${res?.error}`, !res?.ok);
        this.cache.mapSig = '';
        this._renderGame();
      });
      qBody.querySelector('#btn-qt-kill-sess').addEventListener('click', () => {
        sound.uiClick();
        const res = this._sendCommand(COMMAND_TYPES.DEFENDER_TERMINATE_SESSION, { nodeId: this.state.selectedNodeId });
        this._pushToast(res?.ok ? `${this.state.selectedNodeId} のセッションを遮断しました` : `遮断不可: ${res?.error}`, !res?.ok);
        this._renderGame();
      });
    }

    const rBody = document.querySelector('[data-win-id="win-recovery"] .os-win-body');
    if (rBody && !rBody.querySelector('#btn-recover-disrupted-app')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btn-recover-disrupted-app';
      btn.className = 'os-btn';
      btn.style.marginLeft = '6px';
      btn.textContent = 'Recover Disrupted App';
      btn.addEventListener('click', () => {
        sound.uiClick();
        const v = this._currentView();
        const badApps = Object.keys(v?.self?.disruptedApps || {});
        if (badApps.length === 0) {
          this._pushToast('現在妨害中のアプリはありません。', false);
          return;
        }
        const res = this._sendCommand(COMMAND_TYPES.RECOVER_APP, { appId: badApps[0] });
        this._pushToast(res?.ok ? `${badApps[0]} を復旧しました` : '復旧失敗', !res?.ok);
        this._renderGame();
      });
      rBody.appendChild(btn);
    }
  }

  _renderHackerOffensiveApps() {
    const mount = (elId, actionId) => {
      const el = document.getElementById(elId);
      if (!el) return;
      const spec = CYBER_ACTIONS[actionId];
      el.innerHTML = `
        <p class="jp-guide"><strong>${spec.titleJp}</strong></p>
        <p class="jp-guide">${spec.descJp}</p>
        <div class="mg-hint-box">消費リソース: ${spec.resourceCost} / CD: ${(spec.cooldownMs / 1000).toFixed(0)}s / 成功率: ${Math.round(spec.successRate * 100)}%</div>
        <button type="button" class="os-btn primary" data-launch-cyber="${actionId}">EXECUTE (${spec.label})</button>
      `;
    };
    mount('app-malware-body', 'MALWARE_INJECT');
    mount('app-flood-body', 'TRAFFIC_FLOOD');
    mount('app-jammer-body', 'NETWORK_JAMMER');
    mount('app-disrupt-body', 'ACCESS_DISRUPTOR');

    document.querySelectorAll('[data-launch-cyber]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        const actionId = btn.dataset.launchCyber;
        const res = this._sendCommand(COMMAND_TYPES.LAUNCH_CYBER_ACTION, { actionId, nodeId: this.state.selectedNodeId });
        if (!res?.ok) {
          this._pushToast(`実行不可: ${res?.error || 'クールダウンまたはリソース不足'}`, true);
        } else {
          this._pushToast(`攻撃コマンド送信: ${actionId}`, false);
        }
        this._renderGame();
      });
    });
  }

  _renderDefenderDefenseApps() {
    const skillIds = ['SKILL_TRACE', 'SKILL_COUNTERMEASURE', 'SKILL_LOCKDOWN', 'SKILL_DECOY', 'SKILL_EXPLOIT_DETECTION'];
    const hpBody = document.getElementById('app-honeypot-body');
    if (hpBody) {
      hpBody.innerHTML = `
        <p class="jp-guide">対抗スキル（Trace / Countermeasure / Lockdown / Decoy / Exploit Detection）</p>
        <div class="card-grid">
          ${skillIds
            .map((id) => {
              const s = CYBER_ACTIONS[id];
              return `
              <div class="mini-card">
                <div><strong>${s.label}</strong></div>
                <div class="jp-guide" style="font-size:11px;">${s.titleJp}</div>
                <div style="font-size:11px; color:var(--fg-warn);">Cost: ${s.resourceCost} / CD: ${(s.cooldownMs / 1000).toFixed(0)}s</div>
                <button type="button" class="os-btn primary" style="margin-top:6px; width:100%;" data-def-skill="${id}">ACTIVATE</button>
              </div>
            `;
            })
            .join('')}
        </div>
      `;
      hpBody.querySelectorAll('[data-def-skill]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sound.uiClick();
          const res = this._sendCommand(COMMAND_TYPES.LAUNCH_CYBER_ACTION, {
            actionId: btn.dataset.defSkill,
            nodeId: this.state.selectedNodeId,
          });
          if (!res?.ok) {
            this._pushToast(`スキル実行不可: ${res?.error || '条件未達'}`, true);
          } else {
            this._pushToast(`対抗スキル発動: ${btn.dataset.defSkill}`, false);
          }
          this._renderGame();
        });
      });
    }
  }

  _handleConsoleCommand(raw) {
    this.state.consoleLines.push(`> ${raw}`);
    const parts = raw.trim().split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const arg1 = parts[1];

    if (cmd === 'help') {
      this.state.consoleLines.push('Commands: scan [node] | exploit [node] | pivot [node] | query | exfil | scrub | audit [node] | patch');
      this._renderGame();
      return;
    }

    const view = this._currentView();
    if (!view) return;

    let actionPlan = null;
    if (cmd === 'scan') {
      const nodeId = arg1 || this.state.selectedNodeId || 'web-01';
      actionPlan = {
        commandType: COMMAND_TYPES.HACKER_RECON,
        payload: { nodeId, stance: this.state.stance },
        minigameType: MINIGAME_TYPES.HACKING_DEVICE,
      };
    } else if (cmd === 'exploit') {
      const nodeId = arg1 || this.state.selectedNodeId || 'web-01';
      actionPlan = {
        commandType: COMMAND_TYPES.HACKER_INITIAL_ACCESS,
        payload: { nodeId, stance: this.state.stance },
        minigameType: MINIGAME_TYPES.LAPTOP_HACK,
      };
    } else if (cmd === 'pivot') {
      const targetNodeId = arg1 || this.state.selectedNodeId || 'pc-01';
      actionPlan = {
        commandType: COMMAND_TYPES.HACKER_LATERAL_MOVE,
        payload: { targetNodeId, stance: this.state.stance },
        minigameType: MINIGAME_TYPES.LIGHTS_OUT,
      };
    } else if (cmd === 'query') {
      actionPlan = {
        commandType: COMMAND_TYPES.HACKER_FILE_SEARCH,
        payload: { stance: this.state.stance },
        minigameType: MINIGAME_TYPES.GRID_MEMORY,
      };
    } else if (cmd === 'exfil') {
      actionPlan = {
        commandType: COMMAND_TYPES.HACKER_EXFILTRATE,
        payload: { stance: this.state.stance },
        minigameType: MINIGAME_TYPES.SYNC_TIMING,
      };
    } else if (cmd === 'scrub') {
      actionPlan = {
        commandType: COMMAND_TYPES.HACKER_COVER_TRACKS,
        payload: { stance: this.state.stance },
        minigameType: MINIGAME_TYPES.KEYPAD_HACK,
      };
    } else if (cmd === 'audit') {
      const nodeId = arg1 || this.state.selectedNodeId || 'web-01';
      actionPlan = {
        commandType: COMMAND_TYPES.DEFENDER_AUDIT_NODE,
        payload: { nodeId },
        minigameType: MINIGAME_TYPES.HACKING_DEVICE,
      };
    } else if (cmd === 'patch') {
      const nodeId = arg1 || this.state.selectedNodeId || 'web-01';
      const targetNode = view.nodes.find((n) => n.id === nodeId);
      const holeId = targetNode?.holes?.[0]?.id;
      if (!holeId) {
        this.state.consoleLines.push(`[WARN] No discovered hole on ${nodeId}. Run "audit ${nodeId}" first.`);
        this._renderGame();
        return;
      }
      actionPlan = {
        commandType: COMMAND_TYPES.DEFENDER_PATCH_HOLE,
        payload: { nodeId, holeId },
        minigameType: MINIGAME_TYPES.LIGHTS_OUT,
      };
    } else {
      this.state.consoleLines.push(`[ERR] Unknown command "${cmd}". Type "help".`);
      this._renderGame();
      return;
    }

    this.state.pendingAction = actionPlan;
    const res = this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: actionPlan.minigameType });
    if (!res?.ok) {
      this.state.pendingAction = null;
      this.state.consoleLines.push(`[ERR] ${res?.error || 'FAILED'}`);
    }
    this._renderGame();
  }

  _handleMinigameStep(mgId, payload) {
    const res = this._sendCommand(COMMAND_TYPES.MINIGAME_ACTION, { minigameId: mgId, ...payload });
    if (res?.ok && res.result?.completed) {
      this._applyPendingAction(res.result.grade);
    }
    this._renderGame();
  }

  _handleMinigameSubmit(mgId, answer) {
    const res = this._sendCommand(COMMAND_TYPES.SUBMIT_MINIGAME, { minigameId: mgId, answer });
    if (res?.ok) {
      this._applyPendingAction(res.result.grade);
    }
    this._renderGame();
  }

  _applyPendingAction(grade) {
    const pending = this.state.pendingAction;
    this.state.pendingAction = null;
    if (!pending) return;

    // Verification Scan 中のミニゲーム完了の場合
    const v = this._currentView();
    if (v?.verificationScan?.inProgress && !pending.commandType) {
      this._sendCommand(COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN, {
        passedTasks: grade !== MINIGAME_GRADES.FAIL,
      });
      return;
    }

    if (grade === MINIGAME_GRADES.FAIL) {
      sound.warning();
      this.state.consoleLines.push('[WARN] Gimmick FAILED.');
      this._pushToast('ギミック失敗（FAIL）。もう一度やり直してください。', true);
      return;
    }

    sound.success();
    const cmdRes = this._sendCommand(pending.commandType, { ...pending.payload, grade });
    if (!cmdRes?.ok) {
      this.state.consoleLines.push(`[ERR] ${cmdRes?.error || 'Command rejected'}`);
      this._pushToast(`実行不可: ${cmdRes?.error || '条件を確認してください'}`, true);
    } else {
      this.state.consoleLines.push(`[OK] ${pending.commandType} (${grade})`);
    }
  }

  _handleSymptomConsult(symptomKey) {
    const view = this._currentView();
    if (symptomKey === 'LAG') {
      this.winManager.open('win-taskmgr');
      this.state.assistAnswerJp =
        '「PCが重い・カクつく」症状です：ハッカーが偽プロセスを紛れ込ませている可能性があります。Task Manager を開き、赤文字で表示されている怪しいプロセスを選んで「End Task」を押してください。';
    } else if (symptomKey === 'ALERT') {
      this.winManager.open('win-threat');
      this.state.assistAnswerJp =
        '「警告通知が来た」症状です：通知元アプリまたは Threat Analyzer で原因を調査し、該当する防御ミニゲームをクリアして対処してください。対処後はすぐ元の作業に戻れます。';
    } else if (symptomKey === 'APP_ERR') {
      this.winManager.open('win-recovery');
      this.state.assistAnswerJp =
        '「アプリが固まった・404が出る」症状です：妨害を受けています。Recovery Center から復旧するか、時間が経つのを待ってください。';
    } else {
      const nextStep = this._computeNextStepGuide(view);
      this.state.assistAnswerJp = `現在の推奨ステップ：${nextStep.textJp}（推奨入力: ${nextStep.cmdHint}）`;
    }
    document.getElementById('assist-answer-box').textContent = this.state.assistAnswerJp;
  }

  _computeNextStepGuide(view) {
    if (!view) return { textJp: '待機中...', cmdHint: 'help' };

    if (view.self.lagActive) {
      return {
        textJp: '【優先対処】PCが重くなっています。Task Manager の赤文字プロセスを終了してください。',
        cmdHint: 'Task Manager -> 赤文字行 -> End Task',
      };
    }

    if (view.incidents && view.incidents.length > 0) {
      const inc = view.incidents[0];
      return {
        textJp: `【優先対処】警告（${inc.type}）が発生中。Threat Analyzer で調査して解除してください。`,
        cmdHint: 'Threat Analyzer -> 調査＆防御実行',
      };
    }

    if (view.self.team === TEAMS.HACKER) {
      if (!view.hackerCurrentNodeId) {
        return {
          textJp: 'マップで web-01 を選び、スキャン後に初期侵入を行ってください。',
          cmdHint: 'scan web-01  →  exploit web-01',
        };
      }
      const fileNode = view.nodes.find((n) => n.id === 'file-01');
      if (fileNode && fileNode.activeSessions > 0) {
        if (!view.hackerFiles?.locatedTargetFile) {
          return {
            textJp: 'file-01 に到達しました。機密ファイルを検索してください。',
            cmdHint: 'query',
          };
        }
        return {
          textJp: '機密ファイルを特定済み。外部へデータを持ち出してください。',
          cmdHint: 'exfil',
        };
      }
      const cur = view.nodes.find((n) => n.id === view.hackerCurrentNodeId);
      const nextId = cur?.neighbors?.includes('file-01') ? 'file-01' : (cur?.neighbors?.[0] || 'pc-01');
      return {
        textJp: `現在 ${view.hackerCurrentNodeId} に侵入中。隣の端末へ移動してください。`,
        cmdHint: `pivot ${nextId}`,
      };
    }

    // ホワイトハッカー側
    const unpatchedVisible = view.nodes.find((n) => n.holes && n.holes.length > 0);
    if (unpatchedVisible) {
      return {
        textJp: `${unpatchedVisible.id} の脆弱性にパッチを適用してください。`,
        cmdHint: `patch ${unpatchedVisible.id}`,
      };
    }
    return {
      textJp: '各ノードを監査して脆弱性や裏口を探し、最後に Verification Scan を実行してください。',
      cmdHint: `audit ${this.state.selectedNodeId}`,
    };
  }

  _processEngineEvents() {
    if (!this.engine) return;
    const events = this.engine.consumeEvents();
    const myTeam = this.state.teamChoice;

    for (const ev of events) {
      if (ev.seq <= this.state.seenEventSeq) continue;
      this.state.seenEventSeq = ev.seq;

      if (ev.type === 'MINIGAME_TIMEOUT' && ev.payload.playerId === this._myPlayerId()) {
        if (this.state.pendingAction) {
          this._applyPendingAction(MINIGAME_GRADES.FAIL);
        }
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

    this._setupIconsForTeam(view.self.team);

    // BSOD 5秒オーバーレイ
    const bsodEl = document.getElementById('bsod-overlay');
    if (view.self.bsodRemainingMs > 0) {
      bsodEl.classList.remove('hidden');
      document.getElementById('bsod-countdown').textContent = `${(view.self.bsodRemainingMs / 1000).toFixed(1)}s`;
    } else {
      bsodEl.classList.add('hidden');
    }

    // ステルス負荷プロセスによる操作遅延（カクつき）反映
    this.winManager.setLagEnabled(view.self.lagActive);
    const lagStatusEl = document.getElementById('hud-lag-status');
    if (lagStatusEl) {
      lagStatusEl.textContent = view.self.lagActive ? 'PC負荷: 高（動作遅延中）' : 'PC負荷: 正常';
      lagStatusEl.className = view.self.lagActive ? 'log-danger' : '';
    }

    // タスクバーのノイズ＆リソースメーター
    document.getElementById('hud-noise-val').textContent = `${view.noise.toFixed(0)}%`;
    const noiseBar = document.getElementById('hud-noise-fill');
    noiseBar.style.width = `${Math.min(100, view.noise)}%`;
    noiseBar.className = 'meter-fill' + (view.noise >= 70 ? ' danger' : view.noise >= 35 ? ' warn' : '');

    document.getElementById('hud-res-val').textContent = `${view.self.resource}/${view.self.maxResource}`;
    const resBar = document.getElementById('hud-res-fill');
    const resPct = Math.max(0, Math.min(100, (view.self.resource / view.self.maxResource) * 100));
    resBar.style.width = `${resPct}%`;

    // アプリ妨害（404 / 応答なし）バッジ更新
    const disrupted = view.self.disruptedApps || {};
    for (const appId of Object.values(APPS)) {
      const badge = document.getElementById(`badge-${appId}`);
      const isBad = Boolean(disrupted[appId]);
      if (badge) badge.classList.toggle('hidden', !isBad);
    }

    const qtSpan = document.getElementById('qt-target-node');
    if (qtSpan) qtSpan.textContent = this.state.selectedNodeId;

    // 左上 MISSION OBJECTIVES パネル
    this._renderMissionHud(view);

    // ネットワークマップ
    this._renderMap(view);

    // ターミナルログ
    const termOut = document.getElementById('console-log-output');
    const combinedLogs = [
      ...this.state.consoleLines.slice(-15).map((line) => `<div>${escapeHtml(line)}</div>`),
      ...(view.logs || []).slice(-15).map((l) => {
        const cls = l.level === 'WARN' ? 'log-warn' : l.level === 'ERROR' ? 'log-danger' : '';
        return `<div class="${cls}">[${l.nodeId}] ${escapeHtml(l.text)}</div>`;
      }),
    ];
    termOut.innerHTML = combinedLogs.join('');
    termOut.scrollTop = termOut.scrollHeight;

    // Task Manager プロセス一覧
    this._renderTaskManager(view);

    // Threat Analyzer / インシデント一覧
    this._renderThreatAnalyzer(view);

    // チームメール一覧
    this._renderTeamMails(view);

    // ミニゲームモーダル更新
    this.mgRenderer.render(view.activeMinigame, view.elapsedMs);
  }

  _renderMissionHud(view) {
    const sig = JSON.stringify(view.mission?.objectives || []) + '|' + (view.self.lagActive ? 1 : 0) + '|' + (view.incidents?.length || 0);
    if (sig === this.cache.missionSig) return;
    this.cache.missionSig = sig;

    const next = this._computeNextStepGuide(view);
    document.getElementById('mission-next-text').textContent = next.textJp;
    document.getElementById('mission-next-cmd').textContent = next.cmdHint;

    const listEl = document.getElementById('mission-obj-list');
    const objs = view.mission?.objectives || [];
    const doneCount = objs.filter((o) => o.completed).length;
    document.getElementById('mission-progress-text').textContent = `進行度: ${doneCount} / ${objs.length}`;

    listEl.innerHTML = objs
      .map(
        (o) =>
          `<div class="objective-item ${o.completed ? 'done' : ''}">${o.completed ? '[完了]' : '[未達]'} ${escapeHtml(o.labelJp)}</div>`
      )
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
    if (!svg) return;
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
          <text class="net-node-sub" x="6" y="31">${n.ip} ${n.holes.length ? 'H:' + n.holes.length : ''}</text>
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
    const sumEl = document.getElementById('selected-node-text');
    if (selNode && sumEl) {
      sumEl.textContent = `選択中: ${selNode.id} (${selNode.hostname} / ${selNode.ip}) ${selNode.isolated ? '[隔離中]' : ''}`;
    }
  }

  _renderTaskManager(view) {
    const procs = view.processes || [];
    const sig = JSON.stringify(procs);
    if (sig === this.cache.procsSig) return;
    this.cache.procsSig = sig;

    const tbody = document.getElementById('taskmgr-tbody');
    if (!tbody) return;
    tbody.innerHTML = procs
      .map(
        (p) => `
        <tr class="${p.isRogue ? 'proc-rogue' : ''}">
          <td>${p.pid}</td>
          <td>${escapeHtml(p.name)}${p.isRogue ? ' [SUSPICIOUS]' : ''}</td>
          <td>${p.cpu}%</td>
          <td><button type="button" class="os-btn ${p.isRogue ? 'danger-btn' : ''}" data-kill-pid="${p.pid}">End Task</button></td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('[data-kill-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        const res = this._sendCommand(COMMAND_TYPES.KILL_PROCESS, { pid: Number(btn.dataset.killPid) });
        if (res?.result?.killedRogue) {
          this._pushToast('怪しいプロセスを終了し、PCの動作が回復しました！', false);
        } else {
          this._pushToast('通常プロセスを終了しました。赤文字の怪しいプロセスを探してください。', true);
        }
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
    if (!box) return;
    if (list.length === 0) {
      box.innerHTML = '<div class="jp-guide">現在未解決の重大インシデントはありません。</div>';
      return;
    }

    box.innerHTML = list
      .map(
        (inc) => `
        <div class="mini-card" style="margin-bottom:6px;">
          <div><strong>[${inc.type}]</strong> ${inc.escalated ? '<span class="log-danger">[被害拡大中]</span>' : ''}</div>
          <div class="jp-guide" style="font-size:12px;">${
            inc.investigated ? escapeHtml(inc.clueJp || '') : '詳細未調査：まず「調査する」を押して原因を確認してください。'
          }</div>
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
        sound.uiClick();
        this._sendCommand(COMMAND_TYPES.INVESTIGATE_INCIDENT, { incidentId: btn.dataset.invInc });
        this.cache.incidentsSig = '';
        this._renderGame();
      });
    });

    box.querySelectorAll('[data-res-inc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        const incId = btn.dataset.resInc;
        const mgType = btn.dataset.resMg;
        this.state.pendingAction = {
          commandType: COMMAND_TYPES.RESOLVE_INCIDENT,
          payload: { incidentId: incId },
          minigameType: mgType,
        };
        this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: mgType });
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
    if (!listEl) return;
    if (mails.length === 0) {
      listEl.innerHTML = '<div class="jp-guide">受信メールはありません。2v2連携や作戦連絡に使えます。</div>';
      return;
    }

    listEl.innerHTML = mails
      .map(
        (m) => `
        <div class="mini-card" style="margin-bottom:6px;">
          <div style="font-size:11px; color:var(--fg-warn);">From: ${escapeHtml(m.senderName)} &lt;${escapeHtml(m.senderAddr)}&gt;</div>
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
    document.getElementById('result-title').textContent = isWin ? 'VICTORY // 勝利達成' : 'DEFEAT // 任務終了';
    document.getElementById('result-reason').textContent = `勝因: ${view.winReason || 'MATCH_END'} | 経過時間: ${Math.floor(view.elapsedMs / 1000)}秒`;

    const reward = isWin ? BALANCE.REWARD_WIN_COINS : 25;
    this.profile.coins += reward;
    saveProfile(this.profile);
    document.getElementById('result-coins').textContent = `+${reward} COINS（所持: ${this.profile.coins} COINS）`;
    this._showScreen('RESULT');
  }

  _renderSkinsScreen() {
    document.getElementById('skins-coins-val').textContent = String(this.profile.coins);
    const listEl = document.getElementById('skins-list');
    listEl.innerHTML = SKINS.map((s) => {
      const owned = this.profile.ownedSkins.includes(s.id);
      const eqH = this.profile.equippedHackerSkin === s.id;
      const eqD = this.profile.equippedDefenderSkin === s.id;
      return `
        <div class="mini-card">
          <div><strong>${escapeHtml(s.name)}</strong> [${s.rarity}]</div>
          <div style="font-size:11px; margin:4px 0;">${owned ? '所持済み' : '未所持（ガチャで獲得）'}</div>
          ${
            owned
              ? `<button type="button" class="os-btn" data-equip-h="${s.id}">${eqH ? '★Hacker装備中' : 'Hackerに装備'}</button>
                 <button type="button" class="os-btn" data-equip-d="${s.id}">${eqD ? '★Defender装備中' : 'Defenderに装備'}</button>`
              : ''
          }
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-equip-h]').forEach((b) => {
      b.addEventListener('click', () => {
        this.profile.equippedHackerSkin = b.dataset.equipH;
        saveProfile(this.profile);
        this._applySkin(TEAMS.HACKER);
        this._renderSkinsScreen();
      });
    });

    listEl.querySelectorAll('[data-equip-d]').forEach((b) => {
      b.addEventListener('click', () => {
        this.profile.equippedDefenderSkin = b.dataset.equipD;
        saveProfile(this.profile);
        this._applySkin(TEAMS.DEFENDER);
        this._renderSkinsScreen();
      });
    });
  }

  _rollSkinGacha() {
    const cost = 300;
    if (this.profile.coins < cost) {
      document.getElementById('gacha-result-text').textContent = 'コインが足りません（1回 300 COINS）。';
      return;
    }
    this.profile.coins -= cost;

    const r = Math.random();
    let rarity = 'COMMON';
    if (r < 0.03) rarity = 'LEGENDARY';
    else if (r < 0.15) rarity = 'EPIC';
    else if (r < 0.40) rarity = 'RARE';

    const pool = SKINS.filter((s) => s.rarity === rarity);
    const picked = pool[Math.floor(Math.random() * pool.length)] || SKINS[0];

    let msg = `獲得: ${picked.name} (${rarity})`;
    if (this.profile.ownedSkins.includes(picked.id)) {
      const refund = 75;
      this.profile.coins += refund;
      msg += ` — 重複のため +${refund} COINS 還元！`;
    } else {
      this.profile.ownedSkins.push(picked.id);
    }

    saveProfile(this.profile);
    document.getElementById('gacha-result-text').textContent = msg;
    this._renderSkinsScreen();
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

window.addEventListener('DOMContentLoaded', () => {
  new ZeroTrustApp();
});
