import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AVATAR_COLORS,
  BgTileCode,
  LEVEL_HEIGHT,
  LEVEL_WIDTH,
  LevelRecord,
  LevelTheme,
  MAX_LEVEL_WIDTH,
  MAX_TILES_PER_LEVEL,
  MIN_LEVEL_WIDTH,
  PlayerProfile,
  PlayMode,
  RemotePlayer,
  TileCode,
  VALID_BG_TILE_CODES,
  VALID_TILE_CODES,
  isTerrainTile,
  parseTileKey,
} from '../types/game';
import { db, handleFirestoreError, OperationType } from './firebase';

const VALID_THEMES = new Set<LevelTheme>(['meadow', 'sunset', 'twilight', 'alpine']);

export function sanitizeUsername(raw: string | null | undefined): string {
  const cleaned = (raw || 'Explorer').replace(/[^\w\s-]/g, '').trim();
  if (cleaned.length < 2) return 'Explorer';
  return cleaned.slice(0, 24);
}

export function sanitizeTitle(raw: string): string {
  const cleaned = raw.trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : 'Untitled Course';
}

export function sanitizeTheme(raw: string): LevelTheme {
  return VALID_THEMES.has(raw as LevelTheme) ? (raw as LevelTheme) : 'meadow';
}

export function sanitizeColor(raw: string | undefined): string {
  if (raw && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return AVATAR_COLORS[0];
}

export function sanitizeTimeLimitSec(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.max(5, Math.min(3600, Math.round(num)));
}

export function sanitizeLevelWidth(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return LEVEL_WIDTH;
  return Math.max(MIN_LEVEL_WIDTH, Math.min(MAX_LEVEL_WIDTH, Math.round(num)));
}

export function sanitizeTilesMap(
  tiles: Record<string, TileCode>,
  maxWidth = MAX_LEVEL_WIDTH
): Record<string, TileCode> {
  const clean: Record<string, TileCode> = {};
  let count = 0;
  for (const [key, val] of Object.entries(tiles)) {
    if (count >= MAX_TILES_PER_LEVEL) break;
    if (!parseTileKey(key, maxWidth, LEVEL_HEIGHT)) continue;
    if (!VALID_TILE_CODES.has(val)) continue;
    clean[key] = val;
    count++;
  }
  return clean;
}

export function sanitizeBgTilesMap(
  bgTiles: Record<string, BgTileCode> | undefined,
  maxWidth = MAX_LEVEL_WIDTH,
  fgTiles?: Record<string, TileCode>
): Record<string, BgTileCode> {
  const clean: Record<string, BgTileCode> = {};
  if (!bgTiles || typeof bgTiles !== 'object') return clean;
  let count = 0;
  for (const [key, val] of Object.entries(bgTiles)) {
    if (count >= MAX_TILES_PER_LEVEL) break;
    if (!parseTileKey(key, maxWidth, LEVEL_HEIGHT)) continue;
    if (!VALID_BG_TILE_CODES.has(val)) continue;
    if (fgTiles && isTerrainTile(fgTiles[key])) continue;
    clean[key] = val;
    count++;
  }
  return clean;
}

export function generateLevelId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `lvl_${Date.now().toString(36)}_${suffix}`;
}

export async function ensureUserAccount(user: User): Promise<PlayerProfile> {
  const uid = user.uid;
  const publicPath = `publicProfiles/${uid}`;
  const privatePath = `users/${uid}`;

  try {
    const existingPublic = await getDoc(doc(db, 'publicProfiles', uid));
    if (existingPublic.exists()) {
      const data = existingPublic.data();
      return {
        uid,
        username: sanitizeUsername(typeof data.username === 'string' ? data.username : user.displayName),
        avatarColor: sanitizeColor(typeof data.avatarColor === 'string' ? data.avatarColor : undefined),
        levelsCreated: typeof data.levelsCreated === 'number' ? data.levelsCreated : 0,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, publicPath);
  }

  const defaultColor = AVATAR_COLORS[Math.abs(uid.charCodeAt(0) + uid.length) % AVATAR_COLORS.length];
  const username = sanitizeUsername(user.displayName || user.email?.split('@')[0]);
  const email = (user.email || 'player@graviterra.app').slice(0, 254);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid), {
      uid,
      email,
      username,
      avatarColor: defaultColor,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'publicProfiles', uid), {
      uid,
      username,
      avatarColor: defaultColor,
      levelsCreated: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, privatePath);
  }

  return {
    uid,
    username,
    avatarColor: defaultColor,
    levelsCreated: 0,
  };
}

