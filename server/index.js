import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { GameEngine } from '../shared/engine.js';
import { CpuController } from '../shared/cpu.js';
import {
  COMMAND_TYPES,
  DIFFICULTIES,
  GAME_MODES,
  MATCH_FORMATS,
  ROLES,
  TICK_INTERVAL_MS,
} from '../shared/constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const httpServer = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(ROOT_DIR, relPath);

  if (!fullPath.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server: httpServer });
const rooms = new Map(); // code -> room

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function broadcastRoomState(room) {
  const summary = {
    type: 'ROOM_STATE',
    code: room.code,
    format: room.format,
    mode: room.mode,
    started: Boolean(room.engine),
    seats: room.seats.map((s) => ({
      seatIndex: s.seatIndex,
      role: s.role,
      playerId: s.playerId,
      name: s.name,
      ready: s.ready,
      isCpu: s.isCpu,
      connected: s.connected,
    })),
  };
  for (const s of room.seats) {
    if (s.ws && s.ws.readyState === 1) {
      s.ws.send(JSON.stringify(summary));
    }
  }
}

wss.on('connection', (ws) => {
  let boundRoom = null;
  let boundSeat = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'CREATE_ROOM') {
      const code = generateRoomCode();
      const format = msg.format === MATCH_FORMATS.TWO_V_TWO ? MATCH_FORMATS.TWO_V_TWO : MATCH_FORMATS.ONE_V_ONE;
      const mode = msg.mode || GAME_MODES.DATA_EXFILTRATION;
      const roles =
        format === MATCH_FORMATS.TWO_V_TWO
          ? [ROLES.OPERATOR, ROLES.ANALYST, ROLES.RESPONDER, ROLES.MONITOR]
          : [ROLES.OPERATOR, ROLES.RESPONDER];

      const seats = roles.map((role, idx) => ({
        seatIndex: idx,
        role,
        playerId: `seat-${idx + 1}`,
        name: idx === 0 ? (msg.name || 'Player1') : `CPU_${role}`,
        ready: idx === 0 ? false : true,
        isCpu: idx !== 0,
        connected: idx === 0,
        ws: idx === 0 ? ws : null,
        disconnectedAt: null,
      }));

      const room = {
        code,
        format,
        mode,
        seats,
        engine: null,
        cpus: [],
        timer: null,
      };
      rooms.set(code, room);
      boundRoom = room;
      boundSeat = seats[0];
      ws.send(JSON.stringify({ type: 'JOINED_ROOM', code, playerId: boundSeat.playerId }));
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'JOIN_ROOM') {
      const room = rooms.get(String(msg.code || '').toUpperCase());
      if (!room) {
        ws.send(JSON.stringify({ type: 'ERROR', error: 'ROOM_NOT_FOUND' }));
        return;
      }
      // 切断中の人間席があれば復帰、なければCPU席を置き換え
      const seat =
        room.seats.find((s) => s.playerId === msg.playerId && !s.connected) ||
        room.seats.find((s) => s.isCpu);
      if (!seat) {
        ws.send(JSON.stringify({ type: 'ERROR', error: 'ROOM_FULL' }));
        return;
      }
      seat.name = msg.name || `Player_${seat.seatIndex + 1}`;
      seat.isCpu = false;
      seat.connected = true;
      seat.disconnectedAt = null;
      seat.ws = ws;
      boundRoom = room;
      boundSeat = seat;
      ws.send(JSON.stringify({ type: 'JOINED_ROOM', code: room.code, playerId: seat.playerId }));
      broadcastRoomState(room);
      return;
    }

    if (!boundRoom || !boundSeat) return;

    if (msg.type === 'TOGGLE_READY' && !boundRoom.engine) {
      boundSeat.ready = !boundSeat.ready;
      broadcastRoomState(boundRoom);

      if (boundRoom.seats.every((s) => s.ready)) {
        const seed = `online-${boundRoom.code}-${Date.now().toString(36)}`;
        boundRoom.engine = new GameEngine({
          seed,
          format: boundRoom.format,
          mode: boundRoom.mode,
          players: boundRoom.seats.map((s) => ({
            id: s.playerId,
            name: s.name,
            role: s.role,
            isCpu: s.isCpu,
          })),
        });
        boundRoom.cpus = boundRoom.seats
          .filter((s) => s.isCpu)
          .map((s) => new CpuController({ playerId: s.playerId, role: s.role, difficulty: DIFFICULTIES.NORMAL, seed }));

        broadcastRoomState(boundRoom);
        boundRoom.timer = setInterval(() => {
          const eng = boundRoom.engine;
          if (!eng || eng.status !== 'RUNNING') {
            clearInterval(boundRoom.timer);
            return;
          }
          eng.step(TICK_INTERVAL_MS);
          for (const cpu of boundRoom.cpus) {
            cpu.update(eng);
          }
          for (const s of boundRoom.seats) {
            if (s.ws && s.ws.readyState === 1) {
              s.ws.send(JSON.stringify({ type: 'VIEW_UPDATE', view: eng.getViewFor(s.playerId) }));
            }
          }
        }, TICK_INTERVAL_MS);
      }
      return;
    }

    if (msg.type === 'COMMAND' && boundRoom.engine) {
      const res = boundRoom.engine.dispatch({
        playerId: boundSeat.playerId,
        type: msg.commandType,
        payload: msg.payload || {},
      });
      ws.send(JSON.stringify({ type: 'COMMAND_RESULT', requestId: msg.requestId, result: res }));
    }
  });

  ws.on('close', () => {
    if (!boundRoom || !boundSeat) return;
    const targetSeat = boundSeat;
    const targetRoom = boundRoom;
    targetSeat.connected = false;
    targetSeat.ws = null;
    targetSeat.disconnectedAt = Date.now();

    if (targetRoom.engine) {
      let tempCpu = new CpuController({
        playerId: targetSeat.playerId,
        role: targetSeat.role,
        difficulty: DIFFICULTIES.NORMAL,
        seed: targetRoom.engine.seed,
      });
      targetRoom.cpus.push(tempCpu);

      // 60秒経過しても未復帰ならCPU席として確定し、復帰した場合は代行CPUを解除
      setTimeout(() => {
        targetRoom.cpus = targetRoom.cpus.filter((c) => c !== tempCpu);
        if (!targetSeat.connected && targetRoom.engine && targetRoom.engine.status === 'RUNNING') {
          targetSeat.isCpu = true;
          targetRoom.cpus.push(
            new CpuController({
              playerId: targetSeat.playerId,
              role: targetSeat.role,
              difficulty: DIFFICULTIES.NORMAL,
              seed: targetRoom.engine.seed,
            })
          );
        }
      }, 60000);
    }
    broadcastRoomState(targetRoom);
  });
});

httpServer.listen(PORT, () => {
  console.log(`ZERO TRUST server listening on http://localhost:${PORT}`);
});
