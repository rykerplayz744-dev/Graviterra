import type { User } from '@supabase/supabase-js';
import {
  AVATAR_COLORS,
  BgTileCode,
  DEFAULT_VERTICAL_HEIGHT,
  FgTileCode,
  LEVEL_HEIGHT,
  LEVEL_WIDTH,
  LevelDoorTarget,
  LevelRecord,
  LevelTheme,
  MAX_LEVEL_HEIGHT,
  MAX_LEVEL_WIDTH,
  MAX_TILES_PER_LEVEL,
  MIN_LEVEL_HEIGHT,
  MIN_LEVEL_WIDTH,
  PlayerProfile,
  TileCode,
  VALID_BG_TILE_CODES,
  VALID_FG_TILE_CODES,
  VALID_TILE_CODES,
  VERTICAL_LEVEL_WIDTH,
  blocksBackgroundTile,
  isSolidTile,
  parseTileKey,
  tileKey,
} from '../types/game';
import { formatSupabaseError, supabase } from './supabase';

const VALID_THEMES = new Set<LevelTheme>(['meadow', 'sunset', 'twilight', 'alpine']);
const PROFILE_CACHE_PREFIX = 'graviterra_sb_profile_v1_';
const PUBLIC_LEVELS_CACHE_KEY = 'graviterra_public_levels_v1';
const MY_LEVELS_CACHE_PREFIX = 'graviterra_my_levels_v1_';
const LOCAL_LEVELS_PREFIX = 'graviterra_local_levels_v1_';
const LOCAL_DRAFT_PREFIX = 'graviterra_draft_v1_';

export function isLocalOnlyLevelId(levelId: string): boolean {
  return levelId.startsWith('local_');
}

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

export function sanitizeLevelHeight(raw: unknown, isVertical = false): number {
  if (!isVertical) return LEVEL_HEIGHT;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_VERTICAL_HEIGHT;
  return Math.max(MIN_LEVEL_HEIGHT, Math.min(MAX_LEVEL_HEIGHT, Math.round(num)));
}

export function shiftTileMapVertically<T>(
  map: Record<string, T> | undefined,
  deltaY: number,
  maxWidth: number,
  nextHeight: number
): Record<string, T> {
  const shifted: Record<string, T> = {};
  if (!map || typeof map !== 'object') return shifted;
  for (const [key, val] of Object.entries(map)) {
    const pos = parseTileKey(key, MAX_LEVEL_WIDTH, MAX_LEVEL_HEIGHT);
    if (!pos) continue;
    const ny = pos.y + deltaY;
    if (pos.x < 0 || pos.x >= maxWidth || ny < 0 || ny >= nextHeight) continue;
    shifted[tileKey(pos.x, ny)] = val;
  }
  return shifted;
}

export function sanitizeTilesMap(
  tiles: Record<string, TileCode> | undefined,
  maxWidth = MAX_LEVEL_WIDTH,
  maxHeight = MAX_LEVEL_HEIGHT
): Record<string, TileCode> {
  const clean: Record<string, TileCode> = {};
  if (!tiles || typeof tiles !== 'object') return clean;
  let count = 0;
  for (const [key, val] of Object.entries(tiles)) {
    if (count >= MAX_TILES_PER_LEVEL) break;
    if (!parseTileKey(key, maxWidth, maxHeight)) continue;
    if (!VALID_TILE_CODES.has(val)) continue;
    clean[key] = val;
    count++;
  }
  return clean;
}

export function sanitizeBgTilesMap(
  bgTiles: Record<string, BgTileCode> | undefined,
  maxWidth = MAX_LEVEL_WIDTH,
  mainTiles?: Record<string, TileCode>,
  maxHeight = MAX_LEVEL_HEIGHT
): Record<string, BgTileCode> {
  const clean: Record<string, BgTileCode> = {};
  if (!bgTiles || typeof bgTiles !== 'object') return clean;
  let count = 0;
  for (const [key, val] of Object.entries(bgTiles)) {
    if (count >= MAX_TILES_PER_LEVEL) break;
    if (!parseTileKey(key, maxWidth, maxHeight)) continue;
    if (!VALID_BG_TILE_CODES.has(val)) continue;
    // Bridges ('p'), gravity fields, and interactive tiles are allowed on top of background blocks;
    // only solid full-cell terrain blocks ('g', 's', 'i') block background tiles on the same cell.
    if (mainTiles && blocksBackgroundTile(mainTiles[key])) continue;
    clean[key] = val;
    count++;
  }
  return clean;
}

export function sanitizeFgTilesMap(
  fgTiles: Record<string, FgTileCode> | undefined,
  maxWidth = MAX_LEVEL_WIDTH,
  mainTiles?: Record<string, TileCode>,
  maxHeight = MAX_LEVEL_HEIGHT
): Record<string, FgTileCode> {
  const clean: Record<string, FgTileCode> = {};
  if (!fgTiles || typeof fgTiles !== 'object') return clean;
  let count = 0;
  for (const [key, val] of Object.entries(fgTiles)) {
    if (count >= MAX_TILES_PER_LEVEL) break;
    if (!parseTileKey(key, maxWidth, maxHeight)) continue;
    if (!VALID_FG_TILE_CODES.has(val)) continue;
    // Secret foreground covers can sit over empty space, background walls, bridges, coins, etc.,
    // but not on top of solid full-cell terrain blocks ('g', 's', 'i').
    if (mainTiles && isSolidTile(mainTiles[key])) continue;
    clean[key] = val;
    count++;
  }
  return clean;
}

