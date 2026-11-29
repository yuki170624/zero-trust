import {
  COMMAND_TYPES,
  DIFFICULTIES,
  MINIGAME_GRADES,
  ROLES,
  TEAMS,
} from './constants.js';
import { PRNG } from './prng.js';

const DIFFICULTY_PARAMS = {
  [DIFFICULTIES.EASY]: {
    thinkIntervalMs: 4200,
    perfectRate: 0.15,
    failRate: 0.25,
    falsePositiveChance: 0.2,
  },
  [DIFFICULTIES.NORMAL]: {
    thinkIntervalMs: 2600,
    perfectRate: 0.35,
    failRate: 0.12,
    falsePositiveChance: 0.1,
  },
  [DIFFICULTIES.HARD]: {
    thinkIntervalMs: 1500,
    perfectRate: 0.65,
    failRate: 0.04,
    falsePositiveChance: 0.03,
  },
};

/**
 * Computer (CPU) コントローラー
 * 人間プレイヤーとまったく同じ Command を engine.dispatch() に送る。
 */
export class CpuController {
  constructor({ playerId, role, difficulty = DIFFICULTIES.NORMAL, seed = 'cpu-seed' }) {
    this.playerId = playerId;
    this.role = role;
    this.difficulty = DIFFICULTY_PARAMS[difficulty] ? difficulty : DIFFICULTIES.NORMAL;
    this.params = DIFFICULTY_PARAMS[this.difficulty];
    this.prng = new PRNG(`${seed}-${playerId}`);
    this.nextActionAtMs = this.params.thinkIntervalMs;
    this.auditCursor = 0;
  }

  update(engine) {
    if (engine.status !== 'RUNNING') return;
    if (engine.elapsedMs < this.nextActionAtMs) return;

    this.nextActionAtMs = engine.elapsedMs + this.params.thinkIntervalMs + this.prng.int(0, 800);
    const view = engine.getViewFor(this.playerId);
    if (!view) return;

    if (view.self.team === TEAMS.DEFENDER && this.role === ROLES.RESPONDER) {
      this._actAsDefenderFighter(engine, view);
    } else if (view.self.team === TEAMS.HACKER && this.role === ROLES.OPERATOR) {
      this._actAsHackerFighter(engine, view);
    }
  }

  _rollGrade() {
    const r = this.prng.next();
    if (r < this.params.failRate) return MINIGAME_GRADES.FAIL;
    if (r < this.params.failRate + this.params.perfectRate) return MINIGAME_GRADES.PERFECT;
    return MINIGAME_GRADES.GOOD;
  }

  _actAsDefenderFighter(engine, view) {
    const cds = view.self.cooldowns || {};

    // 1. 発見済みの足場があれば最優先で除去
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

    // 2. 発見済みの未修正ホールがあればパッチ適用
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

    // 3. 警報が出ている場合、対象ノードのセッション遮断や監査を実行
    if (view.alerts.length > 0 && view.noise >= 30) {
      const latestAlert = view.alerts[view.alerts.length - 1];
      if (!cds.TERMINATE_SESSION && this.prng.chance(0.55)) {
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.DEFENDER_TERMINATE_SESSION,
          payload: { nodeId: latestAlert.nodeId },
        });
        return;
      }
      if (!cds.ISOLATE_NODE && view.noise >= 65 && this.prng.chance(0.35)) {
        // 人間らしくたまに誤隔離もする
        const targetId = this.prng.chance(this.params.falsePositiveChance)
          ? this.prng.pick(view.nodes).id
          : latestAlert.nodeId;
        engine.dispatch({
          playerId: this.playerId,
          type: COMMAND_TYPES.DEFENDER_ISOLATE_NODE,
          payload: { nodeId: targetId },
        });
        return;
      }
    }

    // 4. 隔離されたままのノードを一定確率で復旧
    const isolatedNode = view.nodes.find((n) => n.isolated);
    if (isolatedNode && view.noise < 35 && this.prng.chance(0.35)) {
      engine.dispatch({
        playerId: this.playerId,
        type: COMMAND_TYPES.DEFENDER_RESTORE_NODE,
        payload: { nodeId: isolatedNode.id },
      });
      return;
    }

    // 5. ノードを順番に監査（Audit）してホール・足場を探す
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

    // 6. ある程度監査が一巡してホールが見当たらなければ Verification Scan を試みる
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

  _actAsHackerFighter(engine, view) {
    // 段階3でCPUハッカーの詳細AIをさらに拡充する基盤
    const cds = view.self.cooldowns || {};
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
    }
  }
}
