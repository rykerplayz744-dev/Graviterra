export const TILE_SIZE = 32;
export const LEVEL_WIDTH = 64;
export const MIN_LEVEL_WIDTH = 24;
export const MAX_LEVEL_WIDTH = 256;
export const LEVEL_HEIGHT = 32;
export const VERTICAL_LEVEL_WIDTH = 32;
export const MIN_LEVEL_HEIGHT = 24;
export const MAX_LEVEL_HEIGHT = 256;
export const DEFAULT_VERTICAL_HEIGHT = 64;
export const MAX_TILES_PER_LEVEL = 4500;

export type TileCode =
  | 'g'  // Auto-tiling Grass Turf
  | 's'  // Auto-tiling Carved Stone
  | 'p'  // Auto-tiling Timber Semisolid Bridge
  | 'i'  // Auto-tiling Glacial Ice (slippery)
  | 'sp' // Bouncy Spring Pad
  | 'k'  // Auto-orienting Iron Spikes
  | 'gu' // Gravity Field Up (gy = -1)
  | 'gd' // Gravity Field Down (gy = +1)
  | 'gl' // Gravity Field Left (gx = -1)
  | 'gr' // Gravity Field Right (gx = +1)
  | 'c'  // Star Coin
  | 'ch' // Checkpoint Flag
  | 'st' // Player Spawn
  | 'go' // Goal Portal
  | 'ld'; // Secret Admin Level Door

export type BgTileCode =
  | 'bg_s' // Recessed Carved Stone Wall
  | 'bg_w' // Recessed Timber Planks Wall
  | 'bg_b' // Recessed Castle Brick Wall
  | 'bg_i' // Recessed Frost Crystal Wall
  | 'bg_d' // Recessed Cavern Soil Wall
  | 'bg_l'; // Recessed Arched Lattice Window

export type FgTileCode =
  | 'fg_g' // Secret Grass Turf (hides secret areas)
  | 'fg_s' // Secret Carved Stone (hides secret areas)
  | 'fg_i'; // Secret Glacial Ice (hides secret areas)

export type AnyTileCode = TileCode | BgTileCode | FgTileCode;

export type TileLayer = 'fg' | 'bg' | 'cover';

export type EditorTool = AnyTileCode | 'erase' | 'select';

export type LevelTheme = 'meadow' | 'sunset' | 'twilight' | 'alpine';

export type ShaderMode = 'subtle' | 'crisp' | 'off';

export type PlayMode = 'build' | 'play';

export interface TileMeta {
  code: TileCode;
  name: string;
  shortLabel: string;
  category: 'terrain' | 'gravity' | 'interactive';
  solid: boolean;
  semisolid?: boolean;
  connects: boolean;
  connectGroup?: string;
  accentColor: string;
  description: string;
  secret?: boolean;
}

export interface BgTileMeta {
  code: BgTileCode;
  name: string;
  shortLabel: string;
  category: 'background';
  accentColor: string;
  description: string;
}

export interface FgTileMeta {
  code: FgTileCode;
  baseCode: 'g' | 's' | 'i';
  name: string;
  shortLabel: string;
  category: 'foreground';
  accentColor: string;
  description: string;
}

