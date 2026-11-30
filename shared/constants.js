/**
 * ZERO TRUST - ゲーム全体の設定定数
 * 試合時間・ノイズ・リソース・クールダウン・攻撃/防御パラメータはここで一括調整する。
 */

export const TICK_RATE_HZ = 20;
export const TICK_INTERVAL_MS = 1000 / TICK_RATE_HZ;

export const TEAMS = {
  HACKER: 'HACKER',
  DEFENDER: 'DEFENDER',
};

export const ROLES = {
  OPERATOR: 'OPERATOR',   // ブラックハッカー前線 (Fighter)
  ANALYST: 'ANALYST',     // ブラックハッカー遠隔 (Supporter)
  RESPONDER: 'RESPONDER', // ホワイトハッカー前線 (Fighter)
  MONITOR: 'MONITOR',     // ホワイトハッカー遠隔 (Supporter)
};

export const MATCH_FORMATS = {
  ONE_V_ONE: '1v1',
  TWO_V_TWO: '2v2',
};

export const GAME_MODES = {
  DATA_EXFILTRATION: 'MODE_A_DATA_EXFIL',
  PORT_HACK_MODE: 'MODE_PORT_HACK',
  LATERAL_MOVEMENT: 'MODE_B_LATERAL_MOVE',
  PERSISTENCE_CLEANUP: 'MODE_C_PERSISTENCE',
  PHISHING_CAMPAIGN: 'MODE_D_PHISHING',
  ATTACK_DEFENSE: 'MODE_E_ATTACK_DEFENSE',
};

export const DIFFICULTIES = {
  EASY: 'EASY',
  NORMAL: 'NORMAL',
  HARD: 'HARD',
};

export const MINIGAME_GRADES = {
  PERFECT: 'PERFECT',
  GOOD: 'GOOD',
  FAIL: 'FAIL',
};

export const MINIGAME_TYPES = {
  // 目玉ギミック3種
  HACKING_DEVICE: 'HACKING_DEVICE',   // NoPixel風 文字・記号の並び探し
  LAPTOP_HACK: 'LAPTOP_HACK',         // NoPixel風 番号記憶＋図形・色クイズ（日英併記）
  LIGHTS_OUT: 'LIGHTS_OUT',           // 4x4 ライツアウト

  // FiveM風直感ギミック & コマンド・防御操作
  GRID_MEMORY: 'GRID_MEMORY',         // Thermite風 5x5グリッド記憶
  NUMBER_SEQUENCE: 'NUMBER_SEQUENCE', // 数字順クリック記憶
  PATTERN_MATCH: 'PATTERN_MATCH',     // Fingerprint Clone風 3段パターン照合
  WIRE_BYPASS: 'WIRE_BYPASS',         // カラー配線つなぎ
  KEYPAD_HACK: 'KEYPAD_HACK',         // 暗証番号メモリー入力
  COMMAND_TYPING: 'COMMAND_TYPING',   // ガイドされた架空コマンド入力
  LOG_ANOMALY: 'LOG_ANOMALY',         // 異常ログ行タップ
  TRAFFIC_FILTER: 'TRAFFIC_FILTER',   // 正常/異常通信の仕分け遮断
  SYNC_TIMING: 'SYNC_TIMING',         // タイミング止め
};

export const RESEARCH_TASK_TYPES = [
  'Traffic Analysis',
  'Credential Hunt',
  'Network Mapping',
  'Alert Correlation',
  'Patch Notes Review',
  'Rapid Pattern Check',
];

export const INCIDENT_TYPES = {
  MALWARE: 'MALWARE',
  TRAFFIC_FLOOD: 'TRAFFIC_FLOOD',
  APP_DISRUPT: 'APP_DISRUPT',
  UNAUTHORIZED_ACCESS: 'UNAUTHORIZED_ACCESS',
  STEALTH_PROCESS: 'STEALTH_PROCESS',
};

