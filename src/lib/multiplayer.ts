import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  AnyTileCode,
  EditorTool,
  LevelDoorTarget,
  MAX_LEVEL_HEIGHT,
  MAX_LEVEL_WIDTH,
  PlayerProfile,
  PlayMode,
  RemotePlayer,
  TileLayer,
  TilePatch,
  VALID_BG_TILE_CODES,
  VALID_FG_TILE_CODES,
  VALID_TILE_CODES,
} from '../types/game';
import { isLocalOnlyLevelId, sanitizeColor, sanitizeUsername } from './levelService';
import { supabase } from './supabase';

export type TransportMode = 'connecting' | 'websocket' | 'supabase';

export interface SquirtEvent {
  uid: string;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  gravX: number;
  gravY: number;
  beam?: boolean;
}

export interface MultiplayerCallbacks {
  onPlayersChange: (players: Map<string, RemotePlayer>) => void;
  onTilePatch: (patch: TilePatch) => void;
  onSyncPlaytest: (byName: string) => void;
  onTransportChange: (mode: TransportMode) => void;
  onPlayerSquirt?: (event: SquirtEvent) => void;
}

export interface LocalPlayerSnapshot {
  mode: PlayMode;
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
  selectedTile: EditorTool;
  squirtGun?: boolean;
  squirtAngle?: number;
  grappleGun?: boolean;
  grappleActive?: boolean;
  grappleX?: number;
  grappleY?: number;
}

const VALID_ANIM_STATES = new Set<LocalPlayerSnapshot['animState']>([
  'idle',
  'run',
  'jump',
  'fall',
]);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function parseDoorTarget(raw: unknown): LevelDoorTarget | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { levelId?: unknown; levelTitle?: unknown };
  if (typeof obj.levelId !== 'string' || !obj.levelId.trim()) return null;
  return {
    levelId: obj.levelId.trim().slice(0, 128),
    levelTitle:
      typeof obj.levelTitle === 'string' && obj.levelTitle.trim()
        ? obj.levelTitle.trim().slice(0, 60)
        : 'Level',
  };
}

export class MultiplayerSession {
  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectTimer: number | null = null;
  private wsAttempts = 0;
  private transport: TransportMode = 'connecting';
  private players = new Map<string, RemotePlayer>();
  private sbChannel: RealtimeChannel | null = null;
  private sbSubscribed = false;
  private lastSbBroadcast = 0;
  private lastSbSnapshot: LocalPlayerSnapshot | null = null;
  private lastWsStateSend = 0;
  private lastWsSnapshot: LocalPlayerSnapshot | null = null;

  constructor(
    private roomId: string,
    private profile: PlayerProfile,
    private callbacks: MultiplayerCallbacks
  ) {
    if (!isLocalOnlyLevelId(this.roomId)) {
      this.connectWebSocket();
    }
  }

  private setTransport(mode: TransportMode) {
    if (this.transport === mode) return;
    this.transport = mode;
    this.callbacks.onTransportChange(mode);
  }

