import { BALANCE, MINIGAME_GRADES, MINIGAME_TYPES } from './constants.js';

const CIPHER_WORDS = [
  'ACCESS',
  'BYPASS',
  'KERNEL',
  'PACKET',
  'DAEMON',
  'SOCKET',
  'TUNNEL',
  'CIPHER',
  'VECTOR',
  'PROXY',
];

const COMMAND_TEMPLATES = [
  (prng) => `netctl --probe 10.0.${prng.int(1, 40)}.${prng.int(1, 250)} --sig ${prng.hex(6)}`,
  (prng) => `ssh-audit -p ${prng.int(2200, 9900)} --cipher aes256-gcm --nonce ${prng.hex(4)}`,
  (prng) => `trace-route --hop ${prng.int(3, 8)} --iface eth0 --key ${prng.hex(6)}`,
  (prng) => `fs-query --mount /srv/core --filter ${prng.hex(4)} --mode read-only`,
];

/**
 * 同じ種類が連続しないように次のミニゲーム種別を選ぶ
 */
export function pickNextMinigameType(prng, pool, lastType) {
  const candidates = pool.filter((t) => t !== lastType);
  if (candidates.length === 0) return pool[0];
  return prng.pick(candidates);
}

/**
 * サーバー権威ミニゲームセッションを生成する。
 * internalState には正解を保持し、clientPayload には問題のみを入れる（Fog of War 厳守）。
 */
