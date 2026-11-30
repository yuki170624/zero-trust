import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine } from '../shared/engine.js';
import { BALANCE, COMMAND_TYPES, GAME_MODES, MINIGAME_GRADES, ROLES, TEAMS } from '../shared/constants.js';

function createPlayers() {
  return [
    { id: 'hacker-1', name: 'Zero', role: ROLES.OPERATOR, isCpu: false },
    { id: 'defender-1', name: 'Shield', role: ROLES.RESPONDER, isCpu: false },
  ];
}

test('seed 再現性', () => {
  const run = () => {
    const e = new GameEngine({ seed: 'zt-seed-2026', mode: GAME_MODES.DATA_EXFILTRATION, players: createPlayers() });
    e.step(100);
    e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.HACKER_RECON, payload: { nodeId: 'web-01', grade: MINIGAME_GRADES.GOOD } });
    return e.getViewFor('hacker-1');
  };
  assert.deepEqual(run(), run());
});

test('ステルス負荷プロセス注入とTask Managerによる終了', () => {
  const e = new GameEngine({ seed: 'lag-test', mode: GAME_MODES.DATA_EXFILTRATION, players: createPlayers() });
  e.step(100);
  assert.equal(e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.LAUNCH_CYBER_ACTION, payload: { actionId: 'STEALTH_TROJAN' } }).ok, true);
  const dView = e.getViewFor('defender-1');
  assert.equal(dView.self.lagActive, true);
  const rogue = dView.processes.find((p) => p.isRogue);
  assert.ok(rogue);
  const killRes = e.dispatch({ playerId: 'defender-1', type: COMMAND_TYPES.KILL_PROCESS, payload: { pid: rogue.pid } });
  assert.equal(killRes.result.killedRogue, true);
  assert.equal(e.getViewFor('defender-1').self.lagActive, false);
});

test('攻撃通知・調査・5秒BSOD', () => {
  const e = new GameEngine({ seed: 'bsod-test', mode: GAME_MODES.DATA_EXFILTRATION, players: createPlayers() });
  e.step(100);
  e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.LAUNCH_CYBER_ACTION, payload: { actionId: 'MALWARE_INJECT' } });
  const dView = e.getViewFor('defender-1');
  assert.equal(dView.incidents.length, 1);
  assert.equal(dView.osNotifications[0].sourceApp, 'Firewall Security Center');
  const failRes = e.dispatch({ playerId: 'defender-1', type: COMMAND_TYPES.RESOLVE_INCIDENT, payload: { incidentId: dView.incidents[0].id, grade: MINIGAME_GRADES.FAIL } });
  assert.equal(failRes.result.bsodTriggered, true);
  assert.equal(e.getViewFor('defender-1').self.bsodRemainingMs, BALANCE.BSOD_DURATION_MS);
});

test('Mode A ハッカー勝利', () => {
  const e = new GameEngine({ seed: 'mode-a-win', mode: GAME_MODES.DATA_EXFILTRATION, players: createPlayers() });
  const entry = e.nodes.find((n) => n.entryPoint && n.holes.length > 0);
  e.step(100);
  e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.HACKER_RECON, payload: { nodeId: entry.id, grade: MINIGAME_GRADES.GOOD } });
  e.step(100);
  e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.HACKER_INITIAL_ACCESS, payload: { nodeId: entry.id, grade: MINIGAME_GRADES.GOOD } });
  e.step(100);
  e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.HACKER_LATERAL_MOVE, payload: { targetNodeId: 'file-01', grade: MINIGAME_GRADES.GOOD } });
  e.step(BALANCE.COOLDOWNS.FILE_SEARCH + 100);
  e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.HACKER_FILE_SEARCH, payload: { grade: MINIGAME_GRADES.GOOD } });
  for (let i = 0; i < 4; i++) {
    e.step(BALANCE.COOLDOWNS.EXFIL_CHUNK + 100);
    e.dispatch({ playerId: 'hacker-1', type: COMMAND_TYPES.HACKER_EXFILTRATE, payload: { stance: 'NORMAL', grade: MINIGAME_GRADES.GOOD } });
  }
  assert.equal(e.status, 'FINISHED');
  assert.equal(e.winner, TEAMS.HACKER);
});
