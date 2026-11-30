import { BALANCE, NODE_TYPES, GAME_MODES } from './constants.js';

const HOLE_TYPES = [
  { code: 'MISCONFIG_ACL', label: 'Misconfigured ACL', severity: 'HIGH' },
  { code: 'WEAK_SESSION_TOKEN', label: 'Weak Session Token', severity: 'MEDIUM' },
  { code: 'EXPOSED_DEBUG_PORT', label: 'Exposed Debug Port', severity: 'HIGH' },
  { code: 'UNPATCHED_DAEMON', label: 'Unpatched Service Daemon', severity: 'CRITICAL' },
  { code: 'LEGACY_AUTH_FALLBACK', label: 'Legacy Auth Fallback', severity: 'MEDIUM' },
];

const FILE_DEPARTMENTS = ['hr', 'finance', 'ops', 'legal', 'eng', 'exec'];
const FILE_PREFIXES = ['report', 'audit', 'ledger', 'memo', 'spec', 'draft', 'archive', 'plan'];
const FILE_EXTS = ['dat', 'enc', 'csv', 'log', 'cfg', 'bin'];

export function generateCorporateNetwork(prng, mode) {
  const nodes = [
    {
      id: 'web-01',
      hostname: 'dmz-web-01.corp.local',
      ip: '10.0.1.10',
      type: NODE_TYPES.WEB_SERVER,
      zone: 'DMZ',
      x: 110,
      y: 105,
      entryPoint: true,
      neighbors: ['mail-01', 'pc-01', 'pc-02'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'mail-01',
      hostname: 'mail-gw-01.corp.local',
      ip: '10.0.2.15',
      type: NODE_TYPES.MAIL_SERVER,
      zone: 'INTERNAL',
      x: 110,
      y: 265,
      entryPoint: true,
      neighbors: ['web-01', 'pc-01', 'pc-03', 'auth-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'pc-01',
      hostname: 'ws-acct-01.corp.local',
      ip: '10.0.10.21',
      type: NODE_TYPES.EMPLOYEE_PC,
      zone: 'WORKSTATION',
      x: 290,
      y: 85,
      entryPoint: false,
      neighbors: ['web-01', 'mail-01', 'file-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'pc-02',
      hostname: 'ws-sales-04.corp.local',
      ip: '10.0.10.34',
      type: NODE_TYPES.EMPLOYEE_PC,
      zone: 'WORKSTATION',
      x: 290,
      y: 185,
      entryPoint: false,
      neighbors: ['web-01', 'pc-03', 'file-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'pc-03',
      hostname: 'ws-dev-09.corp.local',
      ip: '10.0.10.49',
      type: NODE_TYPES.EMPLOYEE_PC,
      zone: 'WORKSTATION',
      x: 290,
      y: 285,
      entryPoint: false,
      neighbors: ['mail-01', 'pc-02', 'auth-01', 'backup-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'file-01',
      hostname: 'fs-core-01.corp.local',
      ip: '10.0.20.10',
      type: NODE_TYPES.FILE_SERVER,
      zone: 'CORE',
      x: 480,
      y: 115,
      entryPoint: false,
      neighbors: ['pc-01', 'pc-02', 'auth-01', 'backup-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'auth-01',
      hostname: 'id-auth-01.corp.local',
      ip: '10.0.30.5',
      type: NODE_TYPES.AUTH_SERVER,
      zone: 'CORE',
      x: 480,
      y: 255,
      entryPoint: false,
      neighbors: ['mail-01', 'pc-03', 'file-01', 'backup-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
    {
      id: 'backup-01',
      hostname: 'vault-bak-01.corp.local',
      ip: '10.0.40.99',
      type: NODE_TYPES.BACKUP_SERVER,
      zone: 'RESTRICTED',
      x: 650,
      y: 185,
      entryPoint: false,
      neighbors: ['pc-03', 'file-01', 'auth-01'],
      isolated: false,
      lockedUntilMs: 0,
      decoyActive: false,
      compromised: false,
      scannedByHacker: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      files: [],
    },
  ];

  const holeCount = prng.int(BALANCE.INITIAL_HOLES_MIN, BALANCE.INITIAL_HOLES_MAX);
  const entryNodes = nodes.filter((n) => n.entryPoint);
  const firstHoleNode = prng.pick(entryNodes);
  let holeSeq = 1;

  const createHole = (node) => {
    const spec = prng.pick(HOLE_TYPES);
    const hole = {
      id: `hole-${holeSeq++}`,
      nodeId: node.id,
      code: spec.code,
      label: spec.label,
      severity: spec.severity,
      port: prng.int(1024, 65000),
      discoveredByHacker: false,
      discoveredByDefender: false,
      patched: false,
      isDecoy: false,
    };
    node.holes.push(hole);
    return hole;
  };

  createHole(firstHoleNode);
  for (let i = 1; i < holeCount; i++) {
    createHole(prng.pick(nodes));
  }

  const fileServer = nodes.find((n) => n.id === 'file-01');
  const targetDept = prng.pick(FILE_DEPARTMENTS);
  const targetYear = prng.int(2024, 2026);
  const targetTag = `Q${prng.int(1, 4)}`;
  const targetFileId = `file-target-${prng.hex(6)}`;
  const targetFileName = `${targetDept}_confidential_${targetYear}_${targetTag}.enc`;

  const generatedFiles = [];
  for (let i = 0; i < 60; i++) {
    const dept = prng.pick(FILE_DEPARTMENTS);
    const prefix = prng.pick(FILE_PREFIXES);
    const ext = prng.pick(FILE_EXTS);
    const year = prng.int(2023, 2026);
    generatedFiles.push({
      id: `file-${i + 1}`,
      name: `${dept}_${prefix}_${year}_${String(i + 1).padStart(3, '0')}.${ext}`,
      dept,
      year,
      sizeKb: prng.int(24, 3600),
      isTarget: false,
      isDecoy: false,
      exfiltratedChunks: 0,
      totalChunks: 4,
    });
  }

  const targetFile = {
    id: targetFileId,
    name: targetFileName,
    dept: targetDept,
    year: targetYear,
    sizeKb: prng.int(640, 2048),
    isTarget: true,
    isDecoy: false,
    exfiltratedChunks: 0,
    totalChunks: 4,
  };
  generatedFiles.splice(prng.int(0, generatedFiles.length), 0, targetFile);
  fileServer.files = generatedFiles;

  const mission = buildMissionForMode(prng, mode, {
    targetFile,
    targetNodeId: mode === GAME_MODES.LATERAL_MOVEMENT ? 'backup-01' : 'file-01',
  });

  return { nodes, nextHoleSeq: holeSeq, mission };
}

function buildMissionForMode(prng, mode, context) {
  if (mode === GAME_MODES.LATERAL_MOVEMENT) {
    return {
      mode,
      title: 'Mode B: Lateral Movement',
      briefingJp:
        '入口サーバーから侵入し、内部ネットワークを横展開して最奥のバックアップサーバー（vault-bak-01）の制御権を奪取せよ。',
      restrictionJp: '不要な破壊は禁止。',
      bonusJp: '発覚度60未満で完了する。',
      targetNodeId: context.targetNodeId,
      objectives: [
        { id: 'obj-initial-access', labelJp: '入口サーバーへ初期侵入する', completed: false },
        { id: 'obj-reach-target', labelJp: 'vault-bak-01 へ到達する', completed: false },
      ],
    };
  }

  if (mode === GAME_MODES.PERSISTENCE_CLEANUP) {
    return {
      mode,
      title: 'Mode C: Persistence & Cleanup',
      briefingJp:
        '内部サーバーに裏口（Foothold）を設置し、45秒間維持したあと痕跡ログを消去して撤収せよ。',
      restrictionJp: '裏口をすべて除去されると再設置が必要。',
      bonusJp: '警報を2回以下に抑える。',
      targetNodeId: 'auth-01',
      requiredHoldMs: 45 * 1000,
      holdProgressMs: 0,
      objectives: [
        { id: 'obj-plant-foothold', labelJp: '内部サーバーに裏口（Foothold）を設置する', completed: false },
        { id: 'obj-hold-foothold', labelJp: '裏口を45秒間維持する', completed: false },
        { id: 'obj-cover-tracks', labelJp: '痕跡ログを消去して撤収する', completed: false },
      ],
    };
  }

  return {
    mode: GAME_MODES.DATA_EXFILTRATION,
    title: 'Mode A: Data Exfiltration',
    briefingJp: `ファイルサーバー（file-01）から、部門「${context.targetFile.dept}」・年度「${context.targetFile.year}」の機密ファイルを特定し、外部へ持ち出せ。`,
    restrictionJp: 'ファイルを破損させるな。',
    bonusJp: '警報ゼロで完了する。',
    targetNodeId: 'file-01',
    targetFileId: context.targetFile.id,
    targetFileHint: {
      dept: context.targetFile.dept,
      year: context.targetFile.year,
      ext: 'enc',
    },
    objectives: [
      { id: 'obj-initial-access', labelJp: '入口サーバーへ初期侵入する', completed: false },
      { id: 'obj-locate-file', labelJp: 'file-01 に到達し機密ファイルを特定する', completed: false },
      { id: 'obj-exfil-file', labelJp: '機密ファイルを外部へ持ち出す（4/4）', completed: false },
    ],
  };
}
