import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine } from '../shared/engine.js';
import {
  BALANCE,
  COMMAND_TYPES,
  GAME_MODES,
  MINIGAME_GRADES,
  MINIGAME_TYPES,
  ROLES,
  TEAMS,
} from '../shared/constants.js';

function createStandardPlayers() {
  return [
    { id: 'hacker-1', name: 'Zero', role: ROLES.OPERATOR, isCpu: false },
    { id: 'defender-1', name: 'Shield', role: ROLES.RESPONDER, isCpu: false },
  ];
}

test('seed 再現性: 同じ seed と同じ Command 列で完全に同じ状態になる', () => {
  const runScenario = () => {
    const engine = new GameEngine({
      seed: 'repro-seed-2026',
      mode: GAME_MODES.DATA_EXFILTRATION,
      players: createStandardPlayers(),
    });

    engine.step(100);
    engine.dispatch({
      playerId: 'hacker-1',
      type: COMMAND_TYPES.HACKER_RECON,
      payload: { nodeId: 'web-01', stance: 'QUIET', grade: MINIGAME_GRADES.PERFECT },
    });
    engine.step(200);
    engine.dispatch({
      playerId: 'defender-1',
      type: COMMAND_TYPES.DEFENDER_AUDIT_NODE,
      payload: { nodeId: 'mail-01', grade: MINIGAME_GRADES.GOOD },
    });
    engine.step(500);

    return {
      hackerView: engine.getViewFor('hacker-1'),
      defenderView: engine.getViewFor('defender-1'),
      events: engine.consumeEvents(),
    };
  };

  const run1 = runScenario();
  const run2 = runScenario();
  assert.deepEqual(run1, run2);
});

test('Fog of War: 未発見のセキュリティホールとミニゲームの正解はクライアントビューに漏れない', () => {
  const engine = new GameEngine({
    seed: 'fog-test-01',
    mode: GAME_MODES.DATA_EXFILTRATION,
    players: createStandardPlayers(),
  });

  const hView = engine.getViewFor('hacker-1');
  const dView = engine.getViewFor('defender-1');
  const hVisibleHoles = hView.nodes.reduce((sum, n) => sum + n.holes.length, 0);
  const dVisibleHoles = dView.nodes.reduce((sum, n) => sum + n.holes.length, 0);
  assert.equal(hVisibleHoles, 0);
  assert.equal(dVisibleHoles, 0);

  engine.step(100);
  const mgRes = engine.dispatch({
    playerId: 'hacker-1',
    type: COMMAND_TYPES.START_MINIGAME,
    payload: { minigameType: MINIGAME_TYPES.COMMAND_TYPING },
  });
  assert.equal(mgRes.ok, true);

  const viewDuringMg = engine.getViewFor('hacker-1');
  assert.ok(viewDuringMg.activeMinigame);
  assert.equal('expectedAnswer' in viewDuringMg.activeMinigame, false);
});

test('勝敗判定 (ハッカー勝利): Mode A の必須目的をすべて達成するとハッカーが勝利する', () => {
  const engine = new GameEngine({
    seed: 'hacker-win-seed',
    mode: GAME_MODES.DATA_EXFILTRATION,
    players: createStandardPlayers(),
  });

  const entryNodeWithHole = engine.nodes.find((n) => n.entryPoint && n.holes.length > 0);
  assert.ok(entryNodeWithHole);

  engine.step(100);
  assert.equal(
    engine.dispatch({
      playerId: 'hacker-1',
      type: COMMAND_TYPES.HACKER_RECON,
      payload: { nodeId: entryNodeWithHole.id, grade: MINIGAME_GRADES.GOOD },
    }).ok,
    true
  );

  engine.step(100);
  assert.equal(
    engine.dispatch({
      playerId: 'hacker-1',
      type: COMMAND_TYPES.HACKER_INITIAL_ACCESS,
      payload: { nodeId: entryNodeWithHole.id, grade: MINIGAME_GRADES.GOOD },
    }).ok,
    true
  );

  engine.step(100);
  assert.equal(
    engine.dispatch({
      playerId: 'hacker-1',
      type: COMMAND_TYPES.HACKER_LATERAL_MOVE,
      payload: { targetNodeId: 'pc-01', grade: MINIGAME_GRADES.GOOD },
    }).ok,
    true
  );

  engine.step(BALANCE.COOLDOWNS.LATERAL_MOVE + 100);
  assert.equal(
    engine.dispatch({
      playerId: 'hacker-1',
      type: COMMAND_TYPES.HACKER_LATERAL_MOVE,
      payload: { targetNodeId: 'file-01', grade: MINIGAME_GRADES.GOOD },
    }).ok,
    true
  );

  engine.step(100);
  const hint = engine.mission.targetFileHint;
  const searchRes = engine.dispatch({
    playerId: 'hacker-1',
    type: COMMAND_TYPES.HACKER_FILE_SEARCH,
    payload: { dept: hint.dept, year: hint.year, grade: MINIGAME_GRADES.GOOD },
  });
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.result.foundTarget, true);

  engine.step(100);
  engine.dispatch({
    playerId: 'hacker-1',
    type: COMMAND_TYPES.HACKER_EXFILTRATE,
    payload: { stance: 'FAST', grade: MINIGAME_GRADES.GOOD },
  });

  engine.step(BALANCE.COOLDOWNS.EXFIL_CHUNK + 100);
  engine.dispatch({
    playerId: 'hacker-1',
    type: COMMAND_TYPES.HACKER_EXFILTRATE,
    payload: { stance: 'FAST', grade: MINIGAME_GRADES.GOOD },
  });

  assert.equal(engine.status, 'FINISHED');
  assert.equal(engine.winner, TEAMS.HACKER);
  assert.equal(engine.winReason, 'OBJECTIVES_COMPLETED');
});