export function sanitizeDoorTargetsMap(
  doorTargets: Record<string, LevelDoorTarget> | undefined,
  maxWidth = MAX_LEVEL_WIDTH,
  mainTiles?: Record<string, TileCode>,
  maxHeight = MAX_LEVEL_HEIGHT
): Record<string, LevelDoorTarget> {
  const clean: Record<string, LevelDoorTarget> = {};
  if (!doorTargets || typeof doorTargets !== 'object') return clean;
  for (const [key, val] of Object.entries(doorTargets)) {
    if (!parseTileKey(key, maxWidth, maxHeight)) continue;
    if (mainTiles && mainTiles[key] !== 'ld') continue;
    if (!val || typeof val.levelId !== 'string' || !val.levelId.trim()) continue;
    clean[key] = {
      levelId: val.levelId.trim().slice(0, 128),
      levelTitle: sanitizeTitle(typeof val.levelTitle === 'string' ? val.levelTitle : 'Level'),
    };
  }
  return clean;
}

const FG_STORAGE_PREFIX = 'fg:';
const DOOR_STORAGE_PREFIX = 'door:';
const META_STORAGE_PREFIX = 'meta:';
const META_ORIENTATION_KEY = 'meta:orientation';
const META_HEIGHT_KEY = 'meta:height';

function extractVerticalMetaFromDb(
  rawCombined: Record<string, string> | null | undefined,
  rowHeight: unknown
): { isVertical: boolean; height: number } {
  const isVerticalFromMeta =
    rawCombined && typeof rawCombined === 'object' && rawCombined[META_ORIENTATION_KEY] === 'vertical';
  if (isVerticalFromMeta) {
    const rawMetaHeight = rawCombined[META_HEIGHT_KEY];
    const parsedMeta = rawMetaHeight != null ? Number(rawMetaHeight) : NaN;
    const height = Number.isFinite(parsedMeta)
      ? sanitizeLevelHeight(parsedMeta, true)
      : sanitizeLevelHeight(rowHeight, true);
    return { isVertical: true, height };
  }
  if (typeof rowHeight === 'number' && Number.isFinite(rowHeight) && rowHeight > LEVEL_HEIGHT) {
    return { isVertical: true, height: sanitizeLevelHeight(rowHeight, true) };
  }
  return { isVertical: false, height: LEVEL_HEIGHT };
}

function encodeBgAndFgForDb(
  bgTiles: Record<string, BgTileCode>,
  fgTiles: Record<string, FgTileCode> = {},
  doorTargets: Record<string, LevelDoorTarget> = {},
  verticalMeta?: { isVertical?: boolean; height?: number }
): Record<string, string> {
  const combined: Record<string, string> = {};
  for (const [k, v] of Object.entries(bgTiles)) {
    combined[k] = v;
  }
  for (const [k, v] of Object.entries(fgTiles)) {
    combined[`${FG_STORAGE_PREFIX}${k}`] = v;
  }
  for (const [k, target] of Object.entries(doorTargets)) {
    if (target && target.levelId) {
      combined[`${DOOR_STORAGE_PREFIX}${k}`] = `${target.levelId}|${target.levelTitle}`;
    }
  }
  if (verticalMeta?.isVertical) {
    combined[META_ORIENTATION_KEY] = 'vertical';
    combined[META_HEIGHT_KEY] = String(sanitizeLevelHeight(verticalMeta.height, true));
  }
  return combined;
}

function decodeBgAndFgFromDb(
  rawCombined: Record<string, string> | null | undefined,
  maxWidth: number,
  maxHeight: number,
  cleanMainTiles: Record<string, TileCode>
): {
  bgTiles: Record<string, BgTileCode>;
  fgTiles: Record<string, FgTileCode>;
  doorTargets: Record<string, LevelDoorTarget>;
} {
  const rawBg: Record<string, BgTileCode> = {};
  const rawFg: Record<string, FgTileCode> = {};
  const rawDoors: Record<string, LevelDoorTarget> = {};
  if (rawCombined && typeof rawCombined === 'object') {
    for (const [k, v] of Object.entries(rawCombined)) {
      if (k.startsWith(META_STORAGE_PREFIX)) {
        continue;
      } else if (k.startsWith(FG_STORAGE_PREFIX)) {
        rawFg[k.slice(FG_STORAGE_PREFIX.length)] = v as FgTileCode;
      } else if (k.startsWith(DOOR_STORAGE_PREFIX) && typeof v === 'string') {
        const sep = v.indexOf('|');
        const levelId = sep >= 0 ? v.slice(0, sep) : v;
        const levelTitle = sep >= 0 ? v.slice(sep + 1) : 'Level';
        rawDoors[k.slice(DOOR_STORAGE_PREFIX.length)] = { levelId, levelTitle };
      } else {
        rawBg[k] = v as BgTileCode;
      }
    }
  }
  return {
    bgTiles: sanitizeBgTilesMap(rawBg, maxWidth, cleanMainTiles, maxHeight),
    fgTiles: sanitizeFgTilesMap(rawFg, maxWidth, cleanMainTiles, maxHeight),
    doorTargets: sanitizeDoorTargetsMap(rawDoors, maxWidth, cleanMainTiles, maxHeight),
  };
}