export async function updatePlayerProfile(
  uid: string,
  username: string,
  avatarColor: string
): Promise<{ username: string; avatarColor: string }> {
  const cleanName = sanitizeUsername(username);
  const cleanColor = sanitizeColor(avatarColor);
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      username: cleanName,
      avatarColor: cleanColor,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'publicProfiles', uid), {
      username: cleanName,
      avatarColor: cleanColor,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { username: cleanName, avatarColor: cleanColor };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `publicProfiles/${uid}`);
  }
}

function docToLevel(id: string, data: Record<string, unknown>): LevelRecord {
  const rawTiles =
    data.tiles && typeof data.tiles === 'object' ? (data.tiles as Record<string, TileCode>) : {};
  const rawBgTiles =
    data.bgTiles && typeof data.bgTiles === 'object'
      ? (data.bgTiles as Record<string, BgTileCode>)
      : {};
  const width = sanitizeLevelWidth(data.width);
  const cleanTiles = sanitizeTilesMap(rawTiles, width);
  const cleanBgTiles = sanitizeBgTilesMap(rawBgTiles, width, cleanTiles);
  return {
    id,
    title: typeof data.title === 'string' ? data.title : 'Untitled Course',
    theme: sanitizeTheme(typeof data.theme === 'string' ? data.theme : 'meadow'),
    width,
    height: typeof data.height === 'number' ? data.height : LEVEL_HEIGHT,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : '',
    ownerName: typeof data.ownerName === 'string' ? data.ownerName : 'Creator',
    isPublic: Boolean(data.isPublic),
    allowCollab: Boolean(data.allowCollab),
    requireAllCoins: Boolean(data.requireAllCoins),
    timeLimitSec: sanitizeTimeLimitSec(data.timeLimitSec),
    tiles: cleanTiles,
    bgTiles: cleanBgTiles,
    playCount: typeof data.playCount === 'number' ? data.playCount : 0,
    bestTimeMs:
      typeof data.bestTimeMs === 'number' && Number.isFinite(data.bestTimeMs)
        ? data.bestTimeMs
        : null,
    bestTimePlayerId: typeof data.bestTimePlayerId === 'string' ? data.bestTimePlayerId : null,
    bestTimePlayerName:
      typeof data.bestTimePlayerName === 'string' ? data.bestTimePlayerName : null,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export async function fetchPublicLevels(): Promise<LevelRecord[]> {
  const path = 'levels';
  try {
    const q = query(
      collection(db, path),
      where('isPublic', '==', true),
      orderBy('updatedAt', 'desc'),
      limit(36)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToLevel(d.id, d.data()));
  } catch (error) {
    // Fallback without orderBy in case composite index is still warming up
    try {
      const q = query(collection(db, path), where('isPublic', '==', true), limit(36));
      const snap = await getDocs(q);
      return snap.docs.map((d) => docToLevel(d.id, d.data()));
    } catch (innerError) {
      handleFirestoreError(innerError, OperationType.LIST, path);
    }
  }
}

export async function fetchMyLevels(uid: string): Promise<LevelRecord[]> {
  const path = 'levels';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(36));
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToLevel(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getLevelById(levelId: string): Promise<LevelRecord | null> {
  const path = `levels/${levelId}`;
  try {
    const snap = await getDoc(doc(db, 'levels', levelId));
    if (!snap.exists()) return null;
    return docToLevel(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createNewLevel(params: {
  owner: PlayerProfile;
  title: string;
  theme: LevelTheme;
  width?: number;
  isPublic: boolean;
  allowCollab: boolean;
  requireAllCoins?: boolean;
  timeLimitSec?: number | null;
  tiles: Record<string, TileCode>;
  bgTiles?: Record<string, BgTileCode>;
}): Promise<LevelRecord> {
  const id = generateLevelId();
  const cleanTitle = sanitizeTitle(params.title);
  const cleanTheme = sanitizeTheme(params.theme);
  const cleanWidth = sanitizeLevelWidth(params.width);
  const cleanTiles = sanitizeTilesMap(params.tiles, cleanWidth);
  const cleanBgTiles = sanitizeBgTilesMap(params.bgTiles, cleanWidth, cleanTiles);
  const requireAllCoins = Boolean(params.requireAllCoins);
  const timeLimitSec = sanitizeTimeLimitSec(params.timeLimitSec);

  const levelPayload = {
    id,
    title: cleanTitle,
    theme: cleanTheme,
    width: cleanWidth,
    height: LEVEL_HEIGHT,
    ownerId: params.owner.uid,
    ownerName: sanitizeUsername(params.owner.username),
    isPublic: params.isPublic,
    allowCollab: params.allowCollab,
    requireAllCoins,
    timeLimitSec,
    tiles: cleanTiles,
    bgTiles: cleanBgTiles,
    playCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'levels', id), levelPayload);
    try {
      await updateDoc(doc(db, 'publicProfiles', params.owner.uid), {
        levelsCreated: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal counter update
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `levels/${id}`);
  }

  return {
    id,
    title: cleanTitle,
    theme: cleanTheme,
    width: cleanWidth,
    height: LEVEL_HEIGHT,
    ownerId: params.owner.uid,
    ownerName: sanitizeUsername(params.owner.username),
    isPublic: params.isPublic,
    allowCollab: params.allowCollab,
    requireAllCoins,
    timeLimitSec,
    tiles: cleanTiles,
    bgTiles: cleanBgTiles,
    playCount: 0,
    bestTimeMs: null,
    bestTimePlayerId: null,
    bestTimePlayerName: null,
  };
}

export async function saveLevelTiles(
  levelId: string,
  tiles: Record<string, TileCode>,
  bgTiles: Record<string, BgTileCode> = {},
  maxWidth = MAX_LEVEL_WIDTH
): Promise<void> {
  const path = `levels/${levelId}`;
  const cleanWidth = sanitizeLevelWidth(maxWidth);
  const cleanTiles = sanitizeTilesMap(tiles, cleanWidth);
  const cleanBgTiles = sanitizeBgTilesMap(bgTiles, cleanWidth, cleanTiles);
  try {
    await updateDoc(doc(db, 'levels', levelId), {
      tiles: cleanTiles,
      bgTiles: cleanBgTiles,
      bestTimeMs: null,
      bestTimePlayerId: null,
      bestTimePlayerName: null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLevelSettings(
  levelId: string,
  updates: {
    title: string;
    theme: LevelTheme;
    width: number;
    isPublic: boolean;
    allowCollab: boolean;
    requireAllCoins: boolean;
    timeLimitSec: number | null;
    tiles?: Record<string, TileCode>;
    bgTiles?: Record<string, BgTileCode>;
  }
): Promise<void> {
  const path = `levels/${levelId}`;
  const cleanWidth = sanitizeLevelWidth(updates.width);
  const payload: Record<string, unknown> = {
    title: sanitizeTitle(updates.title),
    theme: sanitizeTheme(updates.theme),
    width: cleanWidth,
    isPublic: updates.isPublic,
    allowCollab: updates.allowCollab,
    requireAllCoins: Boolean(updates.requireAllCoins),
    timeLimitSec: sanitizeTimeLimitSec(updates.timeLimitSec),
    bestTimeMs: null,
    bestTimePlayerId: null,
    bestTimePlayerName: null,
    updatedAt: serverTimestamp(),
  };
  let cleanedFg: Record<string, TileCode> | undefined;
  if (updates.tiles) {
    cleanedFg = sanitizeTilesMap(updates.tiles, cleanWidth);
    payload.tiles = cleanedFg;
  }
  if (updates.bgTiles) {
    payload.bgTiles = sanitizeBgTilesMap(updates.bgTiles, cleanWidth, cleanedFg);
  }
  try {
    await updateDoc(doc(db, 'levels', levelId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLevelWidth(
  levelId: string,
  width: number,
  tiles: Record<string, TileCode>,
  bgTiles: Record<string, BgTileCode> = {}
): Promise<{ tiles: Record<string, TileCode>; bgTiles: Record<string, BgTileCode> }> {
  const path = `levels/${levelId}`;
  const cleanWidth = sanitizeLevelWidth(width);
  const cleanTiles = sanitizeTilesMap(tiles, cleanWidth);
  const cleanBgTiles = sanitizeBgTilesMap(bgTiles, cleanWidth, cleanTiles);
  try {
    await updateDoc(doc(db, 'levels', levelId), {
      width: cleanWidth,
      tiles: cleanTiles,
      bgTiles: cleanBgTiles,
      bestTimeMs: null,
      bestTimePlayerId: null,
      bestTimePlayerName: null,
      updatedAt: serverTimestamp(),
    });
    return { tiles: cleanTiles, bgTiles: cleanBgTiles };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setLevelAllowCollab(
  levelId: string,
  allowCollab: boolean
): Promise<void> {
  const path = `levels/${levelId}`;
  try {
    await updateDoc(doc(db, 'levels', levelId), {
      allowCollab: Boolean(allowCollab),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function submitFastestClear(
  levelId: string,
  clearTimeMs: number,
  profile: PlayerProfile
): Promise<{ isNewRecord: boolean; bestTimeMs: number; bestTimePlayerName: string } | null> {
  const clampedMs = Math.max(100, Math.min(36000000, Math.round(clearTimeMs)));
  const cleanName = sanitizeUsername(profile.username);
  const levelRef = doc(db, 'levels', levelId);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(levelRef);
      if (!snap.exists()) return null;
      const data = snap.data();
      const existingBest =
        typeof data.bestTimeMs === 'number' && Number.isFinite(data.bestTimeMs)
          ? data.bestTimeMs
          : null;

      if (existingBest === null || clampedMs < existingBest) {
        tx.update(levelRef, {
          bestTimeMs: clampedMs,
          bestTimePlayerId: profile.uid,
          bestTimePlayerName: cleanName,
          updatedAt: serverTimestamp(),
        });
        return {
          isNewRecord: true,
          bestTimeMs: clampedMs,
          bestTimePlayerName: cleanName,
        };
      }

      return {
        isNewRecord: false,
        bestTimeMs: existingBest,
        bestTimePlayerName:
          typeof data.bestTimePlayerName === 'string' ? data.bestTimePlayerName : 'Explorer',
      };
    });
  } catch {
    return null;
  }
}

export async function incrementLevelPlays(levelId: string): Promise<void> {
  const path = `levels/${levelId}`;
  try {
    await updateDoc(doc(db, 'levels', levelId), {
      playCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Play count increment is best-effort
  }
}

export async function deleteLevelById(levelId: string): Promise<void> {
  const path = `levels/${levelId}`;
  try {
    await deleteDoc(doc(db, 'levels', levelId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeToLevelDocument(
  levelId: string,
  onLevel: (level: LevelRecord) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `levels/${levelId}`;
  return onSnapshot(
    doc(db, 'levels', levelId),
    (snap) => {
      if (snap.exists()) {
        onLevel(docToLevel(snap.id, snap.data()));
      }
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

/**
 * Fallback real-time presence used ONLY when WebSocket server is unavailable (e.g. static Vercel deploy).
 */
export interface FallbackPresenceState {
  mode: PlayMode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravX: number;
  gravY: number;
  facing: number;
  animState: 'idle' | 'run' | 'jump' | 'fall';
  cursorTileX: number | null;
  cursorTileY: number | null;
}

const VALID_ANIM_STATES = new Set<FallbackPresenceState['animState']>([
  'idle',
  'run',
  'jump',
  'fall',
]);

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, val));
}

export async function upsertFallbackPresence(
  levelId: string,
  profile: PlayerProfile,
  state: FallbackPresenceState
): Promise<void> {
  const gravX = state.gravX === -1 || state.gravX === 1 ? state.gravX : 0;
  const gravY = gravX === 0 ? (state.gravY === -1 ? -1 : 1) : 0;
  const cursorTileX =
    typeof state.cursorTileX === 'number' &&
    Number.isFinite(state.cursorTileX) &&
    state.cursorTileX >= 0 &&
    state.cursorTileX < MAX_LEVEL_WIDTH
      ? Math.floor(state.cursorTileX)
      : null;
  const cursorTileY =
    typeof state.cursorTileY === 'number' &&
    Number.isFinite(state.cursorTileY) &&
    state.cursorTileY >= 0 &&
    state.cursorTileY < LEVEL_HEIGHT
      ? Math.floor(state.cursorTileY)
      : null;

  try {
    await setDoc(doc(db, 'levels', levelId, 'presence', profile.uid), {
      uid: profile.uid,
      username: sanitizeUsername(profile.username),
      avatarColor: sanitizeColor(profile.avatarColor),
      mode: state.mode === 'play' ? 'play' : 'build',
      x: Math.round(clampNum(state.x, -400, 9000)),
      y: Math.round(clampNum(state.y, -400, 2400)),
      vx: Math.round(clampNum(state.vx, -1600, 1600)),
      vy: Math.round(clampNum(state.vy, -1600, 1600)),
      gravX,
      gravY,
      facing: state.facing === -1 ? -1 : 1,
      animState: VALID_ANIM_STATES.has(state.animState) ? state.animState : 'idle',
      cursorTileX,
      cursorTileY,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal fallback presence write
  }
}

export async function removeFallbackPresence(levelId: string, uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'levels', levelId, 'presence', uid));
  } catch {
    // Ignore cleanup failures on unload
  }
}

export function subscribeToFallbackPresence(
  levelId: string,
  selfUid: string,
  onPlayers: (players: RemotePlayer[]) => void
): () => void {
  const colPath = `levels/${levelId}/presence`;
  const q = query(collection(db, 'levels', levelId, 'presence'), limit(24));
  const peerSigCache = new Map<string, { sig: string; receivedAt: number }>();

  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const peers: RemotePlayer[] = [];
      const activeIds = new Set<string>();

      for (const d of snap.docs) {
        if (d.id === selfUid) continue;
        const data = d.data();
        const tsMs =
          data.updatedAt && typeof data.updatedAt.toMillis === 'function'
            ? data.updatedAt.toMillis()
            : now;
        if (now - tsMs > 25000) continue;

        activeIds.add(d.id);
        const x = typeof data.x === 'number' ? data.x : 160;
        const y = typeof data.y === 'number' ? data.y : 640;
        const vx = typeof data.vx === 'number' ? data.vx : 0;
        const vy = typeof data.vy === 'number' ? data.vy : 0;
        const gravX = data.gravX === -1 || data.gravX === 1 ? data.gravX : 0;
        const gravY = gravX === 0 ? (data.gravY === -1 ? -1 : 1) : 0;
        const facing = data.facing === -1 ? -1 : 1;
        const animState = VALID_ANIM_STATES.has(data.animState)
          ? (data.animState as RemotePlayer['animState'])
          : 'idle';
        const cursorTileX =
          typeof data.cursorTileX === 'number' &&
          data.cursorTileX >= 0 &&
          data.cursorTileX < MAX_LEVEL_WIDTH
            ? Math.floor(data.cursorTileX)
            : null;
        const cursorTileY =
          typeof data.cursorTileY === 'number' && data.cursorTileY >= 0 && data.cursorTileY < LEVEL_HEIGHT
            ? Math.floor(data.cursorTileY)
            : null;

        const sig = `${x}|${y}|${vx}|${vy}|${gravX}|${gravY}|${facing}|${animState}|${cursorTileX}|${cursorTileY}|${tsMs}`;
        const prev = peerSigCache.get(d.id);
        let receivedAt = now;
        if (prev && prev.sig === sig) {
          receivedAt = prev.receivedAt;
        } else {
          peerSigCache.set(d.id, { sig, receivedAt: now });
        }

        peers.push({
          uid: d.id,
          username: typeof data.username === 'string' ? data.username : 'Player',
          avatarColor: sanitizeColor(typeof data.avatarColor === 'string' ? data.avatarColor : undefined),
          mode: data.mode === 'play' ? 'play' : 'build',
          x,
          y,
          vx,
          vy,
          gravX,
          gravY,
          facing,
          grounded: animState === 'idle' || animState === 'run',
          animState,
          cursorTileX,
          cursorTileY,
          selectedTile: 'g',
          lastSeen: receivedAt,
        });
      }

      for (const cachedId of peerSigCache.keys()) {
        if (!activeIds.has(cachedId)) peerSigCache.delete(cachedId);
      }

      onPlayers(peers);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  );
}
