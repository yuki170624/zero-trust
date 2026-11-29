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

/**
 * seed に基づいて架空の中堅企業ネットワークを生成する。
 */
export function generateCorporateNetwork(prng, mode) {
  const nodes = [
    {
      id: 'web-01',
      hostname: 'dmz-web-01.corp.local',
      ip: '10.0.1.10',
      type: NODE_TYPES.WEB_SERVER,
      zone: 'DMZ',
      x: 110,
      y: 110,
      entryPoint: true,
      neighbors: ['mail-01', 'pc-01', 'pc-02'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'mail-01',
      hostname: 'mail-gw-01.corp.local',
      ip: '10.0.2.15',
      type: NODE_TYPES.MAIL_SERVER,
      zone: 'INTERNAL',
      x: 110,
      y: 270,
      entryPoint: true,
      neighbors: ['web-01', 'pc-01', 'pc-03', 'auth-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'pc-01',
      hostname: 'ws-acct-01.corp.local',
      ip: '10.0.10.21',
      type: NODE_TYPES.EMPLOYEE_PC,
      zone: 'WORKSTATION',
      x: 290,
      y: 90,
      entryPoint: false,
      neighbors: ['web-01', 'mail-01', 'file-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'pc-02',
      hostname: 'ws-sales-04.corp.local',
      ip: '10.0.10.34',
      type: NODE_TYPES.EMPLOYEE_PC,
      zone: 'WORKSTATION',
      x: 290,
      y: 190,
      entryPoint: false,
      neighbors: ['web-01', 'pc-03', 'file-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'pc-03',
      hostname: 'ws-dev-09.corp.local',
      ip: '10.0.10.49',
      type: NODE_TYPES.EMPLOYEE_PC,
      zone: 'WORKSTATION',
      x: 290,
      y: 290,
      entryPoint: false,
      neighbors: ['mail-01', 'pc-02', 'auth-01', 'backup-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'file-01',
      hostname: 'fs-core-01.corp.local',
      ip: '10.0.20.10',
      type: NODE_TYPES.FILE_SERVER,
      zone: 'CORE',
      x: 480,
      y: 120,
      entryPoint: false,
      neighbors: ['pc-01', 'pc-02', 'auth-01', 'backup-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'auth-01',
      hostname: 'id-auth-01.corp.local',
      ip: '10.0.30.5',
      type: NODE_TYPES.AUTH_SERVER,
      zone: 'CORE',
      x: 480,
      y: 260,
      entryPoint: false,
      neighbors: ['mail-01', 'pc-03', 'file-01', 'backup-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
    {
      id: 'backup-01',
      hostname: 'vault-bak-01.corp.local',
      ip: '10.0.40.99',
      type: NODE_TYPES.BACKUP_SERVER,
      zone: 'RESTRICTED',
      x: 650,
      y: 190,
      entryPoint: false,
      neighbors: ['pc-03', 'file-01', 'auth-01'],
      isolated: false,
      compromised: false,
      activeSessions: 0,
      footholds: [],
      holes: [],
      gimmicks: [],
      files: [],
    },
  ];

  // 隠されたセキュリティホールを3〜6個生成（最低1つはエントリーポイントに配置）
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
    };
    node.holes.push(hole);
    return hole;
  };

  createHole(firstHoleNode);
  for (let i = 1; i < holeCount; i++) {
    const targetNode = prng.pick(nodes);
    createHole(targetNode);
  }

  // Mode A 用にファイルサーバーへ 120 件のダミーファイル＋ターゲット1件を生成
  const fileServer = nodes.find((n) => n.id === 'file-01');
  const targetDept = prng.pick(FILE_DEPARTMENTS);
  const targetYear = prng.int(2024, 2026);
  const targetTag = `Q${prng.int(1, 4)}`;
  const targetFileId = `file-target-${prng.hex(6)}`;
  const targetFileName = `${targetDept}_confidential_${targetYear}_${targetTag}.enc`;

  const generatedFiles = [];
  for (let i = 0; i < 120; i++) {
    const dept = prng.pick(FILE_DEPARTMENTS);
    const prefix = prng.pick(FILE_PREFIXES);
    const ext = prng.pick(FILE_EXTS);
    const year = prng.int(2022, 2026);
    generatedFiles.push({
      id: `file-${i + 1}`,
      name: `${dept}_${prefix}_${year}_${String(i + 1).padStart(3, '0')}.${ext}`,
      dept,
      year,
      sizeKb: prng.int(12, 4800),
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
    sizeKb: prng.int(512, 2048),
    isTarget: true,
    isDecoy: false,
    exfiltratedChunks: 0,
    totalChunks: 4,
  };
  generatedFiles.splice(prng.int(0, generatedFiles.length), 0, targetFile);
  fileServer.files = generatedFiles;

  // モードごとのミッション情報を構築
  const mission = buildMissionForMode(prng, mode, {
    targetFile,
    targetNodeId: mode === GAME_MODES.LATERAL_MOVEMENT ? 'backup-01' : 'file-01',
  });

  return {
    nodes,
    nextHoleSeq: holeSeq,
    mission,
  };
}

function buildMissionForMode(prng, mode, context) {
  if (mode === GAME_MODES.LATERAL_MOVEMENT) {
    return {
      mode,
      title: 'Mode B: Lateral Movement',
      briefingJp:
        '社員端末またはDMZから侵入し、内部ネットワークを横展開して制限区域のバックアップサーバー（vault-bak-01）の制御権を奪取せよ。',
      restrictionJp: '無関係な端末の破壊行為は禁止。',
      bonusJp: '発覚度60未満で完了する。',
      targetNodeId: context.targetNodeId,
      objectives: [
        { id: 'obj-initial-access', labelJp: '企業ネットワークへの初期侵入を完了する', completed: false },
        { id: 'obj-reach-target', labelJp: 'vault-bak-01 へ到達し制御権を確保する', completed: false },
      ],
    };
  }

  if (mode === GAME_MODES.PERSISTENCE_CLEANUP) {
    return {
      mode,
      title: 'Mode C: Persistence & Cleanup',
      briefingJp:
        '内部サーバーに足場（Backdoor）を設置し、一定時間維持した上で痕跡ログを消去して撤収せよ。',
      restrictionJp: '足場がすべて除去された状態での再侵入は評価を下げる。',
      bonusJp: '警報を2回以下に抑える。',
      targetNodeId: 'auth-01',
      requiredHoldMs: 45 * 1000,
      holdProgressMs: 0,
      objectives: [
        { id: 'obj-plant-foothold', labelJp: '内部サーバーに足場（Backdoor）を設置する', completed: false },
        { id: 'obj-hold-foothold', labelJp: '足場を一定時間維持する', completed: false },
        { id: 'obj-cover-tracks', labelJp: '痕跡ログを消去して撤収準備を完了する', completed: false },
      ],
    };
  }

  // デフォルト: Mode A (Data Exfiltration)
  return {
    mode: GAME_MODES.DATA_EXFILTRATION,
    title: 'Mode A: Data Exfiltration',
    briefingJp: `ファイルサーバー（fs-core-01）内から、部門「${context.targetFile.dept}」・年度「${context.targetFile.year}」の機密ファイルを特定し、外部へ持ち出せ。`,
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
      { id: 'obj-initial-access', labelJp: '企業ネットワークへの初期侵入を完了する', completed: false },
      { id: 'obj-locate-file', labelJp: 'fs-core-01 で対象の機密ファイルを特定する', completed: false },
      { id: 'obj-exfil-file', labelJp: '対象ファイルを外部へ完全に持ち出す', completed: false },
    ],
  };
}
