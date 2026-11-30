import { MINIGAME_GRADES, MINIGAME_TYPES } from './constants.js';

const DEVICE_GLYPHS = ['✿', '☯', '❀', '♫', '☛', '✆', '✉', '♨', '♩', '☣', '✧', '✄', '♪', '♆', '☢', '✦', 'Ψ', '☠'];
const DEVICE_ALPHANUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.split('');

const SHAPES_JP_EN = [
  { key: 'SQUARE', jp: '四角', en: 'Square' },
  { key: 'CIRCLE', jp: '丸', en: 'Circle' },
  { key: 'TRIANGLE', jp: '三角', en: 'Triangle' },
  { key: 'DIAMOND', jp: 'ひし形', en: 'Diamond' },
];

const COLORS_JP_EN = [
  { key: 'ORANGE', jp: 'オレンジ', en: 'Orange', css: '#f97316' },
  { key: 'BLUE', jp: '青', en: 'Blue', css: '#38bdf8' },
  { key: 'GREEN', jp: '緑', en: 'Green', css: '#22c55e' },
  { key: 'YELLOW', jp: '黄色', en: 'Yellow', css: '#facc15' },
  { key: 'RED', jp: '赤', en: 'Red', css: '#ef4444' },
];

const WIRE_COLORS = [
  { id: 'RED', label: 'RED [A]', css: '#ef4444' },
  { id: 'BLUE', label: 'BLUE [B]', css: '#38bdf8' },
  { id: 'GREEN', label: 'GREEN [C]', css: '#22c55e' },
  { id: 'YELLOW', label: 'YELLOW [D]', css: '#facc15' },
];

const COMMAND_TEMPLATES = [
  (prng) => `probe --host 10.0.${prng.int(1, 30)}.${prng.int(10, 99)} --fast`,
  (prng) => `bypass -p ${prng.int(2200, 8800)} --key ${prng.hex(4)}`,
  (prng) => `pivot --node core-${prng.int(1, 9)} --token ${prng.hex(4)}`,
  (prng) => `scrub --log auth --sig ${prng.hex(4)}`,
];

export function pickNextMinigameType(prng, pool, lastType) {
  const candidates = pool.filter((t) => t !== lastType);
  if (candidates.length === 0) return pool[0];
  return prng.pick(candidates);
}

