import {
  APPS,
  BALANCE,
  COMMAND_TYPES,
  CYBER_ACTIONS,
  GAME_MODES,
  INCIDENT_TYPES,
  MATCH_FORMATS,
  MINIGAME_GRADES,
  MINIGAME_TYPES,
  ROLES,
  TEAMS,
  getTeamForRole,
  isFighterRole,
} from './constants.js';
import { PRNG } from './prng.js';
import { generateCorporateNetwork } from './network.js';
import {
  applyMinigameStepAction,
  createMinigameSession,
  gradeMinigameSubmission,
  pickNextMinigameType,
} from './minigames.js';

const DEFAULT_MINIGAME_POOL = [
  MINIGAME_TYPES.HACKING_DEVICE,
  MINIGAME_TYPES.LAPTOP_HACK,
  MINIGAME_TYPES.LIGHTS_OUT,
  MINIGAME_TYPES.GRID_MEMORY,
  MINIGAME_TYPES.NUMBER_SEQUENCE,
  MINIGAME_TYPES.PATTERN_MATCH,
  MINIGAME_TYPES.WIRE_BYPASS,
  MINIGAME_TYPES.KEYPAD_HACK,
  MINIGAME_TYPES.COMMAND_TYPING,
  MINIGAME_TYPES.SYNC_TIMING,
];

const NORMAL_PROCESSES = [
  { pid: 412, name: 'wininit.exe', cpu: 1 },
  { pid: 884, name: 'explorer.exe', cpu: 4 },
  { pid: 1024, name: 'svchost.exe (netsvcs)', cpu: 2 },
  { pid: 1380, name: 'dwm.exe', cpu: 3 },
  { pid: 1740, name: 'MsMpEng.exe', cpu: 5 },
  { pid: 2110, name: 'RuntimeBroker.exe', cpu: 1 },
];

const ROGUE_PROCESS_NAMES = [
  'svchost_sync32.exe',
  'winlogon_drv.exe',
  'csrss_helper64.exe',
  'explorer_host.exe',
  'ntoskrnl_upd.exe',
];

export class GameEngine {
  constructor(options = {}) {
    this.seed = options.seed ?? 'zero-trust-seed-001';
    this.format = options.format ?? MATCH_FORMATS.ONE_V_ONE;
    this.mode = options.mode ?? GAME_MODES.DATA_EXFILTRATION;
    this.prng = new PRNG(this.seed);

    this.elapsedMs = 0;
    this.tickCount = 0;
    this.status = 'RUNNING';
    this.winner = null;
    this.winReason = null;

    this.players = new Map();
    const initialPlayers = options.players ?? [
      { id: 'p-hacker', name: 'Operator', role: ROLES.OPERATOR, isCpu: false },
      { id: 'p-defender', name: 'Responder', role: ROLES.RESPONDER, isCpu: true },
    ];
    for (const p of initialPlayers) {
      this.players.set(p.id, {
        id: p.id,
        name: p.name ?? p.id,
        role: p.role,
        team: getTeamForRole(p.role),
        isCpu: Boolean(p.isCpu),
        connected: true,
        lastCommandMs: -Infinity,
        lastMinigameType: null,
        cooldowns: {},
        resource: BALANCE.RESOURCE_MAX,
        resourceCapPenalty: 0,
        bsodUntilMs: 0,
        bsodImmunityUntilMs: 0,
        disruptedApps: {}, // appId -> { type: 'ANR' | '404', untilMs }
        rogueProcesses: [], // { pid, name, cpu, incidentId }
        supportTokens: [],
      });
    }

    const net = generateCorporateNetwork(this.prng, this.mode);
    this.nodes = net.nodes;
    this.nodeMap = new Map(this.nodes.map((n) => [n.id, n]));
    this.nextHoleSeq = net.nextHoleSeq;
    this.mission = net.mission;

    this.noise = 0;
    this.maxNoiseReached = 0;
    this.alertCount = 0;
    this.alerts = [];
    this.logs = [];
    this.incidents = []; // 進行中の同時攻防インシデント
    this.osNotifications = {
      [TEAMS.HACKER]: [],
      [TEAMS.DEFENDER]: [],
    };
    this.teamMails = {
      [TEAMS.HACKER]: [],
      [TEAMS.DEFENDER]: [],
    };
    this.teamChats = {
      [TEAMS.HACKER]: [],
      [TEAMS.DEFENDER]: [],
    };

    const targetIp = `10.0.${this.prng.int(1, 9)}.${this.prng.int(10, 99)}`;
    const isPortHack = this.mode === GAME_MODES.PORT_HACK_MODE;
    const portList = isPortHack
      ? [
          { port: 22, service: 'SSH', breached: false },
          { port: 443, service: 'HTTPS', breached: false },
          { port: 8080, service: 'CORE-API', breached: false },
        ]
      : [
          { port: this.prng.pick([443, 8443, 2222]), service: 'GATEWAY', breached: false },
        ];

    this.targetIntel = {
      domain: 'corp.local',
      ip: targetIp,
      ports: portList,
      secretFileName: 'PROJECT_ZERO.enc',
    };

    this.hackerState = {
      consoleOpened: false,
      ipDiscovered: false,
      portsScanned: false,
      breachedAllPorts: false,
      downloadActive: false,
      downloadProgress: 0, // 0 〜 100 (%)
      downloadCutCount: 0,
      currentNodeId: null,
      locatedTargetFile: false,
      lastSearchResults: [],
      tracksCovered: false,
      tracedUntilMs: 0,
    };

    this.defenderBuffs = {
      exploitDetectionUntilMs: 0,
    };
    this.defenderState = {
      securityCenterOpened: false,
      blockedIntrusions: 0,
    };
    this.activeIntrusion = null; // { id, nodeId, port, cmdText, startedAtMs, durationMs }

    this.activeMinigames = new Map();
    this.verificationScan = {
      inProgressBy: null,
      startedAtMs: null,
      lastResult: null,
    };

    this.nextDriftIntervalMs = BALANCE.DRIFT_INITIAL_INTERVAL_MS;
    this.nextDriftAtMs = this.nextDriftIntervalMs;

    this.events = [];
    this.eventSeq = 1;
    this.logSeq = 1;
    this.alertSeq = 1;
    this.incidentSeq = 1;
    this.mailSeq = 1;

    this._emitEvent('MATCH_STARTED', {
      seed: this.seed,
      mode: this.mode,
      format: this.format,
    });
  }

  step(dtMs) {
    if (this.status !== 'RUNNING') return;
    if (typeof dtMs !== 'number' || dtMs <= 0) return;

    this.elapsedMs += dtMs;
    this.tickCount += 1;

    // ノイズ自然減衰
    const decay = BALANCE.NOISE_DECAY_PER_SEC * (dtMs / 1000);
    this.noise = Math.max(0, this.noise - decay);

    // 進行中のブラックハッカー侵入（防衛側が時間内に遮断または高速タイピングで迎撃可能）
    if (this.activeIntrusion && this.status === 'RUNNING') {
      if (this.elapsedMs >= this.activeIntrusion.startedAtMs + this.activeIntrusion.durationMs) {
        const intr = this.activeIntrusion;
        this.activeIntrusion = null;
        const targetNode = this.nodeMap.get(intr.nodeId);
        if (targetNode && !targetNode.isolated) {
          targetNode.compromised = true;
          targetNode.activeSessions += 1;
          this.hackerState.currentNodeId = targetNode.id;
          this._appendLog(targetNode.id, 'ERROR', `侵入許諾: ハッカーが ${targetNode.id} (Port ${intr.port}) の突破に成功しました`, 'ALL');
        }
      }
    }

    // 1つの機密ファイルを巡る 0% -> 100% リアルタイム転送攻防戦
    if (this.hackerState.downloadActive && this.status === 'RUNNING') {
      const hackerPlayer = [...this.players.values()].find((p) => p.team === TEAMS.HACKER);
      const isLagging = hackerPlayer && hackerPlayer.rogueProcesses.length > 0;
      const speedPerSec = isLagging ? 2.2 : 5.5; // 偽プロセスで重くなると転送速度が大幅低下
      this.hackerState.downloadProgress = Math.min(100, this.hackerState.downloadProgress + speedPerSec * (dtMs / 1000));
      this._addNoise(2.4 * (dtMs / 1000), 'file-01', 'Outbound secret file transfer in progress');

      if (this.hackerState.downloadProgress >= 100) {
        this.hackerState.downloadActive = false;
        this.status = 'FINISHED';
        this.winner = TEAMS.HACKER;
        this.winReason = 'SECRET_FILE_STOLEN';
        this._emitEvent('MATCH_FINISHED', { winner: this.winner, reason: this.winReason });
      }
    }

    // リソース回復 & 時限デバフ解除
    for (const p of this.players.values()) {
      const hasMalware = this.incidents.some(
        (inc) => inc.targetTeam === p.team && !inc.resolved && inc.type === INCIDENT_TYPES.MALWARE
      );
      const regenRate = hasMalware ? BALANCE.RESOURCE_REGEN_PER_SEC * 0.45 : BALANCE.RESOURCE_REGEN_PER_SEC;
      const maxRes = Math.max(40, BALANCE.RESOURCE_MAX - p.resourceCapPenalty);
      p.resource = Math.min(maxRes, p.resource + regenRate * (dtMs / 1000));

      for (const [appId, info] of Object.entries(p.disruptedApps)) {
        if (this.elapsedMs >= info.untilMs) {
          delete p.disruptedApps[appId];
        }
      }
    }

    // 放置されたインシデントの悪化チェック（無視すると被害拡大）
    for (const inc of this.incidents) {
      if (inc.resolved || inc.escalated) continue;
      if (this.elapsedMs - inc.startedAtMs >= BALANCE.INCIDENT_ESCALATION_MS) {
        inc.escalated = true;
        this._escalateIncident(inc);
      }
    }

    // Mode C: 足場維持時間
    if (this.mode === GAME_MODES.PERSISTENCE_CLEANUP) {
      if (this._countFootholds() > 0) {
        this.mission.holdProgressMs = Math.min(
          this.mission.requiredHoldMs,
          this.mission.holdProgressMs + dtMs
        );
        if (this.mission.holdProgressMs >= this.mission.requiredHoldMs) {
          this._completeObjective('obj-hold-foothold');
        }
      }
    }

    // Vulnerability Drift
    if (this.elapsedMs >= this.nextDriftAtMs) {
      this._triggerVulnerabilityDrift();
    }

    // 期限切れミニゲーム自動失敗（timeLimitMs <= 0 は時間制限なし）
    for (const [playerId, mg] of this.activeMinigames.entries()) {
      if (!mg.timeLimitMs || mg.timeLimitMs <= 0) continue;
      const limitWithGrace = mg.startedAtMs + mg.timeLimitMs + BALANCE.MINIGAME_LATENCY_GRACE_MS;
      if (this.elapsedMs > limitWithGrace) {
        this.activeMinigames.delete(playerId);
        this._emitEvent('MINIGAME_TIMEOUT', { playerId, minigameId: mg.id });
      }
    }
  }