export const APPS = {
  // 共通システムアプリ
  TECH_ASSIST: 'TECH_ASSIST',
  TASK_MANAGER: 'TASK_MANAGER',
  TEAM_MAIL: 'TEAM_MAIL',
  FIREWALL_CENTER: 'FIREWALL_CENTER',
  NETWORK_MONITOR: 'NETWORK_MONITOR',
  SECURITY_CENTER: 'SECURITY_CENTER',

  // ブラックハッカー専用
  ATTACK_CONSOLE: 'ATTACK_CONSOLE',
  MALWARE_LAB: 'MALWARE_LAB',
  TRAFFIC_FLOOD_APP: 'TRAFFIC_FLOOD_APP',
  NETWORK_JAMMER: 'NETWORK_JAMMER',
  ACCESS_DISRUPTOR: 'ACCESS_DISRUPTOR',
  MAIL_SPOOFER: 'MAIL_SPOOFER',

  // ホワイトハッカー専用
  VULN_SCANNER: 'VULN_SCANNER',
  THREAT_ANALYZER: 'THREAT_ANALYZER',
  QUARANTINE: 'QUARANTINE',
  RECOVERY_CENTER: 'RECOVERY_CENTER',
  HONEYPOT: 'HONEYPOT',
  TRACE_FORENSICS: 'TRACE_FORENSICS',
};

/**
 * 攻撃・対抗アクションのパラメータ定義
 * （実行時間, 成功率, 効果時間, クールダウン, リソース消費, 検知率, 防御難易度）
 */