export function createMinigameSession(prng, playerId, type, context = {}, elapsedMs = 0) {
  const id = `mg-${prng.hex(6)}`;

  switch (type) {
    // 1. NoPixel Hacking Device (3マス枠を矢印キーで移動・Enter決定・1秒ごとに全記号が右シフト)
    case MINIGAME_TYPES.HACKING_DEVICE: {
      const useSymbols = prng.chance(0.5);
      const charset = useSymbols ? DEVICE_GLYPHS : DEVICE_ALPHANUM;
      const cols = 8;
      const rows = 5;
      const total = cols * rows;
      const cells = [];
      for (let i = 0; i < total; i++) {
        cells.push(prng.pick(charset) + prng.pick(charset));
      }
      const startIndex = prng.int(0, total - 1);
      const targetSequence = [
        cells[startIndex],
        cells[(startIndex + 1) % total],
        cells[(startIndex + 2) % total],
      ];
      const shiftIntervalMs = 1000;

      return {
        id,
        playerId,
        type,
        prompt: targetSequence.join(' '),
        timeLimitMs: 18000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '矢印キー（↑↓←→）で3マス枠を動かし、上の3つの並びと一致する位置で Enter を押してください（1秒ごとに全記号が右へ1マスずつずれます）。',
          cols,
          rows,
          shiftIntervalMs,
          targetSequence,
          cells,
        },
        internalState: {
          targetSequence,
          cells,
          cols,
          total,
          shiftIntervalMs,
        },
      };
    }

    // 2. NoPixel Laptop Hack (番号記憶＋図形・色クイズ 日英併記)
    case MINIGAME_TYPES.LAPTOP_HACK: {
      const order = prng.shuffle([1, 2, 3, 4]); // 例: [2, 4, 3, 1]
      const cards = [];
      for (let i = 0; i < 4; i++) {
        const shape = prng.pick(SHAPES_JP_EN);
        const shapeColor = prng.pick(COLORS_JP_EN);
        let bgColor = prng.pick(COLORS_JP_EN);
        while (bgColor.key === shapeColor.key) {
          bgColor = prng.pick(COLORS_JP_EN);
        }
        cards.push({
          slotIndex: i,
          number: order[i],
          shape,
          shapeColor,
          bgColor,
        });
      }

      const qNumbers = prng.shuffle([1, 2, 3, 4]).slice(0, 2);
      const q1Type = prng.chance(0.5) ? 'SHAPE' : 'SHAPE_COLOR';
      const q2Type = q1Type === 'SHAPE' ? 'SHAPE_COLOR' : 'BG_COLOR';

      const buildQuestion = (num, qType) => {
        const card = cards.find((c) => c.number === num);
        if (qType === 'SHAPE') {
          return {
            number: num,
            qType,
            labelJp: `「${num}番」の位置にあった図形の形は？`,
            answerKey: card.shape.key,
            options: SHAPES_JP_EN.map((s) => ({ key: s.key, text: `${s.jp} / ${s.en}` })),
          };
        }
        if (qType === 'SHAPE_COLOR') {
          return {
            number: num,
            qType,
            labelJp: `「${num}番」の位置にあった図形の色は？`,
            answerKey: card.shapeColor.key,
            options: COLORS_JP_EN.map((c) => ({ key: c.key, text: `${c.jp} / ${c.en}`, css: c.css })),
          };
        }
        return {
          number: num,
          qType,
          labelJp: `「${num}番」の位置にあった背景の色は？`,
          answerKey: card.bgColor.key,
          options: COLORS_JP_EN.map((c) => ({ key: c.key, text: `${c.jp} / ${c.en}`, css: c.css })),
        };
      };

      const q1 = buildQuestion(qNumbers[0], q1Type);
      const q2 = buildQuestion(qNumbers[1], q2Type);

      return {
        id,
        playerId,
        type,
        prompt: 'LAPTOP_HACK',
        timeLimitMs: 18000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '最初に4つの枠に出る「1〜4の番号の位置」を覚え、切り替わった図形と色を見て2つの質問に答えてください。',
          revealMs: 3200,
          cards: cards.map((c) => ({
            number: c.number,
            shape: c.shape,
            shapeColor: c.shapeColor,
            bgColor: c.bgColor,
          })),
          q1: { labelJp: q1.labelJp, options: q1.options },
          q2: { labelJp: q2.labelJp, options: q2.options },
        },
        internalState: {
          ans1: q1.answerKey,
          ans2: q2.answerKey,
        },
      };
    }

    // 3. 4x4 Lights Out (必ず3〜4手で解ける盤面を生成)
    case MINIGAME_TYPES.LIGHTS_OUT: {
      const size = 4;
      const grid = new Array(size * size).fill(false);
      const toggle = (arr, idx) => {
        const r = Math.floor(idx / size);
        const c = idx % size;
        const targets = [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]];
        for (const [nr, nc] of targets) {
          if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
            const k = nr * size + nc;
            arr[k] = !arr[k];
          }
        }
      };

      const steps = prng.int(3, 4);
      const chosen = prng.shuffle([...Array(size * size).keys()]).slice(0, steps);
      for (const idx of chosen) toggle(grid, idx);
      if (!grid.some(Boolean)) toggle(grid, 5);

      return {
        id,
        playerId,
        type,
        prompt: 'LIGHTS_OUT_4x4',
        timeLimitMs: 0, // 時間制限なし（クリアするまで続行可能）
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: 'マスを押すと「押したマス＋上下左右」の点灯が反転します。すべてのマスを消灯（OFF）にしてください。',
          size,
          grid: [...grid],
          moves: 0,
        },
        internalState: {
          size,
          grid,
          moves: 0,
        },
      };
    }

    // 4. Grid Memory (Thermite風 5x5記憶)
    case MINIGAME_TYPES.GRID_MEMORY: {
      const size = 5;
      const targetCount = 5;
      const targets = prng.shuffle([...Array(size * size).keys()]).slice(0, targetCount);
      return {
        id,
        playerId,
        type,
        prompt: 'GRID_MEMORY',
        timeLimitMs: 16000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '3秒間だけ緑色に光る5つのマスを覚え、消えたあとに同じ場所をすべてクリックしてください。',
          size,
          revealMs: 3000,
          targets,
          selected: [],
        },
        internalState: {
          targets: new Set(targets),
          selected: new Set(),
          mistakes: 0,
        },
      };
    }

    // 5. Number Sequence (1〜5の数字位置を覚えて順押し)
    case MINIGAME_TYPES.NUMBER_SEQUENCE: {
      const count = 5;
      const positions = prng.shuffle([...Array(12).keys()]).slice(0, count);
      const items = positions.map((cellIdx, i) => ({
        num: i + 1,
        cellIdx,
      }));
      return {
        id,
        playerId,
        type,
        prompt: 'NUMBER_SEQUENCE',
        timeLimitMs: 16000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '1〜5の数字の場所を3秒で覚え、数字が隠れたあとに「1 → 2 → 3 → 4 → 5」の順番でクリックしてください。',
          revealMs: 3000,
          items,
          nextNum: 1,
          solvedCells: [],
        },
        internalState: {
          items,
          nextNum: 1,
        },
      };
    }

    // 6. Pattern Match (Fingerprint Clone風 3段照合)
    case MINIGAME_TYPES.PATTERN_MATCH: {
      const symbols = ['[ ▲ ◆ ▲ ]', '[ ■ ● ■ ]', '[ ◆ ■ ◆ ]', '[ ● ▲ ● ]'];
      const targetRows = [prng.int(0, 3), prng.int(0, 3), prng.int(0, 3)];
      const currentRows = targetRows.map((t) => (t + prng.int(1, 3)) % 4);
      return {
        id,
        playerId,
        type,
        prompt: 'PATTERN_MATCH',
        timeLimitMs: 15000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '左の見本パターンと同じ記号の並びになるよう、右側の3段を左右ボタンで切り替えて「LOCK」を押してください。',
          symbols,
          targetRows,
          currentRows,
        },
        internalState: { targetRows },
      };
    }

    // 7. Wire Bypass (色・記号の配線つなぎ)
    case MINIGAME_TYPES.WIRE_BYPASS: {
      const leftOrder = prng.shuffle(WIRE_COLORS);
      const rightOrder = prng.shuffle(WIRE_COLORS);
      return {
        id,
        playerId,
        type,
        prompt: 'WIRE_BYPASS',
        timeLimitMs: 15000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '左側の端子をクリックし、同じ色・同じ記号 [A]〜[D] の右側の端子をクリックして4本すべてつないでください。',
          leftOrder,
          rightOrder,
          connectedIds: [],
        },
        internalState: {
          connectedIds: new Set(),
        },
      };
    }

    // 8. Keypad Hack (暗証番号メモリー)
    case MINIGAME_TYPES.KEYPAD_HACK: {
      const pin = String(prng.int(10000, 99999));
      return {
        id,
        playerId,
        type,
        prompt: 'KEYPAD_HACK',
        timeLimitMs: 15000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '3秒間だけ表示される5桁の暗証番号を覚え、隠れたあとに入力してください。',
          revealMs: 3000,
          pin,
        },
        internalState: { expectedPin: pin },
      };
    }

    // 9. Command Typing (ガイド付きコマンド入力)
    case MINIGAME_TYPES.COMMAND_TYPING: {
      const commandText = context.commandText || prng.pick(COMMAND_TEMPLATES)(prng);
      return {
        id,
        playerId,
        type,
        prompt: commandText,
        timeLimitMs: 18000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '表示されたコマンドを正確に入力し、EXECUTE を押してください。',
          commandText,
        },
        internalState: { expectedAnswer: commandText },
      };
    }

    // 10. Log Anomaly (不正ログ行タップ)
    case MINIGAME_TYPES.LOG_ANOMALY: {
      const anomalyIndex = prng.int(1, 5);
      const normalLines = [
        '10:12:01 [OK] systemd: session heartbeat verified',
        '10:12:03 [OK] net-sync: packet checksum valid',
        '10:12:04 [OK] dns-cache: local lookup 10.0.0.1',
        '10:12:06 [OK] backup-agent: idle standby',
        '10:12:08 [OK] auth-svc: token refresh normal',
        '10:12:09 [OK] win-update: catalog up to date',
      ];
      const anomalyLine = prng.pick([
        '10:12:05 [ALERT] unknown_payload.exe injected from 198.51.100.77',
        '10:12:05 [INTRUSION] unauthorized shell spawned by root_bypass',
        '10:12:05 [MALWARE] suspicious memory hook detected in svchost_x',
      ]);
      const lines = [];
      for (let i = 0; i < 6; i++) {
        lines.push(i === anomalyIndex ? anomalyLine : normalLines[i]);
      }
      return {
        id,
        playerId,
        type,
        prompt: 'LOG_ANOMALY',
        timeLimitMs: 14000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '通信ログの中から、怪しい不正アクセス（[ALERT] / [INTRUSION] / [MALWARE]）の1行をクリックしてください。',
          lines,
        },
        internalState: { anomalyIndex },
      };
    }

    // 11. Traffic Filter (異常通信の仕分け遮断)
    case MINIGAME_TYPES.TRAFFIC_FILTER: {
      const packets = [];
      const floodIndices = new Set();
      for (let i = 0; i < 6; i++) {
        const isFlood = i % 2 === 1 ? prng.chance(0.75) : prng.chance(0.35);
        if (isFlood) floodIndices.add(i);
        packets.push({
          index: i,
          label: isFlood
            ? `SRC 203.0.113.${prng.int(10, 240)} -> 98,500 pkt/s [FLOOD]`
            : `SRC 10.0.1.${prng.int(10, 50)} -> 12 pkt/s [NORMAL]`,
        });
      }
      if (floodIndices.size === 0) {
        floodIndices.add(0);
        packets[0].label = 'SRC 203.0.113.99 -> 99,100 pkt/s [FLOOD]';
      }
      return {
        id,
        playerId,
        type,
        prompt: 'TRAFFIC_FILTER',
        timeLimitMs: 15000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '大量パケットを送っている異常通信（[FLOOD]）の項目をすべてチェックして「BLOCK SELECTED」を押してください。',
          packets,
        },
        internalState: { floodIndices },
      };
    }

    // 12. Sync Timing (タイミング止め)
    case MINIGAME_TYPES.SYNC_TIMING:
    default: {
      const zoneMin = prng.int(32, 56);
      const zoneWidth = 22;
      return {
        id,
        playerId,
        type: MINIGAME_TYPES.SYNC_TIMING,
        prompt: 'SYNC_TIMING',
        timeLimitMs: 12000,
        startedAtMs: elapsedMs,
        clientPayload: {
          instructionJp: '動く白いバーが緑の有効エリアに入った瞬間に「STOP / LOCK」を押してください。',
          zoneMin,
          zoneMax: zoneMin + zoneWidth,
        },
        internalState: {
          zoneMin,
          zoneMax: zoneMin + zoneWidth,
        },
      };
    }
  }
}

