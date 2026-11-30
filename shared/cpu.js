import {
  COMMAND_TYPES,
  CYBER_ACTIONS,
  DIFFICULTIES,
  GAME_MODES,
  INCIDENT_TYPES,
  MINIGAME_GRADES,
  TEAMS,
  getTeamForRole,
} from './constants.js';
import { PRNG } from './prng.js';

const DIFFICULTY_PARAMS = {
  [DIFFICULTIES.EASY]: {
    thinkIntervalMs: 3600,
    perfectChance: 0.15,
    failChance: 0.25,
    attackChance: 0.25,
  },
  [DIFFICULTIES.NORMAL]: {
    thinkIntervalMs: 2200,
    perfectChance: 0.35,
    failChance: 0.12,
    attackChance: 0.42,
  },
  [DIFFICULTIES.HARD]: {
    thinkIntervalMs: 1300,
    perfectChance: 0.60,
    failChance: 0.04,
    attackChance: 0.58,
  },
};

export class CpuController {
  constructor({ playerId, role, difficulty = DIFFICULTIES.NORMAL, seed = 'cpu-seed' }) {
    this.playerId = playerId;
    this.role = role;
    this.team = getTeamForRole(role);
    this.difficulty = DIFFICULTY_PARAMS[difficulty] ? difficulty : DIFFICULTIES.NORMAL;
    this.params = DIFFICULTY_PARAMS[this.difficulty];
    this.prng = new PRNG(`${seed}-${playerId}`);
    this.nextThinkAtMs = 1500;
    this.auditCursor = 0;
  }

  update(engine) {
    if (engine.status !== 'RUNNING') return;
    if (engine.elapsedMs < this.nextThinkAtMs) return;
    this.nextThinkAtMs = engine.elapsedMs + this.params.thinkIntervalMs + this.prng.int(-200, 350);

    const view = engine.getViewFor(this.playerId);
    if (!view || view.self.bsodRemainingMs > 0) return;

    // 1. まず自分への攻撃・異常（インシデント）があれば優先対処
    if (this._handleOwnIncidents(engine, view)) {
      return;
    }

    if (this.team === TEAMS.DEFENDER) {
      this._actAsDefender(engine, view);
    } else {
      this._actAsHacker(engine, view);
    }
  }

