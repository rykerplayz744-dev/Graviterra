import { signInWithPopup } from 'firebase/auth';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  BgTileCode,
  LEVEL_HEIGHT,
  LevelRecord,
  TileCode,
  VERTICAL_LEVEL_WIDTH,
} from '../types/game';
import { auth, db, isQuotaExceededError, googleProvider } from './firebase';
import {
  sanitizeBgTilesMap,
  sanitizeLevelHeight,
  sanitizeLevelWidth,
  sanitizeTheme,
  sanitizeTilesMap,
  sanitizeTimeLimitSec,
} from './levelService';

function firestoreDocToLevel(id: string, data: Record<string, unknown>): LevelRecord {
  const rawTiles =
    data.tiles && typeof data.tiles === 'object' ? (data.tiles as Record<string, TileCode>) : {};
  const rawBgTiles =
    data.bgTiles && typeof data.bgTiles === 'object'
      ? (data.bgTiles as Record<string, BgTileCode>)
      : {};
  const isVertical =
    Boolean(data.isVertical) || (typeof data.height === 'number' && data.height > LEVEL_HEIGHT);
  const width = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(data.width);
  const height = sanitizeLevelHeight(data.height, isVertical);
  const cleanTiles = sanitizeTilesMap(rawTiles, width, height);
  const cleanBgTiles = sanitizeBgTilesMap(rawBgTiles, width, cleanTiles, height);

  return {
    id,
    title: typeof data.title === 'string' ? data.title : 'Untitled Course',
    theme: sanitizeTheme(typeof data.theme === 'string' ? data.theme : 'meadow'),
    width,
    height,
    isVertical,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : '',
    ownerName: typeof data.ownerName === 'string' ? data.ownerName : 'Creator',
    isPublic: Boolean(data.isPublic),
    allowCollab: Boolean(data.allowCollab),
    requireAllCoins: Boolean(data.requireAllCoins),
    allowDoubleJump: Boolean(data.allowDoubleJump),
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
  };
}

/**
 * Reads any levels saved in browser localStorage cache or offline drafts
 * (works even while Firebase Firestore quota is temporarily locked).
 */
export function collectBrowserCachedLevels(): LevelRecord[] {
  const byId = new Map<string, LevelRecord>();
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (
        key === 'graviterra_public_levels_v1' ||
        key.startsWith('graviterra_my_levels_v1_') ||
        key.startsWith('graviterra_local_levels_v1_')
      ) {
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) continue;
        for (const item of parsed) {
          if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
          if (item.id.startsWith('local_starter_')) continue;
          byId.set(item.id, firestoreDocToLevel(item.id, item as Record<string, unknown>));
        }
      }
    }

    // Overlay any newer unsaved tile drafts
    for (const [id, lvl] of byId.entries()) {
      const draftRaw = window.localStorage.getItem(`graviterra_draft_v1_${id}`);
      if (!draftRaw) continue;
      try {
        const draft = JSON.parse(draftRaw) as {
          tiles?: Record<string, TileCode>;
          bgTiles?: Record<string, BgTileCode>;
          width?: number;
          height?: number;
          isVertical?: boolean;
        };
        const isVertical = Boolean(draft.isVertical ?? lvl.isVertical);
        const width = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(draft.width ?? lvl.width);
        const height = sanitizeLevelHeight(draft.height ?? lvl.height, isVertical);
        const tiles = sanitizeTilesMap(draft.tiles ?? lvl.tiles, width, height);
        const bgTiles = sanitizeBgTilesMap(draft.bgTiles ?? lvl.bgTiles, width, tiles, height);
        byId.set(id, { ...lvl, width, height, isVertical, tiles, bgTiles });
      } catch {
        // Ignore malformed draft
      }
    }
  } catch {
    // Ignore localStorage access errors
  }

  return Array.from(byId.values());
}

/**
 * Signs into the legacy Firebase Google account and pulls all levels owned by the user
 * (plus optionally all public server levels) directly from Firestore.
 */
export async function fetchLevelsFromFirebase(includePublic: boolean): Promise<{
  levels: LevelRecord[];
  firebaseEmail: string | null;
  quotaExceeded: boolean;
}> {
  let firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    const cred = await signInWithPopup(auth, googleProvider);
    firebaseUser = cred.user;
  }

  const byId = new Map<string, LevelRecord>();
  try {
    const myQuery = query(
      collection(db, 'levels'),
      where('ownerId', '==', firebaseUser.uid),
      limit(100)
    );
    const mySnap = await getDocs(myQuery);
    for (const docSnap of mySnap.docs) {
      byId.set(docSnap.id, firestoreDocToLevel(docSnap.id, docSnap.data()));
    }

    if (includePublic) {
      const pubQuery = query(
        collection(db, 'levels'),
        where('isPublic', '==', true),
        limit(100)
      );
      const pubSnap = await getDocs(pubQuery);
      for (const docSnap of pubSnap.docs) {
        if (!byId.has(docSnap.id)) {
          byId.set(docSnap.id, firestoreDocToLevel(docSnap.id, docSnap.data()));
        }
      }
    }

    return {
      levels: Array.from(byId.values()),
      firebaseEmail: firebaseUser.email,
      quotaExceeded: false,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      return {
        levels: [],
        firebaseEmail: firebaseUser.email,
        quotaExceeded: true,
      };
    }
    throw err;
  }
}