export function applyMinigameStepAction(session, payload) {
  if (session.type === MINIGAME_TYPES.LIGHTS_OUT) {
    const idx = Number(payload.cellIndex);
    const size = session.internalState.size;
    if (!Number.isInteger(idx) || idx < 0 || idx >= size * size) {
      return { ok: false, error: 'INVALID_CELL' };
    }
    const r = Math.floor(idx / size);
    const c = idx % size;
    const targets = [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]];
    for (const [nr, nc] of targets) {
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const k = nr * size + nc;
        session.internalState.grid[k] = !session.internalState.grid[k];
      }
    }
    session.internalState.moves += 1;
    session.clientPayload.grid = [...session.internalState.grid];
    session.clientPayload.moves = session.internalState.moves;

    if (!session.internalState.grid.some(Boolean)) {
      return {
        ok: true,
        completed: true,
        autoGrade: session.internalState.moves <= 7 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD,
      };
    }
    return { ok: true, completed: false };
  }

  if (session.type === MINIGAME_TYPES.GRID_MEMORY) {
    const idx = Number(payload.cellIndex);
    if (session.internalState.selected.has(idx)) {
      return { ok: true, completed: false };
    }
    if (session.internalState.targets.has(idx)) {
      session.internalState.selected.add(idx);
      session.clientPayload.selected = [...session.internalState.selected];
      if (session.internalState.selected.size >= session.internalState.targets.size) {
        return {
          ok: true,
          completed: true,
          autoGrade: session.internalState.mistakes === 0 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD,
        };
      }
      return { ok: true, completed: false };
    } else {
      session.internalState.mistakes += 1;
      if (session.internalState.mistakes >= 2) {
        return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.FAIL };
      }
      return { ok: true, completed: false };
    }
  }

  if (session.type === MINIGAME_TYPES.NUMBER_SEQUENCE) {
    const cellIdx = Number(payload.cellIndex);
    const expectedItem = session.internalState.items.find((it) => it.num === session.internalState.nextNum);
    if (!expectedItem) return { ok: false, error: 'INVALID_STATE' };
    if (cellIdx !== expectedItem.cellIdx) {
      return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.FAIL };
    }
    session.internalState.nextNum += 1;
    session.clientPayload.nextNum = session.internalState.nextNum;
    session.clientPayload.solvedCells.push(cellIdx);
    if (session.internalState.nextNum > session.internalState.items.length) {
      return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.PERFECT };
    }
    return { ok: true, completed: false };
  }

  if (session.type === MINIGAME_TYPES.WIRE_BYPASS) {
    const wireId = String(payload.wireId || '');
    if (!WIRE_COLORS.some((w) => w.id === wireId)) {
      return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.FAIL };
    }
    session.internalState.connectedIds.add(wireId);
    session.clientPayload.connectedIds = [...session.internalState.connectedIds];
    if (session.internalState.connectedIds.size >= WIRE_COLORS.length) {
      return { ok: true, completed: true, autoGrade: MINIGAME_GRADES.PERFECT };
    }
    return { ok: true, completed: false };
  }

  return { ok: false, error: 'STEP_NOT_SUPPORTED' };
}