export const CYBER_ACTIONS = {
  // ブラックハッカーの妨害攻撃

  // 追加サイバー攻撃（ポートハック / SQLインジェクション / 総当たり解析 / 通信盗聴）
  PORT_HACK: {
    id: 'PORT_HACK',
    team: TEAMS.HACKER,
    appId: APPS.ATTACK_CONSOLE,
    label: 'Port Hack',
    titleJp: 'ポートハック（開放ポート突破）',
    descJp: '選択中サーバーの開放ポートを突き、セキュリティホールを強制的にこじ開けます。',
    incidentType: INCIDENT_TYPES.UNAUTHORIZED_ACCESS,
    execTimeMs: 900,
    successRate: 0.95,
    durationMs: 25000,
    cooldownMs: 8000,
    resourceCost: 18,
    detectionRate: 0.65,
    defenseDifficulty: 'MEDIUM',
  },
  SQL_INJECTION: {
    id: 'SQL_INJECTION',
    team: TEAMS.HACKER,
    appId: APPS.ATTACK_CONSOLE,
    label: 'SQL Injection',
    titleJp: 'SQLインジェクション（DB抜取り）',
    descJp: 'データベースへ不正クエリを送り、機密ファイルの場所や認証情報を一気に引き出します。',
    incidentType: INCIDENT_TYPES.UNAUTHORIZED_ACCESS,
    execTimeMs: 1100,
    successRate: 0.90,
    durationMs: 30000,
    cooldownMs: 11000,
    resourceCost: 24,
    detectionRate: 0.75,
    defenseDifficulty: 'MEDIUM',
  },
  BRUTE_FORCE: {
    id: 'BRUTE_FORCE',
    team: TEAMS.HACKER,
    appId: APPS.ATTACK_CONSOLE,
    label: 'Brute Force',
    titleJp: 'ブルートフォース（総当たり解析）',
    descJp: 'パスワードを高速で総当たり解析し、ロックされたサーバーへ強引に突破します（高ノイズ）。',
    incidentType: INCIDENT_TYPES.TRAFFIC_FLOOD,
    execTimeMs: 1200,
    successRate: 0.92,
    durationMs: 28000,
    cooldownMs: 12000,
    resourceCost: 26,
    detectionRate: 0.90,
    defenseDifficulty: 'HARD',
  },
  PACKET_SNIFF: {
    id: 'PACKET_SNIFF',
    team: TEAMS.HACKER,
    appId: APPS.NETWORK_JAMMER,
    label: 'Packet Sniffing',
    titleJp: 'パケット盗聴（通信傍受）',
    descJp: 'ネットワークを流れる通信を静かに盗聴し、発覚度を抑えながらセキュリティホールを発見します。',
    incidentType: INCIDENT_TYPES.STEALTH_PROCESS,
    execTimeMs: 800,
    successRate: 0.96,
    durationMs: 35000,
    cooldownMs: 10000,
    resourceCost: 16,
    detectionRate: 0.25,
    defenseDifficulty: 'EASY',
  },
  MALWARE_INJECT: {
    id: 'MALWARE_INJECT',
    team: TEAMS.HACKER,
    appId: APPS.MALWARE_LAB,
    label: 'Malware Payload',
    titleJp: '架空ウイルス感染（Malware）',
    descJp: '相手PCに不審プログラムを送り込み、リソース回復低下と調査遅延を引き起こします。放置すると深刻化します。',
    incidentType: INCIDENT_TYPES.MALWARE,
    execTimeMs: 1200,
    successRate: 0.92,
    durationMs: 40000,
    cooldownMs: 14000,
    resourceCost: 28,
    detectionRate: 0.85,
    defenseDifficulty: 'MEDIUM',
  },
  STEALTH_TROJAN: {
    id: 'STEALTH_TROJAN',
    team: TEAMS.HACKER,
    appId: APPS.MALWARE_LAB,
    label: 'Stealth Lag Process',
    titleJp: 'ステルス負荷プロセス注入',
    descJp: '警告通知を出さずに相手のタスクマネージャーへ偽プロセスを紛れ込ませ、画面操作を重く・カクつかせます。',
    incidentType: INCIDENT_TYPES.STEALTH_PROCESS,
    execTimeMs: 1000,
    successRate: 0.95,
    durationMs: 45000,
    cooldownMs: 15000,
    resourceCost: 24,
    detectionRate: 0.15,
    defenseDifficulty: 'EASY',
  },
  TRAFFIC_FLOOD: {
    id: 'TRAFFIC_FLOOD',
    team: TEAMS.HACKER,
    appId: APPS.TRAFFIC_FLOOD_APP,
    label: 'Traffic Flood (DDoS)',
    titleJp: '異常通信負荷攻撃（Traffic Flood）',
    descJp: '大量の架空通信を浴びせて相手の通信帯域を圧迫し、操作クールダウンを延長させます。',
    incidentType: INCIDENT_TYPES.TRAFFIC_FLOOD,
    execTimeMs: 1000,
    successRate: 0.95,
    durationMs: 35000,
    cooldownMs: 13000,
    resourceCost: 30,
    detectionRate: 0.90,
    defenseDifficulty: 'MEDIUM',
  },
  NETWORK_JAMMER: {
    id: 'NETWORK_JAMMER',
    team: TEAMS.HACKER,
    appId: APPS.NETWORK_JAMMER,
    label: 'Network Jammer',
    titleJp: '通信ジャミング妨害',
    descJp: '相手のネットワーク監視やスキャン精度を妨害し、不審接続アラートを発生させます。',
    incidentType: INCIDENT_TYPES.UNAUTHORIZED_ACCESS,
    execTimeMs: 900,
    successRate: 0.90,
    durationMs: 30000,
    cooldownMs: 12000,
    resourceCost: 22,
    detectionRate: 0.75,
    defenseDifficulty: 'MEDIUM',
  },
  ACCESS_DISRUPTOR: {
    id: 'ACCESS_DISRUPTOR',
    team: TEAMS.HACKER,
    appId: APPS.ACCESS_DISRUPTOR,
    label: 'App Disruptor',
    titleJp: 'アプリケーション動作妨害',
    descJp: '相手の主要防御アプリを「応答なし / 404エラー」状態にして一時的に操作不能にします。',
    incidentType: INCIDENT_TYPES.APP_DISRUPT,
    execTimeMs: 1100,
    successRate: 0.88,
    durationMs: 28000,
    cooldownMs: 15000,
    resourceCost: 32,
    detectionRate: 0.80,
    defenseDifficulty: 'HARD',
  },

  // ホワイトハッカーの対抗スキル（ウイルス・DDoSは持たない）
  SKILL_FORCE_SHUTDOWN: {
    id: 'SKILL_FORCE_SHUTDOWN',
    team: TEAMS.DEFENDER,
    appId: APPS.THREAT_ANALYZER,
    label: 'Force Shutdown',
    titleJp: '敵PCを強制シャットダウン（遅延）',
    descJp: 'ブラックハッカーのPCを無理やりシャットダウンさせ、4秒間すべての侵入・ダウンロードを強制停止させます（クールダウン6秒）。',
    incidentType: null,
    execTimeMs: 400,
    successRate: 1.0,
    durationMs: 4000,
    cooldownMs: 6000,
    resourceCost: 18,
    detectionRate: 0.0,
    defenseDifficulty: 'NONE',
  },
  SKILL_TRACE: {
    id: 'SKILL_TRACE',
    team: TEAMS.DEFENDER,
    appId: APPS.TRACE_FORENSICS,
    label: 'Trace',
    titleJp: '逆探知トレース（Trace）',
    descJp: '敵の接続経路を逆探知し、相手PCに不正アクセス警報を発生させつつ位置特定を進めます。',
    incidentType: INCIDENT_TYPES.UNAUTHORIZED_ACCESS,
    execTimeMs: 1000,
    successRate: 0.92,
    durationMs: 32000,
    cooldownMs: 12000,
    resourceCost: 24,
    detectionRate: 0.80,
    defenseDifficulty: 'MEDIUM',
  },
  SKILL_COUNTERMEASURE: {
    id: 'SKILL_COUNTERMEASURE',
    team: TEAMS.DEFENDER,
    appId: APPS.RECOVERY_CENTER,
    label: 'Countermeasure',
    titleJp: '対抗ジャミング＆負荷注入',
    descJp: 'ハッカー側の攻撃ツールへ対抗負荷プロセスを送り込み、操作遅延とアプリ妨害を与えます。',
    incidentType: INCIDENT_TYPES.STEALTH_PROCESS,
    execTimeMs: 1000,
    successRate: 0.90,
    durationMs: 35000,
    cooldownMs: 13000,
    resourceCost: 26,
    detectionRate: 0.40,
    defenseDifficulty: 'MEDIUM',
  },
  SKILL_LOCKDOWN: {
    id: 'SKILL_LOCKDOWN',
    team: TEAMS.DEFENDER,
    appId: APPS.QUARANTINE,
    label: 'Lockdown',
    titleJp: '重要サーバー一時保護（Lockdown）',
    descJp: '選択中の重要サーバー（file-01 等）を一定時間ロックダウンし、新規の横展開侵入をブロックします。',
    incidentType: null,
    execTimeMs: 600,
    successRate: 1.0,
    durationMs: 25000,
    cooldownMs: 16000,
    resourceCost: 30,
    detectionRate: 0.50,
    defenseDifficulty: 'NONE',
  },
  SKILL_DECOY: {
    id: 'SKILL_DECOY',
    team: TEAMS.DEFENDER,
    appId: APPS.HONEYPOT,
    label: 'Decoy / Honeypot',
    titleJp: 'おとりシステム展開（Decoy）',
    descJp: '偽の弱点ポートやダミー機密ファイルを仕掛けます。ハッカーが触れると発覚度が急上昇します。',
    incidentType: null,
    execTimeMs: 800,
    successRate: 1.0,
    durationMs: 60000,
    cooldownMs: 14000,
    resourceCost: 20,
    detectionRate: 0.10,
    defenseDifficulty: 'NONE',
  },
  SKILL_EXPLOIT_DETECTION: {
    id: 'SKILL_EXPLOIT_DETECTION',
    team: TEAMS.DEFENDER,
    appId: APPS.THREAT_ANALYZER,
    label: 'Exploit Detection',
    titleJp: '攻撃兆候の事前検知強化',
    descJp: 'センサー感度を上げ、敵の侵入や攻撃の兆候を早期に察知してノイズ上昇を強調表示します。',
    incidentType: null,
    execTimeMs: 700,
    successRate: 1.0,
    durationMs: 40000,
    cooldownMs: 14000,
    resourceCost: 22,
    detectionRate: 0.0,
    defenseDifficulty: 'NONE',
  },
};