export const TILE_CATALOG: TileMeta[] = [
  {
    code: 'g',
    name: 'Grass Turf',
    shortLabel: 'Grass',
    category: 'terrain',
    solid: true,
    connects: true,
    connectGroup: 'grass',
    accentColor: '#34d399',
    description: 'Seamless auto-tiling meadow turf and soil',
  },
  {
    code: 's',
    name: 'Carved Stone',
    shortLabel: 'Stone',
    category: 'terrain',
    solid: true,
    connects: true,
    connectGroup: 'stone',
    accentColor: '#94a3b8',
    description: 'Auto-connecting dungeon & temple masonry',
  },
  {
    code: 'p',
    name: 'Timber Bridge',
    shortLabel: 'Bridge',
    category: 'terrain',
    solid: false,
    semisolid: true,
    connects: true,
    connectGroup: 'bridge',
    accentColor: '#d97706',
    description: 'Jump-through wooden planks with auto ends',
  },
  {
    code: 'i',
    name: 'Glacial Ice',
    shortLabel: 'Ice',
    category: 'terrain',
    solid: true,
    connects: true,
    connectGroup: 'ice',
    accentColor: '#38bdf8',
    description: 'Seamless low-friction crystal ice blocks',
  },
  {
    code: 'gu',
    name: 'Gravity Up',
    shortLabel: 'Grav Up',
    category: 'gravity',
    solid: false,
    connects: true,
    connectGroup: 'gu',
    accentColor: '#22d3ee',
    description: 'Flips character gravity toward the ceiling',
  },
  {
    code: 'gd',
    name: 'Gravity Down',
    shortLabel: 'Grav Down',
    category: 'gravity',
    solid: false,
    connects: true,
    connectGroup: 'gd',
    accentColor: '#fbbf24',
    description: 'Restores standard downward gravity',
  },
  {
    code: 'gl',
    name: 'Gravity Left',
    shortLabel: 'Grav Left',
    category: 'gravity',
    solid: false,
    connects: true,
    connectGroup: 'gl',
    accentColor: '#34d399',
    description: 'Pulls gravity left for wall-running',
  },
  {
    code: 'gr',
    name: 'Gravity Right',
    shortLabel: 'Grav Right',
    category: 'gravity',
    solid: false,
    connects: true,
    connectGroup: 'gr',
    accentColor: '#fb7185',
    description: 'Pulls gravity right for wall-running',
  },
  {
    code: 'sp',
    name: 'Bounce Pad',
    shortLabel: 'Spring',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#f472b6',
    description: 'Launches players high against current gravity',
  },
  {
    code: 'k',
    name: 'Iron Spikes',
    shortLabel: 'Spikes',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#ef4444',
    description: 'Auto-orients to adjacent walls or floors',
  },
  {
    code: 'c',
    name: 'Star Coin',
    shortLabel: 'Coin',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#facc15',
    description: 'Collectible star coin for score & speedruns',
  },
  {
    code: 'ch',
    name: 'Checkpoint',
    shortLabel: 'Flag',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#60a5fa',
    description: 'Saves respawn position and gravity direction',
  },
  {
    code: 'st',
    name: 'Spawn Pad',
    shortLabel: 'Spawn',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#4ade80',
    description: 'Starting point for all players in the level',
  },
  {
    code: 'go',
    name: 'Goal Gate',
    shortLabel: 'Goal',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#f59e0b',
    description: 'Touch this portal to clear the level',
  },
  {
    code: 'ld',
    name: 'Level Door',
    shortLabel: 'Level Door',
    category: 'interactive',
    solid: false,
    connects: false,
    accentColor: '#a78bfa',
    description: 'Secret admin door that brings players straight into a chosen level',
    secret: true,
  },
];

export const BG_TILE_CATALOG: BgTileMeta[] = [
  {
    code: 'bg_s',
    name: 'Stone Wall',
    shortLabel: 'Stone Wall',
    category: 'background',
    accentColor: '#334155',
    description: 'Recessed temple stone background wall (non-solid)',
  },
  {
    code: 'bg_w',
    name: 'Timber Wall',
    shortLabel: 'Wood Wall',
    category: 'background',
    accentColor: '#78350f',
    description: 'Dark paneled wood cabin background wall (non-solid)',
  },
  {
    code: 'bg_b',
    name: 'Brick Wall',
    shortLabel: 'Brick Wall',
    category: 'background',
    accentColor: '#7f1d1d',
    description: 'Recessed fortress brick background wall (non-solid)',
  },
  {
    code: 'bg_d',
    name: 'Cavern Soil',
    shortLabel: 'Dirt Wall',
    category: 'background',
    accentColor: '#451a03',
    description: 'Deep underground earth background wall (non-solid)',
  },
  {
    code: 'bg_i',
    name: 'Frost Wall',
    shortLabel: 'Ice Wall',
    category: 'background',
    accentColor: '#0c4a6e',
    description: 'Dim crystalline ice cavern background wall (non-solid)',
  },
  {
    code: 'bg_l',
    name: 'Window Grate',
    shortLabel: 'Window',
    category: 'background',
    accentColor: '#475569',
    description: 'Open lattice window frame with sky peeking through',
  },
];

export const FG_TILE_CATALOG: FgTileMeta[] = [
  {
    code: 'fg_g',
    baseCode: 'g',
    name: 'Secret Grass',
    shortLabel: 'Secret Grass',
    category: 'foreground',
    accentColor: '#34d399',
    description: 'Walk-through foreground turf that hides secret areas until entered',
  },
  {
    code: 'fg_s',
    baseCode: 's',
    name: 'Secret Stone',
    shortLabel: 'Secret Stone',
    category: 'foreground',
    accentColor: '#94a3b8',
    description: 'Walk-through foreground stone wall that hides secret areas until entered',
  },
  {
    code: 'fg_i',
    baseCode: 'i',
    name: 'Secret Ice',
    shortLabel: 'Secret Ice',
    category: 'foreground',
    accentColor: '#38bdf8',
    description: 'Walk-through foreground glacial ice that hides secret areas until entered',
  },
];

export const VALID_TILE_CODES = new Set<string>(TILE_CATALOG.map((t) => t.code));
export const VALID_BG_TILE_CODES = new Set<string>(BG_TILE_CATALOG.map((t) => t.code));
export const VALID_FG_TILE_CODES = new Set<string>(FG_TILE_CATALOG.map((t) => t.code));

