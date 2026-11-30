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
  { winId: 'win-threat', appId: APPS.THREAT_ANALYZER, glyph: '🛡️', label: 'Security Center' },
  { winId: 'win-edge', appId: 'EDGE', glyph: '🌐', label: 'Microsoft Edge' },
  { winId: 'win-mail', appId: APPS.TEAM_MAIL, glyph: '✉️', label: 'メール' },
  { winId: 'win-explorer', appId: 'EXPLORER', glyph: '📁', label: 'エクスプローラー' },
  { winId: 'win-netmon', appId: APPS.NETWORK_MONITOR, glyph: '📡', label: '通信モニター' },
  { winId: 'win-notepad', appId: 'NOTEPAD', glyph: '📝', label: 'メモ帳' },
  { winId: 'win-calc', appId: 'CALC', glyph: '🧮', label: '電卓' },
  { winId: 'win-taskmgr', appId: APPS.TASK_MANAGER, glyph: '📊', label: 'タスク マネージャー' },
  { winId: 'win-assist', appId: APPS.TECH_ASSIST, glyph: '💬', label: 'トラブル相談' },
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
      gameMode: GAME_MODES.PORT_HACK_MODE,
      teamChoice: TEAMS.HACKER,
      difficulty: DIFFICULTIES.NORMAL,
      customSeed: '',
      pendingAction: null,
      seenEventSeq: 0,
      seenNotifIds: new Set(),
      consoleLines: [
        'Microsoft Windows [Version 10.0.22631.4460]',
        '(c) Microsoft Corporation. All rights reserved.',
        '',
        '左上の MISSION OBJECTIVES を見て、この黒い画面に直接コマンドを打ち込んで Enter を押してください。',
      ],
      cmdHistory: [],
      cmdHistoryIdx: -1,
      explorerDir: 'docs',
      calcExpr: '',
      edgeSourceVisible: false,
      mailHeaderVisible: false,
      netmonTick: 0,
      ws: null,
      roomCode: '',
      onlinePlayerId: null,
      onlineView: null,
    };

    this.cache = {
      iconsMounted: false,
      missionSig: '',
      intelSig: '',
      procsSig: '',
      mailsSig: '',
      incidentsSig: '',
      intrusionSig: '',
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

    document.getElementById('btn-win11-start').addEventListener('click', (e) => {
      e.stopPropagation();
      sound.uiClick();
      startMenu.classList.toggle('hidden');
      ctxMenu.classList.add('hidden');
    });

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
        else if (act === 'refresh') this._pushToast('デスクトップを更新しました。', false);
      });
    });

    const searchInput = document.getElementById('taskbar-search');
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const q = searchInput.value.trim().toLowerCase();
      if (!q) return;
      const found = DESKTOP_APPS.find((a) => a.label.toLowerCase().includes(q));
      if (found) {
        this._openAppWindow(found.winId);
        searchInput.value = '';
      } else {
        this._pushToast(`「${q}」に一致するアプリが見つかりません。`, false);
      }
    });

    document.getElementById('btn-start-exit').addEventListener('click', () => {
      startMenu.classList.add('hidden');
      this._stopDesktopLoop();
      this._showScreen('MODE');
    });

    document.querySelectorAll('[data-wp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wp = btn.dataset.wp;
        desktopEl.classList.remove('wp-bloom', 'wp-sunset', 'wp-dark');
        desktopEl.classList.add(wp);
        document.body.classList.remove('wp-bloom', 'wp-sunset', 'wp-dark');
        document.body.classList.add(wp);
      });
    });

    // 電卓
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

    // IP探しルート1: Microsoft Edge（ソースを表示 → 赤文字でIP判明）
    document.getElementById('btn-edge-source').addEventListener('click', () => {
      sound.uiClick();
      const v = this._currentView();
      const ip = v?.targetIntel?.ip || '10.0.1.10';
      this.state.edgeSourceVisible = !this.state.edgeSourceVisible;
      const body = document.getElementById('edge-page-body');
      if (this.state.edgeSourceVisible) {
        body.innerHTML = `
          <div style="font-family:var(--font-mono); font-size:12px;">
            &lt;html&gt;&lt;head&gt;&lt;title&gt;CORP.LOCAL&lt;/title&gt;&lt;/head&gt;<br>
            &lt;body&gt;<br>
            &nbsp;&nbsp;<span class="clue-red">&lt;!-- 開発者メモ: テスト用サーバーIP = ${escapeHtml(ip)} --&gt;</span><br>
            &nbsp;&nbsp;&lt;h1&gt;CORP.LOCAL 公式サイト&lt;/h1&gt;<br>
            &lt;/body&gt;&lt;/html&gt;
          </div>
        `;
        this._markIpDiscovered('Microsoft Edge のソース表示');
      } else {
        body.innerHTML = '<strong>CORP.LOCAL 公式サイト</strong><p class="jp-guide">ようこそ CORP.LOCAL へ。右上の「ソースを表示」を押すとHTMLソースを確認できます。</p>';
      }
    });

    document.getElementById('btn-edge-go').addEventListener('click', () => {
      this.state.edgeSourceVisible = false;
      const url = document.getElementById('edge-url-input').value.trim();
      const body = document.getElementById('edge-page-body');
      if (url.includes('corp.local')) {
        body.innerHTML = '<strong>CORP.LOCAL 公式サイト</strong><p class="jp-guide">ようこそ CORP.LOCAL へ。右上の「ソースを表示」を押すとHTMLソースを確認できます。</p>';
      } else {
        body.innerHTML = '<strong>404 Not Found</strong><p class="jp-guide">ページが見つかりませんでした。</p>';
      }
    });

    // 黒いCMD画面のどこをクリックしても直接打ち込めるようにフォーカス＋↑↓履歴対応
    const cmdArea = document.getElementById('cmd-terminal-area');
    const cmdInput = document.getElementById('input-console-cmd');
    if (cmdArea && cmdInput) {
      cmdArea.addEventListener('click', () => cmdInput.focus());
      cmdInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' && this.state.cmdHistory.length > 0) {
          e.preventDefault();
          this.state.cmdHistoryIdx = Math.max(0, this.state.cmdHistoryIdx - 1);
          cmdInput.value = this.state.cmdHistory[this.state.cmdHistoryIdx] || '';
        } else if (e.key === 'ArrowDown' && this.state.cmdHistory.length > 0) {
          e.preventDefault();
          this.state.cmdHistoryIdx = Math.min(this.state.cmdHistory.length, this.state.cmdHistoryIdx + 1);
          cmdInput.value = this.state.cmdHistory[this.state.cmdHistoryIdx] || '';
        }
      });
    }

    // Windows 11 エクスプローラー（左サイドバー＆上へボタン）
    document.querySelectorAll('[data-exp-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this.state.explorerDir = btn.dataset.expDir;
        this._renderExplorer();
      });
    });
    const upBtn = document.getElementById('exp-btn-up');
    if (upBtn) {
      upBtn.addEventListener('click', () => {
        sound.uiClick();
        this.state.explorerDir = 'thispc';
        this._renderExplorer();
      });
    }
  }

  _markIpDiscovered(routeName) {
    const v = this._currentView();
    if (v && v.self.team === TEAMS.HACKER && !v.targetIntel?.ipDiscovered) {
      this._sendCommand(COMMAND_TYPES.HACKER_DISCOVER_IP, {});
      this._pushToast(`🎯 ${routeName} からターゲットIP（${v.targetIntel.ip}）を特定しました！`, false);
      this.cache.missionSig = '';
      this.cache.intelSig = '';
      this._renderGame();
    }
  }

  _openAppWindow(winId) {
    this.winManager.open(winId);
    if (winId === 'win-console') {
      const v = this._currentView();
      if (v && v.self.team === TEAMS.HACKER && !v.targetIntel?.consoleOpened) {
        this._sendCommand(COMMAND_TYPES.HACKER_OPEN_CONSOLE, {});
        this.cache.missionSig = '';
        this._renderGame();
      }
    }
    if (winId === 'win-console') {
      setTimeout(() => document.getElementById('input-console-cmd')?.focus(), 20);
    }
    if (winId === 'win-threat') {
      const v = this._currentView();
      if (v && v.self.team === TEAMS.DEFENDER && !v.defenderProgress?.securityCenterOpened) {
        this._sendCommand(COMMAND_TYPES.DEFENDER_OPEN_SECURITY_CENTER, {});
        this.cache.missionSig = '';
        this._renderGame();
      }
    }
    if (winId === 'win-explorer') {
      this._renderExplorer();
    }
    if (winId === 'win-netmon') {
      this._markIpDiscovered('通信モニター');
    }
  }


  _renderExplorer() {
    const dir = this.state.explorerDir || 'docs';
    const v = this._currentView();
    const ip = v?.targetIntel?.ip || '10.0.1.10';
    const tbody = document.getElementById('explorer-file-list');
    const addr = document.getElementById('explorer-address-bar');
    const status = document.getElementById('explorer-statusbar');
    if (!tbody || !addr || !status) return;

    document.querySelectorAll('.explorer-side-item').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.expDir === dir);
    });

    const dirMap = {
      home: {
        path: 'ホーム',
        items: [
          { icon: '📁', name: 'デスクトップ', date: '2026/11/30 10:00', type: 'ファイル フォルダー', size: '', openDir: 'desktop' },
          { icon: '📁', name: 'ドキュメント', date: '2026/11/30 10:05', type: 'ファイル フォルダー', size: '', openDir: 'docs' },
          { icon: '📁', name: 'ダウンロード', date: '2026/11/30 10:12', type: 'ファイル フォルダー', size: '', openDir: 'downloads' },
          { icon: '📄', name: 'target_info.txt', date: '2026/11/30 10:15', type: 'テキスト ドキュメント', size: '1 KB', isClue: true },
        ],
      },
      desktop: {
        path: 'PC > デスクトップ',
        items: [
          { icon: '💻', name: 'Attack Console.lnk', date: '2026/11/30 09:00', type: 'ショートカット', size: '2 KB', openWin: 'win-console' },
          { icon: '🌐', name: 'Microsoft Edge.lnk', date: '2026/11/30 09:00', type: 'ショートカット', size: '2 KB', openWin: 'win-edge' },
          { icon: '✉️', name: 'メール.lnk', date: '2026/11/30 09:00', type: 'ショートカット', size: '2 KB', openWin: 'win-mail' },
        ],
      },
      downloads: {
        path: 'PC > ダウンロード',
        items: [
          { icon: '📦', name: 'port_scanner_v2.zip', date: '2026/11/29 22:10', type: '圧縮 (zip 形式) フォルダー', size: '412 KB' },
          { icon: '📄', name: 'readme_commands.txt', date: '2026/11/29 22:11', type: 'テキスト ドキュメント', size: '2 KB', noteText: 'コマンド一覧:\nlookup corp.local\nscan <IP>\nbreach <PORT>\ndownload PROJECT_ZERO.enc' },
        ],
      },
      docs: {
        path: 'PC > ドキュメント',
        items: [
          { icon: '📄', name: 'target_info.txt', date: '2026/11/30 10:15', type: 'テキスト ドキュメント', size: '1 KB', isClue: true },
          { icon: '📄', name: 'memo.txt', date: '2026/11/28 18:30', type: 'テキスト ドキュメント', size: '1 KB', noteText: 'メモ帳に自由にメモを残せます。' },
        ],
      },
      pictures: {
        path: 'PC > ピクチャ',
        items: [
          { icon: '🖼️', name: 'wallpaper_bloom.png', date: '2026/11/01 12:00', type: 'PNG ファイル', size: '1,240 KB' },
        ],
      },
      thispc: {
        path: 'PC > ローカル ディスク (C:)',
        items: [
          { icon: '📁', name: 'Users', date: '2026/10/01 09:00', type: 'ファイル フォルダー', size: '', openDir: 'docs' },
          { icon: '📁', name: 'Windows', date: '2026/10/01 09:00', type: 'ファイル フォルダー', size: '' },
          { icon: '📁', name: 'Program Files', date: '2026/10/01 09:00', type: 'ファイル フォルダー', size: '' },
        ],
      },
      target: {
        path: 'PC > 取得ファイル',
        items: v?.targetIntel?.breachedAllPorts
          ? [{ icon: '🔐', name: v.targetIntel.secretFileName, date: '2026/11/30 現在', type: 'ENC ファイル', size: `${v.targetIntel.downloadProgress}% 完了` }]
          : [],
      },
    };

    const spec = dirMap[dir] || dirMap.docs;
    addr.textContent = spec.path;
    status.textContent = `${spec.items.length} 個の項目`;

    if (spec.items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="color:var(--win-text-muted); padding:16px; text-align:center;">このフォルダーは空です。</td></tr>';
      return;
    }

    tbody.innerHTML = spec.items
      .map(
        (it, idx) => `
        <tr class="explorer-row" data-exp-idx="${idx}">
          <td>${it.icon} ${it.isClue ? `<span class="clue-red">${escapeHtml(it.name)}</span>` : escapeHtml(it.name)}</td>
          <td>${escapeHtml(it.date)}</td>
          <td>${escapeHtml(it.type)}</td>
          <td>${escapeHtml(it.size)}</td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('.explorer-row').forEach((row) => {
      row.addEventListener('click', () => {
        sound.uiClick();
        const item = spec.items[Number(row.dataset.expIdx)];
        if (!item) return;
        if (item.openDir) {
          this.state.explorerDir = item.openDir;
          this._renderExplorer();
        } else if (item.openWin) {
          this._openAppWindow(item.openWin);
        } else if (item.isClue) {
          const note = document.getElementById('notepad-textarea');
          if (note) {
            note.value = `【BOSSからの事前調査メモ】\n対象企業: corp.local\n入口サーバーIP: ${ip}\n\n※ コマンド プロンプトに「scan ${ip}」と入力して Enter を押せ。`;
          }
          this.winManager.open('win-notepad');
          this._markIpDiscovered('エクスプローラーの target_info.txt');
        } else if (item.noteText) {
          const note = document.getElementById('notepad-textarea');
          if (note) note.value = item.noteText;
          this.winManager.open('win-notepad');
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

  _initPracticeMatch() {
    const seed = this.state.customSeed || `zt-${Date.now().toString(36)}`;
    this.state.pendingAction = null;
    this.state.seenEventSeq = 0;
    this.state.seenNotifIds.clear();
    this.state.edgeSourceVisible = false;
    this.state.mailHeaderVisible = false;
    this.cache.missionSig = '';
    this.cache.intelSig = '';
    this.cache.procsSig = '';
    this.cache.mailsSig = '';
    this.cache.incidentsSig = '';
    this.cache.logsSig = '';

    const isHacker = this.state.teamChoice === TEAMS.HACKER;
    const myId = isHacker ? 'p-hacker' : 'p-defender';
    const cpuId = isHacker ? 'p-defender' : 'p-hacker';

    const players = [
      { id: myId, name: this.state.nickname, role: isHacker ? ROLES.OPERATOR : ROLES.RESPONDER, isCpu: false },
      { id: cpuId, name: `CPU_${this.state.difficulty}`, role: isHacker ? ROLES.RESPONDER : ROLES.OPERATOR, isCpu: true },
    ];

    this.engine = new GameEngine({ seed, format: this.state.format, mode: this.state.gameMode, players });
    this.cpuList = players
      .filter((p) => p.isCpu)
      .map((p) => new CpuController({ playerId: p.id, role: p.role, difficulty: this.state.difficulty, seed }));
  }

  _myPlayerId() {
    return this.state.teamChoice === TEAMS.HACKER ? 'p-hacker' : 'p-defender';
  }

  _currentView() {
    return this.engine ? this.engine.getViewFor(this._myPlayerId()) : null;
  }

  _sendCommand(type, payload = {}) {
    if (!this.engine) return { ok: false, error: 'NO_ENGINE' };
    return this.engine.dispatch({ playerId: this._myPlayerId(), type, payload });
  }

  _playBriefing() {
    const term = document.getElementById('briefing-term-text');
    const dir = document.getElementById('briefing-directive');
    const btn = document.getElementById('btn-launch-desktop');
    dir.classList.add('hidden');
    btn.disabled = true;

    const text = [
      '> BOOTING CLEAN WINDOWS 11 DESKTOP...',
      `> TARGET: corp.local (IP未特定 — 自分で調査せよ)`,
      '> OBJECTIVE: 機密ファイル PROJECT_ZERO.enc を奪取／防衛せよ [OK]',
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
        document.getElementById('brief-mission-text').textContent =
          this.state.teamChoice === TEAMS.HACKER
            ? 'ただのWindowsデスクトップから開始し、相手のIPを突き止め、ポートを突破して機密ファイル「PROJECT_ZERO.enc」を100%抜き取れ。'
            : 'ハッカーの侵入と機密ファイル「PROJECT_ZERO.enc」の抜き取りを阻止し、システムを守り切れ。';
        document.getElementById('brief-restriction-text').textContent = '転送中は防衛側が通信遮断や偽プロセスで妨害してくる。';
        document.getElementById('brief-bonus-text').textContent = '左上の指示に従って自分の手で操作しよう。';
        dir.classList.remove('hidden');
        btn.disabled = false;
      }
    }, 15);
  }

  _startDesktopLoop() {
    this._stopDesktopLoop();
    this._mountDesktopIconsAndApps();
    document.getElementById('start-user-label').textContent = `👤 ${this.state.nickname}`;
    const pfx = document.getElementById('cmd-prompt-prefix');
    if (pfx) pfx.textContent = `C:\\Users\\${this.state.nickname}>`;

    // ★ v0.5.0: 試合開始直後はウィンドウを1つも開かない「ただの Windows 11 デスクトップ」から開始！
    for (const win of this.winManager.windows.values()) {
      this.winManager.close(win.id);
    }

    this._renderGame();

    this.loopTimer = setInterval(() => {
      try {
        if (this.engine && this.engine.status === 'RUNNING') {
          this.engine.step(TICK_INTERVAL_MS);
          for (const cpu of this.cpuList) cpu.update(this.engine);
          this._processEngineEvents();
        }
        this.state.netmonTick += 1;
        if (this.state.netmonTick % 20 === 0) {
          this._appendNetmonLine();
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

  _appendNetmonLine() {
    const el = document.getElementById('netmon-stream');
    const v = this._currentView();
    if (!el || !v) return;
    const isTarget = this.state.netmonTick % 60 === 0;
    const line = document.createElement('div');
    if (isTarget) {
      line.innerHTML = `<span class="clue-red">[TARGET] TCP corp.local (${escapeHtml(v.targetIntel.ip)}) -> 通信検知</span>`;
    } else {
      line.textContent = `[OK] UDP 192.168.1.${(this.state.netmonTick % 40) + 2} -> dns.local heartbeat`;
    }
    el.appendChild(line);
    while (el.children.length > 14) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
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
        this._openAppWindow(btn.dataset.openWin);
      });
    });

    // Security Center（防衛側コントロール）
    const defBox = document.getElementById('defender-controls-box');
    defBox.innerHTML = `
      <div style="font-weight:700; margin-bottom:6px;">防衛アクション（ホワイトハッカーの作業）</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button type="button" class="os-btn danger-btn" id="btn-def-shutdown">🔌 敵PCを強制シャットダウン (CD 6秒)</button>
        <button type="button" class="os-btn primary" id="btn-def-audit">🔍 社内サーバーを点検（弱点を探す）</button>
        <button type="button" class="os-btn primary" id="btn-def-patch">🔧 見つかった弱点を修正（パッチ）</button>
        <button type="button" class="os-btn danger-btn" id="btn-def-cut">✂️ ファイル転送を強制遮断</button>
        <button type="button" class="os-btn" id="btn-def-counter">🐌 敵PCに偽プロセス注入（遅延）</button>
        <button type="button" class="os-btn" id="btn-def-trace">📡 逆探知 (Trace)</button>
      </div>
    `;
    defBox.querySelector('#btn-def-shutdown').addEventListener('click', () => {
      sound.uiClick();
      const res = this._sendCommand(COMMAND_TYPES.LAUNCH_CYBER_ACTION, { actionId: 'SKILL_FORCE_SHUTDOWN' });
      if (res?.ok) {
        this._pushToast('🔌 ブラックハッカーのPCを強制シャットダウン（4秒間停止）させました！', false);
      } else {
        this._pushToast(`強制シャットダウン不可: ${res?.error === 'ON_COOLDOWN' ? 'クールダウン中（6秒）' : res?.error}`, true);
      }
      this._renderGame();
    });
    defBox.querySelector('#btn-def-audit').addEventListener('click', () => {
      sound.uiClick();
      const v = this._currentView();
      const nodeId = v?.defenderProgress?.nextAuditNodeId || 'web-01';
      this.state.pendingAction = {
        commandType: COMMAND_TYPES.DEFENDER_AUDIT_NODE,
        payload: { nodeId },
        minigameType: MINIGAME_TYPES.HACKING_DEVICE,
      };
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: MINIGAME_TYPES.HACKING_DEVICE });
      this._renderGame();
    });
    defBox.querySelector('#btn-def-patch').addEventListener('click', () => {
      sound.uiClick();
      const v = this._currentView();
      const dp = v?.defenderProgress;
      if (!dp?.nextPatchNodeId || !dp?.nextPatchHoleId) {
        this._pushToast('修正できる弱点がまだ見つかっていません。先に「社内サーバーを点検」を押してください。', true);
        return;
      }
      this.state.pendingAction = {
        commandType: COMMAND_TYPES.DEFENDER_PATCH_HOLE,
        payload: { nodeId: dp.nextPatchNodeId, holeId: dp.nextPatchHoleId },
        minigameType: MINIGAME_TYPES.LIGHTS_OUT,
      };
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: MINIGAME_TYPES.LIGHTS_OUT });
      this._renderGame();
    });
    defBox.querySelector('#btn-def-cut').addEventListener('click', () => {
      const res = this._sendCommand(COMMAND_TYPES.DEFENDER_CUT_DOWNLOAD, {});
      this._pushToast(res?.ok ? 'ハッカーのファイル転送を遮断しました！' : `遮断不可: ${res?.error}`, !res?.ok);
    });
    defBox.querySelector('#btn-def-counter').addEventListener('click', () => {
      const res = this._sendCommand(COMMAND_TYPES.LAUNCH_CYBER_ACTION, { actionId: 'SKILL_COUNTERMEASURE' });
      this._pushToast(res?.ok ? '敵PCに偽プロセスを送り込みました！' : `実行不可: ${res?.error}`, !res?.ok);
    });
    defBox.querySelector('#btn-def-trace').addEventListener('click', () => {
      const res = this._sendCommand(COMMAND_TYPES.LAUNCH_CYBER_ACTION, { actionId: 'SKILL_TRACE' });
      this._pushToast(res?.ok ? '逆探知トレースを開始しました！' : `実行不可: ${res?.error}`, !res?.ok);
    });
  }

  _handleConsoleCommand(raw) {
    this.state.cmdHistory.push(raw);
    this.state.cmdHistoryIdx = this.state.cmdHistory.length;
    this.state.consoleLines.push(`C:\\Users\\${this.state.nickname}>${raw}`);
    const parts = raw.trim().split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const arg1 = parts[1];
    const v = this._currentView();
    if (!v) return;

    if (cmd === 'cls' || cmd === 'clear') {
      this.state.consoleLines = [];
      this.cache.logsSig = '';
      this._renderGame();
      return;
    }
    if (cmd === 'help') {
      this.state.consoleLines.push('コマンド: lookup corp.local | scan <IP> | breach <PORT> | download PROJECT_ZERO.enc');
      this._renderGame();
      return;
    }

    if (cmd === 'lookup') {
      this._markIpDiscovered('lookup コマンド');
      this.state.consoleLines.push(`[OK] corp.local のIPアドレスを発見: ${v.targetIntel.ip}`);
      this._renderGame();
      return;
    }

    if (cmd === 'scan') {
      const ip = arg1 || '';
      if (ip !== v.targetIntel.ip) {
        this.state.consoleLines.push(`[エラー] IPアドレスが正しくありません。まずは赤文字のIPを探して「scan <IP>」と打ってください。`);
        this._renderGame();
        return;
      }
      this.state.pendingAction = {
        commandType: COMMAND_TYPES.HACKER_SCAN_IP,
        payload: { ip },
        minigameType: MINIGAME_TYPES.HACKING_DEVICE,
      };
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: MINIGAME_TYPES.HACKING_DEVICE });
      this._renderGame();
      return;
    }

    if (cmd === 'breach') {
      const port = Number(arg1);
      const portObj = (v.targetIntel.ports || []).find((p) => p.port === port);
      if (!portObj) {
        this.state.consoleLines.push(`[エラー] ポート ${arg1 || '?'} は見つかりません。先に scan で開いているポート番号を確認してください。`);
        this._renderGame();
        return;
      }
      const mgPool = [MINIGAME_TYPES.LAPTOP_HACK, MINIGAME_TYPES.LIGHTS_OUT, MINIGAME_TYPES.GRID_MEMORY];
      const mgType = mgPool[(port % mgPool.length)];
      this.state.pendingAction = {
        commandType: COMMAND_TYPES.HACKER_BREACH_PORT,
        payload: { port },
        minigameType: mgType,
      };
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, { minigameType: mgType });
      this._renderGame();
      return;
    }

    if (cmd === 'download') {
      const res = this._sendCommand(COMMAND_TYPES.HACKER_START_DOWNLOAD, {});
      if (!res?.ok) {
        this.state.consoleLines.push(`[エラー] ${res?.error}`);
      } else {
        this.state.consoleLines.push(`[転送開始] ${v.targetIntel.secretFileName} の抜き取りを開始しました！100%まで守り切れ！`);
      }
      this._renderGame();
      return;
    }

    this.state.consoleLines.push(`[エラー] 不明なコマンド「${cmd}」。左上の MISSION OBJECTIVES を見て入力してください。`);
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
      this._sendCommand(COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN, { passedTasks: grade !== MINIGAME_GRADES.FAIL });
      return;
    }

    if (grade === MINIGAME_GRADES.FAIL) {
      sound.warning();
      this._pushToast('ギミック失敗（FAIL）。もう一度コマンドを入力して挑戦してください！', true);
      return;
    }

    sound.success();
    const cmdRes = this._sendCommand(pending.commandType, { ...pending.payload, grade });
    if (!cmdRes?.ok) {
      this._pushToast(`実行不可: ${cmdRes?.error}`, true);
    } else {
      this.state.consoleLines.push(`[成功] 突破に成功しました！`);
      this.cache.missionSig = '';
      this.cache.intelSig = '';
    }
  }

  _handleSymptomConsult(key) {
    const view = this._currentView();
    let msg = '';
    if (key === 'LAG') {
      this._openAppWindow('win-taskmgr');
      msg = 'PCが重いときは「タスク マネージャー」を開き、赤文字の怪しいプロセスを「タスクの終了」で消してください！';
    } else if (key === 'ALERT') {
      this._openAppWindow('win-threat');
      msg = '警告通知が来たら「Security Center」で調査・防御を行ってください。';
    } else {
      const next = this._computeNextStepGuide(view);
      msg = `今やるべきこと：${next.textJp}`;
    }
    document.getElementById('assist-answer-box').textContent = msg;
  }

  _computeNextStepGuide(view) {
    if (!view) return { textJp: '待機中...', cmdHint: '-' };

    if (view.self.lagActive) {
      return {
        textJp: '【緊急】敵の偽プロセスでPCが重くなっています！デスクトップの「タスク マネージャー」を開き、赤文字の行を終了してください。',
        cmdHint: 'タスク マネージャー → 赤文字 → タスクの終了',
      };
    }

    if (view.incidents && view.incidents.length > 0) {
      return {
        textJp: `【警告】敵から妨害（${view.incidents[0].type}）を受けています！「Security Center」を開いて解除してください。`,
        cmdHint: 'Security Center → 調査する → 防御実行',
      };
    }

    const ti = view.targetIntel;
    if (view.self.team === TEAMS.HACKER) {
      if (!ti.consoleOpened) {
        return {
          textJp: 'STEP 1: まずはデスクトップ左側の「💻 Attack Console」をクリックして起動してください。',
          cmdHint: 'デスクトップの「Attack Console」を開く',
        };
      }
      if (!ti.ipDiscovered) {
        return {
          textJp: 'STEP 2: 相手のIPアドレスを見つけよう！Edge（ソースを表示）/ メール（詳細ヘッダー）/ エクスプローラー（ドキュメント）/ 通信モニター のどこかに「赤文字のIP」があります（lookup corp.local でも可）。',
          cmdHint: '赤文字のIPを探す（または lookup corp.local）',
        };
      }
      if (!ti.portsScanned) {
        return {
          textJp: `STEP 3: 見つけたIP（${ti.ip}）の空きポートを調べよう！Attack Console の下の入力欄に下のコマンドを打って Enter。`,
          cmdHint: `scan ${ti.ip}`,
        };
      }
      const nextPort = (ti.ports || []).find((p) => !p.breached);
      if (nextPort) {
        return {
          textJp: `STEP 4: 開いているポート「${nextPort.port} (${nextPort.service})」を突破しよう！Attack Console に下のコマンドを打って Enter。`,
          cmdHint: `breach ${nextPort.port}`,
        };
      }
      if (!ti.downloadActive) {
        return {
          textJp: `STEP 5: 最深部に到達！機密ファイル「${ti.secretFileName}」の抜き取りを開始しよう！（途中で防衛側に遮断されたら再度入力）`,
          cmdHint: `download ${ti.secretFileName}`,
        };
      }
      return {
        textJp: `STEP 6: 機密ファイル「${ti.secretFileName}」を抜き取り中（${ti.downloadProgress}%）！妨害に耐えて100%まで維持すれば勝利！`,
        cmdHint: `転送中: ${ti.downloadProgress}% / 100%`,
      };
    }

    // ホワイトハッカー側（具体的なステップ指示）
    const dp = view.defenderProgress || {};
    if (view.activeIntrusion) {
      return {
        textJp: `【侵入検知】ハッカーが ${view.activeIntrusion.nodeId} (Port ${view.activeIntrusion.port}) に侵入中！「Security Center」で高速タイピング迎撃または通信遮断してください！`,
        cmdHint: 'Security Center → ⌨️ 相手より早く打って迎撃 / ✂️ 通信遮断',
      };
    }
    if (ti.downloadActive) {
      return {
        textJp: `【緊急】ハッカーが機密ファイル（${ti.downloadProgress}%）を抜き取り中！「Security Center」で「ファイル転送を強制遮断」を押して止めてください！`,
        cmdHint: 'Security Center → ✂️ ファイル転送を強制遮断',
      };
    }
    if (!dp.securityCenterOpened) {
      return {
        textJp: 'STEP 1: まずはデスクトップの「🛡️ Security Center」をクリックして開いてください。',
        cmdHint: 'デスクトップの「Security Center」を開く',
      };
    }
    if (dp.nextPatchHoleId) {
      return {
        textJp: `STEP 3: ${dp.nextPatchNodeId} に弱点が見つかりました！「Security Center」の「🔧 見つかった弱点を修正（パッチ）」を押して塞いでください（残り未修正: ${dp.unpatchedHoles}個）。`,
        cmdHint: 'Security Center → 🔧 見つかった弱点を修正（パッチ）',
      };
    }
    if (dp.nextAuditNodeId) {
      return {
        textJp: `STEP 2: 社内サーバーにまだ隠れた弱点（残り ${dp.unpatchedHoles}個）があります！「Security Center」の「🔍 社内サーバーを点検」を押して探してください。`,
        cmdHint: 'Security Center → 🔍 社内サーバーを点検',
      };
    }
    return {
      textJp: 'STEP 4: すべての弱点を修正完了！「Security Center」一番下の「最終検証（Verification Scan）を実行」をクリアすれば防衛側の勝利です！',
      cmdHint: 'Security Center → 最終検証（Verification Scan）を実行',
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
          this._pushWin11Notification({
            appName: n.sourceApp || 'Windows セキュリティ',
            title: n.title || 'セキュリティ警告',
            body: n.messageJp,
            isDanger: true,
            targetWinId: 'win-threat',
          });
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

    this._renderMissionHud(view);
    this._renderConsoleIntel(view);
    this._renderTaskManager(view);
    this._renderIntrusionRadar(view);
    this._renderThreatAnalyzer(view);
    this._renderDisruptedOverlays(view);
    this._renderTeamMails(view);

    const lastLogId = view.logs && view.logs.length > 0 ? view.logs[view.logs.length - 1].id : 'none';
    const logsSig = `${this.state.consoleLines.length}:${lastLogId}`;
    if (logsSig !== this.cache.logsSig) {
      this.cache.logsSig = logsSig;
      const termOut = document.getElementById('console-log-output');
      if (termOut) {
        termOut.innerHTML = [
          ...this.state.consoleLines.slice(-14).map((l) => `<div>${escapeHtml(l)}</div>`),
          ...(view.logs || []).slice(-14).map((l) => `<div class="${l.level === 'WARN' ? 'log-warn' : l.level === 'ERROR' ? 'log-danger' : ''}">[${l.nodeId}] ${escapeHtml(l.text)}</div>`),
        ].join('');
        const sc = document.getElementById('cmd-scroll-area'); if (sc) sc.scrollTop = sc.scrollHeight;
      }
    }

    this.mgRenderer.render(view.activeMinigame, view.elapsedMs);
  }

  _renderConsoleIntel(view) {
    const ti = view.targetIntel;
    const dlBox = document.getElementById('download-tug-box');
    if (ti.downloadProgress > 0 || ti.downloadActive) {
      dlBox.classList.remove('hidden');
      document.getElementById('download-file-label').textContent = ti.downloadActive
        ? `🔐 ${ti.secretFileName} を抜き取り中...`
        : `⏸ 転送中断中（${ti.secretFileName}）`;
      document.getElementById('download-pct-label').textContent = `${ti.downloadProgress}%`;
      document.getElementById('download-fill').style.width = `${ti.downloadProgress}%`;
    } else {
      dlBox.classList.add('hidden');
    }

    const sig = JSON.stringify(ti);
    if (sig === this.cache.intelSig) return;
    this.cache.intelSig = sig;

    const box = document.getElementById('console-intel-box');
    if (!ti.ipDiscovered) {
      box.innerHTML = `<strong>ターゲット調査状況:</strong> 相手のIPはまだ不明です。<br>Edge（ソースを表示）/ メール（送信元情報）/ エクスプローラー（ドキュメント）/ 通信モニター のどこかに<span class="clue-red">赤文字のIP</span>があります。`;
    } else if (!ti.portsScanned) {
      box.innerHTML = `<strong>特定済みIP:</strong> <span class="clue-red">${escapeHtml(ti.ip)}</span>（${escapeHtml(ti.domain)}）<br>次に入力欄で <code>scan ${escapeHtml(ti.ip)}</code> を実行して空きポートを探してください。`;
    } else if (!ti.breachedAllPorts) {
      const portsHtml = ti.ports
        .map((p) => (p.breached ? `✅ Port ${p.port}` : `<span class="clue-red">🔓 Port ${p.port} (${p.service})</span>`))
        .join(' / ');
      box.innerHTML = `<strong>IP:</strong> ${escapeHtml(ti.ip)} | <strong>発見ポート:</strong> ${portsHtml}<br>未突破のポート番号を <code>breach &lt;番号&gt;</code> で突破してください。`;
    } else {
      box.innerHTML = `<strong>最深部到達！発見ファイル:</strong> <span class="clue-red">${escapeHtml(ti.secretFileName)}</span><br><code>download ${escapeHtml(ti.secretFileName)}</code> で0%→100%の抜き取り攻防戦を開始してください！`;
    }
  }

  _renderMissionHud(view) {
    const step = this._computeNextStepGuide(view);
    const ti = view.targetIntel;
    const dp = view.defenderProgress;
    const sig = `${step.cmdHint}|${ti.downloadProgress}|${ti.consoleOpened}|${ti.ipDiscovered}|${ti.portsScanned}|${ti.breachedAllPorts}|${dp ? `${dp.securityCenterOpened}:${dp.unpatchedHoles}:${dp.nextAuditNodeId}:${dp.isClean}` : ''}`;
    if (sig === this.cache.missionSig) return;
    this.cache.missionSig = sig;

    document.getElementById('mission-next-text').textContent = step.textJp;
    document.getElementById('mission-next-cmd').textContent = step.cmdHint;

    const checks =
      view.self.team === TEAMS.DEFENDER && dp
        ? [
            { label: 'Security Center を開く', done: dp.securityCenterOpened },
            { label: '社内サーバーを点検して弱点を見つける', done: !dp.nextAuditNodeId },
            { label: `弱点をすべて修正する（残り ${dp.unpatchedHoles}個）`, done: dp.unpatchedHoles === 0 },
            { label: '相手からの妨害・ファイル抜き取りを防ぐ', done: (view.incidents || []).length === 0 && !ti.downloadActive },
            { label: '最終検証（Verification Scan）に合格する', done: view.winner === TEAMS.DEFENDER },
          ]
        : [
            { label: 'Attack Console を開く', done: ti.consoleOpened },
            { label: '相手のIPアドレスを見つける', done: ti.ipDiscovered },
            { label: '空きポートをスキャンする', done: ti.portsScanned },
            { label: 'すべてのポートを突破する', done: ti.breachedAllPorts },
            { label: '機密ファイルを100%抜き取る', done: ti.downloadProgress >= 100 },
          ];

    const doneCount = checks.filter((c) => c.done).length;
    document.getElementById('mission-progress-text').textContent = `進行度: ${doneCount} / ${checks.length}`;
    document.getElementById('mission-obj-list').innerHTML = checks
      .map((c) => `<div class="objective-item ${c.done ? 'done' : ''}">${c.done ? '✅' : '⬜'} ${c.label}</div>`)
      .join('');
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
        this._pushToast(res?.result?.killedRogue ? '偽プロセスを終了し、PCが快適に戻りました！' : '通常プロセスでした。赤文字を探してください。', !res?.result?.killedRogue);
        this._renderGame();
      });
    });
  }

  _renderIntrusionRadar(view) {
    const box = document.getElementById('intrusion-radar-box');
    if (!box) return;

    // 強制シャットダウンボタンのクールダウン表示更新
    const sdBtn = document.getElementById('btn-def-shutdown');
    if (sdBtn) {
      const remMs = view.self?.cooldowns?.SKILL_FORCE_SHUTDOWN || 0;
      if (remMs > 0) {
        sdBtn.textContent = `🔌 強制シャットダウン (待機 ${(remMs / 1000).toFixed(1)}秒)`;
        sdBtn.disabled = true;
      } else {
        sdBtn.textContent = '🔌 敵PCを強制シャットダウン (CD 6秒)';
        sdBtn.disabled = false;
      }
    }

    if (view.self.team !== TEAMS.DEFENDER) {
      box.innerHTML = '';
      return;
    }

    const intr = view.activeIntrusion;
    const sig = intr ? `${intr.id}:${Math.ceil(intr.remainingMs / 1000)}` : 'none';
    if (sig === this.cache.intrusionSig) return;
    this.cache.intrusionSig = sig;

    if (!intr) {
      box.innerHTML = '<div class="directive-box" style="margin-bottom:8px; font-size:12px;">📡 <strong>侵入検知レーダー:</strong> 現在アクセス試行は検知されていません。</div>';
      return;
    }

    const sec = Math.ceil((intr.remainingMs || 0) / 1000);
    box.innerHTML = `
      <div class="download-bar-box" style="margin-bottom:8px;">
        <div style="font-weight:700; font-size:13px; color:#dc2626;">🚨 侵入アクセス検知！あと ${sec}秒 で突破されます</div>
        <div class="jp-guide" style="font-size:12px; margin:4px 0;">
          ターゲット: <span class="clue-red">${escapeHtml(intr.nodeId)} (Port ${intr.port})</span>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">
          <button type="button" class="os-btn primary" id="btn-intr-fasttype">⌨️ 相手より早く打って迎撃（勝つと敵3秒停止）</button>
          <button type="button" class="os-btn danger-btn" id="btn-intr-cut">✂️ 今すぐ通信遮断</button>
        </div>
      </div>
    `;

    box.querySelector('#btn-intr-fasttype').addEventListener('click', () => {
      sound.uiClick();
      this.state.pendingAction = {
        commandType: COMMAND_TYPES.DEFENDER_BLOCK_INTRUSION,
        payload: { fastTypeWin: true },
        minigameType: MINIGAME_TYPES.COMMAND_TYPING,
      };
      this._sendCommand(COMMAND_TYPES.START_MINIGAME, {
        minigameType: MINIGAME_TYPES.COMMAND_TYPING,
        timeLimitMs: Math.max(5000, intr.remainingMs),
        context: { commandText: intr.cmdText },
      });
      this._renderGame();
    });

    box.querySelector('#btn-intr-cut').addEventListener('click', () => {
      sound.uiClick();
      const res = this._sendCommand(COMMAND_TYPES.DEFENDER_BLOCK_INTRUSION, { fastTypeWin: false });
      this._pushToast(res?.ok ? `✂️ ${intr.nodeId} (Port ${intr.port}) の通信を遮断しました！` : '遮断できませんでした', !res?.ok);
      this.cache.intrusionSig = '';
      this._renderGame();
    });
  }

  _renderThreatAnalyzer(view) {
    const list = view.incidents || [];
    const sig = list.map((i) => `${i.id}:${i.escalated ? 1 : 0}:${Math.ceil(i.remainingEscalationMs / 1000)}`).join('|');
    if (sig === this.cache.incidentsSig) return;
    this.cache.incidentsSig = sig;

    const box = document.getElementById('threat-incidents-list');
    if (list.length === 0) {
      box.innerHTML = '<div class="jp-guide">✅ 現在、相手からの妨害はありません。安全です！</div>';
      return;
    }

    box.innerHTML = list
      .map((inc) => {
        const sec = Math.ceil((inc.remainingEscalationMs || 0) / 1000);
        const timerLine = inc.escalated
          ? '<span class="clue-red">⚠ 放置したため被害が発生中！今すぐ直してください！</span>'
          : `<span class="clue-red">⏱ あと ${sec}秒 放置するとエラー／ブルースクリーン発生！</span>`;
        const isTaskMgr = inc.type === 'STEALTH_PROCESS';
        return `
        <div class="mini-card" style="margin-bottom:8px; border-left:4px solid #dc2626;">
          <div style="font-weight:700; font-size:13px;">⚠ ${escapeHtml(inc.titleJp || inc.type)}</div>
          <div style="font-size:11px; margin:4px 0;">${timerLine}</div>
          <div class="jp-guide" style="font-size:12px;">${escapeHtml(inc.clueJp || '')}</div>
          <div style="display:flex; gap:6px; margin-top:8px;">
            ${
              isTaskMgr
                ? `<button type="button" class="os-btn primary" data-open-tm="1">タスク マネージャーを開いて直す</button>`
                : `<button type="button" class="os-btn primary" data-res-inc="${inc.id}" data-res-mg="${inc.recommendedDefenseMinigame}">🛡️ 防御ミニゲームで直す</button>`
            }
          </div>
        </div>
      `;
      })
      .join('');

    box.querySelectorAll('[data-open-tm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this._openAppWindow('win-taskmgr');
      });
    });

    box.querySelectorAll('[data-res-inc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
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

  _renderDisruptedOverlays(view) {
    const disrupted = view.self.disruptedApps || {};
    for (const [winId, win] of this.winManager.windows.entries()) {
      const info = disrupted[winId];
      let ov = win.el.querySelector('.win-error-overlay');
      if (info) {
        if (!ov) {
          ov = document.createElement('div');
          ov.className = 'win-error-overlay';
          const is404 = info.type === '404';
          ov.innerHTML = `
            <div class="win-error-code">${is404 ? '404' : 'ERROR 503'}</div>
            <div class="win-error-title">${is404 ? '404 Not Found — 画面が見つかりません' : '応答なし — アプリがクラッシュしました'}</div>
            <div class="win-error-desc">相手からの妨害攻撃を受けた（または放置した）ため、この画面は使えなくなりました。「Security Center」で防御ミニゲームをクリアすると元に戻ります。</div>
            <button type="button" class="os-btn primary">🛡️ Security Center を開いて直す</button>
          `;
          ov.querySelector('button').addEventListener('click', () => {
            sound.uiClick();
            this._openAppWindow('win-threat');
          });
          win.el.appendChild(ov);
        }
      } else if (ov) {
        ov.remove();
      }
    }
  }

  // IP探しルート2: メールアプリの「送信元情報（Header）を表示」で赤文字IP表示
  _renderTeamMails(view) {
    const mails = view.teamMails || [];
    const sig = JSON.stringify(mails) + '|' + (this.state.mailHeaderVisible ? 1 : 0);
    if (sig === this.cache.mailsSig) return;
    this.cache.mailsSig = sig;

    const listEl = document.getElementById('mail-inbox-list');
    const ip = view.targetIntel?.ip || '10.0.1.10';

    const corpMailHtml = `
      <div class="mini-card" style="margin-bottom:8px; border-left:4px solid var(--win-accent);">
        <div style="font-size:11px; color:var(--win-text-muted);">From: CORP.LOCAL お知らせ &lt;info@corp.local&gt;</div>
        <div><strong>【自動返信】お問い合わせありがとうございます</strong></div>
        <div class="jp-guide" style="font-size:12px;">お問い合わせを受け付けました。担当者よりご連絡いたします。</div>
        <button type="button" class="os-btn danger-btn" id="btn-show-mail-header" style="margin-top:4px;">送信元情報 (Header) を表示</button>
        ${
          this.state.mailHeaderVisible
            ? `<div style="margin-top:6px; font-family:var(--font-mono); font-size:11px; background:#fff; padding:6px; border:1px solid var(--win-border);">
                 Received-From: mail.corp.local [<span class="clue-red">${escapeHtml(ip)}</span>]<br>
                 X-Originating-IP: <span class="clue-red">${escapeHtml(ip)}</span>
               </div>`
            : ''
        }
      </div>
    `;

    const teamMailsHtml = mails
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

    listEl.innerHTML = corpMailHtml + teamMailsHtml;
    const hdrBtn = listEl.querySelector('#btn-show-mail-header');
    if (hdrBtn) {
      hdrBtn.addEventListener('click', () => {
        sound.uiClick();
        this.state.mailHeaderVisible = !this.state.mailHeaderVisible;
        this.cache.mailsSig = '';
        if (this.state.mailHeaderVisible) {
          this._markIpDiscovered('メールの送信元情報（Header）');
        }
        this._renderGame();
      });
    }
  }

  _pushToast(text, isDanger = false, targetAppId = null) {
    this._pushWin11Notification({
      appName: 'Windows システム',
      title: isDanger ? '注意' : '通知',
      body: text,
      isDanger,
      targetWinId: targetAppId === APPS.THREAT_ANALYZER ? 'win-threat' : null,
    });
  }

  _pushWin11Notification({ appName, title, body, isDanger = false, targetWinId = null }) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'win11-toast' + (isDanger ? ' is-danger' : '');
    el.innerHTML = `
      <div class="win11-toast-head">
        <span class="win11-toast-app">${isDanger ? '🛡️' : '🔔'} ${escapeHtml(appName)}</span>
        <button type="button" class="win11-toast-close" title="閉じる">×</button>
      </div>
      <div class="win11-toast-title">${escapeHtml(title)}</div>
      <div class="win11-toast-body">${escapeHtml(body)}</div>
      ${
        targetWinId
          ? `<div class="win11-toast-actions">
               <button type="button" class="os-btn primary" data-toast-open="1">今すぐ開いて直す</button>
               <button type="button" class="os-btn" data-toast-close="1">閉じる</button>
             </div>`
          : ''
      }
    `;

    const closeToast = () => el.remove();
    el.querySelector('.win11-toast-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeToast();
    });
    el.querySelector('[data-toast-close]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeToast();
    });
    el.querySelector('[data-toast-open]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.uiClick();
      this._openAppWindow(targetWinId);
      closeToast();
    });

    container.appendChild(el);
    setTimeout(() => {
      if (el.isConnected) el.remove();
    }, isDanger ? 8500 : 4500);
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