export const BALANCE = {
  INITIAL_HOLES_MIN: 3,
  INITIAL_HOLES_MAX: 6,

  DRIFT_INITIAL_INTERVAL_MS: 5 * 60 * 1000,
  DRIFT_MIN_INTERVAL_MS: 90 * 1000,
  DRIFT_ACCELERATION_FACTOR: 0.85,

  NOISE_MAX: 100,
  NOISE_DECAY_PER_SEC: 0.4,
  NOISE_ALERT_THRESHOLD: 25,

  // PC演算/帯域リソース（HPではない）
  RESOURCE_MAX: 100,
  RESOURCE_REGEN_PER_SEC: 4.5,

  // BSOD（5秒固定＋連発防止クールダウン）
  BSOD_DURATION_MS: 5000,
  BSOD_IMMUNITY_MS: 45000,
  INCIDENT_ESCALATION_MS: 25000, // 通知無視で放置すると重大被害へ悪化するまでの時間

  STANCE_MODIFIERS: {
    FAST: { timeMultiplier: 0.7, noiseMultiplier: 1.6 },
    NORMAL: { timeMultiplier: 1.0, noiseMultiplier: 1.0 },
    QUIET: { timeMultiplier: 1.5, noiseMultiplier: 0.5 },
  },

  GRADE_MODIFIERS: {
    PERFECT: { progressMultiplier: 1.25, noiseMultiplier: 0.65, cooldownMultiplier: 0.8 },
    GOOD: { progressMultiplier: 1.0, noiseMultiplier: 1.0, cooldownMultiplier: 1.0 },
    FAIL: { progressMultiplier: 0.0, noiseMultiplier: 1.5, cooldownMultiplier: 1.2 },
  },

  SUPPORT_TIME_REDUCTION: 0.25,
  SUPPORT_NOISE_REDUCTION: 0.25,
  SUPPORT_MAX_TOKENS: 3,
  SUPPORT_TOKEN_DURATION_MS: 45 * 1000,

  COOLDOWNS: {
    RECON: 3500,
    EXPLOIT: 7000,
    PLANT_FOOTHOLD: 9000,
    LATERAL_MOVE: 6000,
    FILE_SEARCH: 4500,
    EXFIL_CHUNK: 5500,
    COVER_TRACKS: 8000,
    AUDIT_NODE: 5000,
    PATCH_HOLE: 7000,
    ISOLATE_NODE: 11000,
    ISOLATE_FALSE_POSITIVE_PENALTY: 22000,
    REMOVE_FOOTHOLD: 8000,
    TERMINATE_SESSION: 7000,
    VERIFICATION_SCAN_FAIL: 45000,
    MAIL_SPOOF: 18000,
  },

  MINIGAME_LATENCY_GRACE_MS: 1500,
  COMMAND_RATE_LIMIT_MS: 60,

  REWARD_WIN_COINS: 100,
  REWARD_BONUS_COINS: 40,
  REWARD_PENALTY_COINS: 25,
};