export function gradeMinigameSubmission(session, rawAnswer, elapsedMs) {
  if (session.timeLimitMs > 0 && elapsedMs > session.timeLimitMs + 1500) {
    return MINIGAME_GRADES.FAIL;
  }
  const fastBonus = session.timeLimitMs > 0 ? elapsedMs <= session.timeLimitMs * 0.55 : true;

  switch (session.type) {
    case MINIGAME_TYPES.HACKING_DEVICE: {
      const { cells, targetSequence, total, shiftIntervalMs } = session.internalState;
      const isObj = rawAnswer && typeof rawAnswer === 'object';
      const cursorIdx = Number(isObj ? rawAnswer.cursorIdx : rawAnswer);
      if (!Number.isInteger(cursorIdx) || cursorIdx < 0 || cursorIdx >= total) {
        return MINIGAME_GRADES.FAIL;
      }

      const serverShift = Math.floor(Math.max(0, elapsedMs) / (shiftIntervalMs || 1000));
      const candidateShifts = [serverShift];
      if (isObj && Number.isInteger(Number(rawAnswer.shiftCount))) {
        const clientShift = Number(rawAnswer.shiftCount);
        if (Math.abs(clientShift - serverShift) <= 1 && !candidateShifts.includes(clientShift)) {
          candidateShifts.push(clientShift);
        }
      }

      const matchesAtShift = (s) => {
        const shiftMod = ((s % total) + total) % total;
        const symAt = (pos) => cells[(pos - shiftMod + total) % total];
        return (
          symAt(cursorIdx) === targetSequence[0] &&
          symAt((cursorIdx + 1) % total) === targetSequence[1] &&
          symAt((cursorIdx + 2) % total) === targetSequence[2]
        );
      };

      if (!candidateShifts.some(matchesAtShift)) return MINIGAME_GRADES.FAIL;
      return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.LAPTOP_HACK: {
      const ans = rawAnswer || {};
      if (ans.a1 === session.internalState.ans1 && ans.a2 === session.internalState.ans2) {
        return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
      }
      return MINIGAME_GRADES.FAIL;
    }

    case MINIGAME_TYPES.PATTERN_MATCH: {
      if (!Array.isArray(rawAnswer) || rawAnswer.length !== 3) return MINIGAME_GRADES.FAIL;
      const ok = session.internalState.targetRows.every((v, i) => Number(rawAnswer[i]) === v);
      if (!ok) return MINIGAME_GRADES.FAIL;
      return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.KEYPAD_HACK: {
      if (String(rawAnswer ?? '').trim() === session.internalState.expectedPin) {
        return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
      }
      return MINIGAME_GRADES.FAIL;
    }

    case MINIGAME_TYPES.COMMAND_TYPING: {
      if (String(rawAnswer ?? '').trim() === session.internalState.expectedAnswer) {
        return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
      }
      return MINIGAME_GRADES.FAIL;
    }

    case MINIGAME_TYPES.LOG_ANOMALY: {
      if (Number(rawAnswer) === session.internalState.anomalyIndex) {
        return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
      }
      return MINIGAME_GRADES.FAIL;
    }

    case MINIGAME_TYPES.TRAFFIC_FILTER: {
      if (!Array.isArray(rawAnswer)) return MINIGAME_GRADES.FAIL;
      const picked = new Set(rawAnswer.map(Number));
      const expected = session.internalState.floodIndices;
      if (picked.size !== expected.size) return MINIGAME_GRADES.FAIL;
      for (const idx of expected) {
        if (!picked.has(idx)) return MINIGAME_GRADES.FAIL;
      }
      return fastBonus ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    case MINIGAME_TYPES.SYNC_TIMING: {
      const pos = Number(rawAnswer);
      const { zoneMin, zoneMax } = session.internalState;
      if (Number.isNaN(pos) || pos < zoneMin || pos > zoneMax) return MINIGAME_GRADES.FAIL;
      const center = (zoneMin + zoneMax) / 2;
      return Math.abs(pos - center) <= 4 ? MINIGAME_GRADES.PERFECT : MINIGAME_GRADES.GOOD;
    }

    default:
      return MINIGAME_GRADES.FAIL;
  }
}
