import {
  BALANCE,
  COMMAND_TYPES,
  GAME_MODES,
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

const HACKER_MINIGAME_POOL = [
  MINIGAME_TYPES.COMMAND_TYPING,
  MINIGAME_TYPES.STREAM_TYPING,
  MINIGAME_TYPES.MEMORIZE_TYPE,
  MINIGAME_TYPES.QUERY_CRAFTING,
  MINIGAME_TYPES.CIPHER_DECODE,
  MINIGAME_TYPES.LOG_SPOTTING,
  MINIGAME_TYPES.PORT_MINE,
  MINIGAME_TYPES.SYNC_TIMING,
];

/**
 * ZERO TRUST サーバー権威ゲームエンジン
 * DOMに依存しない純粋なES Module。サーバーとブラウザ（Practiceモード）の両方で動作する。
 */
export class GameEngine {
  constructor(options = {}) {
    this.seed = options.seed ?? 'zero-trust-seed-001';
    this.format = options.format ?? MATCH_FORMATS.ONE_V_ONE;
    this.mode = options.mode ?? GAME_MODES.DATA_EXFILTRATION;
    this.prng = new PRNG(this.seed);

    this.elapsedMs = 0;
    this.tickCount = 0;
    this.status = 'RUNNING'; // RUNNING | FINISHED
    this.winner = null;      // TEAMS.HACKER | TEAMS.DEFENDER | null
    this.winReason = null;   // 'OBJECTIVES_COMPLETED' | 'CLEAN_STATE_VERIFIED'

    // プレイヤー登録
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
        cooldowns: {}, // actionKey -> readyAtMs
      });
    }

    // ネットワーク・ミッション生成
    const net = generateCorporateNetwork(this.prng, this.mode);
    this.nodes = net.nodes;
    this.nodeMap = new Map(this.nodes.map((n) => [n.id, n]));
    this.nextHoleSeq = net.nextHoleSeq;
    this.mission = net.mission;

    // 攻防状態
    this.noise = 0; // 0〜100（発覚度メーター）
    this.maxNoiseReached = 0;
    this.alertCount = 0;
    this.alerts = []; // { id, timeMs, nodeId, message, isFalsePositive, triaged }
    this.logs = [];   // { id, timeMs, nodeId, level, text, visibleTo }
    this.teamChats = {
      [TEAMS.HACKER]: [],
      [TEAMS.DEFENDER]: [],
    };

    // ハッカーの現在位置・特定済み情報
    this.hackerState = {
      currentNodeId: null,
      locatedTargetFile: false,
      lastSearchResults: [],
      tracksCovered: false,
    };

    // 進行中のミニゲーム（playerId -> session）
    this.activeMinigames = new Map();

    // Verification Scan 状態
    this.verificationScan = {
      inProgressBy: null,
      startedAtMs: null,
      lastResult: null,
    };

    // Vulnerability Drift タイマー
    this.nextDriftIntervalMs = BALANCE.DRIFT_INITIAL_INTERVAL_MS;
    this.nextDriftAtMs = this.nextDriftIntervalMs;

    // イベントキュー
    this.events = [];
    this.eventSeq = 1;
    this.logSeq = 1;
    this.alertSeq = 1;

    this._emitEvent('MATCH_STARTED', {
      seed: this.seed,
      mode: this.mode,
      format: this.format,
    });
  }

  /**
   * 固定ステップで時間を進める（サーバー20Hz = 50ms推奨）
   */
  step(dtMs) {
    if (this.status !== 'RUNNING') return;
    if (typeof dtMs !== 'number' || dtMs <= 0) return;

    this.elapsedMs += dtMs;
    this.tickCount += 1;

    // ノイズの自然減衰
    const decay = BALANCE.NOISE_DECAY_PER_SEC * (dtMs / 1000);
    this.noise = Math.max(0, this.noise - decay);

    // Mode C: 足場維持時間の進行
    if (this.mode === GAME_MODES.PERSISTENCE_CLEANUP) {
      const totalFootholds = this._countFootholds();
      if (totalFootholds > 0) {
        this.mission.holdProgressMs = Math.min(
          this.mission.requiredHoldMs,
          this.mission.holdProgressMs + dtMs
        );
        if (this.mission.holdProgressMs >= this.mission.requiredHoldMs) {
          this._completeObjective('obj-hold-foothold');
        }
      }
    }

    // Vulnerability Drift（新しいセキュリティホールの自然発生）
    if (this.elapsedMs >= this.nextDriftAtMs) {
      this._triggerVulnerabilityDrift();
    }

    // 期限切れのミニゲームを自動失敗処理
    for (const [playerId, mg] of this.activeMinigames.entries()) {
      const limitWithGrace = mg.startedAtMs + mg.timeLimitMs + BALANCE.MINIGAME_LATENCY_GRACE_MS;
      if (this.elapsedMs > limitWithGrace) {
        this.activeMinigames.delete(playerId);
        this._emitEvent('MINIGAME_TIMEOUT', { playerId, minigameId: mg.id });
      }
    }
  }

  /**
   * すべての操作を受け付ける唯一の入口
   */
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

    // レート制限（ミニゲーム提出・途中操作・検証完了は直後のアクション実行を阻害しないよう除外）
    const bypassRateLimit =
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

    // チームチャット・クイックシグナル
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
      this._emitEvent('TEAM_CHAT_SENT', { team: player.team, message: msg });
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
      this._emitEvent('QUICK_SIGNAL_SENT', { team: player.team, signal, playerId });
      return { ok: true };
    }

    // ミニゲーム開始・途中操作・提出・キャンセル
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

    // Verification Scan 中の防衛Fighterは他行動不可
    if (
      this.verificationScan.inProgressBy === player.id &&
      type !== COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN
    ) {
      return { ok: false, error: 'VERIFICATION_SCAN_IN_PROGRESS' };
    }

    // ハッカー Fighter 専用コマンド
    if (type.startsWith('HACKER_')) {
      if (player.team !== TEAMS.HACKER || !isFighterRole(player.role)) {
        return { ok: false, error: 'FORBIDDEN_ROLE' };
      }
      return this._dispatchHackerCommand(player, type, payload);
    }

    // 防衛 Fighter 専用コマンド
    if (type.startsWith('DEFENDER_')) {
      if (player.team !== TEAMS.DEFENDER || !isFighterRole(player.role)) {
        return { ok: false, error: 'FORBIDDEN_ROLE' };
      }
      return this._dispatchDefenderCommand(player, type, payload);
    }

    return { ok: false, error: 'UNKNOWN_COMMAND_TYPE' };
  }

  _dispatchHackerCommand(player, type, payload) {
    const stance = BALANCE.STANCE_MODIFIERS[payload.stance] ? payload.stance : 'NORMAL';
    const grade = BALANCE.GRADE_MODIFIERS[payload.grade] ? payload.grade : MINIGAME_GRADES.GOOD;
    const stanceMod = BALANCE.STANCE_MODIFIERS[stance];
    const gradeMod = BALANCE.GRADE_MODIFIERS[grade];

    switch (type) {
      case COMMAND_TYPES.HACKER_RECON: {
        if (!this._checkCooldown(player, 'RECON')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        this._setCooldown(player, 'RECON', BALANCE.COOLDOWNS.RECON * gradeMod.cooldownMultiplier);
        this._addNoise(6 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, node.id, 'Port scan signature detected');

        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog(node.id, 'WARN', `SCAN_FAILED on ${node.hostname}`, TEAMS.HACKER);
          this._emitEvent('HACKER_RECON_FAILED', { nodeId: node.id });
          return { ok: true, result: { discoveredHoles: 0 } };
        }

        let discovered = 0;
        for (const hole of node.holes) {
          if (!hole.patched && !hole.discoveredByHacker) {
            hole.discoveredByHacker = true;
            discovered++;
          }
        }
        const totalDiscovered = node.holes.filter((h) => !h.patched && h.discoveredByHacker).length;
        this._appendLog(
          node.id,
          'INFO',
          `PORT_SCAN ${node.hostname}: ${totalDiscovered} open vulnerability found`,
          TEAMS.HACKER
        );
        this._emitEvent('HACKER_RECON_COMPLETED', { nodeId: node.id, discoveredHoles: discovered });
        return { ok: true, result: { discoveredHoles: discovered } };
      }

      case COMMAND_TYPES.HACKER_INITIAL_ACCESS: {
        if (!this._checkCooldown(player, 'EXPLOIT')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const node = this.nodeMap.get(payload.nodeId);
        if (!node || !node.entryPoint) {
          return { ok: false, error: 'INVALID_ENTRY_NODE' };
        }
        if (node.isolated) {
          return { ok: false, error: 'NODE_ISOLATED' };
        }
        const usableHole = node.holes.find((h) => !h.patched && h.discoveredByHacker);
        if (!usableHole) {
          return { ok: false, error: 'NO_DISCOVERED_HOLE' };
        }

        this._setCooldown(player, 'EXPLOIT', BALANCE.COOLDOWNS.EXPLOIT * gradeMod.cooldownMultiplier);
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
        this._emitEvent('HACKER_INITIAL_ACCESS', { nodeId: node.id, holeId: usableHole.id });
        this._checkHackerVictory();
        return { ok: true, result: { entered: true, nodeId: node.id } };
      }

      case COMMAND_TYPES.HACKER_LATERAL_MOVE: {
        if (!this._checkCooldown(player, 'LATERAL_MOVE')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const fromNode = this.nodeMap.get(this.hackerState.currentNodeId);
        const toNode = this.nodeMap.get(payload.targetNodeId);
        if (!fromNode || fromNode.activeSessions <= 0) {
          return { ok: false, error: 'NO_ACTIVE_SESSION' };
        }
        if (!toNode || !fromNode.neighbors.includes(toNode.id)) {
          return { ok: false, error: 'NODE_NOT_ADJACENT' };
        }
        if (toNode.isolated) {
          return { ok: false, error: 'NODE_ISOLATED' };
        }

        this._setCooldown(player, 'LATERAL_MOVE', BALANCE.COOLDOWNS.LATERAL_MOVE * gradeMod.cooldownMultiplier);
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
        this._emitEvent('HACKER_LATERAL_MOVED', { fromNodeId: fromNode.id, toNodeId: toNode.id });
        this._checkHackerVictory();
        return { ok: true, result: { moved: true, nodeId: toNode.id } };
      }

      case COMMAND_TYPES.HACKER_PLANT_FOOTHOLD: {
        if (!this._checkCooldown(player, 'PLANT_FOOTHOLD')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const node = this.nodeMap.get(payload.nodeId ?? this.hackerState.currentNodeId);
        if (!node || node.activeSessions <= 0) {
          return { ok: false, error: 'NO_ACTIVE_SESSION_ON_NODE' };
        }

        this._setCooldown(player, 'PLANT_FOOTHOLD', BALANCE.COOLDOWNS.PLANT_FOOTHOLD * gradeMod.cooldownMultiplier);
        this._addNoise(10 * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, node.id, `Persistence service registered on ${node.hostname}`);

        if (grade === MINIGAME_GRADES.FAIL) {
          return { ok: true, result: { planted: false } };
        }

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
        this._emitEvent('HACKER_FOOTHOLD_PLANTED', { nodeId: node.id, footholdId: foothold.id });
        this._checkHackerVictory();
        return { ok: true, result: { planted: true, footholdId: foothold.id } };
      }

      case COMMAND_TYPES.HACKER_FILE_SEARCH: {
        if (this.mode !== GAME_MODES.DATA_EXFILTRATION) {
          return { ok: false, error: 'INVALID_MODE_FOR_ACTION' };
        }
        if (!this._checkCooldown(player, 'FILE_SEARCH')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const fileNode = this.nodeMap.get('file-01');
        if (!fileNode || fileNode.activeSessions <= 0) {
          return { ok: false, error: 'NO_SESSION_ON_FILE_SERVER' };
        }

        this._setCooldown(player, 'FILE_SEARCH', BALANCE.COOLDOWNS.FILE_SEARCH * gradeMod.cooldownMultiplier);
        const queryDept = payload.dept ?? this.mission.targetFileHint?.dept ?? null;
        const queryYear = payload.year ? Number(payload.year) : (this.mission.targetFileHint?.year ?? null);
        const matches = fileNode.files.filter((f) => {
          if (queryDept && f.dept !== queryDept) return false;
          if (queryYear && f.year !== queryYear) return false;
          return true;
        });

        const baseNoise = matches.length > 20 ? 12 : 5;
        this._addNoise(baseNoise * stanceMod.noiseMultiplier * gradeMod.noiseMultiplier, fileNode.id, 'Bulk file directory query');

        const foundTarget = matches.some((f) => f.isTarget);
        if (foundTarget && grade !== MINIGAME_GRADES.FAIL) {
          this.hackerState.locatedTargetFile = true;
          this._completeObjective('obj-locate-file');
        }

        const simplified = matches.slice(0, 15).map((f) => ({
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
        this._emitEvent('HACKER_FILE_SEARCHED', { matchCount: matches.length, foundTarget });
        this._checkHackerVictory();
        return {
          ok: true,
          result: {
            matchCount: matches.length,
            files: simplified,
            foundTarget,
          },
        };
      }

      case COMMAND_TYPES.HACKER_EXFILTRATE: {
        if (this.mode !== GAME_MODES.DATA_EXFILTRATION) {
          return { ok: false, error: 'INVALID_MODE_FOR_ACTION' };
        }
        if (!this._checkCooldown(player, 'EXFIL_CHUNK')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const fileNode = this.nodeMap.get('file-01');
        if (!fileNode || fileNode.activeSessions <= 0) {
          return { ok: false, error: 'NO_SESSION_ON_FILE_SERVER' };
        }
        if (!this.hackerState.locatedTargetFile) {
          return { ok: false, error: 'TARGET_FILE_NOT_LOCATED' };
        }

        const targetFile = fileNode.files.find((f) => f.id === this.mission.targetFileId);
        if (!targetFile) return { ok: false, error: 'TARGET_FILE_MISSING' };

        this._setCooldown(player, 'EXFIL_CHUNK', BALANCE.COOLDOWNS.EXFIL_CHUNK * gradeMod.cooldownMultiplier);

        const chunks = stance === 'FAST' ? 2 : 1;
        const baseNoise = stance === 'FAST' ? 24 : 9;
        this._addNoise(baseNoise * gradeMod.noiseMultiplier, fileNode.id, 'Outbound encrypted transfer spike');

        if (grade === MINIGAME_GRADES.FAIL) {
          this._appendLog(fileNode.id, 'WARN', 'EXFIL_PACKET_DROPPED', TEAMS.HACKER);
          return { ok: true, result: { exfiltratedChunks: targetFile.exfiltratedChunks, totalChunks: targetFile.totalChunks } };
        }

        targetFile.exfiltratedChunks = Math.min(targetFile.totalChunks, targetFile.exfiltratedChunks + chunks);
        for (const item of this.hackerState.lastSearchResults) {
          if (item.id === targetFile.id) {
            item.exfiltratedChunks = targetFile.exfiltratedChunks;
          }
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

        this._emitEvent('HACKER_EXFIL_PROGRESS', {
          exfiltratedChunks: targetFile.exfiltratedChunks,
          totalChunks: targetFile.totalChunks,
        });
        this._checkHackerVictory();
        return {
          ok: true,
          result: {
            exfiltratedChunks: targetFile.exfiltratedChunks,
            totalChunks: targetFile.totalChunks,
          },
        };
      }

      case COMMAND_TYPES.HACKER_COVER_TRACKS: {
        if (!this._checkCooldown(player, 'COVER_TRACKS')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        this._setCooldown(player, 'COVER_TRACKS', BALANCE.COOLDOWNS.COVER_TRACKS * gradeMod.cooldownMultiplier);
        if (grade !== MINIGAME_GRADES.FAIL) {
          this.noise = Math.max(0, this.noise - 18 * gradeMod.progressMultiplier);
          this.hackerState.tracksCovered = true;
          this._appendLog('web-01', 'INFO', 'LOG_SCRUBBER: Audit trails sanitized', TEAMS.HACKER);
          if (this.mode === GAME_MODES.PERSISTENCE_CLEANUP) {
            this._completeObjective('obj-cover-tracks');
          }
        }
        this._emitEvent('HACKER_TRACKS_COVERED', { noise: this.noise });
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
      case COMMAND_TYPES.DEFENDER_AUDIT_NODE: {
        if (!this._checkCooldown(player, 'AUDIT_NODE')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        this._setCooldown(player, 'AUDIT_NODE', BALANCE.COOLDOWNS.AUDIT_NODE * gradeMod.cooldownMultiplier);
        if (grade === MINIGAME_GRADES.FAIL) {
          return { ok: true, result: { discoveredHoles: 0, discoveredFootholds: 0 } };
        }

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
        this._emitEvent('DEFENDER_NODE_AUDITED', {
          nodeId: node.id,
          discoveredHoles,
          discoveredFootholds,
        });
        return { ok: true, result: { discoveredHoles, discoveredFootholds } };
      }

      case COMMAND_TYPES.DEFENDER_PATCH_HOLE: {
        if (!this._checkCooldown(player, 'PATCH_HOLE')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        const hole = node.holes.find((h) => h.id === payload.holeId && !h.patched && h.discoveredByDefender);
        if (!hole) return { ok: false, error: 'HOLE_NOT_FOUND_OR_UNDISCOVERED' };

        this._setCooldown(player, 'PATCH_HOLE', BALANCE.COOLDOWNS.PATCH_HOLE * gradeMod.cooldownMultiplier);
        if (grade === MINIGAME_GRADES.FAIL) {
          return { ok: true, result: { patched: false } };
        }

        hole.patched = true;
        this._appendLog(node.id, 'INFO', `Security patch applied for ${hole.code} (${hole.id})`, 'ALL');
        this._emitEvent('DEFENDER_HOLE_PATCHED', { nodeId: node.id, holeId: hole.id });
        return { ok: true, result: { patched: true, holeId: hole.id } };
      }

      case COMMAND_TYPES.DEFENDER_ISOLATE_NODE: {
        if (!this._checkCooldown(player, 'ISOLATE_NODE')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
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
          this._emitEvent('DEFENDER_FALSE_POSITIVE_ISOLATION', { nodeId: node.id });
          return { ok: true, result: { isolated: true, falsePositive: true } };
        }

        this._setCooldown(player, 'ISOLATE_NODE', BALANCE.COOLDOWNS.ISOLATE_NODE);
        this._appendLog(node.id, 'WARN', `NET_ISOLATION: ${node.hostname} quarantined`, 'ALL');
        this._emitEvent('DEFENDER_NODE_ISOLATED', { nodeId: node.id, falsePositive: false });
        return { ok: true, result: { isolated: true, falsePositive: false } };
      }

      case COMMAND_TYPES.DEFENDER_RESTORE_NODE: {
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };
        node.isolated = false;
        this._appendLog(node.id, 'INFO', `NET_RESTORE: ${node.hostname} reconnected`, 'ALL');
        this._emitEvent('DEFENDER_NODE_RESTORED', { nodeId: node.id });
        return { ok: true, result: { isolated: false } };
      }

      case COMMAND_TYPES.DEFENDER_TERMINATE_SESSION: {
        if (!this._checkCooldown(player, 'TERMINATE_SESSION')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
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
        this._emitEvent('DEFENDER_SESSIONS_TERMINATED', { nodeId: node.id, dropped });
        return { ok: true, result: { dropped } };
      }

      case COMMAND_TYPES.DEFENDER_REMOVE_FOOTHOLD: {
        if (!this._checkCooldown(player, 'REMOVE_FOOTHOLD')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        const node = this.nodeMap.get(payload.nodeId);
        if (!node) return { ok: false, error: 'INVALID_NODE' };

        const idx = node.footholds.findIndex((f) => f.id === payload.footholdId && f.discoveredByDefender);
        if (idx === -1) return { ok: false, error: 'FOOTHOLD_NOT_FOUND_OR_UNDISCOVERED' };

        this._setCooldown(player, 'REMOVE_FOOTHOLD', BALANCE.COOLDOWNS.REMOVE_FOOTHOLD * gradeMod.cooldownMultiplier);
        if (grade === MINIGAME_GRADES.FAIL) {
          return { ok: true, result: { removed: false } };
        }

        const [removed] = node.footholds.splice(idx, 1);
        this._appendLog(node.id, 'WARN', `BACKDOOR_PURGED on ${node.hostname}`, 'ALL');
        this._emitEvent('DEFENDER_FOOTHOLD_REMOVED', { nodeId: node.id, footholdId: removed.id });
        return { ok: true, result: { removed: true, footholdId: removed.id } };
      }

      case COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN: {
        if (!this._checkCooldown(player, 'VERIFICATION_SCAN')) {
          return { ok: false, error: 'ON_COOLDOWN' };
        }
        if (this.verificationScan.inProgressBy) {
          return { ok: false, error: 'ALREADY_IN_PROGRESS' };
        }
        this.verificationScan.inProgressBy = player.id;
        this.verificationScan.startedAtMs = this.elapsedMs;
        this._emitEvent('VERIFICATION_SCAN_STARTED', { playerId: player.id });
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
          this._emitEvent('MATCH_FINISHED', {
            winner: this.winner,
            reason: this.winReason,
          });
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
        this._emitEvent('VERIFICATION_SCAN_FAILED', this.verificationScan.lastResult);
        return { ok: true, result: this.verificationScan.lastResult };
      }

      default:
        return { ok: false, error: 'UNKNOWN_DEFENDER_COMMAND' };
    }
  }

  /**
   * サーバー権威ミニゲーム開始
   */
  _handleStartMinigame(player, payload) {
    const requestedType = payload.minigameType;
    const type = requestedType
      ? requestedType
      : pickNextMinigameType(this.prng, HACKER_MINIGAME_POOL, player.lastMinigameType);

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
    this._emitEvent('MINIGAME_STARTED', { playerId: player.id, minigameId: session.id, type });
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

  /**
   * 進行中のミニゲーム操作（PORT_MINEのセル開放など）
   */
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
      this._emitEvent('MINIGAME_GRADED', {
        playerId: player.id,
        minigameId: session.id,
        grade,
        elapsedMs: elapsed,
      });
      return { ok: true, result: { completed: true, grade, elapsedMs: elapsed, clientPayload: session.clientPayload } };
    }

    return { ok: true, result: { completed: false, clientPayload: session.clientPayload } };
  }

  /**
   * サーバー権威ミニゲーム採点
   */
  _handleSubmitMinigame(player, payload) {
    const session = this.activeMinigames.get(player.id);
    if (!session || session.id !== payload.minigameId) {
      return { ok: false, error: 'NO_ACTIVE_MINIGAME' };
    }
    this.activeMinigames.delete(player.id);

    const elapsed = this.elapsedMs - session.startedAtMs;
    const grade = gradeMinigameSubmission(session, payload.answer, elapsed);

    this._emitEvent('MINIGAME_GRADED', {
      playerId: player.id,
      minigameId: session.id,
      grade,
      elapsedMs: elapsed,
    });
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

  /**
   * Fog of War を適用したプレイヤー視点のビューを返す
   */
  getViewFor(playerId) {
    const player = this.players.get(playerId);
    if (!player) return null;

    const isHacker = player.team === TEAMS.HACKER;
    const activeMg = this.activeMinigames.get(playerId);

    const visibleNodes = this.nodes.map((node) => {
      const visibleHoles = node.holes
        .filter((h) => !h.patched && (isHacker ? h.discoveredByHacker : h.discoveredByDefender))
        .map((h) => ({
          id: h.id,
          code: h.code,
          label: h.label,
          severity: h.severity,
          port: h.port,
        }));

      const visibleFootholds = node.footholds
        .filter((f) => isHacker || f.discoveredByDefender)
        .map((f) => ({
          id: f.id,
          name: f.name,
        }));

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
        activeSessions: isHacker ? node.activeSessions : undefined,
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
        cooldowns: cooldownRemaining,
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
              '全セキュリティホールの修正、不正セッションの遮断、足場の排除を完了し、Verification Scan に合格せよ。',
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
      alerts: isHacker
        ? []
        : this.alerts.slice(-20).map((a) => ({
            id: a.id,
            timeMs: a.timeMs,
            nodeId: a.nodeId,
            message: a.message,
            triaged: a.triaged,
          })),
      logs: this.logs
        .filter((l) => l.visibleTo === 'ALL' || l.visibleTo === player.team)
        .slice(-40),
      teamChat: this.teamChats[player.team].slice(-30),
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

  _addNoise(amount, nodeId, reasonText) {
    this.noise = Math.min(BALANCE.NOISE_MAX, this.noise + amount);
    if (this.noise > this.maxNoiseReached) {
      this.maxNoiseReached = this.noise;
    }
    this._appendLog(nodeId, amount >= 12 ? 'WARN' : 'INFO', reasonText, TEAMS.DEFENDER);

    if (this.noise >= BALANCE.NOISE_ALERT_THRESHOLD && this.prng.chance(0.45)) {
      this.alertCount += 1;
      const alert = {
        id: `alrt-${this.alertSeq++}`,
        timeMs: this.elapsedMs,
        nodeId,
        message: `SIEM_ALERT: ${reasonText}`,
        isFalsePositive: false,
        triaged: false,
      };
      this.alerts.push(alert);
      this._emitEvent('DEFENDER_ALERT_RAISED', { alertId: alert.id, nodeId });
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
    };
    targetNode.holes.push(hole);

    this.nextDriftIntervalMs = Math.max(
      BALANCE.DRIFT_MIN_INTERVAL_MS,
      Math.floor(this.nextDriftIntervalMs * BALANCE.DRIFT_ACCELERATION_FACTOR)
    );
    this.nextDriftAtMs = this.elapsedMs + this.nextDriftIntervalMs;

    this._appendLog(targetNode.id, 'WARN', 'CONFIG_DRIFT: System configuration changed', 'ALL');
    this._emitEvent('VULNERABILITY_DRIFT_OCCURRED', { holeId: hole.id });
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
    const allDone = this.mission.objectives.every((o) => o.completed);
    if (allDone) {
      this.status = 'FINISHED';
      this.winner = TEAMS.HACKER;
      this.winReason = 'OBJECTIVES_COMPLETED';
      this._emitEvent('MATCH_FINISHED', {
        winner: this.winner,
        reason: this.winReason,
      });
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
    const readyAt = player.cooldowns[key] ?? 0;
    return this.elapsedMs >= readyAt;
  }

  _setCooldown(player, key, durationMs) {
    player.cooldowns[key] = this.elapsedMs + durationMs;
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