export function createMinigameSession(prng, playerId, type, context = {}, elapsedMs = 0) {
  const id = `mg-${prng.hex(6)}`;

  switch (type) {
    case MINIGAME_TYPES.COMMAND_TYPING: {
      const prompt = prng.pick(COMMAND_TEMPLATES)(prng);
      const timeLimitMs = 16000;
      return {
        id,
        playerId,
        type,
        prompt,
        expectedAnswer: prompt,
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '表示されたコマンドを1文字も間違えず正確に入力し、Enter または送信を押してください。',
          commandText: prompt,
        },
        internalState: { expectedAnswer: prompt },
      };
    }

    case MINIGAME_TYPES.STREAM_TYPING: {
      const targetPrefix = prng.pick(['TOK_', 'KEY_', 'SIG_', 'AUTH_']);
      const targetToken = `${targetPrefix}${prng.hex(5).toUpperCase()}`;
      const targetLineIdx = prng.int(2, 7);
      const lines = [];
      for (let i = 0; i < 10; i++) {
        const ts = `10:${String(prng.int(10, 59)).padStart(2, '0')}:${String(prng.int(10, 59)).padStart(2, '0')}`;
        if (i === targetLineIdx) {
          lines.push(`[${ts}] kernel: auth_handshake valid token=${targetToken} status=READY`);
        } else {
          const noisePrefixes = ['IDLE_', 'SYNC_', 'PING_', 'DROP_'];
          const dummyTok = `${prng.pick(noisePrefixes)}${prng.hex(5).toUpperCase()}`;
          lines.push(`[${ts}] sysmon: heartbeat metric=${dummyTok} load=0.${prng.int(10, 89)}`);
        }
      }
      const timeLimitMs = 18000;
      return {
        id,
        playerId,
        type,
        prompt: `FIND_TOKEN:${targetPrefix}*`,
        expectedAnswer: targetToken,
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: `ログ一覧から「${targetPrefix}」で始まるトークン（例: ${targetPrefix}XXXXX）を見つけて入力してください。`,
          targetPrefix,
          lines,
        },
        internalState: { expectedAnswer: targetToken },
      };
    }

    case MINIGAME_TYPES.MEMORIZE_TYPE: {
      const part1 = prng.hex(4).toUpperCase();
      const part2 = prng.hex(4).toUpperCase();
      const secretKey = `${part1}-${part2}`;
      const timeLimitMs = 16000;
      const revealDurationMs = 3500;
      return {
        id,
        playerId,
        type,
        prompt: `MEMORIZE_KEY`,
        expectedAnswer: secretKey,
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '3.5秒間だけ表示される認証キーを記憶し、非表示になったあと正確に入力してください（ハイフン含む）。',
          secretKey, // クライアント側で3.5秒後にDOMから消去・マスク表示する
          revealDurationMs,
        },
        internalState: { expectedAnswer: secretKey },
      };
    }

    case MINIGAME_TYPES.QUERY_CRAFTING: {
      const dept = context.dept ?? prng.pick(['finance', 'hr', 'ops', 'legal', 'eng', 'exec']);
      const year = String(context.year ?? prng.int(2023, 2026));
      const expected = `dept=${dept} AND year=${year}`;
      const timeLimitMs = 20000;
      return {
        id,
        playerId,
        type,
        prompt: `QUERY_CRAFT`,
        expectedAnswer: expected,
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: `検索クエリ構文「dept=部門名 AND year=年度」を使い、部門「${dept}」・年度「${year}」の条件を入力してください。`,
          syntaxExample: 'dept=sales AND year=2024',
          targetDept: dept,
          targetYear: year,
        },
        internalState: { expectedAnswer: expected, dept, year },
      };
    }

    case MINIGAME_TYPES.CIPHER_DECODE: {
      const plain = prng.pick(CIPHER_WORDS);
      const shift = prng.int(2, 5);
      const encoded = caesarShift(plain, shift);
      const timeLimitMs = 22000;
      return {
        id,
        playerId,
        type,
        prompt: `CIPHER:${encoded}`,
        expectedAnswer: plain,
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: `暗号文はアルファベットを後ろに「+${shift}文字」ずらしたシーザー暗号です。元の英単語に復号して入力してください。`,
          encodedText: encoded,
          shiftHint: `+${shift}`,
        },
        internalState: { expectedAnswer: plain },
      };
    }

    case MINIGAME_TYPES.LOG_SPOTTING: {
      const anomalyIndex = prng.int(1, 6);
      const anomalyReasons = [
        'sshd[4412]: Accepted publickey for root from 203.0.113.88 port 51922 (UNEXPECTED_EXTERNAL_IP)',
        'sudo[8821]: www-data : TTY=pts/0 ; USER=root ; COMMAND=/bin/sh -i (PRIVILEGE_ESCALATION)',
        'auditd[310]: Outbound burst 480MB to 198.51.100.42:4444 (ANOMALOUS_EGRESS)',
        'cron[1092]: Unauthorized persistence unit /etc/systemd/system/syncd.service created',
      ];
      const normalLogs = [
        'systemd[1]: Started Session 104 of user corp_operator.',
        'ntpd[512]: synchronized to 10.0.0.1, stratum 2',
        'nginx[1204]: 10.0.1.5 - - "GET /healthz HTTP/1.1" 200 15',
        'postfix/qmgr[771]: queue active: 0 messages pending',
        'backup-agent[2091]: incremental snapshot verified checksum=OK',
        'dnsmasq[403]: query[A] intranet.corp.local from 10.0.10.21',
        'sshd[3910]: Connection closed by 10.0.10.34 port 49110 [preauth]',
      ];
      const shuffledNormal = prng.shuffle(normalLogs);
      const lines = [];
      for (let i = 0; i < 7; i++) {
        const ts = `09:${String(10 + i * 3).padStart(2, '0')}:${String(prng.int(10, 59)).padStart(2, '0')}`;
        if (i === anomalyIndex) {
          lines.push(`[${ts}] ${prng.pick(anomalyReasons)}`);
        } else {
          lines.push(`[${ts}] ${shuffledNormal[i % shuffledNormal.length]}`);
        }
      }
      const timeLimitMs = 18000;
      return {
        id,
        playerId,
        type,
        prompt: 'LOG_SPOTTING',
        expectedAnswer: String(anomalyIndex),
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '7行のシステムログの中から、不正侵入や異常通信を示す「怪しい1行」をクリックして選択してください。',
          lines,
        },
        internalState: { anomalyIndex },
      };
    }

    case MINIGAME_TYPES.PORT_MINE: {
      // 4x4 グリッド（0..15）。地雷3個、安全な1マスを初期ヒントとして公開
      const totalCells = 16;
      const allIndices = Array.from({ length: totalCells }, (_, i) => i);
      const shuffled = prng.shuffle(allIndices);
      const mines = new Set(shuffled.slice(0, 3));
      const initialSafe = shuffled[3];
      const revealed = new Set([initialSafe]);
      const targetSafeCount = 4; // 初期1マス + プレイヤーが3マス安全に開けばクリア
      const timeLimitMs = 22000;

      return {
        id,
        playerId,
        type,
        prompt: 'PORT_MINE',
        expectedAnswer: 'SOLVED',
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp:
            '4×4のポート一覧から危険な罠ポート（数値ヒントで隣接数を表示）を避け、安全な空きポートを合計4マス開いてください。',
          gridSize: 4,
          targetSafeCount,
          revealedCells: [
            { index: initialSafe, adjacentMines: countAdjacentMines(initialSafe, 4, mines) },
          ],
          hitMine: false,
        },
        internalState: {
          gridSize: 4,
          mines,
          revealed,
          targetSafeCount,
          hitMine: false,
        },
      };
    }

    case MINIGAME_TYPES.SYNC_TIMING:
    default: {
      const targetCenter = prng.int(35, 65);
      const halfWidth = 12; // [center - 12, center + 12] が有効ゾーン
      const timeLimitMs = 14000;
      return {
        id,
        playerId,
        type: MINIGAME_TYPES.SYNC_TIMING,
        prompt: 'SYNC_TIMING',
        expectedAnswer: String(targetCenter),
        timeLimitMs,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '左右に往復するインジケーターが有効ゾーン（白枠内）に入った瞬間に「STOP / LOCK」ボタンを押してください。',
          zoneMin: targetCenter - halfWidth,
          zoneMax: targetCenter + halfWidth,
          targetCenter,
        },
        internalState: {
          targetCenter,
          halfWidth,
        },
      };
    }
  }
}

