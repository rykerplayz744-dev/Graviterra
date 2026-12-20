import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_TILE_CODES = new Set([
  'g', 's', 'p', 'i', 'sp', 'k', 'gu', 'gd', 'gl', 'gr', 'c', 'ch', 'st', 'go', 'ld',
]);

const ALLOWED_BG_TILE_CODES = new Set([
  'bg_s', 'bg_w', 'bg_b', 'bg_i', 'bg_d', 'bg_l',
]);

const ALLOWED_FG_TILE_CODES = new Set([
  'fg_g', 'fg_s', 'fg_i',
]);

interface PeerSession {
  socket: WebSocket;
  levelRoomId: string;
  uid: string;
  username: string;
  avatarColor: string;
  mode: 'build' | 'play';
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravX: number;
  gravY: number;
  facing: number;
  grounded: boolean;
  animState: 'idle' | 'run' | 'jump' | 'fall';
  cursorTileX: number | null;
  cursorTileY: number | null;
  selectedTile: string;
  squirtGun: boolean;
  squirtAngle: number;
  grappleGun: boolean;
  grappleActive: boolean;
  grappleX: number;
  grappleY: number;
}

interface LevelRoom {
  id: string;
  sessions: Map<string, PeerSession>;
  patchHistory: Map<
    string,
    {
      x: number;
      y: number;
      code: string | null;
      layer: 'fg' | 'bg' | 'cover';
      doorTarget?: { levelId: string; levelTitle: string } | null;
      at: number;
    }
  >;
}

const activeRooms = new Map<string, LevelRoom>();

function fetchRoom(roomId: string): LevelRoom {
  let room = activeRooms.get(roomId);
  if (!room) {
    room = {
      id: roomId,
      sessions: new Map(),
      patchHistory: new Map(),
    };
    activeRooms.set(roomId, room);
  }
  return room;
}

function toPublicPeer(p: PeerSession) {
  return {
    uid: p.uid,
    username: p.username,
    avatarColor: p.avatarColor,
    mode: p.mode,
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    gravX: p.gravX,
    gravY: p.gravY,
    facing: p.facing,
    grounded: p.grounded,
    animState: p.animState,
    cursorTileX: p.cursorTileX,
    cursorTileY: p.cursorTileY,
    selectedTile: p.selectedTile,
    squirtGun: p.squirtGun,
    squirtAngle: p.squirtAngle,
    grappleGun: p.grappleGun,
    grappleActive: p.grappleActive,
    grappleX: p.grappleX,
    grappleY: p.grappleY,
    lastSeen: Date.now(),
  };
}

function sendToRoom(room: LevelRoom, message: unknown, skipUid?: string) {
  const encoded = JSON.stringify(message);
  for (const [uid, peer] of room.sessions) {
    if (uid === skipUid) continue;
    if (peer.socket.readyState === WebSocket.OPEN) {
      peer.socket.send(encoded);
    }
  }
}

function cleanIdentifier(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const val = input.trim();
  if (!val || val.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(val)) return null;
  return val;
}

function boundNumber(val: unknown, lo: number, hi: number, def: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return def;
  return Math.max(lo, Math.min(hi, val));
}