test('勝敗判定 (防衛勝利 & NOT CLEAN): 全ホール修正後の Verification Scan で勝利する', () => {
  const engine = new GameEngine({
    seed: 'defender-win-seed',
    mode: GAME_MODES.DATA_EXFILTRATION,
    players: createStandardPlayers(),
  });

  engine.step(100);
  assert.equal(
    engine.dispatch({
      playerId: 'defender-1',
      type: COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN,
    }).ok,
    true
  );
  engine.step(100);
  const failScan = engine.dispatch({
    playerId: 'defender-1',
    type: COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN,
    payload: { passedTasks: true },
  });
  assert.equal(failScan.ok, true);
  assert.equal(failScan.result.status, 'NOT_CLEAN');
  assert.ok(failScan.result.unpatchedHoles >= BALANCE.INITIAL_HOLES_MIN);
  assert.equal(engine.status, 'RUNNING');

  for (const node of engine.nodes) {
    engine.step(BALANCE.COOLDOWNS.AUDIT_NODE + 100);
    engine.dispatch({
      playerId: 'defender-1',
      type: COMMAND_TYPES.DEFENDER_AUDIT_NODE,
      payload: { nodeId: node.id, grade: MINIGAME_GRADES.GOOD },
    });

    for (const hole of node.holes) {
      if (!hole.patched) {
        engine.step(BALANCE.COOLDOWNS.PATCH_HOLE + 100);
        engine.dispatch({
          playerId: 'defender-1',
          type: COMMAND_TYPES.DEFENDER_PATCH_HOLE,
          payload: { nodeId: node.id, holeId: hole.id, grade: MINIGAME_GRADES.GOOD },
        });
      }
    }
  }

  engine.step(BALANCE.COOLDOWNS.VERIFICATION_SCAN_FAIL + 100);
  assert.equal(
    engine.dispatch({
      playerId: 'defender-1',
      type: COMMAND_TYPES.DEFENDER_START_VERIFICATION_SCAN,
    }).ok,
    true
  );
  engine.step(100);
  const winScan = engine.dispatch({
    playerId: 'defender-1',
    type: COMMAND_TYPES.DEFENDER_COMPLETE_VERIFICATION_SCAN,
    payload: { passedTasks: true },
  });

  assert.equal(winScan.ok, true);
  assert.equal(winScan.result.status, 'CLEAN');
  assert.equal(engine.status, 'FINISHED');
  assert.equal(engine.winner, TEAMS.DEFENDER);
  assert.equal(engine.winReason, 'CLEAN_STATE_VERIFIED');
});

test('誤隔離ペナルティと Vulnerability Drift が正しく機能する', () => {
  const engine = new GameEngine({
    seed: 'drift-and-fp-seed',
    mode: GAME_MODES.DATA_EXFILTRATION,
    players: createStandardPlayers(),
  });

  engine.step(100);
  const isoRes = engine.dispatch({
    playerId: 'defender-1',
    type: COMMAND_TYPES.DEFENDER_ISOLATE_NODE,
    payload: { nodeId: 'pc-02' },
  });
  assert.equal(isoRes.ok, true);
  assert.equal(isoRes.result.falsePositive, true);

  const beforeHoles = engine.getCleanStateSummary().unpatchedHoles;
  engine.step(BALANCE.DRIFT_INITIAL_INTERVAL_MS);
  const afterHoles = engine.getCleanStateSummary().unpatchedHoles;
  assert.equal(afterHoles, beforeHoles + 1);
});

test('段階2ミニゲーム採点: QUERY_CRAFTING と SYNC_TIMING がサーバー権威で採点される', () => {
  const engine = new GameEngine({
    seed: 'mg-stage2-seed',
    mode: GAME_MODES.DATA_EXFILTRATION,
    players: createStandardPlayers(),
  });

  engine.step(100);
  const qStart = engine.dispatch({
    playerId: 'hacker-1',
    type: COMMAND_TYPES.START_MINIGAME,
    payload: { minigameType: MINIGAME_TYPES.QUERY_CRAFTING, context: { dept: 'finance', year: 2025 } },
  });
  assert.equal(qStart.ok, true);

  engine.step(1000);
  const qSubmit = engine.dispatch({
    playerId: 'hacker-1',
    type: COMMAND_TYPES.SUBMIT_MINIGAME,
    payload: { minigameId: qStart.result.id, answer: 'dept=finance AND year=2025' },
  });
  assert.equal(qSubmit.ok, true);
  assert.equal(qSubmit.result.grade, MINIGAME_GRADES.PERFECT);
});