export function generateLevelId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `lvl_${Date.now().toString(36)}_${suffix}`;
}

function sanitizeLevelId(raw: string | undefined): string {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 72);
  return cleaned.length >= 4 ? cleaned : generateLevelId();
}

export function readCachedProfile(uid: string): PlayerProfile | null {
  try {
    const raw = window.localStorage.getItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    if (!parsed || parsed.uid !== uid) return null;
    return {
      uid,
      username: sanitizeUsername(typeof parsed.username === 'string' ? parsed.username : undefined),
      avatarColor: sanitizeColor(typeof parsed.avatarColor === 'string' ? parsed.avatarColor : undefined),
      levelsCreated: typeof parsed.levelsCreated === 'number' ? parsed.levelsCreated : 0,
    };
  } catch {
    return null;
  }
}

export function writeCachedProfile(profile: PlayerProfile): void {
  try {
    window.localStorage.setItem(`${PROFILE_CACHE_PREFIX}${profile.uid}`, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildFallbackProfileFromUser(user: User): PlayerProfile {
  const cached = readCachedProfile(user.id);
  if (cached) return cached;
  const uid = user.id;
  const defaultColor = AVATAR_COLORS[Math.abs(uid.charCodeAt(0) + uid.length) % AVATAR_COLORS.length];
  const metaName =
    typeof user.user_metadata?.username === 'string'
      ? user.user_metadata.username
      : typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : undefined;
  const username = sanitizeUsername(metaName || user.email?.split('@')[0]);
  return {
    uid,
    username,
    avatarColor: defaultColor,
    levelsCreated: 0,
  };
}

function serializeLevelForCache(lvl: LevelRecord): LevelRecord {
  const { createdAt: _c, updatedAt: _u, ...rest } = lvl;
  return { ...rest };
}

export function readCachedPublicLevels(): LevelRecord[] {
  try {
    const raw = window.localStorage.getItem(PUBLIC_LEVELS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LevelRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedPublicLevels(levels: LevelRecord[]): void {
  try {
    window.localStorage.setItem(
      PUBLIC_LEVELS_CACHE_KEY,
      JSON.stringify(levels.slice(0, 16).map(serializeLevelForCache))
    );
  } catch {
    // Ignore storage errors
  }
}

export function readCachedMyLevels(uid: string): LevelRecord[] {
  try {
    const raw = window.localStorage.getItem(`${MY_LEVELS_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LevelRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedMyLevels(uid: string, levels: LevelRecord[]): void {
  try {
    window.localStorage.setItem(
      `${MY_LEVELS_CACHE_PREFIX}${uid}`,
      JSON.stringify(levels.slice(0, 16).map(serializeLevelForCache))
    );
  } catch {
    // Ignore storage errors
  }
}

export function readLocalOfflineLevels(uid: string): LevelRecord[] {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_LEVELS_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LevelRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalOfflineLevel(uid: string, level: LevelRecord): void {
  try {
    const existing = readLocalOfflineLevels(uid).filter((l) => l.id !== level.id);
    const next = [serializeLevelForCache(level), ...existing].slice(0, 12);
    window.localStorage.setItem(`${LOCAL_LEVELS_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function deleteLocalOfflineLevel(uid: string, levelId: string): void {
  try {
    const next = readLocalOfflineLevels(uid).filter((l) => l.id !== levelId);
    window.localStorage.setItem(`${LOCAL_LEVELS_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function saveLocalLevelDraft(
  levelId: string,
  tiles: Record<string, TileCode>,
  bgTiles: Record<string, BgTileCode>,
  width: number,
  fgTiles: Record<string, FgTileCode> = {},
  doorTargets: Record<string, LevelDoorTarget> = {},
  height = LEVEL_HEIGHT,
  isVertical = false
): void {
  try {
    window.localStorage.setItem(
      `${LOCAL_DRAFT_PREFIX}${levelId}`,
      JSON.stringify({
        tiles,
        bgTiles,
        fgTiles,
        doorTargets,
        width,
        height,
        isVertical,
        savedAt: Date.now(),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

export function clearLocalLevelDraft(levelId: string): void {
  try {
    window.localStorage.removeItem(`${LOCAL_DRAFT_PREFIX}${levelId}`);
  } catch {
    // Ignore storage errors
  }
}

export interface SupabaseLevelRow {
  id: string;
  title: string;
  theme: string;
  width: number;
  height: number;
  owner_id: string;
  owner_name: string;
  is_public: boolean;
  allow_collab: boolean;
  require_all_coins: boolean;
  allow_double_jump?: boolean;
  time_limit_sec: number | null;
  tiles: Record<string, TileCode> | null;
  bg_tiles: Record<string, string> | null;
  play_count: number;
  best_time_ms: number | null;
  best_time_player_id: string | null;
  best_time_player_name: string | null;
  created_at?: string;
  updated_at?: string;
}

export function rowToLevel(row: SupabaseLevelRow): LevelRecord {
  const { isVertical, height } = extractVerticalMetaFromDb(row.bg_tiles, row.height);
  const width = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(row.width);
  const cleanTiles = sanitizeTilesMap(row.tiles ?? {}, width, height);
  const {
    bgTiles: cleanBgTiles,
    fgTiles: cleanFgTiles,
    doorTargets: cleanDoorTargets,
  } = decodeBgAndFgFromDb(row.bg_tiles, width, height, cleanTiles);
  return {
    id: row.id,
    title: typeof row.title === 'string' ? row.title : 'Untitled Course',
    theme: sanitizeTheme(typeof row.theme === 'string' ? row.theme : 'meadow'),
    width,
    height,
    isVertical,
    ownerId: typeof row.owner_id === 'string' ? row.owner_id : '',
    ownerName: typeof row.owner_name === 'string' ? row.owner_name : 'Creator',
    isPublic: Boolean(row.is_public),
    allowCollab: Boolean(row.allow_collab),
    requireAllCoins: Boolean(row.require_all_coins),
    allowDoubleJump: Boolean(row.allow_double_jump),
    timeLimitSec: sanitizeTimeLimitSec(row.time_limit_sec),
    tiles: cleanTiles,
    bgTiles: cleanBgTiles,
    fgTiles: cleanFgTiles,
    doorTargets: cleanDoorTargets,
    playCount: typeof row.play_count === 'number' ? row.play_count : 0,
    bestTimeMs:
      typeof row.best_time_ms === 'number' && Number.isFinite(row.best_time_ms)
        ? row.best_time_ms
        : null,
    bestTimePlayerId: typeof row.best_time_player_id === 'string' ? row.best_time_player_id : null,
    bestTimePlayerName:
      typeof row.best_time_player_name === 'string' ? row.best_time_player_name : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ensureUserAccount(user: User): Promise<PlayerProfile> {
  const uid = user.id;
  const { data: existing, error: selectErr } = await supabase
    .from('profiles')
    .select('id, username, avatar_color, levels_created')
    .eq('id', uid)
    .maybeSingle();

  if (selectErr) {
    throw selectErr;
  }

  if (existing) {
    const profile: PlayerProfile = {
      uid,
      username: sanitizeUsername(existing.username),
      avatarColor: sanitizeColor(existing.avatar_color),
      levelsCreated: typeof existing.levels_created === 'number' ? existing.levels_created : 0,
    };
    writeCachedProfile(profile);
    return profile;
  }

  const fallback = buildFallbackProfileFromUser(user);
  const { error: insertErr } = await supabase.from('profiles').insert({
    id: uid,
    username: fallback.username,
    avatar_color: fallback.avatarColor,
    levels_created: 0,
  });

  if (insertErr && insertErr.code !== '23505') {
    throw insertErr;
  }

  writeCachedProfile(fallback);
  return fallback;
}

export async function updatePlayerProfile(
  uid: string,
  username: string,
  avatarColor: string
): Promise<{ username: string; avatarColor: string }> {
  const cleanName = sanitizeUsername(username);
  const cleanColor = sanitizeColor(avatarColor);
  const { error } = await supabase
    .from('profiles')
    .update({
      username: cleanName,
      avatar_color: cleanColor,
      updated_at: new Date().toISOString(),
    })
    .eq('id', uid);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to update profile.'));
  }

  const existingCache = readCachedProfile(uid);
  writeCachedProfile({
    uid,
    username: cleanName,
    avatarColor: cleanColor,
    levelsCreated: existingCache?.levelsCreated ?? 0,
  });

  return { username: cleanName, avatarColor: cleanColor };
}

export async function fetchPublicLevels(): Promise<LevelRecord[]> {
  const { data, error } = await supabase
    .from('levels')
    .select('*')
    .eq('is_public', true)
    .order('updated_at', { ascending: false })
    .limit(36);

  if (error) {
    throw error;
  }

  const levels = ((data ?? []) as SupabaseLevelRow[]).map(rowToLevel);
  writeCachedPublicLevels(levels);
  return levels;
}

export async function fetchMyLevels(uid: string): Promise<LevelRecord[]> {
  const { data, error } = await supabase
    .from('levels')
    .select('*')
    .eq('owner_id', uid)
    .order('updated_at', { ascending: false })
    .limit(36);

  if (error) {
    throw error;
  }

  const levels = ((data ?? []) as SupabaseLevelRow[]).map(rowToLevel);
  writeCachedMyLevels(uid, levels);
  return levels;
}

export async function fetchAllLevelsForAdmin(uid: string): Promise<LevelRecord[]> {
  const byId = new Map<string, LevelRecord>();
  const addLevels = (list: LevelRecord[]) => {
    for (const lvl of list) {
      if (!byId.has(lvl.id)) {
        byId.set(lvl.id, lvl);
      }
    }
  };

  try {
    const [pubRes, myRes] = await Promise.all([
      supabase
        .from('levels')
        .select('*')
        .eq('is_public', true)
        .order('updated_at', { ascending: false })
        .limit(100),
      supabase
        .from('levels')
        .select('*')
        .eq('owner_id', uid)
        .order('updated_at', { ascending: false })
        .limit(100),
    ]);

    if (!myRes.error && myRes.data) {
      addLevels((myRes.data as SupabaseLevelRow[]).map(rowToLevel));
    }
    if (!pubRes.error && pubRes.data) {
      addLevels((pubRes.data as SupabaseLevelRow[]).map(rowToLevel));
    }
  } catch {
    addLevels(readCachedMyLevels(uid));
    addLevels(readCachedPublicLevels());
  }

  addLevels(readLocalOfflineLevels(uid));
  return Array.from(byId.values());
}

export async function getLevelById(levelId: string): Promise<LevelRecord | null> {
  const cleaned = levelId.trim();
  if (!cleaned) return null;
  const { data, error } = await supabase
    .from('levels')
    .select('*')
    .eq('id', cleaned)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data ? rowToLevel(data as SupabaseLevelRow) : null;
}

export async function createNewLevel(params: {
  owner: PlayerProfile;
  title: string;
  theme: LevelTheme;
  width?: number;
  height?: number;
  isVertical?: boolean;
  isPublic: boolean;
  allowCollab: boolean;
  requireAllCoins?: boolean;
  allowDoubleJump?: boolean;
  timeLimitSec?: number | null;
  tiles: Record<string, TileCode>;
  bgTiles?: Record<string, BgTileCode>;
  fgTiles?: Record<string, FgTileCode>;
}): Promise<LevelRecord> {
  const id = generateLevelId();
  const cleanTitle = sanitizeTitle(params.title);
  const cleanTheme = sanitizeTheme(params.theme);
  const isVertical = Boolean(params.isVertical);
  const cleanWidth = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(params.width);
  const cleanHeight = sanitizeLevelHeight(params.height, isVertical);
  const cleanTiles = sanitizeTilesMap(params.tiles, cleanWidth, cleanHeight);
  const cleanBgTiles = sanitizeBgTilesMap(params.bgTiles, cleanWidth, cleanTiles, cleanHeight);
  const cleanFgTiles = sanitizeFgTilesMap(params.fgTiles, cleanWidth, cleanTiles, cleanHeight);
  const requireAllCoins = Boolean(params.requireAllCoins);
  const allowDoubleJump = Boolean(params.allowDoubleJump);
  const timeLimitSec = sanitizeTimeLimitSec(params.timeLimitSec);

  const insertPayload: Record<string, unknown> = {
    id,
    title: cleanTitle,
    theme: cleanTheme,
    width: cleanWidth,
    height: cleanHeight,
    owner_id: params.owner.uid,
    owner_name: sanitizeUsername(params.owner.username),
    is_public: params.isPublic,
    allow_collab: params.allowCollab,
    require_all_coins: requireAllCoins,
    allow_double_jump: allowDoubleJump,
    time_limit_sec: timeLimitSec,
    tiles: cleanTiles,
    bg_tiles: encodeBgAndFgForDb(cleanBgTiles, cleanFgTiles, {}, { isVertical, height: cleanHeight }),
    play_count: 0,
  };

  const executeInsert = async (payload: Record<string, unknown>) => {
    let res = await supabase.from('levels').insert(payload).select('*').single();
    if (res.error && isHeightCheckConstraintError(res.error) && isVertical && cleanHeight > 64) {
      res = await supabase
        .from('levels')
        .insert({ ...payload, height: 64 })
        .select('*')
        .single();
    }
    return res;
  };

  let { data, error } = await executeInsert(insertPayload);

  if (error && isMissingDoubleJumpColumnError(error)) {
    if (!allowDoubleJump) {
      const { allow_double_jump: _omit, ...fallbackPayload } = insertPayload;
      void _omit;
      const retry = await executeInsert(fallbackPayload);
      data = retry.data;
      error = retry.error;
    } else {
      throw new Error(
        'Database needs the allow_double_jump column. Run in Supabase SQL Editor: alter table public.levels add column if not exists allow_double_jump boolean not null default false;'
      );
    }
  }

  if (error) {
    throw new Error(formatSupabaseError(error, 'Could not create level.'));
  }

  // Best-effort profile counter bump
  void supabase
    .from('profiles')
    .update({
      levels_created: params.owner.levelsCreated + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.owner.uid);

  return rowToLevel(data as SupabaseLevelRow);
}

export async function importLevelsToSupabase(
  owner: PlayerProfile,
  levels: LevelRecord[]
): Promise<{ imported: number; skipped: number; failed: number }> {
  let imported = 0;
  let skipped = 0;
  let failed = 0;

  for (const raw of levels) {
    try {
      const id = sanitizeLevelId(
        raw.id && !raw.id.startsWith('local_starter_') ? raw.id : generateLevelId()
      );
      const isVertical = Boolean(raw.isVertical) || (typeof raw.height === 'number' && raw.height > LEVEL_HEIGHT);
      const cleanWidth = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(raw.width);
      const cleanHeight = sanitizeLevelHeight(raw.height, isVertical);
      const cleanTiles = sanitizeTilesMap(raw.tiles, cleanWidth, cleanHeight);
      const cleanBgTiles = sanitizeBgTilesMap(raw.bgTiles, cleanWidth, cleanTiles, cleanHeight);
      const cleanFgTiles = sanitizeFgTilesMap(raw.fgTiles, cleanWidth, cleanTiles, cleanHeight);
      const bestMs =
        typeof raw.bestTimeMs === 'number' && Number.isFinite(raw.bestTimeMs)
          ? Math.max(100, Math.min(36000000, Math.round(raw.bestTimeMs)))
          : null;

      // Check if level already exists so re-running import is safely idempotent
      const { data: existing } = await supabase
        .from('levels')
        .select('id, owner_id')
        .eq('id', id)
        .maybeSingle();

      if (existing) {
        if (existing.owner_id === owner.uid) {
          skipped += 1;
          continue;
        }
        // Someone else owns this exact ID -> assign a fresh ID so we never collide
      }

      const finalId = existing ? generateLevelId() : id;
      const importRow: Record<string, unknown> = {
        id: finalId,
        title: sanitizeTitle(raw.title),
        theme: sanitizeTheme(raw.theme),
        width: cleanWidth,
        height: cleanHeight,
        owner_id: owner.uid,
        owner_name: sanitizeUsername(owner.username),
        is_public: Boolean(raw.isPublic),
        allow_collab: Boolean(raw.allowCollab),
        require_all_coins: Boolean(raw.requireAllCoins),
        allow_double_jump: Boolean(raw.allowDoubleJump),
        time_limit_sec: sanitizeTimeLimitSec(raw.timeLimitSec),
        tiles: cleanTiles,
        bg_tiles: encodeBgAndFgForDb(cleanBgTiles, cleanFgTiles, {}, { isVertical, height: cleanHeight }),
        play_count: typeof raw.playCount === 'number' && raw.playCount >= 0 ? Math.round(raw.playCount) : 0,
        best_time_ms: bestMs,
        best_time_player_id: null,
        best_time_player_name:
          bestMs !== null && typeof raw.bestTimePlayerName === 'string'
            ? sanitizeUsername(raw.bestTimePlayerName)
            : null,
      };
      let { error } = await supabase.from('levels').insert(importRow);
      if (error && isHeightCheckConstraintError(error) && isVertical && cleanHeight > 64) {
        const retryH = await supabase.from('levels').insert({ ...importRow, height: 64 });
        error = retryH.error;
      }
      if (error && isMissingDoubleJumpColumnError(error)) {
        const { allow_double_jump: _omit, ...fallbackImportRow } = importRow;
        void _omit;
        let retry = await supabase.from('levels').insert(fallbackImportRow);
        if (retry.error && isHeightCheckConstraintError(retry.error) && isVertical && cleanHeight > 64) {
          retry = await supabase.from('levels').insert({ ...fallbackImportRow, height: 64 });
        }
        error = retry.error;
      }

      if (error) {
        failed += 1;
      } else {
        imported += 1;
      }
    } catch {
      failed += 1;
    }
  }

  if (imported > 0) {
    void supabase
      .from('profiles')
      .update({
        levels_created: owner.levelsCreated + imported,
        updated_at: new Date().toISOString(),
      })
      .eq('id', owner.uid);
  }

  return { imported, skipped, failed };
}

export async function saveLevelTiles(
  levelId: string,
  tiles: Record<string, TileCode>,
  bgTiles: Record<string, BgTileCode> = {},
  maxWidth = MAX_LEVEL_WIDTH,
  fgTiles: Record<string, FgTileCode> = {},
  doorTargets: Record<string, LevelDoorTarget> = {},
  maxHeight = LEVEL_HEIGHT,
  isVertical = false
): Promise<void> {
  const cleanWidth = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(maxWidth);
  const cleanHeight = sanitizeLevelHeight(maxHeight, isVertical);
  const cleanTiles = sanitizeTilesMap(tiles, cleanWidth, cleanHeight);
  const cleanBgTiles = sanitizeBgTilesMap(bgTiles, cleanWidth, cleanTiles, cleanHeight);
  const cleanFgTiles = sanitizeFgTilesMap(fgTiles, cleanWidth, cleanTiles, cleanHeight);
  const cleanDoorTargets = sanitizeDoorTargetsMap(doorTargets, cleanWidth, cleanTiles, cleanHeight);

  const { error } = await supabase
    .from('levels')
    .update({
      tiles: cleanTiles,
      bg_tiles: encodeBgAndFgForDb(cleanBgTiles, cleanFgTiles, cleanDoorTargets, {
        isVertical,
        height: cleanHeight,
      }),
      best_time_ms: null,
      best_time_player_id: null,
      best_time_player_name: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', levelId);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Could not save level tiles.'));
  }
}

function isMissingDoubleJumpColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; details?: string };
  const msg = `${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
  return (e.code === 'PGRST204' || e.code === '42703') && msg.includes('allow_double_jump');
}

function isHeightCheckConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; details?: string };
  const msg = `${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
  return e.code === '23514' && msg.includes('height');
}

export async function updateLevelSettings(
  levelId: string,
  updates: {
    title: string;
    theme: LevelTheme;
    width: number;
    height?: number;
    isVertical?: boolean;
    isPublic: boolean;
    allowCollab: boolean;
    requireAllCoins: boolean;
    allowDoubleJump: boolean;
    timeLimitSec: number | null;
    tiles?: Record<string, TileCode>;
    bgTiles?: Record<string, BgTileCode>;
    fgTiles?: Record<string, FgTileCode>;
    doorTargets?: Record<string, LevelDoorTarget>;
  }
): Promise<void> {
  const isVertical = Boolean(updates.isVertical);
  const cleanWidth = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(updates.width);
  const cleanHeight = sanitizeLevelHeight(updates.height, isVertical);
  const allowDoubleJump = Boolean(updates.allowDoubleJump);
  const payload: Record<string, unknown> = {
    title: sanitizeTitle(updates.title),
    theme: sanitizeTheme(updates.theme),
    width: cleanWidth,
    ...(isVertical ? { height: cleanHeight } : {}),
    is_public: updates.isPublic,
    allow_collab: updates.allowCollab,
    require_all_coins: Boolean(updates.requireAllCoins),
    allow_double_jump: allowDoubleJump,
    time_limit_sec: sanitizeTimeLimitSec(updates.timeLimitSec),
    best_time_ms: null,
    best_time_player_id: null,
    best_time_player_name: null,
    updated_at: new Date().toISOString(),
  };

  let cleanedMain: Record<string, TileCode> | undefined;
  if (updates.tiles) {
    cleanedMain = sanitizeTilesMap(updates.tiles, cleanWidth, cleanHeight);
    payload.tiles = cleanedMain;
  }
  if (updates.bgTiles || updates.fgTiles || updates.doorTargets) {
    const cleanBg = sanitizeBgTilesMap(updates.bgTiles, cleanWidth, cleanedMain, cleanHeight);
    const cleanFg = sanitizeFgTilesMap(updates.fgTiles, cleanWidth, cleanedMain, cleanHeight);
    const cleanDoors = sanitizeDoorTargetsMap(updates.doorTargets, cleanWidth, cleanedMain, cleanHeight);
    payload.bg_tiles = encodeBgAndFgForDb(cleanBg, cleanFg, cleanDoors, {
      isVertical,
      height: cleanHeight,
    });
  }

  const executeUpdate = async (p: Record<string, unknown>) => {
    let res = await supabase.from('levels').update(p).eq('id', levelId);
    if (res.error && isHeightCheckConstraintError(res.error) && isVertical && cleanHeight > 64) {
      res = await supabase
        .from('levels')
        .update({ ...p, height: 64 })
        .eq('id', levelId);
    }
    return res;
  };

  let { error } = await executeUpdate(payload);
  if (error && isMissingDoubleJumpColumnError(error)) {
    if (!allowDoubleJump) {
      const { allow_double_jump: _omit, ...fallbackPayload } = payload;
      void _omit;
      const retry = await executeUpdate(fallbackPayload);
      error = retry.error;
    } else {
      throw new Error(
        'Database needs the allow_double_jump column. Run in Supabase SQL Editor: alter table public.levels add column if not exists allow_double_jump boolean not null default false;'
      );
    }
  }
  if (error) {
    throw new Error(formatSupabaseError(error, 'Could not update level settings.'));
  }
}

export async function updateLevelWidth(
  levelId: string,
  width: number,
  tiles: Record<string, TileCode>,
  bgTiles: Record<string, BgTileCode> = {},
  fgTiles: Record<string, FgTileCode> = {},
  doorTargets: Record<string, LevelDoorTarget> = {}
): Promise<{
  tiles: Record<string, TileCode>;
  bgTiles: Record<string, BgTileCode>;
  fgTiles: Record<string, FgTileCode>;
  doorTargets: Record<string, LevelDoorTarget>;
}> {
  const cleanWidth = sanitizeLevelWidth(width);
  const cleanTiles = sanitizeTilesMap(tiles, cleanWidth, LEVEL_HEIGHT);
  const cleanBgTiles = sanitizeBgTilesMap(bgTiles, cleanWidth, cleanTiles, LEVEL_HEIGHT);
  const cleanFgTiles = sanitizeFgTilesMap(fgTiles, cleanWidth, cleanTiles, LEVEL_HEIGHT);
  const cleanDoorTargets = sanitizeDoorTargetsMap(doorTargets, cleanWidth, cleanTiles, LEVEL_HEIGHT);

  const { error } = await supabase
    .from('levels')
    .update({
      width: cleanWidth,
      tiles: cleanTiles,
      bg_tiles: encodeBgAndFgForDb(cleanBgTiles, cleanFgTiles, cleanDoorTargets),
      best_time_ms: null,
      best_time_player_id: null,
      best_time_player_name: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', levelId);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Could not resize level length.'));
  }

  return {
    tiles: cleanTiles,
    bgTiles: cleanBgTiles,
    fgTiles: cleanFgTiles,
    doorTargets: cleanDoorTargets,
  };
}

export async function updateLevelHeight(
  levelId: string,
  height: number,
  tiles: Record<string, TileCode>,
  bgTiles: Record<string, BgTileCode> = {},
  fgTiles: Record<string, FgTileCode> = {},
  doorTargets: Record<string, LevelDoorTarget> = {}
): Promise<{
  tiles: Record<string, TileCode>;
  bgTiles: Record<string, BgTileCode>;
  fgTiles: Record<string, FgTileCode>;
  doorTargets: Record<string, LevelDoorTarget>;
}> {
  const cleanWidth = VERTICAL_LEVEL_WIDTH;
  const cleanHeight = sanitizeLevelHeight(height, true);
  const cleanTiles = sanitizeTilesMap(tiles, cleanWidth, cleanHeight);
  const cleanBgTiles = sanitizeBgTilesMap(bgTiles, cleanWidth, cleanTiles, cleanHeight);
  const cleanFgTiles = sanitizeFgTilesMap(fgTiles, cleanWidth, cleanTiles, cleanHeight);
  const cleanDoorTargets = sanitizeDoorTargetsMap(doorTargets, cleanWidth, cleanTiles, cleanHeight);

  const updatePayload = {
    width: cleanWidth,
    height: cleanHeight,
    tiles: cleanTiles,
    bg_tiles: encodeBgAndFgForDb(cleanBgTiles, cleanFgTiles, cleanDoorTargets, {
      isVertical: true,
      height: cleanHeight,
    }),
    best_time_ms: null,
    best_time_player_id: null,
    best_time_player_name: null,
    updated_at: new Date().toISOString(),
  };

  let { error } = await supabase.from('levels').update(updatePayload).eq('id', levelId);
  if (error && isHeightCheckConstraintError(error) && cleanHeight > 64) {
    const retry = await supabase
      .from('levels')
      .update({ ...updatePayload, height: 64 })
      .eq('id', levelId);
    error = retry.error;
  }

  if (error) {
    throw new Error(formatSupabaseError(error, 'Could not resize level height.'));
  }

  return {
    tiles: cleanTiles,
    bgTiles: cleanBgTiles,
    fgTiles: cleanFgTiles,
    doorTargets: cleanDoorTargets,
  };
}

export async function setLevelAllowCollab(
  levelId: string,
  allowCollab: boolean
): Promise<void> {
  const { error } = await supabase
    .from('levels')
    .update({
      allow_collab: Boolean(allowCollab),
      updated_at: new Date().toISOString(),
    })
    .eq('id', levelId);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Could not update editing permission.'));
  }
}

export async function submitFastestClear(
  levelId: string,
  clearTimeMs: number,
  _profile: PlayerProfile
): Promise<{ isNewRecord: boolean; bestTimeMs: number; bestTimePlayerName: string } | null> {
  const clampedMs = Math.max(100, Math.min(36000000, Math.round(clearTimeMs)));
  try {
    const { data, error } = await supabase.rpc('submit_fastest_clear', {
      p_level_id: levelId,
      p_clear_time_ms: clampedMs,
    });
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0] as {
      is_new_record?: boolean;
      best_time_ms?: number;
      best_time_player_name?: string;
    };
    if (typeof row.best_time_ms !== 'number') return null;
    return {
      isNewRecord: Boolean(row.is_new_record),
      bestTimeMs: row.best_time_ms,
      bestTimePlayerName:
        typeof row.best_time_player_name === 'string' ? row.best_time_player_name : 'Explorer',
    };
  } catch {
    return null;
  }
}

export async function deleteLevelById(levelId: string): Promise<void> {
  const { error } = await supabase.from('levels').delete().eq('id', levelId);
  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to delete level.'));
  }
}

export function subscribeToLevelDocument(
  levelId: string,
  onLevel: (level: LevelRecord) => void,
  onError?: (err: unknown) => void
): () => void {
  let disposed = false;
  let fetchSeq = 0;

  const channel = supabase
    .channel(`level_meta_${levelId}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'levels',
        filter: `id=eq.${levelId}`,
      },
      () => {
        // PostgreSQL logical replication omits unchanged TOASTed jsonb columns
        // (tiles / bg_tiles) on metadata-only UPDATEs, so always fetch the
        // complete authoritative row instead of trusting partial payload.new.
        const seq = ++fetchSeq;
        void getLevelById(levelId)
          .then((fresh) => {
            if (!disposed && seq === fetchSeq && fresh) {
              onLevel(fresh);
            }
          })
          .catch((err) => {
            if (!disposed && onError) {
              onError(err);
            }
          });
      }
    )
    .subscribe((status, err) => {
      if (status === 'CHANNEL_ERROR' && err && onError) {
        onError(err);
      }
    });

  return () => {
    disposed = true;
    void supabase.removeChannel(channel);
  };
}
