import {
  AnyTileCode,
  EditorTool,
  PlayerProfile,
  PlayMode,
  RemotePlayer,
  TilePatch,
} from '../types/game';
import {
  removeFallbackPresence,
  subscribeToFallbackPresence,
  upsertFallbackPresence,
} from './levelService';

export type TransportMode = 'connecting' | 'websocket' | 'firestore';

export interface MultiplayerCallbacks {
  onPlayersChange: (players: Map<string, RemotePlayer>) => void;
  onTilePatch: (patch: TilePatch) => void;
  onSyncPlaytest: (byName: string) => void;
  onTransportChange: (mode: TransportMode) => void;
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
}

export class MultiplayerSession {
  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectTimer: number | null = null;
  private wsAttempts = 0;
  private transport: TransportMode = 'connecting';
  private players = new Map<string, RemotePlayer>();
  private fallbackUnsub: (() => void) | null = null;
  private lastFallbackWrite = 0;
  private fallbackWriteInFlight = false;
  private lastFallbackSnapshot: LocalPlayerSnapshot | null = null;
  private lastWsStateSend = 0;
  private lastWsSnapshot: LocalPlayerSnapshot | null = null;

  constructor(
    private roomId: string,
    private profile: PlayerProfile,
    private callbacks: MultiplayerCallbacks
  ) {
    this.connectWebSocket();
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
        this.stopFallbackPresence();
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
            ? (msg.patches as Array<{ x: number; y: number; code: AnyTileCode | null; layer?: 'fg' | 'bg' }>)
            : [];
          for (const patch of patches) {
            this.callbacks.onTilePatch({
              x: patch.x,
              y: patch.y,
              code: patch.code,
              layer: patch.layer === 'bg' ? 'bg' : 'fg',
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
              layer: msg.layer === 'bg' ? 'bg' : 'fg',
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
        }
      };

      ws.onclose = () => {
        window.clearTimeout(openTimeout);
        if (this.closed) return;
        this.wsAttempts += 1;
        // Immediately enable Cloud Sync on first failed WS handshake (e.g. Vercel static hosting)
        if (this.wsAttempts >= 1) {
          this.startFallbackPresence();
        }
        if (this.wsAttempts <= 4) {
          const delay = Math.min(12000, 2500 * this.wsAttempts);
          this.reconnectTimer = window.setTimeout(() => {
            this.connectWebSocket();
          }, delay);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.startFallbackPresence();
    }
  }

  private startFallbackPresence() {
    if (this.closed || this.fallbackUnsub) return;
    this.setTransport('firestore');
    this.fallbackUnsub = subscribeToFallbackPresence(
      this.roomId,
      this.profile.uid,
      (peers) => {
        this.players.clear();
        for (const p of peers) {
          this.players.set(p.uid, p);
        }
        this.callbacks.onPlayersChange(new Map(this.players));
      }
    );
  }

  private stopFallbackPresence() {
    if (this.fallbackUnsub) {
      this.fallbackUnsub();
      this.fallbackUnsub = null;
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

    // Firestore serverless Cloud Sync: ~5.5Hz (180ms) while active with in-flight guard, 10s idle keepalive
    if (this.transport === 'firestore') {
      if (this.fallbackWriteInFlight) return;

      const prev = this.lastFallbackSnapshot;
      const urgentChange =
        !prev ||
        prev.mode !== snapshot.mode ||
        prev.gravX !== snapshot.gravX ||
        prev.gravY !== snapshot.gravY;
      const activeChange = this.hasSnapshotChanged(prev, snapshot, 2);
      const elapsed = now - this.lastFallbackWrite;

      const shouldSend =
        urgentChange ||
        (activeChange && elapsed >= 180) ||
        elapsed >= 10000;

      if (!shouldSend) return;

      this.lastFallbackWrite = now;
      this.lastFallbackSnapshot = { ...snapshot };
      this.fallbackWriteInFlight = true;

      void upsertFallbackPresence(this.roomId, this.profile, {
        mode: snapshot.mode,
        x: snapshot.x,
        y: snapshot.y,
        vx: snapshot.vx,
        vy: snapshot.vy,
        gravX: snapshot.gravX,
        gravY: snapshot.gravY,
        facing: snapshot.facing,
        animState: snapshot.animState,
        cursorTileX: snapshot.cursorTileX,
        cursorTileY: snapshot.cursorTileY,
      }).finally(() => {
        this.fallbackWriteInFlight = false;
      });
    }
  }

  public sendTilePatch(x: number, y: number, code: AnyTileCode | null, layer: 'fg' | 'bg' = 'fg') {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'tile:patch',
          x,
          y,
          code,
          layer,
        })
      );
    }
  }

  public sendSyncPlaytest() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'room:sync_playtest' }));
    }
  }

  public sendEmote(emote: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'player:emote', emote }));
    }
  }

  public dispose() {
    this.closed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopFallbackPresence();
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'room:leave' }));
      }
      this.ws.close();
      this.ws = null;
    }
    if (this.transport === 'firestore') {
      void removeFallbackPresence(this.roomId, this.profile.uid);
    }
    this.players.clear();
  }
}