  dispatch(command) {
    if (this.status !== 'RUNNING') {
      return { ok: false, error: 'MATCH_NOT_RUNNING' };
    }
    if (!command || typeof command !== 'object') {
      return { ok: false, error: 'INVALID_COMMAND' };
    }

    const { playerId, type, payload = {} } = command;
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, error: 'UNKNOWN_PLAYER' };
    }

    if (this.elapsedMs < player.bsodUntilMs) {
      return { ok: false, error: 'SYSTEM_BSOD_RECOVERING' };
    }

    const bypassRateLimit =
      type === COMMAND_TYPES.START_MINIGAME ||
      type === COMMAND_TYPES.SUBMIT_MINIGAME ||
      type === COMMAND_TYPES.MINIGAME_ACTION ||
      type === COMMAND_TYPES.CANCEL_MINIGAME ||
      type === COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN;

    if (!bypassRateLimit) {
      if (this.elapsedMs - player.lastCommandMs < BALANCE.COMMAND_RATE_LIMIT_MS) {
        return { ok: false, error: 'RATE_LIMITED' };
      }
      player.lastCommandMs = this.elapsedMs;
    }

    // 2v2 / BOSS チームメール送信
    if (type === COMMAND_TYPES.SEND_TEAM_MAIL) {
      const subject = String(payload.subject ?? '作戦連絡').trim().slice(0, 60);
      const body = String(payload.body ?? '').trim().slice(0, 240);
      if (!body) return { ok: false, error: 'EMPTY_MAIL' };
      const mail = {
        id: `mail-${this.mailSeq++}`,
        timeMs: this.elapsedMs,
        senderName: player.name,
        senderAddr: `${player.name.toLowerCase()}@secure.local`,
        subject,
        body,
        isSpoofed: false,
        read: false,
      };
      this.teamMails[player.team].push(mail);
      this._emitEvent('TEAM_MAIL_RECEIVED', { team: player.team, mail });
      return { ok: true, result: { mailId: mail.id } };
    }

    // 敵によるメールなりすましハッキング
    if (type === COMMAND_TYPES.SPOOF_TEAM_MAIL) {
      if (!this._checkCooldown(player, 'MAIL_SPOOF')) {
        return { ok: false, error: 'ON_COOLDOWN' };
      }
      if (!this._consumeResource(player, 20)) {
        return { ok: false, error: 'INSUFFICIENT_RESOURCE' };
      }
      this._setCooldown(player, 'MAIL_SPOOF', BALANCE.COOLDOWNS.MAIL_SPOOF);
      const enemyTeam = player.team === TEAMS.HACKER ? TEAMS.DEFENDER : TEAMS.HACKER;
      const enemyMate = [...this.players.values()].find((p) => p.team === enemyTeam);
      const realName = enemyMate ? enemyMate.name : 'Partner';
      // 見破り手がかり: アドレスの1文字違い (secure -> secrue) と微妙にズレた時刻
      const spoofMail = {
        id: `mail-${this.mailSeq++}`,
        timeMs: this.elapsedMs + 43000,
        senderName: realName,
        senderAddr: `${realName.toLowerCase()}@secrue.local`,
        subject: String(payload.subject ?? '【緊急】担当変更の連絡').slice(0, 60),
        body: String(payload.body ?? '今狙っている端末は罠だった。すぐ別の端末へ切り替えて！').slice(0, 240),
        isSpoofed: true,
        read: false,
      };
      this.teamMails[enemyTeam].push(spoofMail);
      this._emitEvent('TEAM_MAIL_RECEIVED', { team: enemyTeam, mail: spoofMail });
      return { ok: true };
    }

    if (type === COMMAND_TYPES.TEAM_CHAT) {
      const text = String(payload.text ?? '').trim().slice(0, 200);
      if (!text) return { ok: false, error: 'EMPTY_MESSAGE' };
      const msg = {
        id: `chat-${this.eventSeq}`,
        timeMs: this.elapsedMs,
        playerId,
        senderName: player.name,
        text,
      };
      this.teamChats[player.team].push(msg);
      return { ok: true };
    }

    if (type === COMMAND_TYPES.QUICK_SIGNAL) {
      const signal = String(payload.signal ?? '').trim();
      if (!signal) return { ok: false, error: 'EMPTY_SIGNAL' };
      const msg = {
        id: `sig-${this.eventSeq}`,
        timeMs: this.elapsedMs,
        playerId,
        senderName: player.name,
        text: `[SIGNAL] ${signal}`,
      };
      this.teamChats[player.team].push(msg);
      return { ok: true };
    }

    // ミニゲーム制御
    if (type === COMMAND_TYPES.START_MINIGAME) {
      return this._handleStartMinigame(player, payload);
    }
    if (type === COMMAND_TYPES.MINIGAME_ACTION) {
      return this._handleMinigameAction(player, payload);
    }
    if (type === COMMAND_TYPES.SUBMIT_MINIGAME) {
      return this._handleSubmitMinigame(player, payload);
    }
    if (type === COMMAND_TYPES.CANCEL_MINIGAME) {
      this.activeMinigames.delete(player.id);
      return { ok: true };
    }

    // 同時進行の攻撃・対抗スキル・調査・防御対処
    if (type === COMMAND_TYPES.LAUNCH_CYBER_ACTION) {
      return this._handleLaunchCyberAction(player, payload);
    }
    if (type === COMMAND_TYPES.INVESTIGATE_INCIDENT) {
      return this._handleInvestigateIncident(player, payload);
    }
    if (type === COMMAND_TYPES.RESOLVE_INCIDENT) {
      return this._handleResolveIncident(player, payload);
    }
    if (type === COMMAND_TYPES.KILL_PROCESS) {
      return this._handleKillProcess(player, payload);
    }
    if (type === COMMAND_TYPES.RECOVER_APP) {
      return this._handleRecoverApp(player, payload);
    }

    // Verification Scan 中の防衛Fighterは他行動不可
    if (
      this.verificationScan.inProgressBy === player.id &&
      type !== COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN
    ) {
      return { ok: false, error: 'VERIFICATION_SCAN_IN_PROGRESS' };
    }

    if (type.startsWith('HACKER_')) {
      if (player.team !== TEAMS.HACKER || !isFighterRole(player.role)) {
        return { ok: false, error: 'FORBIDDEN_ROLE' };
      }
      return this._dispatchHackerCommand(player, type, payload);
    }

    if (type.startsWith('DEFENDER_')) {
      if (player.team !== TEAMS.DEFENDER || !isFighterRole(player.role)) {
        return { ok: false, error: 'FORBIDDEN_ROLE' };
      }
      return this._dispatchDefenderCommand(player, type, payload);
    }

    return { ok: false, error: 'UNKNOWN_COMMAND_TYPE' };
  }

  /**
   * 攻撃または対抗スキルの実行
   */
  _handleLaunchCyberAction(player, payload) {
    const spec = CYBER_ACTIONS[payload.actionId];
    if (!spec) return { ok: false, error: 'INVALID_CYBER_ACTION' };
    if (spec.team !== player.team) return { ok: false, error: 'FORBIDDEN_TEAM_ACTION' };
    if (player.disruptedApps[spec.appId]) {
      return { ok: false, error: 'APP_DISRUPTED' };
    }

    const floodPenalty = this._hasActiveIncident(player.team, INCIDENT_TYPES.TRAFFIC_FLOOD) ? 1.35 : 1.0;
    if (!this._checkCooldown(player, spec.id)) {
      return { ok: false, error: 'ON_COOLDOWN' };
    }
    if (!this._consumeResource(player, spec.resourceCost)) {
      return { ok: false, error: 'INSUFFICIENT_RESOURCE' };
    }

    this._setCooldown(player, spec.id, spec.cooldownMs * floodPenalty);

    if (player.team === TEAMS.HACKER) {
      this._addNoise(8 * spec.detectionRate, 'web-01', `Outbound anomaly (${spec.label})`);
    }

    // 成功率判定
    if (!this.prng.chance(spec.successRate)) {
      this._emitEvent('CYBER_ACTION_MISSED', { playerId: player.id, actionId: spec.id });
      return { ok: true, result: { success: false } };
    }

    // ホワイトハッカーの防御・対抗スキル
    if (spec.id === 'SKILL_FORCE_SHUTDOWN') {
      const hackers = [...this.players.values()].filter((p) => p.team === TEAMS.HACKER);
      for (const h of hackers) {
        h.bsodUntilMs = Math.max(h.bsodUntilMs, this.elapsedMs + spec.durationMs);
      }
      this.hackerState.downloadActive = false;
      if (this.activeIntrusion) {
        this.activeIntrusion = null;
        this.defenderState.blockedIntrusions += 1;
      }
      this._appendLog('web-01', 'WARN', 'FORCE_SHUTDOWN: 敵PCを強制シャットダウン（4秒間停止・侵入/転送を中断）！', 'ALL');
      return { ok: true, result: { success: true, shutdownMs: spec.durationMs } };
    }

    if (spec.id === 'SKILL_LOCKDOWN') {
      const node = this.nodeMap.get(payload.nodeId ?? 'file-01');
      if (node) {
        node.lockedUntilMs = this.elapsedMs + spec.durationMs;
        this._appendLog(node.id, 'INFO', `LOCKDOWN active on ${node.hostname} for 25s`, TEAMS.DEFENDER);
      }
      return { ok: true, result: { success: true } };
    }

    if (spec.id === 'SKILL_DECOY') {
      const node = this.nodeMap.get(payload.nodeId ?? 'pc-02');
      if (node) {
        node.decoyActive = true;
        node.holes.push({
          id: `hole-${this.nextHoleSeq++}`,
          nodeId: node.id,
          code: 'HONEYPOT_TRAP',
          label: 'Exposed Service Port',
          severity: 'HIGH',
          port: 8443,
          discoveredByHacker: false,
          discoveredByDefender: true,
          patched: true, // Clean State 判定には影響しないおとり
          isDecoy: true,
        });
        this._appendLog(node.id, 'INFO', `HONEYPOT trap deployed on ${node.hostname}`, TEAMS.DEFENDER);
      }
      return { ok: true, result: { success: true } };
    }

    if (spec.id === 'SKILL_EXPLOIT_DETECTION') {
      this.defenderBuffs.exploitDetectionUntilMs = this.elapsedMs + spec.durationMs;
      return { ok: true, result: { success: true } };
    }

    // ポートハック・パケット盗聴・SQLインジェクション・ブルートフォースの直接効果
    if (spec.id === 'PORT_HACK' || spec.id === 'PACKET_SNIFF') {
      const targetNode = this.nodeMap.get(payload.nodeId ?? 'web-01');
      if (targetNode) {
        targetNode.scannedByHacker = true;
        for (const h of targetNode.holes) {
          if (!h.patched) h.discoveredByHacker = true;
        }
        this._appendLog(targetNode.id, 'INFO', `${spec.label.toUpperCase()}: ${targetNode.hostname} の開放ポートと弱点を特定しました`, TEAMS.HACKER);
      }
    } else if (spec.id === 'SQL_INJECTION') {
      const fileNode = this.nodeMap.get('file-01');
      if (fileNode) {
        this.hackerState.locatedTargetFile = true;
        this._completeObjective('obj-locate-file');
        this._appendLog('file-01', 'INFO', 'SQL_INJECTION: データベースから機密ファイルの位置を特定しました！', TEAMS.HACKER);
      }
    } else if (spec.id === 'BRUTE_FORCE') {
      const targetNode = this.nodeMap.get(payload.nodeId ?? 'web-01');
      if (targetNode && !targetNode.isolated) {
        targetNode.compromised = true;
        targetNode.activeSessions += 1;
        this.hackerState.currentNodeId = targetNode.id;
        this._completeObjective('obj-initial-access');
        this._appendLog(targetNode.id, 'WARN', `BRUTE_FORCE: ${targetNode.hostname} の認証を強行突破しました！`, TEAMS.HACKER);
        this._checkHackerVictory();
      }
    }

    // 相手陣営への同時進行インシデント発生
    const targetTeam = player.team === TEAMS.HACKER ? TEAMS.DEFENDER : TEAMS.HACKER;
    if (spec.id === 'SKILL_TRACE') {
      this.hackerState.tracedUntilMs = this.elapsedMs + spec.durationMs;
    }

    const incident = this._createIncident(targetTeam, spec);
    return { ok: true, result: { success: true, incidentId: incident.id } };
  }

  _createIncident(targetTeam, spec) {
    const inc = {
      id: `inc-${this.incidentSeq++}`,
      type: spec.incidentType,
      sourceActionId: spec.id,
      targetTeam,
      startedAtMs: this.elapsedMs,
      investigated: false,
      resolved: false,
      escalated: false,
      difficulty: spec.defenseDifficulty,
      targetAppId: null,
      titleJp: '相手からの妨害攻撃',
      clueJp: '',
      penaltyJp: '放置するとブルースクリーンや画面エラーが発生します',
      recommendedApp: APPS.THREAT_ANALYZER,
      recommendedDefenseMinigame: MINIGAME_TYPES.LOG_ANOMALY,
    };

    const targetPlayers = [...this.players.values()].filter((p) => p.team === targetTeam);

    if (spec.incidentType === INCIDENT_TYPES.STEALTH_PROCESS) {
      const rogueName = this.prng.pick(ROGUE_PROCESS_NAMES);
      const pid = this.prng.int(4200, 8900);
      for (const tp of targetPlayers) {
        tp.rogueProcesses.push({
          pid,
          name: rogueName,
          cpu: this.prng.int(64, 88),
          incidentId: inc.id,
        });
      }
      inc.titleJp = 'PCが重くなる妨害（偽アプリ起動）';
      inc.clueJp = `「${rogueName}」という偽アプリが裏で動いてPCを重くしています。「タスク マネージャー」を開いて赤文字の行を終了してください。`;
      inc.penaltyJp = '放置するとPCがずっと重いままになり、操作が遅くなります。';
      inc.recommendedApp = APPS.TASK_MANAGER;
    } else if (spec.incidentType === INCIDENT_TYPES.MALWARE) {
      inc.titleJp = 'ウイルス感染（ブルースクリーンの危険）';
      inc.clueJp = '相手があなたのPCにウイルスを送り込みました！下の「防御ミニゲームで直す」を押してウイルスを消してください。';
      inc.penaltyJp = '放置するとブルースクリーンになって5秒間操作できなくなります！';
      inc.recommendedApp = APPS.THREAT_ANALYZER;
      inc.recommendedDefenseMinigame = MINIGAME_TYPES.GRID_MEMORY;
      this._pushOsNotification(targetTeam, {
        id: `notif-${this.eventSeq++}`,
        incidentId: inc.id,
        sourceApp: 'Security Center',
        targetAppId: APPS.THREAT_ANALYZER,
        title: 'ウイルス警告',
        messageJp: 'ウイルスを検出！放置するとブルースクリーンになります。Security Center で直してください。',
        timeMs: this.elapsedMs,
      });
    } else if (spec.incidentType === INCIDENT_TYPES.TRAFFIC_FLOOD) {
      inc.titleJp = '大量アクセス攻撃（画面エラーの危険）';
      inc.clueJp = '相手から大量のゴミ通信が送りつけられています！下の「防御ミニゲームで直す」で [FLOOD] を選んで遮断してください。';
      inc.penaltyJp = '放置すると操作画面が「404エラー」になって使えなくなります！';
      inc.recommendedApp = APPS.THREAT_ANALYZER;
      inc.recommendedDefenseMinigame = MINIGAME_TYPES.TRAFFIC_FILTER;
      this._pushOsNotification(targetTeam, {
        id: `notif-${this.eventSeq++}`,
        incidentId: inc.id,
        sourceApp: 'Security Center',
        targetAppId: APPS.THREAT_ANALYZER,
        title: '通信エラー警告',
        messageJp: '大量アクセス攻撃を受けています！放置すると画面が404エラーになります。',
        timeMs: this.elapsedMs,
      });
    } else if (spec.incidentType === INCIDENT_TYPES.APP_DISRUPT) {
      const victimWin = targetTeam === TEAMS.HACKER ? 'win-console' : 'win-explorer';
      const victimName = victimWin === 'win-console' ? 'コマンド プロンプト' : 'エクスプローラー';
      const mode = this.prng.chance(0.5) ? '404' : 'ERROR';
      inc.targetAppId = victimWin;
      for (const tp of targetPlayers) {
        tp.disruptedApps[victimWin] = {
          type: mode,
          untilMs: this.elapsedMs + spec.durationMs,
          incidentId: inc.id,
        };
      }
      inc.titleJp = `画面クラッシュ攻撃（${victimName}がエラー）`;
      inc.clueJp = `相手が「${victimName}」を壊して ${mode === '404' ? '404エラー' : '応答なしエラー'} にしました！下の「防御ミニゲームで直す」を押して直してください。`;
      inc.penaltyJp = '放置するとブルースクリーンが発生します！';
      inc.recommendedApp = APPS.THREAT_ANALYZER;
      inc.recommendedDefenseMinigame = MINIGAME_TYPES.WIRE_BYPASS;
      this._pushOsNotification(targetTeam, {
        id: `notif-${this.eventSeq++}`,
        incidentId: inc.id,
        sourceApp: 'Security Center',
        targetAppId: APPS.THREAT_ANALYZER,
        title: '画面エラー発生',
        messageJp: `${victimName}がエラーで壊されました！Security Center で直してください。`,
        timeMs: this.elapsedMs,
      });
    } else if (spec.incidentType === INCIDENT_TYPES.UNAUTHORIZED_ACCESS) {
      inc.titleJp = '不正アクセス（乗っ取りの危険）';
      inc.clueJp = '相手があなたのPCをのぞき見しようとしています！下の「防御ミニゲームで直す」で怪しい行を選んで追い出してください。';
      inc.penaltyJp = '放置すると操作画面が404エラーになり、発覚度も上がります！';
      inc.recommendedApp = APPS.THREAT_ANALYZER;
      inc.recommendedDefenseMinigame = MINIGAME_TYPES.LOG_ANOMALY;
      this._pushOsNotification(targetTeam, {
        id: `notif-${this.eventSeq++}`,
        incidentId: inc.id,
        sourceApp: 'Security Center',
        targetAppId: APPS.THREAT_ANALYZER,
        title: '不正アクセス警告',
        messageJp: '不正アクセスを検出！放置すると画面エラーやブルースクリーンになります。',
        timeMs: this.elapsedMs,
      });
    }

    this.incidents.push(inc);
    this._emitEvent('INCIDENT_CREATED', { incidentId: inc.id, targetTeam, type: inc.type });
    return inc;
  }

  _handleInvestigateIncident(player, payload) {
    const inc = this.incidents.find(
      (i) => i.id === payload.incidentId && i.targetTeam === player.team && !i.resolved
    );
    if (!inc) return { ok: false, error: 'INCIDENT_NOT_FOUND' };
    inc.investigated = true;
    this._emitEvent('INCIDENT_INVESTIGATED', { incidentId: inc.id, playerId: player.id });
    return { ok: true, result: { clueJp: inc.clueJp, recommendedApp: inc.recommendedApp } };
  }

  _handleResolveIncident(player, payload) {
    const inc = this.incidents.find(
      (i) => i.id === payload.incidentId && i.targetTeam === player.team && !i.resolved
    );
    if (!inc) return { ok: false, error: 'INCIDENT_NOT_FOUND' };

    const grade = payload.grade ?? MINIGAME_GRADES.GOOD;
    if (grade === MINIGAME_GRADES.FAIL) {
      this._triggerBsodIfAllowed(player, inc);
      return { ok: true, result: { resolved: false, bsodTriggered: this.elapsedMs < player.bsodUntilMs } };
    }

    inc.resolved = true;
    if (inc.targetAppId) {
      for (const tp of this.players.values()) {
        if (tp.team === player.team) {
          delete tp.disruptedApps[inc.targetAppId];
        }
      }
    }
    this._emitEvent('INCIDENT_RESOLVED', { incidentId: inc.id, playerId: player.id });
    return { ok: true, result: { resolved: true } };
  }

  _handleKillProcess(player, payload) {
    const pid = Number(payload.pid);
    const idx = player.rogueProcesses.findIndex((rp) => rp.pid === pid);
    if (idx !== -1) {
      const [removed] = player.rogueProcesses.splice(idx, 1);
      const inc = this.incidents.find((i) => i.id === removed.incidentId);
      if (inc) inc.resolved = true;
      this._emitEvent('ROGUE_PROCESS_KILLED', { playerId: player.id, pid });
      return { ok: true, result: { killedRogue: true } };
    }

    // 正常プロセスを誤って終了した場合の軽いペナルティ
    player.resource = Math.max(0, player.resource - 15);
    return { ok: true, result: { killedRogue: false, falseKill: true } };
  }

  _handleRecoverApp(player, payload) {
    const appId = payload.appId;
    const info = player.disruptedApps[appId];
    if (!info) return { ok: true, result: { recovered: true } };
    delete player.disruptedApps[appId];
    if (info.incidentId) {
      const inc = this.incidents.find((i) => i.id === info.incidentId);
      if (inc) inc.resolved = true;
    }
    return { ok: true, result: { recovered: true } };
  }

  _escalateIncident(inc) {
    const targetPlayers = [...this.players.values()].filter((p) => p.team === inc.targetTeam);
    for (const tp of targetPlayers) {
      if (inc.type === INCIDENT_TYPES.MALWARE || inc.type === INCIDENT_TYPES.APP_DISRUPT) {
        // 放置するとブルースクリーン発生！
        this._triggerBsodIfAllowed(tp, inc);
        tp.resourceCapPenalty = Math.min(30, tp.resourceCapPenalty + 15);
      } else {
        // 放置すると操作中の画面（コマンドプロンプトやEdge）が404エラーになる！
        const victimWin = inc.targetTeam === TEAMS.HACKER ? 'win-console' : 'win-edge';
        inc.targetAppId = victimWin;
        tp.disruptedApps[victimWin] = {
          type: '404',
          untilMs: this.elapsedMs + 30000,
          incidentId: inc.id,
        };
        tp.resource = Math.max(0, tp.resource - 20);
        if (inc.targetTeam === TEAMS.HACKER) {
          this._addNoise(15, 'web-01', 'Unresolved interference caused system 404 fault');
        }
      }
    }
    this._emitEvent('INCIDENT_ESCALATED', { incidentId: inc.id, type: inc.type });
  }

  _triggerBsodIfAllowed(player, inc) {
    if (this.elapsedMs < player.bsodImmunityUntilMs) {
      // 保護クールダウン中はBSOD連発を防ぎ、警告と軽いリソース減少のみ
      player.resource = Math.max(0, player.resource - 15);
      return;
    }
    player.bsodUntilMs = this.elapsedMs + BALANCE.BSOD_DURATION_MS;
    player.bsodImmunityUntilMs = player.bsodUntilMs + BALANCE.BSOD_IMMUNITY_MS;
    // BSOD終了後も発生原因に応じた被害を残す
    player.resourceCapPenalty = Math.min(30, player.resourceCapPenalty + 10);
    this._emitEvent('PLAYER_BSOD_TRIGGERED', {
      playerId: player.id,
      reason: inc?.type ?? 'CRITICAL_SYSTEM_FAULT',
      durationMs: BALANCE.BSOD_DURATION_MS,
    });
  }

  _dispatchHackerCommand(player, type, payload) {
    if (player.disruptedApps[APPS.ATTACK_CONSOLE]) {
      return { ok: false, error: 'ATTACK_CONSOLE_DISRUPTED' };
    }

    const stance = BALANCE.STANCE_MODIFIERS[payload.stance] ? payload.stance : 'NORMAL';
    const grade = BALANCE.GRADE_MODIFIERS[payload.grade] ? payload.grade : MINIGAME_GRADES.GOOD;
    const stanceMod = BALANCE.STANCE_MODIFIERS[stance];
    const gradeMod = BALANCE.GRADE_MODIFIERS[grade];
    const floodPenalty = this._hasActiveIncident(TEAMS.HACKER, INCIDENT_TYPES.TRAFFIC_FLOOD) ? 1.3 : 1.0;

    switch (type) {
      case COMMAND_TYPES.HACKER_START_INTRUSION: {
        if (this.activeIntrusion) return { ok: false, error: 'INTRUSION_ALREADY_ACTIVE' };
        const nodeId = payload.nodeId || 'web-01';
        const port = payload.port || this.prng.pick([22, 80, 443, 3389, 8080]);
        const cmdText = `block ${nodeId} ${port}`;
        this.activeIntrusion = {
          id: `intr-${this.eventSeq++}`,
          nodeId,
          port,
          cmdText,
          startedAtMs: this.elapsedMs,
          durationMs: 11000, // 11秒以内に防衛側が遮断またはタイピング迎撃すれば阻止！
        };
        this._appendLog(nodeId, 'WARN', `侵入検知: ブラックハッカーが ${nodeId} (Port ${port}) へアクセス試行中！`, TEAMS.DEFENDER);
        this._pushOsNotification(TEAMS.DEFENDER, {
          id: `notif-${this.eventSeq++}`,
          incidentId: null,
          sourceApp: 'Security Center',
          targetAppId: APPS.THREAT_ANALYZER,
          title: '侵入アクセス検知！',
          messageJp: `ハッカーが ${nodeId} (Port ${port}) に侵入中！Security Center で通信遮断または高速タイピング迎撃してください！`,
          timeMs: this.elapsedMs,
        });
        return { ok: true, result: { intrusionId: this.activeIntrusion.id } };
      }

      case COMMAND_TYPES.HACKER_OPEN_CONSOLE: {
        this.hackerState.consoleOpened = true;
        return { ok: true };
      }

      case COMMAND_TYPES.HACKER_DISCOVER_IP: {
        this.hackerState.ipDiscovered = true;
        this._appendLog('web-01', 'INFO', `TARGET IP 特定完了: ${this.targetIntel.ip} (${this.targetIntel.domain})`, TEAMS.HACKER);
        return { ok: true, result: { ip: this.targetIntel.ip } };
      }

      case COMMAND_TYPES.HACKER_SCAN_IP: {
        const ip = String(payload.ip || '').trim();
        if (ip !== this.targetIntel.ip) {
          return { ok: false, error: `IPが違います（正しいターゲットIP: ${this.hackerState.ipDiscovered ? this.targetIntel.ip : '未特定'}）` };
        }
        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog('web-01', 'WARN', `PORT_SCAN 失敗 (${ip})`, TEAMS.HACKER);
          return { ok: true, result: { scanned: false } };
        }
        this.hackerState.ipDiscovered = true;
        this.hackerState.portsScanned = true;
        this._addNoise(10, 'web-01', `Port scan detected on ${ip}`);
        const portsStr = this.targetIntel.ports.map((p) => `${p.port}(${p.service})`).join(', ');
        this._appendLog('web-01', 'INFO', `開放ポート発見: ${portsStr}`, TEAMS.HACKER);
        return { ok: true, result: { scanned: true, ports: this.targetIntel.ports } };
      }

      case COMMAND_TYPES.HACKER_BREACH_PORT: {
        const portNum = Number(payload.port);
        const portObj = this.targetIntel.ports.find((p) => p.port === portNum);
        if (!portObj) {
          return { ok: false, error: `ポート ${portNum} は開いていません` };
        }
        if (grade === MINIGAME_GRADES.FAIL) {
          this._addNoise(14, 'web-01', `Failed breach attempt on port ${portNum}`);
          this._appendLog('web-01', 'WARN', `Port ${portNum} の突破に失敗しました`, TEAMS.HACKER);
          return { ok: true, result: { breached: false } };
        }
        portObj.breached = true;
        this._addNoise(15, 'web-01', `Firewall port ${portNum} breached!`);
        this._appendLog('web-01', 'INFO', `Port ${portNum} (${portObj.service}) を突破しました！`, TEAMS.HACKER);

        if (this.targetIntel.ports.every((p) => p.breached)) {
          this.hackerState.breachedAllPorts = true;
          this.hackerState.currentNodeId = 'file-01';
          this.hackerState.locatedTargetFile = true;
          this._appendLog('file-01', 'INFO', `最深部到達！機密ファイル「${this.targetIntel.secretFileName}」を発見しました！`, TEAMS.HACKER);
        }
        return { ok: true, result: { breached: true, allBreached: this.hackerState.breachedAllPorts } };
      }

      case COMMAND_TYPES.HACKER_START_DOWNLOAD: {
        if (!this.hackerState.breachedAllPorts) {
          return { ok: false, error: 'まだすべてのポートを突破していません' };
        }
        this.hackerState.downloadActive = true;
        this._addNoise(18, 'file-01', `ALERT: ${this.targetIntel.secretFileName} の抜き取り転送が開始されました！`);
        this._appendLog('file-01', 'WARN', `${this.targetIntel.secretFileName} の抜き取り開始（0% -> 100% 攻防戦）`, 'ALL');
        this._pushOsNotification(TEAMS.DEFENDER, {
          id: `notif-${this.eventSeq++}`,
          incidentId: null,
          sourceApp: 'Security Center',
          targetAppId: APPS.THREAT_ANALYZER,
          title: '機密ファイル流出警報',
          messageJp: `${this.targetIntel.secretFileName} が外部へ抜き取られています！通信を遮断してください！`,
          timeMs: this.elapsedMs,
        });
        return { ok: true };
      }

      case COMMAND_TYPES.HACKER_RECON: {
        if (!this._checkCooldown(player, 'RECON')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        this._setCooldown(player, 'RECON', BALANCE.COOLDOWNS.RECON * gradeMod.cooldownMultiplier * floodPenalty);
        this._addNoise(6 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, node.id, 'Port scan signature detected');

        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog(node.id, 'WARN', `SCAN_FAILED on ${node.hostname}`, TEAMS.HACKER);
          return { ok: true, result: { discoveredHoles: 0 } };
        }

        node.scannedByHacker = true;
        let discovered = 0;
        for (const hole of node.holes) {
          if ((!hole.patched || hole.isDecoy) && !hole.discoveredByHacker) {
            hole.discoveredByHacker = true;
            discovered++;
          }
        }
        const total = node.holes.filter((h) => (!h.patched || h.isDecoy) && h.discoveredByHacker).length;
        this._appendLog(node.id, 'INFO', `PORT_SCAN ${node.hostname}: ${total} open port(s) found`, TEAMS.HACKER);
        return { ok: true, result: { discoveredHoles: discovered } };
      }

      case COMMAND_TYPES.HACKER_INITIAL_ACCESS: {
        if (!this._checkCooldown(player, 'EXPLOIT')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node || !node.entryPoint) return { ok: false, error: 'INVALID_ENTRY_NODE' };
        if (node.isolated) return { ok: false, error: 'NODE_ISOLATED' };
        if (this.elapsedMs < node.lockedUntilMs) return { ok: false, error: 'NODE_LOCKED_DOWN' };

        const usableHole = node.holes.find((h) => (!h.patched || h.isDecoy) && h.discoveredByHacker);
        if (!usableHole) return { ok: false, error: 'NO_DISCOVERED_HOLE' };

        this._setCooldown(player, 'EXPLOIT', BALANCE.COOLDOWNS.EXPLOIT * gradeMod.cooldownMultiplier * floodPenalty);

        if (usableHole.isDecoy) {
          this._addNoise(32, node.id, `HONEYPOT_TRIGGERED on ${node.hostname}!`);
          this._appendLog(node.id, 'ERROR', `TRAP_ALERT: ${node.hostname} was a Honeypot decoy!`, TEAMS.HACKER);
          return { ok: true, result: { entered: false, decoyTriggered: true } };
        }

        this._addNoise(14 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, node.id, `Anomalous session opened on ${node.hostname}`);
        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog(node.id, 'WARN', `ACCESS_DENIED on ${node.hostname}`, TEAMS.HACKER);
          return { ok: true, result: { entered: false } };
        }

        node.compromised = true;
        node.activeSessions += 1;
        this.hackerState.currentNodeId = node.id;
        this._completeObjective('obj-initial-access');
        this._appendLog(node.id, 'INFO', `ACCESS_GRANTED on ${node.hostname} (${node.ip})`, TEAMS.HACKER);
        this._checkHackerVictory();
        return { ok: true, result: { entered: true, nodeId: node.id } };
      }

      case COMMAND_TYPES.HACKER_LATERAL_MOVE: {
        if (!this._checkCooldown(player, 'LATERAL_MOVE')) return { ok: false, error: 'ON_COOLDOWN' };
        const fromNode = this.nodeMap.get(this.hackerState.currentNodeId);
        const toNode = this.nodeMap.get(payload.targetNodeId);
        if (!fromNode || fromNode.activeSessions <= 0) return { ok: false, error: 'NO_ACTIVE_SESSION' };
        if (!toNode || !fromNode.neighbors.includes(toNode.id)) return { ok: false, error: 'NODE_NOT_ADJACENT' };
        if (toNode.isolated) return { ok: false, error: 'NODE_ISOLATED' };
        if (this.elapsedMs < toNode.lockedUntilMs) return { ok: false, error: 'NODE_LOCKED_DOWN' };

        this._setCooldown(player, 'LATERAL_MOVE', BALANCE.COOLDOWNS.LATERAL_MOVE * gradeMod.cooldownMultiplier * floodPenalty);
        this._addNoise(12 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, toNode.id, `Lateral auth attempt from ${fromNode.ip}`);

        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog(toNode.id, 'WARN', `PIVOT_FAILED to ${toNode.hostname}`, TEAMS.HACKER);
          return { ok: true, result: { moved: false } };
        }

        toNode.compromised = true;
        toNode.activeSessions += 1;
        this.hackerState.currentNodeId = toNode.id;
        this._appendLog(toNode.id, 'INFO', `PIVOT_SUCCESS -> ${toNode.hostname} (${toNode.ip})`, TEAMS.HACKER);

        if (this.mode === GAME_MODES.LATERAL_MOVEMENT && toNode.id === this.mission.targetNodeId) {
          this._completeObjective('obj-reach-target');
        }
        this._checkHackerVictory();
        return { ok: true, result: { moved: true, nodeId: toNode.id } };
      }

      case COMMAND_TYPES.HACKER_PLANT_FOOTHOLD: {
        if (!this._checkCooldown(player, 'PLANT_FOOTHOLD')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId ?? this.hackerState.currentNodeId);
        if (!node || node.activeSessions <= 0) return { ok: false, error: 'NO_ACTIVE_SESSION_ON_NODE' };

        this._setCooldown(player, 'PLANT_FOOTHOLD', BALANCE.COOLDOWNS.PLANT_FOOTHOLD * gradeMod.cooldownMultiplier);
        this._addNoise(10 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, node.id, `Persistence service registered on ${node.hostname}`);

        if (grade === MINIGAME_GRADES.FAIL) return { ok: true, result: { planted: false } };

        const foothold = {
          id: `fh-${this.prng.hex(6)}`,
          nodeId: node.id,
          name: payload.serviceName ?? `svc_sync_${this.prng.hex(3)}`,
          plantedAtMs: this.elapsedMs,
          discoveredByDefender: false,
        };
        node.footholds.push(foothold);
        this._appendLog(node.id, 'INFO', `FOOTHOLD_ACTIVE: ${foothold.name} on ${node.hostname}`, TEAMS.HACKER);
        if (this.mode === GAME_MODES.PERSISTENCE_CLEANUP) {
          this._completeObjective('obj-plant-foothold');
        }
        this._checkHackerVictory();
        return { ok: true, result: { planted: true, footholdId: foothold.id } };
      }

      case COMMAND_TYPES.HACKER_FILE_SEARCH: {
        if (this.mode !== GAME_MODES.DATA_EXFILTRATION) return { ok: false, error: 'INVALID_MODE_FOR_ACTION' };
        if (!this._checkCooldown(player, 'FILE_SEARCH')) return { ok: false, error: 'ON_COOLDOWN' };
        const fileNode = this.nodeMap.get('file-01');
        if (!fileNode || fileNode.activeSessions <= 0) return { ok: false, error: 'NO_SESSION_ON_FILE_SERVER' };

        this._setCooldown(player, 'FILE_SEARCH', BALANCE.COOLDOWNS.FILE_SEARCH * gradeMod.cooldownMultiplier);
        const queryDept = payload.dept ?? this.mission.targetFileHint?.dept ?? null;
        const queryYear = payload.year ? Number(payload.year) : (this.mission.targetFileHint?.year ?? null);
        const matches = fileNode.files.filter((f) => {
          if (queryDept && f.dept !== queryDept) return false;
          if (queryYear && f.year !== queryYear) return false;
          return true;
        });

        this._addNoise(5 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, fileNode.id, 'File server directory query');

        const foundTarget = matches.some((f) => f.isTarget);
        if (foundTarget && grade !== MINIGAME_GRADES.FAIL) {
          this.hackerState.locatedTargetFile = true;
          this._completeObjective('obj-locate-file');
        }

        const simplified = matches.slice(0, 12).map((f) => ({
          id: f.id,
          name: f.name,
          sizeKb: f.sizeKb,
          isTarget: f.isTarget,
          exfiltratedChunks: f.exfiltratedChunks,
          totalChunks: f.totalChunks,
        }));
        this.hackerState.lastSearchResults = simplified;

        this._appendLog(
          fileNode.id,
          'INFO',
          `FS_QUERY: ${matches.length} files matched${foundTarget ? ' [TARGET_LOCATED]' : ''}`,
          TEAMS.HACKER
        );
        this._checkHackerVictory();
        return { ok: true, result: { matchCount: matches.length, files: simplified, foundTarget } };
      }

      case COMMAND_TYPES.HACKER_EXFILTRATE: {
        if (this.mode !== GAME_MODES.DATA_EXFILTRATION) return { ok: false, error: 'INVALID_MODE_FOR_ACTION' };
        if (!this._checkCooldown(player, 'EXFIL_CHUNK')) return { ok: false, error: 'ON_COOLDOWN' };
        const fileNode = this.nodeMap.get('file-01');
        if (!fileNode || fileNode.activeSessions <= 0) return { ok: false, error: 'NO_SESSION_ON_FILE_SERVER' };
        if (!this.hackerState.locatedTargetFile) return { ok: false, error: 'TARGET_FILE_NOT_LOCATED' };

        const targetFile = fileNode.files.find((f) => f.id === this.mission.targetFileId);
        if (!targetFile) return { ok: false, error: 'TARGET_FILE_MISSING' };

        this._setCooldown(player, 'EXFIL_CHUNK', BALANCE.COOLDOWNS.EXFIL_CHUNK * gradeMod.cooldownMultiplier * floodPenalty);

        const chunks = stance === 'FAST' ? 2 : 1;
        const baseNoise = stance === 'FAST' ? 22 : 9;
        this._addNoise(baseNoise * gradeMod.noiseMultiplier, fileNode.id, 'Outbound encrypted transfer spike');

        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog(fileNode.id, 'WARN', 'EXFIL_PACKET_DROPPED', TEAMS.HACKER);
          return { ok: true, result: { exfiltratedChunks: targetFile.exfiltratedChunks, totalChunks: targetFile.totalChunks } };
        }

        targetFile.exfiltratedChunks = Math.min(targetFile.totalChunks, targetFile.exfiltratedChunks + chunks);
        for (const item of this.hackerState.lastSearchResults) {
          if (item.id === targetFile.id) item.exfiltratedChunks = targetFile.exfiltratedChunks;
        }

        this._appendLog(
          fileNode.id,
          'INFO',
          `EXFIL_STREAM: ${targetFile.name} [${targetFile.exfiltratedChunks}/${targetFile.totalChunks}]`,
          TEAMS.HACKER
        );

        if (targetFile.exfiltratedChunks >= targetFile.totalChunks) {
          this._completeObjective('obj-exfil-file');
        }
        this._checkHackerVictory();
        return {
          ok: true,
          result: { exfiltratedChunks: targetFile.exfiltratedChunks, totalChunks: targetFile.totalChunks },
        };
      }

      case COMMAND_TYPES.HACKER_COVER_TRACKS: {
        if (!this._checkCooldown(player, 'COVER_TRACKS')) return { ok: false, error: 'ON_COOLDOWN' };
        this._setCooldown(player, 'COVER_TRACKS', BALANCE.COOLDOWNS.COVER_TRACKS * gradeMod.cooldownMultiplier);
        if (grade !== MINIGAME_GRADES.FAIL) {
          this.noise = Math.max(0, this.noise - 20 * gradeMod.progressMultiplier);
          this.hackerState.tracksCovered = true;
          this._appendLog('web-01', 'INFO', 'LOG_SCRUBBER: Audit trails sanitized', TEAMS.HACKER);
          if (this.mode === GAME_MODES.PERSISTENCE_CLEANUP) {
            this._completeObjective('obj-cover-tracks');
          }
        }
        this._checkHackerVictory();
        return { ok: true, result: { noise: this.noise } };
      }

      default:
        return { ok: false, error: 'UNKNOWN_HACKER_COMMAND' };
    }
  }

  _dispatchDefenderCommand(player, type, payload) {
    const grade = BALANCE.GRADE_MODIFIERS[payload.grade] ? payload.grade : MINIGAME_GRADES.GOOD;
    const gradeMod = BALANCE.GRADE_MODIFIERS[grade];

    switch (type) {
      case COMMAND_TYPES.DEFENDER_BLOCK_INTRUSION: {
        if (!this.activeIntrusion) {
          return { ok: false, error: '現在アクセス試行中の侵入はありません' };
        }
        const grade = payload.grade || MINIGAME_GRADES.GOOD;
        if (grade === MINIGAME_GRADES.FAIL) {
          return { ok: true, result: { blocked: false } };
        }
        const intr = this.activeIntrusion;
        this.activeIntrusion = null;
        this.defenderState.blockedIntrusions += 1;
        // 相手より早くタイピング迎撃した場合は敵PCを3秒遅延させるボーナス
        if (payload.fastTypeWin) {
          const hackers = [...this.players.values()].filter((p) => p.team === TEAMS.HACKER);
          for (const h of hackers) {
            h.bsodUntilMs = Math.max(h.bsodUntilMs, this.elapsedMs + 3000);
          }
        }
        this._appendLog(intr.nodeId, 'INFO', `通信遮断成功: ${intr.nodeId} (Port ${intr.port}) への侵入を阻止しました！`, 'ALL');
        return { ok: true, result: { blocked: true } };
      }

      case COMMAND_TYPES.DEFENDER_OPEN_SECURITY_CENTER: {
        this.defenderState.securityCenterOpened = true;
        return { ok: true };
      }

      case COMMAND_TYPES.DEFENDER_CUT_DOWNLOAD: {
        if (!this.hackerState.downloadActive) {
          return { ok: false, error: '現在ファイル転送は行われていません' };
        }
        this.hackerState.downloadActive = false;
        this.hackerState.downloadCutCount += 1;
        this.hackerState.downloadProgress = Math.max(0, this.hackerState.downloadProgress - 12);
        this._appendLog('file-01', 'WARN', 'DEFENDER が機密ファイルの抜き取り通信を強制遮断しました！', 'ALL');
        this._pushOsNotification(TEAMS.HACKER, {
          id: `notif-${this.eventSeq++}`,
          incidentId: null,
          sourceApp: 'Attack Console',
          targetAppId: APPS.ATTACK_CONSOLE,
          title: '通信遮断',
          messageJp: '防衛側にファイル転送を遮断されました！再度 download を実行して再開してください。',
          timeMs: this.elapsedMs,
        });
        return { ok: true };
      }

      case COMMAND_TYPES.DEFENDER_AUDIT_NODE: {
        if (player.disruptedApps[APPS.VULN_SCANNER]) return { ok: false, error: 'VULN_SCANNER_DISRUPTED' };
        if (!this._checkCooldown(player, 'AUDIT_NODE')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        this._setCooldown(player, 'AUDIT_NODE', BALANCE.COOLDOWNS.AUDIT_NODE * gradeMod.cooldownMultiplier);
        if (grade === MINIGAME_GRADES.FAIL) return { ok: true, result: { discoveredHoles: 0, discoveredFootholds: 0 } };

        let discoveredHoles = 0;
        for (const hole of node.holes) {
          if (!hole.patched && !hole.discoveredByDefender) {
            hole.discoveredByDefender = true;
            discoveredHoles++;
          }
        }
        let discoveredFootholds = 0;
        for (const fh of node.footholds) {
          if (!fh.discoveredByDefender) {
            fh.discoveredByDefender = true;
            discoveredFootholds++;
          }
        }
        this._appendLog(
          node.id,
          'INFO',
          `AUDIT ${node.hostname}: holes=${discoveredHoles}, backdoors=${discoveredFootholds}`,
          TEAMS.DEFENDER
        );
        return { ok: true, result: { discoveredHoles, discoveredFootholds } };
      }

      case COMMAND_TYPES.DEFENDER_PATCH_HOLE: {
        if (player.disruptedApps[APPS.VULN_SCANNER]) return { ok: false, error: 'VULN_SCANNER_DISRUPTED' };
        if (!this._checkCooldown(player, 'PATCH_HOLE')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        const hole = node.holes.find((h) => h.id === payload.holeId && !h.patched && h.discoveredByDefender);
        if (!hole) return { ok: false, error: 'HOLE_NOT_FOUND_OR_UNDISCOVERED' };

        this._setCooldown(player, 'PATCH_HOLE', BALANCE.COOLDOWNS.PATCH_HOLE * gradeMod.cooldownMultiplier);
        if (grade === MINIGAME_GRADES.FAIL) return { ok: true, result: { patched: false } };

        hole.patched = true;
        this._appendLog(node.id, 'INFO', `Security patch applied for ${hole.code} (${hole.id})`, 'ALL');
        return { ok: true, result: { patched: true, holeId: hole.id } };
      }

      case COMMAND_TYPES.DEFENDER_ISOLATE_NODE: {
        if (player.disruptedApps[APPS.QUARANTINE]) return { ok: false, error: 'QUARANTINE_DISRUPTED' };
        if (!this._checkCooldown(player, 'ISOLATE_NODE')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        const isActuallyThreatened = node.activeSessions > 0 || node.footholds.length > 0;
        node.isolated = true;
        node.activeSessions = 0;
        if (this.hackerState.currentNodeId === node.id) {
          this.hackerState.currentNodeId = this._findAnyActiveSessionNodeId();
        }

        if (!isActuallyThreatened) {
          this._setCooldown(player, 'ISOLATE_NODE', BALANCE.COOLDOWNS.ISOLATE_FALSE_POSITIVE_PENALTY);
          this._appendLog(node.id, 'WARN', `FALSE_POSITIVE_ISOLATION on ${node.hostname}`, TEAMS.HACKER);
          return { ok: true, result: { isolated: true, falsePositive: true } };
        }

        this._setCooldown(player, 'ISOLATE_NODE', BALANCE.COOLDOWNS.ISOLATE_NODE);
        this._appendLog(node.id, 'WARN', `NET_ISOLATION: ${node.hostname} quarantined`, 'ALL');
        return { ok: true, result: { isolated: true, falsePositive: false } };
      }

      case COMMAND_TYPES.DEFENDER_RESTORE_NODE: {
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };
        node.isolated = false;
        this._appendLog(node.id, 'INFO', `NET_RESTORE: ${node.hostname} reconnected`, 'ALL');
        return { ok: true, result: { isolated: false } };
      }

      case COMMAND_TYPES.DEFENDER_TERMINATE_SESSION: {
        if (!this._checkCooldown(player, 'TERMINATE_SESSION')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        this._setCooldown(player, 'TERMINATE_SESSION', BALANCE.COOLDOWNS.TERMINATE_SESSION);
        const dropped = node.activeSessions;
        node.activeSessions = 0;
        if (this.hackerState.currentNodeId === node.id) {
          this.hackerState.currentNodeId = this._findAnyActiveSessionNodeId();
        }
        if (dropped > 0) {
          this._appendLog(node.id, 'WARN', `SESSION_KILLED on ${node.hostname}`, 'ALL');
        }
        return { ok: true, result: { dropped } };
      }

      case COMMAND_TYPES.DEFENDER_REMOVE_FOOTHOLD: {
        if (!this._checkCooldown(player, 'REMOVE_FOOTHOLD')) return { ok: false, error: 'ON_COOLDOWN' };
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        const idx = node.footholds.findIndex((f) => f.id === payload.footholdId && f.discoveredByDefender);
        if (idx === -1) return { ok: false, error: 'FOOTHOLD_NOT_FOUND_OR_UNDISCOVERED' };

        this._setCooldown(player, 'REMOVE_FOOTHOLD', BALANCE.COOLDOWNS.REMOVE_FOOTHOLD * gradeMod.cooldownMultiplier);
        if (grade === MINIGAME_GRADES.FAIL) return { ok: true, result: { removed: false } };

        const [removed] = node.footholds.splice(idx, 1);
        this._appendLog(node.id, 'WARN', `BACKDOOR_PURGED on ${node.hostname}`, 'ALL');
        return { ok: true, result: { removed: true, footholdId: removed.id } };
      }

      case COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN: {
        if (!this._checkCooldown(player, 'VERIFICATION_SCAN')) return { ok: false, error: 'ON_COOLDOWN' };
        if (this.verificationScan.inProgressBy) return { ok: false, error: 'ALREADY_IN_PROGRESS' };
        this.verificationScan.inProgressBy = player.id;
        this.verificationScan.startedAtMs = this.elapsedMs;
        return { ok: true };
      }

      case COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN: {
        if (this.verificationScan.inProgressBy !== player.id) {
          return { ok: false, error: 'SCAN_NOT_STARTED' };
        }
        this.verificationScan.inProgressBy = null;
        this.verificationScan.startedAtMs = null;

        const passedTasks = Boolean(payload.passedTasks);
        const cleanStatus = this.getCleanStateSummary();

        if (passedTasks && cleanStatus.isClean) {
          this.verificationScan.lastResult = { status: 'CLEAN', ...cleanStatus };
          this.status = 'FINISHED';
          this.winner = TEAMS.DEFENDER;
          this.winReason = 'CLEAN_STATE_VERIFIED';
          this._emitEvent('MATCH_FINISHED', { winner: this.winner, reason: this.winReason });
          return { ok: true, result: { status: 'CLEAN', winner: this.winner } };
        }

        this._setCooldown(player, 'VERIFICATION_SCAN', BALANCE.COOLDOWNS.VERIFICATION_SCAN_FAIL);
        this.verificationScan.lastResult = {
          status: 'NOT_CLEAN',
          passedTasks,
          sessions: cleanStatus.sessions,
          footholds: cleanStatus.footholds,
          unpatchedHoles: cleanStatus.unpatchedHoles,
        };
        return { ok: true, result: this.verificationScan.lastResult };
      }

      default:
        return { ok: false, error: 'UNKNOWN_DEFENDER_COMMAND' };
    }
  }

  _handleStartMinigame(player, payload) {
    const requestedType = payload.minigameType;
    const type = requestedType
      ? requestedType
      : pickNextMinigameType(this.prng, DEFAULT_MINIGAME_POOL, player.lastMinigameType);

    player.lastMinigameType = type;

    const context = {
      dept: this.mission.targetFileHint?.dept,
      year: this.mission.targetFileHint?.year,
      ...(payload.context ?? {}),
    };

    const session = createMinigameSession(this.prng, player.id, type, context, this.elapsedMs);
    if (payload.timeLimitMs) {
      session.timeLimitMs = payload.timeLimitMs;
    }

    this.activeMinigames.set(player.id, session);
    return {
      ok: true,
      result: {
        id: session.id,
        type: session.type,
        prompt: session.prompt,
        timeLimitMs: session.timeLimitMs,
        clientPayload: session.clientPayload,
      },
    };
  }

  _handleMinigameAction(player, payload) {
    const session = this.activeMinigames.get(player.id);
    if (!session || session.id !== payload.minigameId) {
      return { ok: false, error: 'NO_ACTIVE_MINIGAME' };
    }
    const res = applyMinigameStepAction(session, payload);
    if (!res.ok) return res;

    if (res.completed) {
      this.activeMinigames.delete(player.id);
      const elapsed = this.elapsedMs - session.startedAtMs;
      const grade = res.autoGrade ?? MINIGAME_GRADES.GOOD;
      return { ok: true, result: { completed: true, grade, elapsedMs: elapsed, clientPayload: session.clientPayload } };
    }

    return { ok: true, result: { completed: false, clientPayload: session.clientPayload } };
  }

  _handleSubmitMinigame(player, payload) {
    const session = this.activeMinigames.get(player.id);
    if (!session || session.id !== payload.minigameId) {
      return { ok: false, error: 'NO_ACTIVE_MINIGAME' };
    }
    this.activeMinigames.delete(player.id);

    const elapsed = this.elapsedMs - session.startedAtMs;
    const grade = gradeMinigameSubmission(session, payload.answer, elapsed);
    return { ok: true, result: { grade, elapsedMs: elapsed } };
  }

  getCleanStateSummary() {
    let sessions = 0;
    let footholds = 0;
    let unpatchedHoles = 0;

    for (const node of this.nodes) {
      sessions += node.activeSessions;
      footholds += node.footholds.length;
      for (const hole of node.holes) {
        if (!hole.patched) unpatchedHoles += 1;
      }
    }

    return {
      isClean: sessions === 0 && footholds === 0 && unpatchedHoles === 0,
      sessions,
      footholds,
      unpatchedHoles,
    };
  }

  getViewFor(playerId) {
    const player = this.players.get(playerId);
    if (!player) return null;

    const isHacker = player.team === TEAMS.HACKER;
    const activeMg = this.activeMinigames.get(playerId);

    const visibleNodes = this.nodes.map((node) => {
      const visibleHoles = node.holes
        .filter((h) => (!h.patched || (isHacker && h.isDecoy)) && (isHacker ? h.discoveredByHacker : h.discoveredByDefender))
        .map((h) => ({
          id: h.id,
          code: h.code,
          label: h.label,
          severity: h.severity,
          port: h.port,
        }));

      const visibleFootholds = node.footholds
        .filter((f) => isHacker || f.discoveredByDefender)
        .map((f) => ({ id: f.id, name: f.name }));

      return {
        id: node.id,
        hostname: node.hostname,
        ip: node.ip,
        type: node.type,
        zone: node.zone,
        x: node.x,
        y: node.y,
        entryPoint: node.entryPoint,
        neighbors: [...node.neighbors],
        isolated: node.isolated,
        lockedDown: this.elapsedMs < node.lockedUntilMs,
        activeSessions: isHacker ? node.activeSessions : undefined,
        scannedByHacker: isHacker ? Boolean(node.scannedByHacker) : undefined,
        holes: visibleHoles,
        footholds: visibleFootholds,
      };
    });

    const cooldownRemaining = {};
    for (const [key, readyAt] of Object.entries(player.cooldowns)) {
      const rem = Math.max(0, readyAt - this.elapsedMs);
      if (rem > 0) cooldownRemaining[key] = rem;
    }

    const fileNode = this.nodeMap.get('file-01');
    const targetFile = fileNode?.files.find((f) => f.id === this.mission.targetFileId);

    const teamIncidents = this.incidents
      .filter((i) => i.targetTeam === player.team && !i.resolved)
      .map((i) => ({
        id: i.id,
        type: i.type,
        titleJp: i.titleJp,
        penaltyJp: i.penaltyJp,
        startedAtMs: i.startedAtMs,
        remainingEscalationMs: Math.max(0, BALANCE.INCIDENT_ESCALATION_MS - (this.elapsedMs - i.startedAtMs)),
        investigated: i.investigated,
        escalated: i.escalated,
        targetAppId: i.targetAppId,
        clueJp: i.clueJp,
        recommendedApp: i.recommendedApp,
        recommendedDefenseMinigame: i.recommendedDefenseMinigame,
      }));

    // Task Manager 用プロセス一覧（正常プロセス＋紛れ込んだ赤文字プロセス）
    const processes = [
      ...NORMAL_PROCESSES.map((p) => ({ ...p, isRogue: false })),
      ...player.rogueProcesses.map((rp) => ({
        pid: rp.pid,
        name: rp.name,
        cpu: rp.cpu,
        isRogue: true,
      })),
    ];

    return {
      elapsedMs: this.elapsedMs,
      status: this.status,
      winner: this.winner,
      winReason: this.winReason,
      mode: this.mode,
      format: this.format,
      self: {
        id: player.id,
        name: player.name,
        role: player.role,
        team: player.team,
        resource: Math.round(player.resource),
        maxResource: Math.max(40, BALANCE.RESOURCE_MAX - player.resourceCapPenalty),
        cooldowns: cooldownRemaining,
        bsodRemainingMs: Math.max(0, player.bsodUntilMs - this.elapsedMs),
        lagActive: player.rogueProcesses.length > 0,
        disruptedApps: { ...player.disruptedApps },
      },
      noise: Math.round(this.noise * 10) / 10,
      maxNoiseReached: Math.round(this.maxNoiseReached * 10) / 10,
      alertCount: this.alertCount,
      nodes: visibleNodes,
      mission: isHacker
        ? {
            title: this.mission.title,
            briefingJp: this.mission.briefingJp,
            restrictionJp: this.mission.restrictionJp,
            bonusJp: this.mission.bonusJp,
            objectives: this.mission.objectives.map((o) => ({ ...o })),
            targetFileHint: this.mission.targetFileHint ?? null,
          }
        : {
            title: 'DEFENSE_DIRECTIVE',
            briefingJp:
              '全セキュリティホールの修正、不正セッションの遮断、裏口の排除を完了し、Recovery Center から Verification Scan に合格せよ。',
            objectives: [
              {
                id: 'def-holes',
                labelJp: 'ネットワークの脆弱性（ホール）をすべて監査・修正する',
                completed: this.getCleanStateSummary().unpatchedHoles === 0,
              },
              {
                id: 'def-clean',
                labelJp: '不正セッションと裏口（Foothold）をゼロにする',
                completed: this.getCleanStateSummary().sessions === 0 && this.getCleanStateSummary().footholds === 0,
              },
              {
                id: 'def-verify',
                labelJp: 'Recovery Center で Verification Scan に合格する',
                completed: this.winner === TEAMS.DEFENDER,
              },
            ],
          },
      targetIntel: {
        domain: this.targetIntel.domain,
        ip: isHacker ? this.targetIntel.ip : this.targetIntel.ip,
        ipDiscovered: this.hackerState.ipDiscovered,
        portsScanned: this.hackerState.portsScanned,
        ports: this.hackerState.portsScanned || !isHacker ? this.targetIntel.ports.map((p) => ({ ...p })) : [],
        breachedAllPorts: this.hackerState.breachedAllPorts,
        secretFileName: this.hackerState.breachedAllPorts || !isHacker ? this.targetIntel.secretFileName : null,
        downloadActive: this.hackerState.downloadActive,
        downloadProgress: Math.round(this.hackerState.downloadProgress),
        consoleOpened: this.hackerState.consoleOpened,
      },
      hackerCurrentNodeId: isHacker ? this.hackerState.currentNodeId : null,
      hackerFiles: isHacker
        ? {
            locatedTargetFile: this.hackerState.locatedTargetFile,
            results: this.hackerState.lastSearchResults,
            targetProgress: targetFile
              ? {
                  name: targetFile.name,
                  exfiltratedChunks: targetFile.exfiltratedChunks,
                  totalChunks: targetFile.totalChunks,
                }
              : null,
          }
        : null,
      incidents: teamIncidents,
      osNotifications: this.osNotifications[player.team].slice(-12),
      processes,
      teamMails: this.teamMails[player.team].slice(-15),
      alerts: isHacker ? [] : this.alerts.slice(-15),
      logs: this.logs
        .filter((l) => l.visibleTo === 'ALL' || l.visibleTo === player.team)
        .slice(-40),
      activeMinigame: activeMg
        ? {
            id: activeMg.id,
            type: activeMg.type,
            prompt: activeMg.prompt,
            startedAtMs: activeMg.startedAtMs,
            timeLimitMs: activeMg.timeLimitMs,
            clientPayload: activeMg.clientPayload,
          }
        : null,
      activeIntrusion: this.activeIntrusion
        ? {
            id: this.activeIntrusion.id,
            nodeId: this.activeIntrusion.nodeId,
            port: this.activeIntrusion.port,
            cmdText: this.activeIntrusion.cmdText,
            remainingMs: Math.max(0, this.activeIntrusion.startedAtMs + this.activeIntrusion.durationMs - this.elapsedMs),
          }
        : null,
      defenderProgress: isHacker
        ? null
        : (() => {
            const clean = this.getCleanStateSummary();
            const nextAuditNode = this.nodes.find((n) =>
              n.holes.some((h) => !h.patched && !h.discoveredByDefender) ||
              n.footholds.some((f) => !f.discoveredByDefender)
            );
            const nextPatchNode = this.nodes.find((n) =>
              n.holes.some((h) => !h.patched && h.discoveredByDefender)
            );
            const nextPatchHole = nextPatchNode
              ? nextPatchNode.holes.find((h) => !h.patched && h.discoveredByDefender)
              : null;
            const nextFootholdNode = this.nodes.find((n) =>
              n.footholds.some((f) => f.discoveredByDefender)
            );
            const nextFoothold = nextFootholdNode
              ? nextFootholdNode.footholds.find((f) => f.discoveredByDefender)
              : null;
            return {
              securityCenterOpened: this.defenderState.securityCenterOpened,
              unpatchedHoles: clean.unpatchedHoles,
              sessions: clean.sessions,
              footholds: clean.footholds,
              isClean: clean.isClean,
              nextAuditNodeId: nextAuditNode ? nextAuditNode.id : null,
              nextPatchNodeId: nextPatchNode ? nextPatchNode.id : null,
              nextPatchHoleId: nextPatchHole ? nextPatchHole.id : null,
              nextFootholdNodeId: nextFootholdNode ? nextFootholdNode.id : null,
              nextFootholdId: nextFoothold ? nextFoothold.id : null,
            };
          })(),
      verificationScan: isHacker
        ? null
        : {
            inProgress: Boolean(this.verificationScan.inProgressBy),
            lastResult: this.verificationScan.lastResult,
          },
    };
  }

  consumeEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  _pushOsNotification(team, notif) {
    this.osNotifications[team].push(notif);
    this._emitEvent('OS_NOTIFICATION', { team, notification: notif });
  }

  _hasActiveIncident(team, type) {
    return this.incidents.some((i) => i.targetTeam === team && !i.resolved && i.type === type);
  }

  _addNoise(amount, nodeId, reasonText) {
    const mult = this.elapsedMs < this.defenderBuffs.exploitDetectionUntilMs ? 1.25 : 1.0;
    this.noise = Math.min(BALANCE.NOISE_MAX, this.noise + amount * mult);
    if (this.noise > this.maxNoiseReached) this.maxNoiseReached = this.noise;
    this._appendLog(nodeId, amount >= 12 ? 'WARN' : 'INFO', reasonText, TEAMS.DEFENDER);

    if (this.noise >= BALANCE.NOISE_ALERT_THRESHOLD && this.prng.chance(0.45)) {
      this.alertCount += 1;
      this.alerts.push({
        id: `alrt-${this.alertSeq++}`,
        timeMs: this.elapsedMs,
        nodeId,
        message: `SIEM_ALERT: ${reasonText}`,
        triaged: false,
      });
    }
  }

  _triggerVulnerabilityDrift() {
    const targetNode = this.prng.pick(this.nodes);
    const hole = {
      id: `hole-${this.nextHoleSeq++}`,
      nodeId: targetNode.id,
      code: 'ZERO_DAY_DRIFT',
      label: 'Newly Emerged Vulnerability',
      severity: 'HIGH',
      port: this.prng.int(1024, 65000),
      discoveredByHacker: false,
      discoveredByDefender: false,
      patched: false,
      isDecoy: false,
    };
    targetNode.holes.push(hole);

    this.nextDriftIntervalMs = Math.max(
      BALANCE.DRIFT_MIN_INTERVAL_MS,
      Math.floor(this.nextDriftIntervalMs * BALANCE.DRIFT_ACCELERATION_FACTOR)
    );
    this.nextDriftAtMs = this.elapsedMs + this.nextDriftIntervalMs;
    this._appendLog(targetNode.id, 'WARN', 'CONFIG_DRIFT: System configuration changed', 'ALL');
  }

  _completeObjective(objId) {
    const obj = this.mission.objectives.find((o) => o.id === objId);
    if (obj && !obj.completed) {
      obj.completed = true;
      this._emitEvent('OBJECTIVE_COMPLETED', { objectiveId: objId });
    }
  }

  _checkHackerVictory() {
    if (this.status !== 'RUNNING') return;
    if (this.mission.objectives.every((o) => o.completed)) {
      this.status = 'FINISHED';
      this.winner = TEAMS.HACKER;
      this.winReason = 'OBJECTIVES_COMPLETED';
      this._emitEvent('MATCH_FINISHED', { winner: this.winner, reason: this.winReason });
    }
  }

  _countFootholds() {
    return this.nodes.reduce((sum, n) => sum + n.footholds.length, 0);
  }

  _findAnyActiveSessionNodeId() {
    const found = this.nodes.find((n) => n.activeSessions > 0);
    return found ? found.id : null;
  }

  _checkCooldown(player, key) {
    return this.elapsedMs >= (player.cooldowns[key] ?? 0);
  }

  _setCooldown(player, key, durationMs) {
    player.cooldowns[key] = this.elapsedMs + durationMs;
  }

  _consumeResource(player, cost) {
    if (player.resource < cost) return false;
    player.resource -= cost;
    return true;
  }

  _appendLog(nodeId, level, text, visibleTo) {
    this.logs.push({
      id: `log-${this.logSeq++}`,
      timeMs: this.elapsedMs,
      nodeId,
      level,
      text,
      visibleTo,
    });
  }

  _emitEvent(type, payload) {
    this.events.push({
      seq: this.eventSeq++,
      timeMs: this.elapsedMs,
      type,
      payload,
    });
  }
}
