import {
  BALANCE,
  COMMAND_TYPES,
  DIFFICULTIES,
  GAME_MODES,
  MATCH_FORMATS,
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

const NEWLINE = String.fromCharCode(10);

/**
 * 行動メニュー定義（ラベルは英語、説明パネルは日本語）
 */
const HACKER_ACTIONS = [
  {
    id: 'RECON',
    label: 'Port Scan',
    commandType: COMMAND_TYPES.HACKER_RECON,
    cooldownKey: 'RECON',
    preferredMinigame: null,
    titleJp: 'ポートスキャン（偵察）',
    descJp: '選択中のノードを調査し、隠されたセキュリティホール（侵入口）を発見します。まずは入口（ENTRY）ノードからスキャンしてください。',
    riskJp: 'ノイズ: 低〜中 / クールダウン: 4秒',
  },
  {
    id: 'INITIAL_ACCESS',
    label: 'Initial Access',
    commandType: COMMAND_TYPES.HACKER_INITIAL_ACCESS,
    cooldownKey: 'EXPLOIT',
    preferredMinigame: MINIGAME_TYPES.CIPHER_DECODE,
    titleJp: '初期侵入（エクスプロイト実行）',
    descJp: 'Port Scan で発見したセキュリティホールを突き、DMZまたはメールサーバーへ最初のセッションを確立します。',
    riskJp: 'ノイズ: 中〜高 / クールダウン: 8秒',
  },
  {
    id: 'LATERAL_MOVE',
    label: 'Lateral Move',
    commandType: COMMAND_TYPES.HACKER_LATERAL_MOVE,
    cooldownKey: 'LATERAL_MOVE',
    preferredMinigame: MINIGAME_TYPES.PORT_MINE,
    titleJp: '横展開（隣接ノードへ移動）',
    descJp: '現在侵入済みのノードと白い線でつながっている隣接ノードへ移動します。Mode A では fs-core-01 への到達が必要です。',
    riskJp: 'ノイズ: 中 / クールダウン: 7秒',
  },
  {
    id: 'FILE_SEARCH',
    label: 'File Query',
    commandType: COMMAND_TYPES.HACKER_FILE_SEARCH,
    cooldownKey: 'FILE_SEARCH',
    preferredMinigame: MINIGAME_TYPES.QUERY_CRAFTING,
    titleJp: '機密ファイル検索（クエリ実行）',
    descJp: 'fs-core-01 に侵入した状態で実行します。BOSS指令にある部門・年度の条件で121件のファイルから機密ファイルを特定します。',
    riskJp: 'ノイズ: 低（絞り込み成功時）/ クールダウン: 5秒',
  },
  {
    id: 'EXFILTRATE',
    label: 'Exfiltrate',
    commandType: COMMAND_TYPES.HACKER_EXFILTRATE,
    cooldownKey: 'EXFIL_CHUNK',
    preferredMinigame: MINIGAME_TYPES.STREAM_TYPING,
    titleJp: '機密データ持ち出し（外部送信）',
    descJp: '特定した機密ファイルを外部へ送信します（全4チャンク）。QUIET/NORMALは1チャンクずつ安全に、FASTは2チャンク一気に送りますが発覚度が急上昇します。',
    riskJp: 'ノイズ: QUIET低 / FAST極大 / クールダウン: 6秒',
  },
  {
    id: 'PLANT_FOOTHOLD',
    label: 'Plant Foothold',
    commandType: COMMAND_TYPES.HACKER_PLANT_FOOTHOLD,
    cooldownKey: 'PLANT_FOOTHOLD',
    preferredMinigame: MINIGAME_TYPES.MEMORIZE_TYPE,
    titleJp: '足場設置（バックドア常駐）',
    descJp: '侵入中のノードに持続的な足場を設置します。防衛側にセッションを切られても再展開の拠点になります。',
    riskJp: 'ノイズ: 中 / クールダウン: 10秒',
  },
  {
    id: 'COVER_TRACKS',
    label: 'Cover Tracks',
    commandType: COMMAND_TYPES.HACKER_COVER_TRACKS,
    cooldownKey: 'COVER_TRACKS',
    preferredMinigame: MINIGAME_TYPES.LOG_SPOTTING,
    titleJp: '痕跡消去（ノイズ低減）',
    descJp: '監査ログの痕跡を消去し、現在の発覚度（Noiseメーター）を大幅に引き下げます。',
    riskJp: 'ノイズ: 減少 / クールダウン: 9秒',
  },
];

const STANCE_INFO = {
  QUIET: 'QUIET（慎重）: ノイズ0.5倍で発覚しにくいが、クールダウンがやや長め。',
  NORMAL: 'NORMAL（標準）: 速度とノイズのバランスが取れた標準実行。',
  FAST: 'FAST（強行）: 高速実行・持ち出し量2倍だが、ノイズが1.6倍〜極大になり防衛側に検知されやすい。',
};

class ZeroTrustClientApp {
  constructor() {
    this.state = {
      screen: 'TITLE',
      nickname: 'Operator',
      difficulty: DIFFICULTIES.NORMAL,
      customSeed: '',
      selectedNodeId: 'web-01',
      selectedActionId: 'RECON',
      stance: 'NORMAL',
      pendingAction: null,
      seenEventSeq: 0,
    };

    // DOM再描画の無駄な上書き（クリック抜け）を防ぐキャッシュ
    this.renderCache = {
      mapSig: '',
      objSig: '',
      filesSig: '',
      logsSig: '',
      actionButtonsMounted: false,
    };

    this.engine = null;
    this.cpu = null;
    this.loopTimer = null;
    this.clockTimer = null;
    this.winManager = null;
    this.mgRenderer = null;

    this._initDom();
    this._bindGlobalEvents();
    this._showScreen('TITLE');
  }

  _initDom() {
    this.screens = {
      TITLE: document.getElementById('screen-title'),
      LOBBY: document.getElementById('screen-lobby'),
      BRIEFING: document.getElementById('screen-briefing'),
      GAME: document.getElementById('screen-game'),
      RESULT: document.getElementById('screen-result'),
    };

    const desktopEl = document.getElementById('desktop-workspace');
    const taskbarWinsEl = document.getElementById('taskbar-windows');
    this.winManager = new DesktopWindowManager(desktopEl, taskbarWinsEl);
    desktopEl.querySelectorAll('.os-window').forEach((w) => this.winManager.registerWindow(w));

    const mgModalEl = document.getElementById('mg-modal');
    this.mgRenderer = new MinigameRenderer(mgModalEl, {
      onSubmit: (minigameId, answer) => this._handleMinigameSubmit(minigameId, answer),
      onStepAction: (minigameId, payload) => this._handleMinigameStep(minigameId, payload),
      onCancel: () => {
        this.state.pendingAction = null;
        if (this.engine) {
          this.engine.dispatch({ playerId: 'p-hacker', type: COMMAND_TYPES.CANCEL_MINIGAME });
          this._renderGame();
        }
      },
    });
  }

  _bindGlobalEvents() {
    document.getElementById('btn-to-lobby').addEventListener('click', () => {
      sound.uiClick();
      const nick = document.getElementById('input-nickname').value.trim();
      if (nick) this.state.nickname = nick;
      this._showScreen('LOBBY');
    });

    document.getElementById('btn-start-briefing').addEventListener('click', () => {
      sound.uiClick();
      this.state.difficulty = document.getElementById('select-difficulty').value;
      this.state.customSeed = document.getElementById('input-seed').value.trim();
      this._preparePracticeMatch();
      this._showScreen('BRIEFING');
      this._playBriefingSequence();
    });

    document.getElementById('btn-back-title').addEventListener('click', () => {
      sound.uiClick();
      this._showScreen('TITLE');
    });

    document.getElementById('btn-launch-match').addEventListener('click', () => {
      sound.success();
      this._showScreen('GAME');
      this._startSimulationLoop();
    });

    document.getElementById('btn-result-lobby').addEventListener('click', () => {
      sound.uiClick();
      this._stopSimulationLoop();
      this._showScreen('LOBBY');
    });

    document.getElementById('btn-result-rematch').addEventListener('click', () => {
      sound.uiClick();
      this._stopSimulationLoop();
      this._preparePracticeMatch();
      this._showScreen('BRIEFING');
      this._playBriefingSequence();
    });

    document.querySelectorAll('.btn-mute-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const muted = sound.toggleMute();
        document.querySelectorAll('.btn-mute-toggle').forEach((b) => {
          b.textContent = muted ? 'SOUND: OFF' : 'SOUND: ON';
        });
      });
    });

    document.getElementById('btn-toggle-help').addEventListener('click', () => {
      sound.uiClick();
      this.winManager.restore('win-help');
    });

    document.querySelectorAll('[data-stance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.uiClick();
        this.state.stance = btn.dataset.stance;
        this._renderActionPanel();
      });
    });

    document.getElementById('btn-exec-action').addEventListener('click', () => {
      sound.uiClick();
      this._initiateSelectedAction();
    });
  }

  _showScreen(name) {
    this.state.screen = name;
    for (const [key, el] of Object.entries(this.screens)) {
      el.classList.toggle('hidden', key !== name);
    }
  }

  _preparePracticeMatch() {
    const seed = this.state.customSeed || `zt-${Date.now().toString(36)}`;
    this.state.selectedNodeId = 'web-01';
    this.state.selectedActionId = 'RECON';
    this.state.stance = 'NORMAL';
    this.state.pendingAction = null;
    this.state.seenEventSeq = 0;
    this.renderCache.mapSig = '';
    this.renderCache.objSig = '';
    this.renderCache.filesSig = '';
    this.renderCache.logsSig = '';

    this.engine = new GameEngine({
      seed,
      format: MATCH_FORMATS.ONE_V_ONE,
      mode: GAME_MODES.DATA_EXFILTRATION,
      players: [
        { id: 'p-hacker', name: this.state.nickname, role: ROLES.OPERATOR, isCpu: false },
        { id: 'p-defender', name: `CPU_${this.state.difficulty}`, role: ROLES.RESPONDER, isCpu: true },
      ],
    });

    this.cpu = new CpuController({
      playerId: 'p-defender',
      role: ROLES.RESPONDER,
      difficulty: this.state.difficulty,
      seed,
    });
  }

  _playBriefingSequence() {
    const termEl = document.getElementById('briefing-term-text');
    const directiveEl = document.getElementById('briefing-directive');
    const launchBtn = document.getElementById('btn-launch-match');

    const view = this.engine.getViewFor('p-hacker');
    directiveEl.classList.add('hidden');
    launchBtn.disabled = true;

    const lines = [
      '> ESTABLISHING TOR CIRCUIT... [OK]',
      `> SEED: ${this.engine.seed} | MODE: ${view.mission.title}`,
      '> INCOMING ENCRYPTED PACKET FROM [BOSS]...',
      '> DECRYPTING... [OK]',
    ].join(NEWLINE);

    let idx = 0;
    termEl.textContent = '';
    const typeTimer = setInterval(() => {
      if (this.state.screen !== 'BRIEFING') {
        clearInterval(typeTimer);
        return;
      }
      idx += 2;
      termEl.textContent = lines.slice(0, idx);
      if (idx >= lines.length) {
        clearInterval(typeTimer);
        document.getElementById('brief-mission-text').textContent = view.mission.briefingJp;
        document.getElementById('brief-restriction-text').textContent = view.mission.restrictionJp;
        document.getElementById('brief-bonus-text').textContent = view.mission.bonusJp;
        directiveEl.classList.remove('hidden');
        launchBtn.disabled = false;
      }
    }, 18);
  }

  _startSimulationLoop() {
    this._stopSimulationLoop();
    this.winManager.focus('win-map');
    this._renderGame();

    this.loopTimer = setInterval(() => {
      if (!this.engine || this.engine.status !== 'RUNNING') return;
      this.engine.step(TICK_INTERVAL_MS);
      this.cpu.update(this.engine);
      this._processEngineEvents();
      this._renderGame();

      if (this.engine.status === 'FINISHED') {
        this._finishMatch();
      }
    }, TICK_INTERVAL_MS);

    this.clockTimer = setInterval(() => {
      const now = new Date();
      const clockEl = document.getElementById('taskbar-clock');
      if (clockEl) {
        clockEl.textContent = now.toTimeString().slice(0, 8);
      }
    }, 1000);
  }

  _stopSimulationLoop() {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    this.mgRenderer.clear();
  }

  _processEngineEvents() {
    const events = this.engine.consumeEvents();
    for (const ev of events) {
      if (ev.seq <= this.state.seenEventSeq) continue;
      this.state.seenEventSeq = ev.seq;

      if (ev.type === 'MINIGAME_TIMEOUT' && ev.payload.playerId === 'p-hacker') {
        if (this.state.pendingAction) {
          this._applyPendingActionWithGrade('FAIL');
        }
      } else if (ev.type === 'OBJECTIVE_COMPLETED') {
        sound.success();
        this._pushToast('任務目標を1つ達成しました。', false);
      } else if (ev.type === 'DEFENDER_NODE_ISOLATED' || ev.type === 'DEFENDER_SESSIONS_TERMINATED') {
        sound.warning();
        this._pushToast(`警告: 防衛側が ${ev.payload.nodeId} に対抗措置を実行しました！`, true);
      } else if (ev.type === 'DEFENDER_FALSE_POSITIVE_ISOLATION') {
        sound.success();
        this._pushToast(`情報漏洩: 防衛側が ${ev.payload.nodeId} を誤隔離しました。`, false);
      } else if (ev.type === 'VULNERABILITY_DRIFT_OCCURRED') {
        this._pushToast('通知: ネットワーク内で新たな設定変更（Vulnerability Drift）が発生。', false);
      }
    }
  }

  _initiateSelectedAction() {
    const view = this.engine.getViewFor('p-hacker');
    const action = HACKER_ACTIONS.find((a) => a.id === this.state.selectedActionId);
    if (!action || !view) return;

    const validationError = this._validateActionPreconditions(view, action, this.state.selectedNodeId);
    if (validationError) {
      sound.warning();
      this._pushToast(validationError, true);
      return;
    }

    this.state.pendingAction = {
      action,
      nodeId: this.state.selectedNodeId,
      stance: this.state.stance,
    };

    const res = this.engine.dispatch({
      playerId: 'p-hacker',
      type: COMMAND_TYPES.START_MINIGAME,
      payload: {
        minigameType: action.preferredMinigame || undefined,
      },
    });

    if (!res.ok) {
      sound.warning();
      this.state.pendingAction = null;
      this._pushToast(`実行不可: ${res.error}`, true);
      return;
    }

    this._renderGame();
  }

  _validateActionPreconditions(view, action, nodeId) {
    const cds = view.self.cooldowns || {};
    if (cds[action.cooldownKey]) {
      return `クールダウン中です（残り ${(cds[action.cooldownKey] / 1000).toFixed(1)} 秒）`;
    }

    const node = view.nodes.find((n) => n.id === nodeId);
    if (!node) return '対象ノードを選択してください。';

    if (action.id === 'INITIAL_ACCESS') {
      if (!node.entryPoint) return '初期侵入は ENTRY（dmz-web-01 または mail-gw-01）に対してのみ実行できます。';
      if (node.isolated) return 'このノードは現在隔離されています。別の経路を探してください。';
      if (node.holes.length === 0) return '先に Port Scan を実行してセキュリティホールを発見してください。';
    }

    if (action.id === 'LATERAL_MOVE') {
      const cur = view.nodes.find((n) => n.id === view.hackerCurrentNodeId);
      if (!cur || cur.activeSessions <= 0) return '先に初期侵入を完了してください。';
      if (!cur.neighbors.includes(node.id)) return `現在の接続先（${cur.hostname}）と直接つながっている隣接ノードを選んでください。`;
      if (node.isolated) return '移動先ノードは隔離されています。';
    }

    if (action.id === 'PLANT_FOOTHOLD') {
      if (node.activeSessions <= 0) return '足場を設置するには、そのノードにアクティブなセッションが必要です。';
    }

    if (action.id === 'FILE_SEARCH') {
      const fs = view.nodes.find((n) => n.id === 'file-01');
      if (!fs || fs.activeSessions <= 0) return 'まず Lateral Move で fs-core-01 に侵入してください。';
    }

    if (action.id === 'EXFILTRATE') {
      const fs = view.nodes.find((n) => n.id === 'file-01');
      if (!fs || fs.activeSessions <= 0) return 'fs-core-01 のセッションが切断されています。再侵入してください。';
      if (!view.hackerFiles?.locatedTargetFile) return '先に File Query を実行して機密ファイルを特定してください。';
    }

    return null;
  }

  _handleMinigameStep(minigameId, payload) {
    if (!this.engine) return;
    const res = this.engine.dispatch({
      playerId: 'p-hacker',
      type: COMMAND_TYPES.MINIGAME_ACTION,
      payload: { minigameId, ...payload },
    });
    if (res.ok && res.result?.completed) {
      this._applyPendingActionWithGrade(res.result.grade);
    }
    this._renderGame();
  }

  _handleMinigameSubmit(minigameId, answer) {
    if (!this.engine) return;
    const res = this.engine.dispatch({
      playerId: 'p-hacker',
      type: COMMAND_TYPES.SUBMIT_MINIGAME,
      payload: { minigameId, answer },
    });
    if (res.ok) {
      this._applyPendingActionWithGrade(res.result.grade);
    }
    this._renderGame();
  }

  _applyPendingActionWithGrade(grade) {
    const pending = this.state.pendingAction;
    this.state.pendingAction = null;
    if (!pending) return;

    if (grade === 'FAIL') {
      sound.warning();
      this._pushToast('タスク失敗（FAIL）: 処理が中断され、ノイズが上昇しました。', true);
    } else {
      sound.success();
      this._pushToast(`タスク成功（評価: ${grade}）`, false);
    }

    const { action, nodeId, stance } = pending;
    const payload = { nodeId, targetNodeId: nodeId, stance, grade };

    const cmdRes = this.engine.dispatch({
      playerId: 'p-hacker',
      type: action.commandType,
      payload,
    });

    if (!cmdRes.ok) {
      this._pushToast(`実行エラー: ${cmdRes.error}`, true);
    } else if (action.id === 'FILE_SEARCH') {
      this.winManager.restore('win-files');
    }

    if (this.engine.status === 'FINISHED') {
      this._finishMatch();
    }
  }

  _renderGame() {
    if (!this.engine) return;
    const view = this.engine.getViewFor('p-hacker');
    if (!view) return;

    document.getElementById('hud-time').textContent = formatDuration(view.elapsedMs);
    document.getElementById('hud-noise-val').textContent = `${view.noise.toFixed(0)}%`;
    const noiseFill = document.getElementById('hud-noise-fill');
    noiseFill.style.width = `${Math.min(100, view.noise)}%`;
    noiseFill.className = 'noise-fill' + (view.noise >= 70 ? ' danger' : view.noise >= 35 ? ' warn' : '');

    const curNode = view.nodes.find((n) => n.id === view.hackerCurrentNodeId);
    document.getElementById('hud-location').textContent = curNode ? curNode.hostname : 'EXTERNAL_RELAY';

    this._renderNetworkMap(view);
    this._renderObjectives(view);
    this._renderActionPanel(view);
    this._renderFileExplorer(view);
    this._renderTerminalLogs(view);

    this.mgRenderer.render(view.activeMinigame, view.elapsedMs);
  }

  _renderNetworkMap(view) {
    const sig =
      this.state.selectedNodeId +
      '|' +
      (view.hackerCurrentNodeId || '') +
      '|' +
      view.nodes
        .map((n) => `${n.id}:${n.isolated ? 1 : 0}:${n.activeSessions}:${n.holes.length}:${n.footholds.length}`)
        .join(',');

    if (sig === this.renderCache.mapSig) return;
    this.renderCache.mapSig = sig;

    const svg = document.getElementById('network-svg');
    const nodeMap = new Map(view.nodes.map((n) => [n.id, n]));
    const drawnEdges = new Set();
    let edgesHtml = '';

    for (const node of view.nodes) {
      for (const nbId of node.neighbors) {
        const key = [node.id, nbId].sort().join('--');
        if (drawnEdges.has(key)) continue;
        drawnEdges.add(key);
        const nb = nodeMap.get(nbId);
        if (!nb) continue;
        edgesHtml += `<line class="net-edge" x1="${node.x}" y1="${node.y}" x2="${nb.x}" y2="${nb.y}" />`;
      }
    }

    let nodesHtml = '';
    for (const node of view.nodes) {
      const isSelected = node.id === this.state.selectedNodeId;
      const isCurrent = node.id === view.hackerCurrentNodeId;
      const classes = [
        'net-node',
        isSelected ? 'is-selected' : '',
        isCurrent ? 'is-current' : '',
        node.isolated ? 'is-isolated' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const tags = [];
      if (node.entryPoint) tags.push('ENTRY');
      if (node.activeSessions > 0) tags.push(`SESS:${node.activeSessions}`);
      if (node.holes.length > 0) tags.push(`HOLE:${node.holes.length}`);
      if (node.footholds.length > 0) tags.push(`FH:${node.footholds.length}`);
      if (node.isolated) tags.push('ISOLATED');

      nodesHtml += `
        <g class="${classes}" data-node-id="${node.id}" transform="translate(${node.x - 62}, ${node.y - 24})">
          <rect class="net-node-rect" width="124" height="48" />
          <text class="net-node-label" x="6" y="16">${node.id.toUpperCase()} (${node.zone})</text>
          <text class="net-node-sub" x="6" y="31">${node.ip}</text>
          <text class="net-node-sub" x="6" y="43">${tags.join(' ') || 'LOCKED'}</text>
        </g>
      `;
    }

    svg.innerHTML = edgesHtml + nodesHtml;
    svg.querySelectorAll('.net-node').forEach((g) => {
      g.addEventListener('click', () => {
        sound.uiClick();
        this.state.selectedNodeId = g.dataset.nodeId;
        this._renderGame();
      });
    });

    const sel = nodeMap.get(this.state.selectedNodeId);
    const infoEl = document.getElementById('selected-node-summary');
    if (sel && infoEl) {
      const holeText =
        sel.holes.length > 0
          ? sel.holes.map((h) => `${h.code} (Port ${h.port})`).join(', ')
          : '未発見またはなし';
      infoEl.textContent = `選択中: ${sel.hostname} [${sel.ip}] | 状態: ${
        sel.isolated ? '隔離中' : sel.activeSessions > 0 ? '侵入済み' : '未侵入'
      } | 発見済みホール: ${holeText}`;
    }
  }

  _renderObjectives(view) {
    const sig = JSON.stringify(view.mission.objectives);
    if (sig === this.renderCache.objSig) return;
    this.renderCache.objSig = sig;

    const listEl = document.getElementById('objectives-list');
    listEl.innerHTML = view.mission.objectives
      .map(
        (o) =>
          `<div class="objective-item ${o.completed ? 'done' : ''}">${o.completed ? '[完了]' : '[未達]'} ${
            o.labelJp
          }</div>`
      )
      .join('');

    const hint = view.mission.targetFileHint;
    document.getElementById('mission-hint-box').textContent = hint
      ? `ターゲット条件: 部門 dept=${hint.dept} / 年度 year=${hint.year} / 拡張子 .${hint.ext}`
      : '';
    document.getElementById('mission-rule-box').textContent = `制限: ${view.mission.restrictionJp} ／ ボーナス: ${view.mission.bonusJp}`;
  }

  _renderActionPanel(view = this.engine?.getViewFor('p-hacker')) {
    const btnsEl = document.getElementById('action-buttons');
    const cds = view?.self?.cooldowns || {};

    // ボタンDOMは初回だけ生成し、以降はテキストとクラスのみ更新（クリック抜け防止）
    if (!this.renderCache.actionButtonsMounted) {
      btnsEl.innerHTML = '';
      for (const a of HACKER_ACTIONS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-btn';
        btn.dataset.actId = a.id;
        btn.addEventListener('click', () => {
          sound.uiClick();
          this.state.selectedActionId = a.id;
          this._renderActionPanel();
        });
        btnsEl.appendChild(btn);
      }
      this.renderCache.actionButtonsMounted = true;
    }

    btnsEl.querySelectorAll('[data-act-id]').forEach((btn) => {
      const a = HACKER_ACTIONS.find((item) => item.id === btn.dataset.actId);
      if (!a) return;
      const rem = cds[a.cooldownKey] || 0;
      const cdLabel = rem > 0 ? ` (${(rem / 1000).toFixed(1)}s)` : '';
      btn.textContent = `${a.label}${cdLabel}`;
      btn.classList.toggle('selected', a.id === this.state.selectedActionId);
    });

    document.querySelectorAll('[data-stance]').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.stance === this.state.stance);
    });

    const current = HACKER_ACTIONS.find((a) => a.id === this.state.selectedActionId) || HACKER_ACTIONS[0];
    document.getElementById('action-desc-title').textContent = `${current.label} — ${current.titleJp}`;
    document.getElementById('action-desc-body').textContent = current.descJp;
    document.getElementById('action-desc-risk').textContent = `${current.riskJp} | ${STANCE_INFO[this.state.stance]}`;
  }

  _renderFileExplorer(view) {
    const sig = JSON.stringify(view.hackerFiles || null);
    if (sig === this.renderCache.filesSig) return;
    this.renderCache.filesSig = sig;

    const tbody = document.getElementById('file-table-body');
    const statusEl = document.getElementById('file-explorer-status');
    const hf = view.hackerFiles;

    if (!hf || hf.results.length === 0) {
      statusEl.textContent = 'fs-core-01 に侵入後、「File Query」を実行するとファイル一覧が表示されます。';
      tbody.innerHTML = '';
      return;
    }

    statusEl.textContent = hf.targetProgress
      ? `機密ファイル特定済み: ${hf.targetProgress.name} （持ち出し進捗: ${hf.targetProgress.exfiltratedChunks} / ${hf.targetProgress.totalChunks} チャンク）`
      : `検索ヒット: ${hf.results.length} 件`;

    tbody.innerHTML = hf.results
      .map(
        (f) => `
        <tr class="${f.isTarget ? 'file-row-target' : ''}">
          <td>${f.name}</td>
          <td>${f.sizeKb} KB</td>
          <td>${f.isTarget ? `TARGET [${f.exfiltratedChunks}/${f.totalChunks}]` : 'NORMAL'}</td>
        </tr>
      `
      )
      .join('');
  }

  _renderTerminalLogs(view) {
    const lastId = view.logs.length > 0 ? view.logs[view.logs.length - 1].id : 'empty';
    const sig = `${view.logs.length}:${lastId}`;
    if (sig === this.renderCache.logsSig) return;
    this.renderCache.logsSig = sig;

    const outEl = document.getElementById('terminal-log-output');
    const html = view.logs
      .map((l) => {
        const sec = formatDuration(l.timeMs);
        const cls = l.level === 'WARN' ? 'log-warn' : l.level === 'ERROR' ? 'log-danger' : '';
        return `<div class="${cls}">[${sec}] [${l.nodeId}] ${l.text}</div>`;
      })
      .join('');
    outEl.innerHTML = html + '<div>&gt; <span class="cursor-blink"></span></div>';
    outEl.scrollTop = outEl.scrollHeight;
  }

  _pushToast(textJp, isWarn = false) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'os-toast' + (isWarn ? ' warn' : '');
    el.textContent = textJp;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4200);
  }

  _finishMatch() {
    this._stopSimulationLoop();
    const view = this.engine.getViewFor('p-hacker');
    const isWin = view.winner === TEAMS.HACKER;

    document.getElementById('result-headline').textContent = isWin
      ? 'MISSION ACCOMPLISHED // ハッカー勝利'
      : 'OPERATION FAILED // 防衛側がクリーン状態を検証完了';
    document.getElementById('result-time').textContent = formatDuration(view.elapsedMs);
    document.getElementById('result-noise').textContent = `${view.maxNoiseReached}%`;

    let rank = 'C';
    let bossComment = '任務失敗だ。防衛側の対応速度を見誤ったな。';
    let coins = 0;

    if (isWin) {
      const bonusOk = view.alertCount === 0;
      coins = BALANCE.REWARD_WIN_COINS + (bonusOk ? BALANCE.REWARD_BONUS_COINS : 0);
      if (bonusOk && view.elapsedMs <= 240000) {
        rank = 'S';
        bossComment = '完璧な手際だ。痕跡も警報も残さず目標を奪取した。';
      } else if (view.maxNoiseReached < 60) {
        rank = 'A';
        bossComment = '上出来だ。防衛側が気づく前に任務を完遂したな。';
      } else {
        rank = 'B';
        bossComment = '目標は手に入ったが、騒ぎすぎだ。次はもっと静かにやれ。';
      }
    }

    document.getElementById('result-rank').textContent = rank;
    document.getElementById('result-boss-comment').textContent = bossComment;
    document.getElementById('result-coins').textContent = `${coins} COINS`;

    this._showScreen('RESULT');
  }
}

function formatDuration(ms) {
  const totalSec = Math.floor(ms / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

window.addEventListener('DOMContentLoaded', () => {
  new ZeroTrustClientApp();
});