  private connectWebSocket() {
    if (this.closed) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const openTimeout = window.setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          ws.close();
        }
      }, 1200);

      ws.onopen = () => {
        window.clearTimeout(openTimeout);
        this.wsAttempts = 0;
        this.stopSupabaseRealtime();
        this.setTransport('websocket');
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomId: this.roomId,
            uid: this.profile.uid,
            username: this.profile.username,
            avatarColor: this.profile.avatarColor,
            mode: 'build',
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'room:init') {
          this.players.clear();
          const list = Array.isArray(msg.players) ? (msg.players as RemotePlayer[]) : [];
          for (const p of list) {
            if (p && p.uid && p.uid !== this.profile.uid) {
              this.players.set(p.uid, { ...p, lastSeen: Date.now() });
            }
          }
          this.callbacks.onPlayersChange(new Map(this.players));
          const patches = Array.isArray(msg.patches)
            ? (msg.patches as Array<{
                x: number;
                y: number;
                code: AnyTileCode | null;
                layer?: TileLayer;
                doorTarget?: unknown;
              }>)
            : [];
          for (const patch of patches) {
            this.callbacks.onTilePatch({
              x: patch.x,
              y: patch.y,
              code: patch.code,
              layer: patch.layer === 'bg' ? 'bg' : patch.layer === 'cover' ? 'cover' : 'fg',
              doorTarget: parseDoorTarget(patch.doorTarget),
              byUid: 'server',
              byName: 'Room',
            });
          }
          return;
        }

        if (msg.type === 'player:joined' || msg.type === 'player:updated') {
          const p = msg.player as RemotePlayer | undefined;
          if (!p || !p.uid || p.uid === this.profile.uid) return;
          const prev = this.players.get(p.uid);
          this.players.set(p.uid, {
            ...p,
            emote: prev?.emote,
            emoteUntil: prev?.emoteUntil,
            lastSeen: Date.now(),
          });
          this.callbacks.onPlayersChange(new Map(this.players));
          return;
        }

        if (msg.type === 'player:left') {
          const uid = typeof msg.uid === 'string' ? msg.uid : '';
          if (uid && this.players.delete(uid)) {
            this.callbacks.onPlayersChange(new Map(this.players));
          }
          return;
        }

        if (msg.type === 'tile:patched') {
          if (typeof msg.x === 'number' && typeof msg.y === 'number') {
            this.callbacks.onTilePatch({
              x: msg.x,
              y: msg.y,
              code: (msg.code as AnyTileCode | null) ?? null,
              layer: msg.layer === 'bg' ? 'bg' : msg.layer === 'cover' ? 'cover' : 'fg',
              doorTarget: parseDoorTarget(msg.doorTarget),
              byUid: typeof msg.byUid === 'string' ? msg.byUid : '',
              byName: typeof msg.byName === 'string' ? msg.byName : 'Collaborator',
            });
          }
          return;
        }

        if (msg.type === 'room:sync_playtest') {
          this.callbacks.onSyncPlaytest(
            typeof msg.byName === 'string' ? msg.byName : 'Teammate'
          );
          return;
        }

        if (msg.type === 'player:emote') {
          const uid = typeof msg.uid === 'string' ? msg.uid : '';
          const emote = typeof msg.emote === 'string' ? msg.emote : '';
          const peer = this.players.get(uid);
          if (peer && emote) {
            this.players.set(uid, {
              ...peer,
              emote,
              emoteUntil: Date.now() + 2600,
            });
            this.callbacks.onPlayersChange(new Map(this.players));
          }
          return;
        }

        if (msg.type === 'player:squirt') {
          const uid = typeof msg.uid === 'string' ? msg.uid : '';
          if (!uid || uid === this.profile.uid) return;
          const gravX = msg.gravX === -1 || msg.gravX === 1 ? msg.gravX : 0;
          const gravY = gravX === 0 ? (msg.gravY === -1 ? -1 : 1) : 0;
          this.callbacks.onPlayerSquirt?.({
            uid,
            x: clampNum(msg.x, -400, 9000, 160),
            y: clampNum(msg.y, -400, 9000, 640),
            angle: clampNum(msg.angle, -Math.PI * 2, Math.PI * 2, 0),
            vx: clampNum(msg.vx, -1600, 1600, 0),
            vy: clampNum(msg.vy, -1600, 1600, 0),
            gravX,
            gravY,
            beam: Boolean(msg.beam),
          });
        }
      };

      ws.onclose = () => {
        window.clearTimeout(openTimeout);
        if (this.closed) return;
        this.wsAttempts += 1;
        // Immediately switch to Supabase Realtime Broadcast on static hosting (e.g. Vercel)
        if (this.wsAttempts >= 1) {
          this.startSupabaseRealtime();
        }
        if (this.wsAttempts <= 2) {
          const delay = 3000 * this.wsAttempts;
          this.reconnectTimer = window.setTimeout(() => {
            this.connectWebSocket();
          }, delay);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.startSupabaseRealtime();
    }
  }

  private startSupabaseRealtime() {
    if (this.closed || this.sbChannel || isLocalOnlyLevelId(this.roomId)) return;
    this.setTransport('supabase');

    const channel = supabase.channel(`graviterra_room_${this.roomId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: this.profile.uid },
      },
    });

    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState<Record<string, unknown>>();
      const activeIds = new Set<string>();

      for (const [key, entries] of Object.entries(state)) {
        if (!key || key === this.profile.uid) continue;
        const first = Array.isArray(entries) ? entries[0] : undefined;
        if (!first) continue;
        activeIds.add(key);
        if (!this.players.has(key)) {
          this.players.set(key, {
            uid: key,
            username: sanitizeUsername(typeof first.username === 'string' ? first.username : 'Player'),
            avatarColor: sanitizeColor(typeof first.avatarColor === 'string' ? first.avatarColor : undefined),
            mode: first.mode === 'play' ? 'play' : 'build',
            x: 160,
            y: 640,
            vx: 0,
            vy: 0,
            gravX: 0,
            gravY: 1,
            facing: 1,
            grounded: true,
            animState: 'idle',
            cursorTileX: null,
            cursorTileY: null,
            selectedTile: 'g',
            lastSeen: Date.now(),
          });
        }
      }

      for (const existingId of Array.from(this.players.keys())) {
        if (!activeIds.has(existingId)) {
          this.players.delete(existingId);
        }
      }
      this.callbacks.onPlayersChange(new Map(this.players));
    });

    channel.on('broadcast', { event: 'player:state' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Record<string, unknown>;
      const uid = typeof p.uid === 'string' ? p.uid : '';
      if (!uid || uid === this.profile.uid) return;

      const prev = this.players.get(uid);
      const gravX = p.gravX === -1 || p.gravX === 1 ? p.gravX : 0;
      const gravY = gravX === 0 ? (p.gravY === -1 ? -1 : 1) : 0;
      const animState = VALID_ANIM_STATES.has(p.animState as LocalPlayerSnapshot['animState'])
        ? (p.animState as LocalPlayerSnapshot['animState'])
        : 'idle';
      const cursorTileX =
        typeof p.cursorTileX === 'number' &&
        Number.isFinite(p.cursorTileX) &&
        p.cursorTileX >= 0 &&
        p.cursorTileX < MAX_LEVEL_WIDTH
          ? Math.floor(p.cursorTileX)
          : null;
      const cursorTileY =
        typeof p.cursorTileY === 'number' &&
        Number.isFinite(p.cursorTileY) &&
        p.cursorTileY >= 0 &&
        p.cursorTileY < MAX_LEVEL_HEIGHT
          ? Math.floor(p.cursorTileY)
          : null;

      this.players.set(uid, {
        uid,
        username: sanitizeUsername(typeof p.username === 'string' ? p.username : prev?.username || 'Player'),
        avatarColor: sanitizeColor(
          typeof p.avatarColor === 'string' ? p.avatarColor : prev?.avatarColor
        ),
        mode: p.mode === 'play' ? 'play' : 'build',
        x: clampNum(p.x, -400, 9000, prev?.x ?? 160),
        y: clampNum(p.y, -400, 9000, prev?.y ?? 640),
        vx: clampNum(p.vx, -1600, 1600, 0),
        vy: clampNum(p.vy, -1600, 1600, 0),
        gravX,
        gravY,
        facing: p.facing === -1 ? -1 : 1,
        grounded: Boolean(p.grounded),
        animState,
        cursorTileX,
        cursorTileY,
        selectedTile: prev?.selectedTile ?? 'g',
        squirtGun: Boolean(p.squirtGun),
        squirtAngle: clampNum(p.squirtAngle, -Math.PI * 2, Math.PI * 2, prev?.squirtAngle ?? 0),
        grappleGun: Boolean(p.grappleGun),
        grappleActive: Boolean(p.grappleActive),
        grappleX: p.grappleActive ? clampNum(p.grappleX, -400, 9000, prev?.grappleX ?? 0) : undefined,
        grappleY: p.grappleActive ? clampNum(p.grappleY, -400, 9000, prev?.grappleY ?? 0) : undefined,
        emote: prev?.emote,
        emoteUntil: prev?.emoteUntil,
        lastSeen: Date.now(),
      });
      this.callbacks.onPlayersChange(new Map(this.players));
    });

    channel.on('broadcast', { event: 'tile:patch' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Record<string, unknown>;
      const byUid = typeof p.byUid === 'string' ? p.byUid : '';
      if (byUid === this.profile.uid) return;
      const x = typeof p.x === 'number' && Number.isInteger(p.x) ? p.x : -1;
      const y = typeof p.y === 'number' && Number.isInteger(p.y) ? p.y : -1;
      if (x < 0 || x >= MAX_LEVEL_WIDTH || y < 0 || y >= MAX_LEVEL_HEIGHT) return;

      const layer: TileLayer =
        p.layer === 'bg' ? 'bg' : p.layer === 'cover' ? 'cover' : 'fg';
      let code: AnyTileCode | null = null;
      if (p.code !== null && p.code !== undefined) {
        if (layer === 'bg' && VALID_BG_TILE_CODES.has(p.code as never)) {
          code = p.code as AnyTileCode;
        } else if (layer === 'cover' && VALID_FG_TILE_CODES.has(p.code as never)) {
          code = p.code as AnyTileCode;
        } else if (layer === 'fg' && VALID_TILE_CODES.has(p.code as never)) {
          code = p.code as AnyTileCode;
        } else {
          return;
        }
      }

      this.callbacks.onTilePatch({
        x,
        y,
        code,
        layer,
        doorTarget: parseDoorTarget(p.doorTarget),
        byUid,
        byName: sanitizeUsername(typeof p.byName === 'string' ? p.byName : 'Collaborator'),
      });
    });

    channel.on('broadcast', { event: 'room:sync_playtest' }, ({ payload }) => {
      const p = payload as Record<string, unknown> | undefined;
      if (p && p.byUid === this.profile.uid) return;
      this.callbacks.onSyncPlaytest(
        sanitizeUsername(typeof p?.byName === 'string' ? p.byName : 'Teammate')
      );
    });

    channel.on('broadcast', { event: 'player:emote' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Record<string, unknown>;
      const uid = typeof p.uid === 'string' ? p.uid : '';
      const emote = typeof p.emote === 'string' ? p.emote.slice(0, 24) : '';
      const peer = this.players.get(uid);
      if (peer && emote) {
        this.players.set(uid, {
          ...peer,
          emote,
          emoteUntil: Date.now() + 2600,
        });
        this.callbacks.onPlayersChange(new Map(this.players));
      }
    });

    channel.on('broadcast', { event: 'player:squirt' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Record<string, unknown>;
      const uid = typeof p.uid === 'string' ? p.uid : '';
      if (!uid || uid === this.profile.uid) return;
      const gravX = p.gravX === -1 || p.gravX === 1 ? p.gravX : 0;
      const gravY = gravX === 0 ? (p.gravY === -1 ? -1 : 1) : 0;
      this.callbacks.onPlayerSquirt?.({
        uid,
        x: clampNum(p.x, -400, 9000, 160),
        y: clampNum(p.y, -400, 9000, 640),
        angle: clampNum(p.angle, -Math.PI * 2, Math.PI * 2, 0),
        vx: clampNum(p.vx, -1600, 1600, 0),
        vy: clampNum(p.vy, -1600, 1600, 0),
        gravX,
        gravY,
        beam: Boolean(p.beam),
      });
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        this.sbSubscribed = true;
        void channel.track({
          uid: this.profile.uid,
          username: this.profile.username,
          avatarColor: this.profile.avatarColor,
          mode: 'build',
        });
      }
    });

    this.sbChannel = channel;
  }

  private stopSupabaseRealtime() {
    this.sbSubscribed = false;
    if (this.sbChannel) {
      const ch = this.sbChannel;
      this.sbChannel = null;
      void supabase.removeChannel(ch);
    }
  }

  private hasSnapshotChanged(prev: LocalPlayerSnapshot | null, next: LocalPlayerSnapshot, posEps: number): boolean {
    if (!prev) return true;
    return (
      prev.mode !== next.mode ||
      prev.gravX !== next.gravX ||
      prev.gravY !== next.gravY ||
      prev.facing !== next.facing ||
      prev.animState !== next.animState ||
      prev.cursorTileX !== next.cursorTileX ||
      prev.cursorTileY !== next.cursorTileY ||
      Boolean(prev.squirtGun) !== Boolean(next.squirtGun) ||
      Boolean(prev.grappleGun) !== Boolean(next.grappleGun) ||
      Boolean(prev.grappleActive) !== Boolean(next.grappleActive) ||
      (Boolean(next.grappleActive) &&
        (Math.abs((prev.grappleX ?? 0) - (next.grappleX ?? 0)) >= 3 ||
          Math.abs((prev.grappleY ?? 0) - (next.grappleY ?? 0)) >= 3)) ||
      Math.abs((prev.squirtAngle ?? 0) - (next.squirtAngle ?? 0)) >= 0.14 ||
      Math.abs(prev.x - next.x) >= posEps ||
      Math.abs(prev.y - next.y) >= posEps ||
      Math.abs(prev.vx - next.vx) >= 12 ||
      Math.abs(prev.vy - next.vy) >= 12
    );
  }

  public sendPlayerState(snapshot: LocalPlayerSnapshot) {
    const now = performance.now();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const changed = this.hasSnapshotChanged(this.lastWsSnapshot, snapshot, 0.5);
      const minInterval = changed ? 16 : 1000; // ~60Hz while moving, 1Hz heartbeat when idle
      if (now - this.lastWsStateSend < minInterval) return;
      this.lastWsStateSend = now;
      this.lastWsSnapshot = { ...snapshot };
      this.ws.send(
        JSON.stringify({
          type: 'player:state',
          ...snapshot,
        })
      );
      return;
    }

    // Supabase Realtime Broadcast: ~25Hz (40ms) while moving with ZERO database writes!
    if (this.transport === 'supabase' && this.sbChannel && this.sbSubscribed) {
      // Skip broadcasts when nobody else is in the room (saves Realtime message quota too)
      if (this.players.size === 0 && this.lastSbSnapshot !== null) {
        if (now - this.lastSbBroadcast < 2500) return;
      }

      const prev = this.lastSbSnapshot;
      const urgentChange =
        !prev ||
        prev.mode !== snapshot.mode ||
        prev.gravX !== snapshot.gravX ||
        prev.gravY !== snapshot.gravY;
      const activeChange = this.hasSnapshotChanged(prev, snapshot, 1);
      const elapsed = now - this.lastSbBroadcast;

      const shouldSend = urgentChange || (activeChange && elapsed >= 40) || elapsed >= 2000;
      if (!shouldSend) return;

      this.lastSbBroadcast = now;
      this.lastSbSnapshot = { ...snapshot };

      void this.sbChannel.send({
        type: 'broadcast',
        event: 'player:state',
        payload: {
          uid: this.profile.uid,
          username: this.profile.username,
          avatarColor: this.profile.avatarColor,
          mode: snapshot.mode,
          x: Math.round(snapshot.x),
          y: Math.round(snapshot.y),
          vx: Math.round(snapshot.vx),
          vy: Math.round(snapshot.vy),
          gravX: snapshot.gravX,
          gravY: snapshot.gravY,
          facing: snapshot.facing,
          grounded: snapshot.grounded,
          animState: snapshot.animState,
          cursorTileX: snapshot.cursorTileX,
          cursorTileY: snapshot.cursorTileY,
          squirtGun: Boolean(snapshot.squirtGun),
          squirtAngle: Number((snapshot.squirtAngle ?? 0).toFixed(2)),
          grappleGun: Boolean(snapshot.grappleGun),
          grappleActive: Boolean(snapshot.grappleActive),
          grappleX: snapshot.grappleActive ? Math.round(snapshot.grappleX ?? 0) : 0,
          grappleY: snapshot.grappleActive ? Math.round(snapshot.grappleY ?? 0) : 0,
        },
      });
    }
  }

  public sendTilePatch(
    x: number,
    y: number,
    code: AnyTileCode | null,
    layer: TileLayer = 'fg',
    doorTarget?: LevelDoorTarget | null
  ) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'tile:patch',
          x,
          y,
          code,
          layer,
          doorTarget: doorTarget ?? null,
        })
      );
      return;
    }

    if (this.transport === 'supabase' && this.sbChannel && this.sbSubscribed) {
      void this.sbChannel.send({
        type: 'broadcast',
        event: 'tile:patch',
        payload: {
          x,
          y,
          code,
          layer,
          doorTarget: doorTarget ?? null,
          byUid: this.profile.uid,
          byName: this.profile.username,
        },
      });
    }
  }

  public sendSyncPlaytest() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'room:sync_playtest' }));
      return;
    }
    if (this.transport === 'supabase' && this.sbChannel && this.sbSubscribed) {
      void this.sbChannel.send({
        type: 'broadcast',
        event: 'room:sync_playtest',
        payload: {
          byUid: this.profile.uid,
          byName: this.profile.username,
        },
      });
    }
  }

  public sendEmote(emote: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'player:emote', emote }));
      return;
    }
    if (this.transport === 'supabase' && this.sbChannel && this.sbSubscribed) {
      void this.sbChannel.send({
        type: 'broadcast',
        event: 'player:emote',
        payload: {
          uid: this.profile.uid,
          emote,
        },
      });
    }
  }

  public sendSquirt(event: Omit<SquirtEvent, 'uid'>) {
    const payload = {
      x: Math.round(event.x),
      y: Math.round(event.y),
      angle: Number(event.angle.toFixed(3)),
      vx: Math.round(event.vx),
      vy: Math.round(event.vy),
      gravX: event.gravX,
      gravY: event.gravY,
      beam: Boolean(event.beam),
    };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'player:squirt', ...payload }));
      return;
    }
    if (this.transport === 'supabase' && this.sbChannel && this.sbSubscribed) {
      void this.sbChannel.send({
        type: 'broadcast',
        event: 'player:squirt',
        payload: {
          uid: this.profile.uid,
          ...payload,
        },
      });
    }
  }

  public dispose() {
    this.closed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopSupabaseRealtime();
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'room:leave' }));
      }
      this.ws.close();
      this.ws = null;
    }
    this.players.clear();
  }
}