async function boot() {
  const app = express();
  const httpServer = http.createServer(app);
  const wsServer = new WebSocketServer({ server: httpServer, path: '/ws' });

  app.use(express.json());

  app.get('/api/rooms', (_req, res) => {
    const counts: Record<string, number> = {};
    let totalOnline = 0;
    for (const [id, room] of activeRooms) {
      if (room.sessions.size > 0) {
        counts[id] = room.sessions.size;
        totalOnline += room.sessions.size;
      }
    }
    res.json({ rooms: counts, totalOnline });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  wsServer.on('connection', (socket) => {
    let session: PeerSession | null = null;

    const detach = () => {
      if (!session) return;
      const room = activeRooms.get(session.levelRoomId);
      if (room) {
        const stored = room.sessions.get(session.uid);
        if (stored && stored.socket === socket) {
          room.sessions.delete(session.uid);
          sendToRoom(room, { type: 'player:left', uid: session.uid });
        }
        if (room.sessions.size === 0) {
          activeRooms.delete(room.id);
        }
      }
      session = null;
    };

    socket.on('message', (raw) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const kind = data.type;

      if (kind === 'room:join') {
        const roomId = cleanIdentifier(data.roomId);
        const uid = cleanIdentifier(data.uid);
        if (!roomId || !uid) return;

        detach();

        const username =
          typeof data.username === 'string' && data.username.trim().length > 0
            ? data.username.trim().slice(0, 24)
            : 'Player';
        const avatarColor =
          typeof data.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(data.avatarColor)
            ? data.avatarColor
            : '#3b82f6';
        const mode: 'build' | 'play' = data.mode === 'play' ? 'play' : 'build';

        const room = fetchRoom(roomId);
        const joined: PeerSession = {
          socket,
          levelRoomId: roomId,
          uid,
          username,
          avatarColor,
          mode,
          x: boundNumber(data.x, -400, 9000, 160),
          y: boundNumber(data.y, -400, 9000, 640),
          vx: 0,
          vy: 0,
          gravX: 0,
          gravY: 1,
          facing: 1,
          grounded: false,
          animState: 'idle',
          cursorTileX: null,
          cursorTileY: null,
          selectedTile: 'g',
          squirtGun: false,
          squirtAngle: 0,
          grappleGun: false,
          grappleActive: false,
          grappleX: 0,
          grappleY: 0,
        };

        room.sessions.set(uid, joined);
        session = joined;

        const peers = Array.from(room.sessions.values())
          .filter((p) => p.uid !== uid)
          .map(toPublicPeer);

        const now = Date.now();
        const recentPatches: Array<{ x: number; y: number; code: string | null; layer: 'fg' | 'bg' | 'cover' }> = [];
        for (const [key, item] of room.patchHistory) {
          if (now - item.at < 8000) {
            recentPatches.push({ x: item.x, y: item.y, code: item.code, layer: item.layer });
          } else {
            room.patchHistory.delete(key);
          }
        }

        if (socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              type: 'room:init',
              roomId,
              players: peers,
              patches: recentPatches,
            })
          );
        }

        sendToRoom(room, { type: 'player:joined', player: toPublicPeer(joined) }, uid);
        return;
      }

      if (!session) return;
      const room = activeRooms.get(session.levelRoomId);
      if (!room) return;

      if (kind === 'room:leave') {
        detach();
        return;
      }

      if (kind === 'player:state') {
        session.mode = data.mode === 'play' ? 'play' : 'build';
        session.x = boundNumber(data.x, -400, 9000, session.x);
        session.y = boundNumber(data.y, -400, 9000, session.y);
        session.vx = boundNumber(data.vx, -1600, 1600, 0);
        session.vy = boundNumber(data.vy, -1600, 1600, 0);
        session.gravX = data.gravX === -1 || data.gravX === 1 ? data.gravX : 0;
        session.gravY = session.gravX === 0 ? (data.gravY === -1 ? -1 : 1) : 0;
        session.facing = data.facing === -1 ? -1 : 1;
        session.grounded = Boolean(data.grounded);
        if (
          data.animState === 'idle' ||
          data.animState === 'run' ||
          data.animState === 'jump' ||
          data.animState === 'fall'
        ) {
          session.animState = data.animState;
        }
        session.cursorTileX =
          typeof data.cursorTileX === 'number' &&
          Number.isInteger(data.cursorTileX) &&
          data.cursorTileX >= 0 &&
          data.cursorTileX < 256
            ? data.cursorTileX
            : null;
        session.cursorTileY =
          typeof data.cursorTileY === 'number' &&
          Number.isInteger(data.cursorTileY) &&
          data.cursorTileY >= 0 &&
          data.cursorTileY < 256
            ? data.cursorTileY
            : null;
        if (typeof data.selectedTile === 'string' && data.selectedTile.length <= 8) {
          session.selectedTile = data.selectedTile;
        }
        session.squirtGun = Boolean(data.squirtGun);
        session.squirtAngle = boundNumber(data.squirtAngle, -Math.PI * 2, Math.PI * 2, 0);
        session.grappleGun = Boolean(data.grappleGun);
        session.grappleActive = Boolean(data.grappleActive);
        session.grappleX = boundNumber(data.grappleX, -400, 9000, 0);
        session.grappleY = boundNumber(data.grappleY, -400, 9000, 0);

        sendToRoom(room, { type: 'player:updated', player: toPublicPeer(session) }, session.uid);
        return;
      }

      if (kind === 'tile:patch') {
        const x = data.x;
        const y = data.y;
        const code = data.code;
        const layer: 'fg' | 'bg' | 'cover' =
          data.layer === 'bg' ? 'bg' : data.layer === 'cover' ? 'cover' : 'fg';
        if (
          typeof x !== 'number' ||
          typeof y !== 'number' ||
          !Number.isInteger(x) ||
          !Number.isInteger(y) ||
          x < 0 ||
          x >= 256 ||
          y < 0 ||
          y >= 256
        ) {
          return;
        }
        const allowedSet =
          layer === 'bg'
            ? ALLOWED_BG_TILE_CODES
            : layer === 'cover'
            ? ALLOWED_FG_TILE_CODES
            : ALLOWED_TILE_CODES;
        if (code !== null && (typeof code !== 'string' || !allowedSet.has(code))) {
          return;
        }

        const rawDoor = data.doorTarget as { levelId?: unknown; levelTitle?: unknown } | null | undefined;
        const doorTarget =
          code === 'ld' &&
          rawDoor &&
          typeof rawDoor.levelId === 'string' &&
          rawDoor.levelId.trim().length > 0 &&
          rawDoor.levelId.length <= 128
            ? {
                levelId: rawDoor.levelId.trim(),
                levelTitle:
                  typeof rawDoor.levelTitle === 'string'
                    ? rawDoor.levelTitle.trim().slice(0, 60) || 'Level'
                    : 'Level',
              }
            : null;

        room.patchHistory.set(`${layer}:${x}_${y}`, {
          x,
          y,
          code,
          layer,
          doorTarget,
          at: Date.now(),
        });
        sendToRoom(
          room,
          {
            type: 'tile:patched',
            x,
            y,
            code,
            layer,
            doorTarget,
            byUid: session.uid,
            byName: session.username,
          },
          session.uid
        );
        return;
      }

      if (kind === 'room:sync_playtest') {
        sendToRoom(
          room,
          {
            type: 'room:sync_playtest',
            byUid: session.uid,
            byName: session.username,
          },
          session.uid
        );
        return;
      }

      if (kind === 'player:emote') {
        const validEmotes = ['Hi!', 'Nice!', 'Test!', 'Here!', 'GG!'];
        const emote = typeof data.emote === 'string' && validEmotes.includes(data.emote) ? data.emote : null;
        if (!emote) return;
        sendToRoom(room, { type: 'player:emote', uid: session.uid, emote });
        return;
      }

      if (kind === 'player:squirt') {
        const x = boundNumber(data.x, -400, 9000, session.x);
        const y = boundNumber(data.y, -400, 9000, session.y);
        const angle = boundNumber(data.angle, -Math.PI * 2, Math.PI * 2, 0);
        const vx = boundNumber(data.vx, -1600, 1600, 0);
        const vy = boundNumber(data.vy, -1600, 1600, 0);
        const gravX = data.gravX === -1 || data.gravX === 1 ? data.gravX : 0;
        const gravY = gravX === 0 ? (data.gravY === -1 ? -1 : 1) : 0;
        const beam = Boolean(data.beam);
        sendToRoom(
          room,
          {
            type: 'player:squirt',
            uid: session.uid,
            x,
            y,
            angle,
            vx,
            vy,
            gravX,
            gravY,
            beam,
          },
          session.uid
        );
      }
    });

    socket.on('close', detach);
    socket.on('error', detach);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Graviterra server running on port ${port}`);
  });
}

boot().catch((error) => {
  console.error('Server boot error:', error);
  process.exit(1);
});