/**
 * 進行中ミニゲームへの途中アクション（PORT_MINEのマス開放など）
 */
export function applyMinigameStepAction(session, payload) {
  if (session.type !== MINIGAME_TYPES.PORT_MINE) {
    return { ok: false, error: 'NO_STEP_ACTION_FOR_TYPE' };
  }
  const idx = Number(payload.cellIndex);
  const { gridSize, mines, revealed, targetSafeCount } = session.internalState;
  if (!Number.isInteger(idx) || idx < 0 || idx >= gridSize * gridSize) {
    return { ok: false, error: 'INVALID_CELL' };
  }
  if (revealed.has(idx)) {
    return { ok: true, completed: false };
  }

  if (mines.has(idx)) {
    session.internalState.hitMine = true;
    session.clientPayload.hitMine = true;
    return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.FAIL };
  }

  revealed.add(idx);
  const adj = countAdjacentMines(idx, gridSize, mines);
  session.clientPayload.revealedCells.push({ index: idx, adjacentMines: adj });

  if (revealed.size >= targetSafeCount) {
    return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.PERFECT };
  }
  return { ok: true, completed: false };
}

/**
 * サーバー権威ミニゲーム採点
 */
export function gradeMinigameSubmission(session, rawAnswer, elapsedMs) {
  const withinLimit = elapsedMs <= session.timeLimitMs + BALANCE.MINIGAME_LATENCY_GRACE_MS;
  if (!withinLimit) {
    return MINIGAME_GRADES.FAIL;
  }

  switch (session.type) {
    case MINIGAME_TYPES.COMMAND_TYPING:
    case MINIGAME_TYPES.STREAM_TYPING:
    case MINIGAME_TYPES.MEMORIZE_TYPE:
    case MINIGAME_TYPES.CIPHER_DECODE: {
      const ans = String(rawAnswer ?? '').trim();
      const expected = String(session.internalState.expectedAnswer);
      const isMatch =
        session.type === MINIGAME_TYPES.CIPHER_DECODE || session.type === MINIGAME_TYPES.MEMORIZE_TYPE
          ? ans.toUpperCase() === expected.toUpperCase()
          : ans === expected;
      if (!isMatch) return MINIGAME_GRADES.FAIL;
      return elapsedMs <= session.timeLimitMs * 0.55 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.QUERY_CRAFTING: {
      const normalized = String(rawAnswer ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
      const { dept, year } = session.internalState;
      const pattern1 = `dept=${dept} and year=${year}`;
      const pattern2 = `year=${year} and dept=${dept}`;
      if (normalized !== pattern1 && normalized !== pattern2) {
        return MINIGAME_GRADES.FAIL;
      }
      return elapsedMs <= session.timeLimitMs * 0.55 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.LOG_SPOTTING: {
      const chosen = Number(rawAnswer);
      if (chosen !== session.internalState.anomalyIndex) {
        return MINIGAME_GRADES.FAIL;
      }
      return elapsedMs <= session.timeLimitMs * 0.5 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.PORT_MINE: {
      const { hitMine, revealed, targetSafeCount } = session.internalState;
      if (hitMine || revealed.size < targetSafeCount) {
        return MINIGAME_GRADES.FAIL;
      }
      return elapsedMs <= session.timeLimitMs * 0.6 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.SYNC_TIMING: {
      const pos = Number(rawAnswer);
      const { targetCenter, halfWidth } = session.internalState;
      if (!Number.isFinite(pos)) return MINIGAME_GRADES.FAIL;
      const dist = Math.abs(pos - targetCenter);
      if (dist > halfWidth) return MINIGAME_GRADES.FAIL;
      return dist <= 4 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    default:
      return MINIGAME_GRADES.FAIL;
  }
}

function caesarShift(str, shift) {
  return str
    .toUpperCase()
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 65 && code <= 90) {
        return String.fromCharCode(((code - 65 + shift) % 26) + 65);
      }
      return ch;
    })
    .join('');
}

function countAdjacentMines(index, gridSize, mines) {
  const r = Math.floor(index / gridSize);
  const c = index % gridSize;
  let count = 0;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize) {
        if (mines.has(nr * gridSize + nc)) count++;
      }
    }
  }
  return count;
}