export const TILE_META_BY_CODE: Record<TileCode, TileMeta> = TILE_CATALOG.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<TileCode, TileMeta>
);

export const BG_TILE_META_BY_CODE: Record<BgTileCode, BgTileMeta> = BG_TILE_CATALOG.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<BgTileCode, BgTileMeta>
);

export const FG_TILE_META_BY_CODE: Record<FgTileCode, FgTileMeta> = FG_TILE_CATALOG.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<FgTileCode, FgTileMeta>
);

export function isBgTileCode(code: string | null | undefined): code is BgTileCode {
  return typeof code === 'string' && VALID_BG_TILE_CODES.has(code);
}

export function isFgTileCode(code: string | null | undefined): code is FgTileCode {
  return typeof code === 'string' && VALID_FG_TILE_CODES.has(code);
}

export function fgToBaseTileCode(code: FgTileCode): 'g' | 's' | 'i' {
  return FG_TILE_META_BY_CODE[code].baseCode;
}

export function baseToFgTileCode(code: TileCode | null | undefined): FgTileCode | null {
  if (code === 'g') return 'fg_g';
  if (code === 's') return 'fg_s';
  if (code === 'i') return 'fg_i';
  return null;
}

export function isTerrainTile(code: TileCode | null | undefined): boolean {
  if (!code) return false;
  return TILE_META_BY_CODE[code]?.category === 'terrain';
}

/**
 * Full-cell solid terrain blocks ('g', 's', 'i') cannot share a cell with background walls.
 * Timber Bridges ('p'), gravity fields, and interactive items CAN sit on top of background walls.
 */
export function blocksBackgroundTile(code: TileCode | null | undefined): boolean {
  if (!code) return false;
  return TILE_META_BY_CODE[code]?.solid === true;
}

export function canOverlayBackground(code: TileCode | null | undefined): boolean {
  if (!code) return false;
  return !blocksBackgroundTile(code);
}

export function isSolidTile(code: TileCode | undefined): boolean {
  if (!code) return false;
  return TILE_META_BY_CODE[code]?.solid === true;
}

export function isSemisolidTile(code: TileCode | undefined): boolean {
  if (!code) return false;
  return TILE_META_BY_CODE[code]?.semisolid === true;
}

export function isGravityTile(code: TileCode | undefined): boolean {
  return code === 'gu' || code === 'gd' || code === 'gl' || code === 'gr';
}

export function tileKey(x: number, y: number): string {
  return `${x}_${y}`;
}

export function parseTileKey(
  key: string,
  maxWidth = MAX_LEVEL_WIDTH,
  maxHeight = MAX_LEVEL_HEIGHT
): { x: number; y: number } | null {
  const parts = key.split('_');
  if (parts.length !== 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (x < 0 || x >= maxWidth || y < 0 || y >= maxHeight) return null;
  return { x, y };
}

export interface PlayerProfile {
  uid: string;
  username: string;
  avatarColor: string;
  levelsCreated: number;
  isManagedAccount?: boolean;
  managerId?: string | null;
  loginUsername?: string | null;
}

export interface ManagedAccountRecord {
  id: string;
  managerId: string;
  loginUsername: string;
  displayName: string;
  avatarColor: string;
  isDisabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface LevelDoorTarget {
  levelId: string;
  levelTitle: string;
}

export interface LevelRecord {
  id: string;
  title: string;
  theme: LevelTheme;
  width: number;
  height: number;
  isVertical?: boolean;
  ownerId: string;
  ownerName: string;
  isPublic: boolean;
  allowCollab: boolean;
  requireAllCoins?: boolean;
  allowDoubleJump?: boolean;
  timeLimitSec?: number | null;
  tiles: Record<string, TileCode>;
  bgTiles: Record<string, BgTileCode>;
  fgTiles?: Record<string, FgTileCode>;
  doorTargets?: Record<string, LevelDoorTarget>;
  playCount: number;
  bestTimeMs?: number | null;
  bestTimePlayerId?: string | null;
  bestTimePlayerName?: string | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function formatClearTime(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSec = safeMs / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(2)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(2)}`;
}

export interface RemotePlayer {
  uid: string;
  username: string;
  avatarColor: string;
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
  emote?: string | null;
  emoteUntil?: number;
  lastSeen: number;
}

export interface TilePatch {
  x: number;
  y: number;
  code: AnyTileCode | null;
  layer: TileLayer;
  doorTarget?: LevelDoorTarget | null;
  byUid: string;
  byName: string;
}

export const AVATAR_COLORS = [
  '#ef4444', // Crimson
  '#f59e0b', // Amber
  '#10b981', // Emerald
  '#06b6d4', // Cyan
  '#3b82f6', // Cobalt
  '#8b5cf6', // Violet
  '#ec4899', // Rose
  '#f97316', // Tangerine
];