export const NODE_TYPES = {
  WEB_SERVER: 'WEB_SERVER',
  EMPLOYEE_PC: 'EMPLOYEE_PC',
  MAIL_SERVER: 'MAIL_SERVER',
  FILE_SERVER: 'FILE_SERVER',
  AUTH_SERVER: 'AUTH_SERVER',
  BACKUP_SERVER: 'BACKUP_SERVER',
};

export const COMMAND_TYPES = {
  START_MINIGAME: 'START_MINIGAME',
  MINIGAME_ACTION: 'MINIGAME_ACTION',
  SUBMIT_MINIGAME: 'SUBMIT_MINIGAME',
  CANCEL_MINIGAME: 'CANCEL_MINIGAME',

  // ブラックハッカー侵入・ミッション進行
  HACKER_OPEN_CONSOLE: 'HACKER_OPEN_CONSOLE',
  HACKER_DISCOVER_IP: 'HACKER_DISCOVER_IP',
  HACKER_SCAN_IP: 'HACKER_SCAN_IP',
  HACKER_BREACH_PORT: 'HACKER_BREACH_PORT',
  HACKER_START_DOWNLOAD: 'HACKER_START_DOWNLOAD',
  DEFENDER_CUT_DOWNLOAD: 'DEFENDER_CUT_DOWNLOAD',
  DEFENDER_BLOCK_INTRUSION: 'DEFENDER_BLOCK_INTRUSION',
  HACKER_START_INTRUSION: 'HACKER_START_INTRUSION',
  HACKER_RECON: 'HACKER_RECON',
  HACKER_INITIAL_ACCESS: 'HACKER_INITIAL_ACCESS',
  HACKER_PLANT_FOOTHOLD: 'HACKER_PLANT_FOOTHOLD',
  HACKER_LATERAL_MOVE: 'HACKER_LATERAL_MOVE',
  HACKER_FILE_SEARCH: 'HACKER_FILE_SEARCH',
  HACKER_EXFILTRATE: 'HACKER_EXFILTRATE',
  HACKER_COVER_TRACKS: 'HACKER_COVER_TRACKS',

  // ホワイトハッカー防衛・クリーン状態進行
  DEFENDER_OPEN_SECURITY_CENTER: 'DEFENDER_OPEN_SECURITY_CENTER',
  DEFENDER_AUDIT_NODE: 'DEFENDER_AUDIT_NODE',
  DEFENDER_PATCH_HOLE: 'DEFENDER_PATCH_HOLE',
  DEFENDER_ISOLATE_NODE: 'DEFENDER_ISOLATE_NODE',
  DEFENDER_RESTORE_NODE: 'DEFENDER_RESTORE_NODE',
  DEFENDER_TERMINATE_SESSION: 'DEFENDER_TERMINATE_SESSION',
  DEFENDER_REMOVE_FOOTHOLD: 'DEFENDER_REMOVE_FOOTHOLD',
  DEFENDER_START_VERIFICATION_SCAN: 'DEFENDER_START_VERIFICATION_SCAN',
  DEFENDER_COMPLETE_VERIFICATION_SCAN: 'DEFENDER_COMPLETE_VERIFICATION_SCAN',

  // 同時進行の攻撃・対抗スキル・調査・防御対処
  LAUNCH_CYBER_ACTION: 'LAUNCH_CYBER_ACTION',
  INVESTIGATE_INCIDENT: 'INVESTIGATE_INCIDENT',
  RESOLVE_INCIDENT: 'RESOLVE_INCIDENT',
  KILL_PROCESS: 'KILL_PROCESS',
  RECOVER_APP: 'RECOVER_APP',

  // 2v2 チームメール & なりすましハッキング & サポート
  SEND_TEAM_MAIL: 'SEND_TEAM_MAIL',
  SPOOF_TEAM_MAIL: 'SPOOF_TEAM_MAIL',
  TEAM_CHAT: 'TEAM_CHAT',
  QUICK_SIGNAL: 'QUICK_SIGNAL',
  SUPPORT_CARD: 'SUPPORT_CARD',
  USE_SUPPORT_TOKEN: 'USE_SUPPORT_TOKEN',
};

export function isFighterRole(role) {
  return role === ROLES.OPERATOR || role === ROLES.RESPONDER;
}

export function isSupporterRole(role) {
  return role === ROLES.ANALYST || role === ROLES.MONITOR;
}

export function getTeamForRole(role) {
  if (role === ROLES.OPERATOR || role === ROLES.ANALYST) return TEAMS.HACKER;
  if (role === ROLES.RESPONDER || role === ROLES.MONITOR) return TEAMS.DEFENDER;
  return null;
}