  _handleOwnIncidents(engine, view) {
    // ステルスプロセス（重くなる攻撃）があればタスクマネージャーで落とす
    const rogue = view.processes.find((p) => p.isRogue);
    if (rogue) {
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.KILL_PROCESS,
        payload: { pid: rogue.pid },
      });
      return true;
    }

    // アプリ妨害があれば復旧
    const disruptedApps = Object.keys(view.self.disruptedApps || {});
    if (disruptedApps.length > 0) {
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.RECOVER_APP,
        payload: { appId: disruptedApps[0] },
      });
      return true;
    }

    // その他インシデントを調査・解除
    const inc = view.incidents[0];
    if (inc) {
      if (!inc.investigated) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.INVESTIGATE_INCIDENT,
          payload: { incidentId: inc.id },
        });
        return true;
      }
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.RESOLVE_INCIDENT,
        payload: { incidentId: inc.id, grade: this._rollGrade() },
      });
      return true;
    }

    return false;
  }

  _actAsDefender(engine, view) {
    const cds = view.self.cooldowns || {};

    // 機密ファイルの抜き取り（0%->100%）が始まっていたら、通信遮断または偽プロセス妨害で阻止！
    if (view.targetIntel?.downloadActive) {
      if (this.prng.chance(0.45)) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.DEFENDER_CUT_DOWNLOAD,
          payload: {},
        });
        return;
      }
      if (!cds.SKILL_COUNTERMEASURE && view.self.resource >= 26) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.LAUNCH_CYBER_ACTION,
          payload: { actionId: 'SKILL_COUNTERMEASURE' },
        });
        return;
      }
    }

    // 1. 発見済み裏口を除去
    for (const node of view.nodes) {
      if (node.footholds.length > 0 && !cds.REMOVE_FOOTHOLD) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.DEFENDER_REMOVE_FOOTHOLD,
          payload: { nodeId: node.id, footholdId: node.footholds[0].id, grade: this._rollGrade() },
        });
        return;
      }
    }

    // 2. 発見済みホールにパッチ
    for (const node of view.nodes) {
      if (node.holes.length > 0 && !cds.PATCH_HOLE) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.DEFENDER_PATCH_HOLE,
          payload: { nodeId: node.id, holeId: node.holes[0].id, grade: this._rollGrade() },
        });
        return;
      }
    }

    // 3. 高ノイズ時は対抗スキル or セッション遮断
    if (view.noise >= 32 && view.self.resource >= 26 && this.prng.chance(this.params.attackChance)) {
      const skill = this.prng.pick(['SKILL_TRACE', 'SKILL_COUNTERMEASURE', 'SKILL_LOCKDOWN']);
      if (!cds[skill]) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.LAUNCH_CYBER_ACTION,
          payload: { actionId: skill, nodeId: 'file-01' },
        });
        return;
      }
    }

    const latestAlert = view.alerts[view.alerts.length - 1];
    if (latestAlert && view.noise >= 45 && !cds.TERMINATE_SESSION) {
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.DEFENDER_TERMINATE_SESSION,
        payload: { nodeId: latestAlert.nodeId },
      });
      return;
    }

    // 4. ノード監査
    if (!cds.AUDIT_NODE) {
      const node = view.nodes[this.auditCursor % view.nodes.length];
      this.auditCursor += 1;
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.DEFENDER_AUDIT_NODE,
        payload: { nodeId: node.id, grade: this._rollGrade() },
      });
      return;
    }

    // 5. Verification Scan
    if (this.auditCursor >= view.nodes.length && !cds.VERIFICATION_SCAN && !view.verificationScan?.inProgress) {
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN,
      });
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN,
        payload: { passedTasks: this._rollGrade() !== MINIGAME_GRADES.FAIL },
      });
    }
  }

  _actAsHacker(engine, view) {
    const cds = view.self.cooldowns || {};

    // 妨害スパム防止：防衛側に未解決の妨害がすでに1件以上あるときは追加妨害しない（18秒間隔）
    const defIncidents = engine.incidents.filter((i) => i.targetTeam === TEAMS.DEFENDER && !i.resolved);
    if (
      defIncidents.length === 0 &&
      engine.elapsedMs >= (this.nextSabotageAtMs || 14000) &&
      view.self.resource >= 30 &&
      this.prng.chance(0.28)
    ) {
      this.nextSabotageAtMs = engine.elapsedMs + 18000;
      const attackId = this.prng.pick([
        'MALWARE_INJECT',
        'STEALTH_TROJAN',
        'TRAFFIC_FLOOD',
        'ACCESS_DISRUPTOR',
      ]);
      if (!cds[attackId]) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.LAUNCH_CYBER_ACTION,
          payload: { actionId: attackId },
        });
        return;
      }
    }

    // 定期的にサーバー/ポートへの侵入アクセスを試行（防衛側が発見・遮断・高速タイピング迎撃できる！）
    if (!engine.activeIntrusion && engine.elapsedMs >= (this.nextIntrusionAtMs || 7000)) {
      this.nextIntrusionAtMs = engine.elapsedMs + 14000;
      const targetNode = this.prng.pick(['web-01', 'mail-01', 'pc-01', 'file-01']);
      const targetPort = this.prng.pick([22, 80, 443, 8080]);
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.HACKER_START_INTRUSION,
        payload: { nodeId: targetNode, port: targetPort },
      });
      return;
    }

    // 未侵入なら入口をスキャン → 初期侵入
    if (!view.hackerCurrentNodeId) {
      const entryWithHole = view.nodes.find((n) => n.entryPoint && n.holes.length > 0 && !n.isolated);
      if (entryWithHole && !cds.EXPLOIT) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.HACKER_INITIAL_ACCESS,
          payload: { nodeId: entryWithHole.id, stance: 'NORMAL', grade: this._rollGrade() },
        });
        return;
      }
      const entry = this.prng.pick(view.nodes.filter((n) => n.entryPoint));
      if (entry && !cds.RECON) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.HACKER_RECON,
          payload: { nodeId: entry.id, stance: 'NORMAL', grade: this._rollGrade() },
        });
      }
      return;
    }

    // 侵入済みなら file-01 を目指して横展開 → 検索 → 持ち出し
    const fileNode = view.nodes.find((n) => n.id === 'file-01');
    if (fileNode && fileNode.activeSessions > 0) {
      if (!view.hackerFiles?.locatedTargetFile && !cds.FILE_SEARCH) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.HACKER_FILE_SEARCH,
          payload: { stance: 'NORMAL', grade: this._rollGrade() },
        });
        return;
      }
      if (view.hackerFiles?.locatedTargetFile && !cds.EXFIL_CHUNK) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.HACKER_EXFILTRATE,
          payload: { stance: 'NORMAL', grade: this._rollGrade() },
        });
        return;
      }
    }

    const cur = view.nodes.find((n) => n.id === view.hackerCurrentNodeId);
    if (cur && !cds.LATERAL_MOVE) {
      const nextId =
        cur.neighbors.find((id) => id === 'file-01') ||
        cur.neighbors.find((id) => id === 'pc-01' || id === 'pc-02') ||
        this.prng.pick(cur.neighbors);
      if (nextId) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.HACKER_LATERAL_MOVE,
          payload: { targetNodeId: nextId, stance: 'NORMAL', grade: this._rollGrade() },
        });
      }
    }
  }

  _rollGrade() {
    const r = this.prng.next();
    if (r < this.params.failChance) return MINIGAME_GRADES.FAIL;
    if (r < this.params.failChance + this.params.perfectChance) return MINIGAME_GRADES.PERFECT;
    return MINIGAME_GRADES.GOOD;
  }
}
