import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AnyTileCode,
  BG_TILE_CATALOG,
  BgTileCode,
  EditorTool,
  FG_TILE_CATALOG,
  FgTileCode,
  LEVEL_HEIGHT,
  LevelDoorTarget,
  LevelRecord,
  LevelTheme,
  MAX_LEVEL_HEIGHT,
  MAX_LEVEL_WIDTH,
  MAX_TILES_PER_LEVEL,
  MIN_LEVEL_HEIGHT,
  MIN_LEVEL_WIDTH,
  PlayerProfile,
  PlayMode,
  RemotePlayer,
  ShaderMode,
  TILE_CATALOG,
  TILE_SIZE,
  TileCode,
  TileLayer,
  TilePatch,
  VERTICAL_LEVEL_WIDTH,
  blocksBackgroundTile,
  formatClearTime,
  isBgTileCode,
  isFgTileCode,
  isSolidTile,
  parseTileKey,
  tileKey,
} from '../types/game';
import {
  THEME_PALETTES,
  drawBgTile,
  drawFgTile,
  drawParallaxBackdrop,
  drawTile,
} from '../engine/autotile';
import {
  LocalPlayer,
  Particle,
  createLocalPlayer,
  drawCharacter,
  findSpawnPoint,
  getTargetAngleForGravity,
  resetPlayerToStart,
  spawnParticles,
  stepPlayerPhysics,
} from '../engine/physics';
import { PixelShaderCompositor } from '../engine/pixelShader';
import { soundFX } from '../engine/sound';
import { formatSupabaseError } from '../lib/supabase';
import {
  clearLocalLevelDraft,
  getLevelById,
  isLocalOnlyLevelId,
  readLocalOfflineLevels,
  sanitizeBgTilesMap,
  sanitizeDoorTargetsMap,
  sanitizeFgTilesMap,
  sanitizeLevelHeight,
  sanitizeLevelWidth,
  sanitizeTilesMap,
  sanitizeTimeLimitSec,
  saveLevelTiles,
  saveLocalLevelDraft,
  saveLocalOfflineLevel,
  setLevelAllowCollab,
  shiftTileMapVertically,
  submitFastestClear,
  subscribeToLevelDocument,
  updateLevelHeight,
  updateLevelSettings,
  updateLevelWidth,
} from '../lib/levelService';
import { MultiplayerSession, SquirtEvent, TransportMode } from '../lib/multiplayer';
import { PerfMode } from '../lib/preferences';
import {
  NO_GPU_SKY_COLORS,
  createNoGpuPlayerElement,
  renderNoGpuTilesToDom,
  updateNoGpuPlayerDom,
} from '../engine/noGpuDom';
import { TileSwatch } from './TileSwatch';
import {
  Anchor,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BoxSelect,
  Check,
  DoorOpen,
  Droplets,
  Eraser,
  Hammer,
  Lock,
  Minus,
  Move,
  Paintbrush,
  Play,
  Plus,
  RotateCcw,
  Save,
  Settings,
  Share2,
  Sparkles,
  Timer,
  TimerOff,
  Trash2,
  Trophy,
  Undo2,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

const MIN_BRUSH_SIZE = 1;
const MAX_BRUSH_SIZE = 7;
const SINGLE_TILE_ONLY_TOOLS = new Set<EditorTool>(['st', 'go', 'ld', 'select']);

interface UndoEntry {
  x: number;
  y: number;
  layer: TileLayer;
  prev: AnyTileCode | null;
  prevDoorTarget?: LevelDoorTarget | null;
}

interface SelectionTileCell {
  rx: number;
  ry: number;
  fg?: TileCode;
  bg?: BgTileCode;
  cover?: FgTileCode;
  doorTarget?: LevelDoorTarget;
}

interface EditorSelection {
  origX: number;
  origY: number;
  w: number;
  h: number;
  x: number;
  y: number;
  floating: boolean;
  cells: SelectionTileCell[];
}

interface SelectionUiSummary {
  x: number;
  y: number;
  w: number;
  h: number;
  floating: boolean;
  moved: boolean;
  tileCount: number;
}

function getEffectiveBrushSize(tool: EditorTool, brushSize: number): number {
  if (SINGLE_TILE_ONLY_TOOLS.has(tool)) return 1;
  return Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, Math.round(brushSize)));
}

function getBrushFootprint(
  cx: number,
  cy: number,
  size: number,
  levelWidth: number,
  levelHeight: number
): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cells: Array<{ x: number; y: number }>;
} {
  const clampedSize = Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, size));
  const halfLow = Math.floor((clampedSize - 1) / 2);
  const rawMinX = cx - halfLow;
  const rawMinY = cy - halfLow;
  const minX = Math.max(0, rawMinX);
  const maxX = Math.min(levelWidth - 1, rawMinX + clampedSize - 1);
  const minY = Math.max(0, rawMinY);
  const maxY = Math.min(levelHeight - 1, rawMinY + clampedSize - 1);
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      cells.push({ x, y });
    }
  }
  return { minX, maxX, minY, maxY, cells };
}

interface GameWorkspaceProps {
  initialLevel: LevelRecord;
  profile: PlayerProfile;
  managedAccountIds?: string[];
  startInPlayMode: boolean;
  perfMode: PerfMode;
  squirtGunEnabled?: boolean;
  grappleGunEnabled?: boolean;
  ignoreTimeLimit?: boolean;
  adminMenuOpen?: boolean;
  activeDoorTarget?: LevelDoorTarget | null;
  onOpenAdminMenu?: () => void;
  onWarpToLevel?: (level: LevelRecord) => void;
  onRegisterEquipLevelDoor?: (handler: ((level: LevelRecord) => void) | null) => void;
  onExitLobby: () => void;
}

interface HudTelemetry {
  runTime: number;
  coins: number;
  totalCoins: number;
  deaths: number;
  gravX: number;
  gravY: number;
  finished: boolean;
  failed: boolean;
  finishTime: number;
}

const EMOTE_OPTIONS = ['Hi!', 'Nice!', 'Test!', 'Here!', 'GG!'];
const THEME_OPTIONS: Array<{ id: LevelTheme; label: string }> = [
  { id: 'meadow', label: 'Meadow' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'twilight', label: 'Twilight' },
  { id: 'alpine', label: 'Alpine' },
];
const LEVEL_LENGTH_PRESETS = [32, 64, 128, 192, 256];
const CAMERA_ZOOM = 1.5;

/**
 * Flood-fills the connected cluster of secret foreground blocks currently overlapping the player
 * so walking into any secret area smoothly reveals the whole hidden alcove.
 */
function computeRevealedFgKeys(
  player: LocalPlayer,
  fgTiles: Record<string, FgTileCode>
): Set<string> {
  const revealed = new Set<string>();
  const minTx = Math.floor((player.x - player.halfW) / TILE_SIZE);
  const maxTx = Math.floor((player.x + player.halfW) / TILE_SIZE);
  const minTy = Math.floor((player.y - player.halfH) / TILE_SIZE);
  const maxTy = Math.floor((player.y + player.halfH) / TILE_SIZE);

  const queue: Array<[number, number]> = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const k = tileKey(tx, ty);
      if (fgTiles[k] && !revealed.has(k)) {
        revealed.add(k);
        queue.push([tx, ty]);
      }
    }
  }

  let head = 0;
  while (head < queue.length) {
    const [cx, cy] = queue[head++];
    const neighbors: Array<[number, number]> = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1],
    ];
    for (const [nx, ny] of neighbors) {
      const nk = tileKey(nx, ny);
      if (fgTiles[nk] && !revealed.has(nk)) {
        revealed.add(nk);
        queue.push([nx, ny]);
      }
    }
  }
  return revealed;
}

interface WaterDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  radius: number;
  ownerUid: string;
  gravX: number;
  gravY: number;
  beam?: boolean;
}

interface WaterBeamEffect {
  points: Array<{ x: number; y: number }>;
  life: number;
  maxLife: number;
}

const GRAPPLE_MAX_RANGE = 480;
const GRAPPLE_MIN_LENGTH = 26;
const GRAPPLE_HOOK_SPEED = 1320;
const GRAPPLE_RETRACT_SPEED = 1650;

interface GrappleState {
  phase: 'flying' | 'latched' | 'retracting';
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  length: number;
  anchorTx: number;
  anchorTy: number;
  whipTime: number;
  deathsAtStart: number;
}

function drawSquirtGun(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  aimAngle: number,
  recoil: number,
  lowSpec: boolean
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(aimAngle);
  const flipY = Math.cos(aimAngle) < 0 ? -1 : 1;
  ctx.scale(1, flipY);
  const kick = -recoil * 3.2;

  if (lowSpec) {
    ctx.fillStyle = '#06b6d4';
    ctx.fillRect(4 + kick, -4, 15, 7);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(18 + kick, -3, 4, 5);
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(7 + kick, 3, 4, 6);
    ctx.restore();
    return;
  }

  // Grip handle
  ctx.fillStyle = '#0284c7';
  ctx.beginPath();
  ctx.roundRect(6 + kick, 2, 5, 8, 2);
  ctx.fill();

  // Translucent top water tank
  ctx.fillStyle = '#38bdf8';
  ctx.strokeStyle = '#bae6fd';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(6 + kick, -8.5, 9, 4.5, 2);
  ctx.fill();
  ctx.stroke();

  // Main neon squirt-gun body
  ctx.fillStyle = '#06b6d4';
  ctx.strokeStyle = '#083344';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(4 + kick, -4.5, 15, 7, 2.5);
  ctx.fill();
  ctx.stroke();

  // Bright yellow trigger + nozzle tip
  ctx.fillStyle = '#facc15';
  ctx.fillRect(11 + kick, 2.2, 2.5, 3);
  ctx.beginPath();
  ctx.roundRect(18 + kick, -3.2, 4.5, 4.4, 1.5);
  ctx.fill();

  ctx.restore();
}

function drawWaterDrop(
  ctx: CanvasRenderingContext2D,
  drop: WaterDrop,
  lowSpec: boolean
): void {
  const alpha = Math.max(0.15, Math.min(1, drop.life / Math.max(0.1, drop.maxLife * 0.45)));
  if (lowSpec) {
    ctx.fillStyle = drop.beam ? '#e0f2fe' : '#38bdf8';
    const sz = drop.beam ? 5 : 4;
    ctx.fillRect(drop.x - sz * 0.5, drop.y - sz * 0.5, sz, sz);
    return;
  }
  const speed = Math.hypot(drop.vx, drop.vy);
  const angle = Math.atan2(drop.vy, drop.vx);
  const stretch = drop.beam
    ? 1.8 + Math.min(2.2, speed / 340)
    : 1 + Math.min(0.85, speed / 420);

  ctx.save();
  ctx.translate(drop.x, drop.y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;

  ctx.fillStyle = drop.beam ? '#7dd3fc' : '#38bdf8';
  ctx.beginPath();
  ctx.ellipse(0, 0, drop.radius * stretch, drop.radius * (drop.beam ? 0.62 : 0.78), 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = drop.beam ? '#ffffff' : '#e0f2fe';
  ctx.beginPath();
  ctx.arc(drop.radius * 0.25, -drop.radius * 0.22, drop.radius * 0.34, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawWaterBeam(
  ctx: CanvasRenderingContext2D,
  beam: WaterBeamEffect,
  lowSpec: boolean
): void {
  if (beam.points.length < 2) return;
  const ratio = Math.max(0, Math.min(1, beam.life / beam.maxLife));
  const thickness = 0.45 + ratio * 0.75;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(beam.points[0].x, beam.points[0].y);
    for (let i = 1; i < beam.points.length; i++) {
      ctx.lineTo(beam.points[i].x, beam.points[i].y);
    }
  };

  if (lowSpec) {
    ctx.globalAlpha = ratio * 0.85;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 6 * thickness;
    tracePath();
    ctx.stroke();

    ctx.globalAlpha = ratio;
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 2.2 * thickness;
    tracePath();
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Outer pressurized mist sheath
  ctx.globalAlpha = ratio * 0.32;
  ctx.strokeStyle = '#06b6d4';
  ctx.lineWidth = 14 * thickness;
  tracePath();
  ctx.stroke();

  // Main high-pressure hydro stream
  ctx.globalAlpha = ratio * 0.85;
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 7.5 * thickness;
  tracePath();
  ctx.stroke();

  // Intense bright white-cyan core
  ctx.globalAlpha = Math.min(1, ratio * 1.15);
  ctx.strokeStyle = '#f0f9ff';
  ctx.lineWidth = 2.8 * thickness;
  tracePath();
  ctx.stroke();

  ctx.restore();
}

function drawGrappleGun(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  aimAngle: number,
  recoil: number,
  hookLoaded: boolean,
  lowSpec: boolean
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(aimAngle);
  const flipY = Math.cos(aimAngle) < 0 ? -1 : 1;
  ctx.scale(1, flipY);
  const kick = -recoil * 3.5;

  if (lowSpec) {
    ctx.fillStyle = '#475569';
    ctx.fillRect(4 + kick, -4, 15, 7);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(8 + kick, -3, 6, 5);
    if (hookLoaded) {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(19 + kick, -4, 4, 7);
    }
    ctx.restore();
    return;
  }

  // Grip handle
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.roundRect(5 + kick, 2, 5, 8, 2);
  ctx.fill();

  // Heavy steel launcher body
  ctx.fillStyle = '#475569';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(3 + kick, -4.5, 16, 7.5, 2);
  ctx.fill();
  ctx.stroke();

  // Safety-orange stripe & winch spool
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.arc(10 + kick, -5.5, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fde047';
  ctx.beginPath();
  ctx.arc(10 + kick, -5.5, 1.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fb923c';
  ctx.fillRect(12 + kick, -2.5, 5, 3);

  // Loaded 3-prong steel claw in muzzle
  if (hookLoaded) {
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(19 + kick, -0.8);
    ctx.lineTo(24 + kick, -0.8);
    ctx.moveTo(21.5 + kick, -0.8);
    ctx.lineTo(19 + kick, -4.5);
    ctx.moveTo(21.5 + kick, -0.8);
    ctx.lineTo(19 + kick, 3);
    ctx.stroke();
  }

  ctx.restore();
}

function sampleGrappleRopePoints(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  ropeLength: number,
  gravX: number,
  gravY: number,
  whipTime: number,
  segments: number
): Array<{ x: number; y: number }> {
  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy) || 1;
  const perpX = -dy / dist;
  const perpY = dx / dist;

  // Natural catenary sag when slack + subtle launch whip ripple
  const slack = Math.max(0, ropeLength - dist);
  const sagMag = Math.min(44, Math.sqrt(Math.max(0, ropeLength * ropeLength - dist * dist)) * 0.22);
  const whipAmp = whipTime > 0 ? Math.min(8, whipTime * 18) : 0;

  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const arch = Math.sin(t * Math.PI);
    const wave = whipAmp > 0 ? Math.sin(t * Math.PI * 3 - whipTime * 32) * arch * whipAmp : 0;
    const sag = slack > 2 ? arch * sagMag : 0;
    pts.push({
      x: startX + dx * t + gravX * sag + perpX * wave,
      y: startY + dy * t + gravY * sag + perpY * wave,
    });
  }
  return pts;
}

function drawGrappleRopeAndHook(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  hookAngle: number,
  ropeLength: number,
  gravX: number,
  gravY: number,
  whipTime: number,
  latched: boolean,
  lowSpec: boolean
): void {
  const pts = sampleGrappleRopePoints(
    startX,
    startY,
    endX,
    endY,
    ropeLength,
    gravX,
    gravY,
    whipTime,
    lowSpec ? 6 : 14
  );

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
  };

  // Dark steel outer cable outline
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = lowSpec ? 3.5 : 4.2;
  trace();
  ctx.stroke();

  // Inner braided rope cable (warm steel/amber tint when taut)
  ctx.strokeStyle = latched ? '#fbbf24' : '#cbd5e1';
  ctx.lineWidth = lowSpec ? 1.8 : 2.1;
  trace();
  ctx.stroke();

  // 3-prong grapple claw at hook tip
  ctx.translate(endX, endY);
  ctx.rotate(hookAngle);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.moveTo(-4, 0);
  ctx.lineTo(4, 0);
  ctx.moveTo(2, 0);
  ctx.lineTo(-4, -6);
  ctx.moveTo(2, 0);
  ctx.lineTo(-4, 6);
  ctx.stroke();

  ctx.strokeStyle = latched ? '#f97316' : '#f1f5f9';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-4, 0);
  ctx.lineTo(4, 0);
  ctx.moveTo(2, 0);
  ctx.lineTo(-4, -6);
  ctx.moveTo(2, 0);
  ctx.lineTo(-4, 6);
  ctx.stroke();

  ctx.restore();
}

export const GameWorkspace: React.FC<GameWorkspaceProps> = ({
  initialLevel,
  profile,
  managedAccountIds = [],
  startInPlayMode,
  perfMode,
  squirtGunEnabled = false,
  grappleGunEnabled = false,
  ignoreTimeLimit = false,
  adminMenuOpen = false,
  activeDoorTarget = null,
  onOpenAdminMenu,
  onWarpToLevel,
  onRegisterEquipLevelDoor,
  onExitLobby,
}) => {
  const lowSpec = perfMode === 'low';
  const noGpu = perfMode === 'nogpu';
  const [levelMeta, setLevelMeta] = useState<LevelRecord>(initialLevel);
  const isManagedFriendLevel = managedAccountIds.includes(levelMeta.ownerId);
  const isManagersOwnLevel = Boolean(
    profile.isManagedAccount && profile.managerId && levelMeta.ownerId === profile.managerId
  );
  const isOwner = levelMeta.ownerId === profile.uid || isManagedFriendLevel;
  const canEdit = !isManagersOwnLevel && (isOwner || (levelMeta.isPublic && levelMeta.allowCollab));

  const [mode, setMode] = useState<PlayMode>(
    startInPlayMode || !canEdit ? 'play' : 'build'
  );
  const [selectedTool, setSelectedTool] = useState<EditorTool>('g');
  const [brushSize, setBrushSize] = useState<number>(1);
  const [selectionUi, setSelectionUi] = useState<SelectionUiSummary | null>(null);
  const [paletteTab, setPaletteTab] = useState<
    'terrain' | 'gravity' | 'interactive' | 'background' | 'foreground'
  >('terrain');
  const [shaderMode, setShaderMode] = useState<ShaderMode>('subtle');
  const [muted, setMuted] = useState<boolean>(soundFX.isMuted());
  const [saveStatus, setSaveStatus] = useState<'saved' | 'dirty' | 'saving'>('saved');
  const [transport, setTransport] = useState<TransportMode>('connecting');
  const [onlinePeers, setOnlinePeers] = useState<RemotePlayer[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  const isVertical = Boolean(levelMeta.isVertical);
  // Settings form state
  const [editTitle, setEditTitle] = useState(initialLevel.title);
  const [editTheme, setEditTheme] = useState<LevelTheme>(initialLevel.theme);
  const [editWidth, setEditWidth] = useState<number>(sanitizeLevelWidth(initialLevel.width));
  const [editHeight, setEditHeight] = useState<number>(
    sanitizeLevelHeight(initialLevel.height, Boolean(initialLevel.isVertical))
  );
  const [editPublic, setEditPublic] = useState(initialLevel.isPublic);
  const [editCollab, setEditCollab] = useState(initialLevel.allowCollab);
  const [editRequireAllCoins, setEditRequireAllCoins] = useState(
    Boolean(initialLevel.requireAllCoins)
  );
  const [editAllowDoubleJump, setEditAllowDoubleJump] = useState(
    Boolean(initialLevel.allowDoubleJump)
  );
  const [editTimeLimitEnabled, setEditTimeLimitEnabled] = useState(
    initialLevel.timeLimitSec != null && initialLevel.timeLimitSec > 0
  );
  const [editTimeLimitSec, setEditTimeLimitSec] = useState(
    String(initialLevel.timeLimitSec ?? 30)
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [resizingWidth, setResizingWidth] = useState(false);
  const [togglingCollab, setTogglingCollab] = useState(false);
  const [newRecordAchieved, setNewRecordAchieved] = useState(false);

  const [hud, setHud] = useState<HudTelemetry>({
    runTime: 0,
    coins: 0,
    totalCoins: Object.values(initialLevel.tiles).filter((c) => c === 'c').length,
    deaths: 0,
    gravX: 0,
    gravY: 1,
    finished: false,
    failed: false,
    finishTime: 0,
  });

  // Isolated engine refs so React state never disrupts the simulation
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<PixelShaderCompositor | null>(null);

  // Pure-CPU HTML/DOM refs used exclusively in No GPU Mode (ZERO <canvas> / WebGL)
  const noGpuViewportRef = useRef<HTMLDivElement | null>(null);
  const noGpuWorldRef = useRef<HTMLDivElement | null>(null);
  const noGpuTilesRef = useRef<HTMLDivElement | null>(null);
  const noGpuRemotesRef = useRef<HTMLDivElement | null>(null);
  const noGpuPlayerContainerRef = useRef<HTMLDivElement | null>(null);
  const noGpuEffectsRef = useRef<HTMLDivElement | null>(null);
  const noGpuHoverRef = useRef<HTMLDivElement | null>(null);
  const noGpuSelectionGhostRef = useRef<HTMLDivElement | null>(null);
  const noGpuSelectionPreviewRef = useRef<HTMLDivElement | null>(null);
  const noGpuSelectionBoxRef = useRef<HTMLDivElement | null>(null);
  const tileVersionRef = useRef<number>(1);

  const tilesRef = useRef<Record<string, TileCode>>({ ...initialLevel.tiles });
  const bgTilesRef = useRef<Record<string, BgTileCode>>({ ...(initialLevel.bgTiles ?? {}) });
  const fgTilesRef = useRef<Record<string, FgTileCode>>({ ...(initialLevel.fgTiles ?? {}) });
  const doorTargetsRef = useRef<Record<string, LevelDoorTarget>>({
    ...(initialLevel.doorTargets ?? {}),
  });
  const activeDoorTargetRef = useRef<LevelDoorTarget | null>(activeDoorTarget);
  const squirtGunEnabledRef = useRef<boolean>(squirtGunEnabled);
  const grappleGunEnabledRef = useRef<boolean>(grappleGunEnabled);
  const ignoreTimeLimitRef = useRef<boolean>(ignoreTimeLimit);
  const adminMenuOpenRef = useRef<boolean>(adminMenuOpen);
  const onWarpToLevelRef = useRef(onWarpToLevel);
  const warpingRef = useRef<boolean>(false);
  const mouseWorldRef = useRef<{ x: number; y: number } | null>(null);
  const waterDropsRef = useRef<WaterDrop[]>([]);
  const waterBeamsRef = useRef<WaterBeamEffect[]>([]);
  const squirtRecoilRef = useRef<number>(0);
  const grappleRef = useRef<GrappleState | null>(null);
  const grappleRecoilRef = useRef<number>(0);
  const spaceJustPressedRef = useRef<boolean>(false);
  const lastWaterKbAtRef = useRef<number>(0);
  const lastWaterBeamKbAtRef = useRef<number>(0);
  const lastRemoteSplashSoundRef = useRef<number>(0);

  const fgAlphaMapRef = useRef<Map<string, number>>(new Map());
  const totalCoinsRef = useRef<number>(
    Object.values(initialLevel.tiles).filter((c) => c === 'c').length
  );
  const requireAllCoinsRef = useRef<boolean>(Boolean(initialLevel.requireAllCoins));
  const allowDoubleJumpRef = useRef<boolean>(Boolean(initialLevel.allowDoubleJump));
  const timeLimitSecRef = useRef<number | null>(initialLevel.timeLimitSec ?? null);
  const levelWidthRef = useRef<number>(
    initialLevel.isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(initialLevel.width)
  );
  const levelHeightRef = useRef<number>(
    sanitizeLevelHeight(initialLevel.height, Boolean(initialLevel.isVertical))
  );
  const isVerticalRef = useRef<boolean>(Boolean(initialLevel.isVertical));
  const themeRef = useRef<LevelTheme>(initialLevel.theme);
  const modeRef = useRef<PlayMode>(mode);
  const selectedToolRef = useRef<EditorTool>(selectedTool);
  const brushSizeRef = useRef<number>(brushSize);
  const lastWheelBrushRef = useRef<number>(0);
  const shaderModeRef = useRef<ShaderMode>(shaderMode);
  const canEditRef = useRef<boolean>(canEdit);
  const allowCollabRef = useRef<boolean>(Boolean(initialLevel.allowCollab));
  const ownerIdRef = useRef<string>(initialLevel.ownerId);
  const lastGoalLockedNoticeRef = useRef<number>(0);
  const lastBlockedNoticeRef = useRef<number>(0);

  const playerRef = useRef<LocalPlayer>(createLocalPlayer(initialLevel.tiles));
  const remotePlayersRef = useRef<Map<string, RemotePlayer>>(new Map());
  const remoteVisualsRef = useRef<Map<string, { x: number; y: number; angle: number }>>(new Map());
  const particlesRef = useRef<Particle[]>([]);
  const springTimersRef = useRef<Map<string, number>>(new Map());
  const tilePopTimersRef = useRef<Map<string, number>>(new Map());
  const undoStackRef = useRef<UndoEntry[][]>([]);
  const activeUndoBatchRef = useRef<UndoEntry[] | null>(null);
  const strokeVisitedCellsRef = useRef<Set<string>>(new Set());

  const cameraRef = useRef({
    x: Math.max(0, findSpawnPoint(initialLevel.tiles).x - 240),
    y: Math.max(0, findSpawnPoint(initialLevel.tiles).y - 180),
    shake: 0,
  });

  const hoverTileRef = useRef<{ x: number; y: number } | null>(null);
  const selectionRef = useRef<EditorSelection | null>(null);
  const selectionPreviewVersionRef = useRef<number>(0);
  const commitSelectionRef = useRef<((opts?: { keepSelection?: boolean; persistNow?: boolean }) => void) | null>(null);
  const pointerStateRef = useRef<{
    painting: boolean;
    erasing: boolean;
    panning: boolean;
    selectMode: 'none' | 'marquee' | 'move';
    selectAnchorX: number;
    selectAnchorY: number;
    grabOffsetX: number;
    grabOffsetY: number;
    lastMouseX: number;
    lastMouseY: number;
    lastPaintedKey: string | null;
  }>({
    painting: false,
    erasing: false,
    panning: false,
    selectMode: 'none',
    selectAnchorX: 0,
    selectAnchorY: 0,
    grabOffsetX: 0,
    grabOffsetY: 0,
    lastMouseX: 0,
    lastMouseY: 0,
    lastPaintedKey: null,
  });

  const keysHeldRef = useRef<Set<string>>(new Set());
  const jumpJustPressedRef = useRef<boolean>(false);
  const localEmoteRef = useRef<{ text: string; until: number } | null>(null);

  const mpSessionRef = useRef<MultiplayerSession | null>(null);
  const transportRef = useRef<TransportMode>('connecting');
  const saveTimerRef = useRef<number | null>(null);
  const maxWaitTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef<boolean>(false);
  const pendingSaveAfterFlightRef = useRef<boolean>(false);
  const localDirtyRef = useRef<boolean>(false);
  const lastSavedVersionRef = useRef<number>(0);
  const quotaHaltedRef = useRef<boolean>(false);
  const noticeTimerRef = useRef<number | null>(null);

  // Sync refs with UI state
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    selectedToolRef.current = selectedTool;
  }, [selectedTool]);
  useEffect(() => {
    brushSizeRef.current = brushSize;
  }, [brushSize]);

  const updateBrushSize = useCallback((nextOrUpdater: number | ((prev: number) => number)) => {
    setBrushSize((prev) => {
      const raw = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
      const clamped = Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, Math.round(raw)));
      brushSizeRef.current = clamped;
      return clamped;
    });
  }, []);
  useEffect(() => {
    shaderModeRef.current = shaderMode;
  }, [shaderMode]);
  useEffect(() => {
    canEditRef.current = canEdit;
  }, [canEdit]);
  useEffect(() => {
    allowCollabRef.current = Boolean(levelMeta.allowCollab);
    ownerIdRef.current = levelMeta.ownerId;
  }, [levelMeta.allowCollab, levelMeta.ownerId]);
  useEffect(() => {
    themeRef.current = levelMeta.theme;
  }, [levelMeta.theme]);
  useEffect(() => {
    requireAllCoinsRef.current = Boolean(levelMeta.requireAllCoins);
  }, [levelMeta.requireAllCoins]);
  useEffect(() => {
    allowDoubleJumpRef.current = Boolean(levelMeta.allowDoubleJump);
  }, [levelMeta.allowDoubleJump]);
  useEffect(() => {
    timeLimitSecRef.current = levelMeta.timeLimitSec ?? null;
  }, [levelMeta.timeLimitSec]);
  useEffect(() => {
    const vert = Boolean(levelMeta.isVertical);
    isVerticalRef.current = vert;
    levelWidthRef.current = vert ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(levelMeta.width);
    levelHeightRef.current = sanitizeLevelHeight(levelMeta.height, vert);
  }, [levelMeta.width, levelMeta.height, levelMeta.isVertical]);
  useEffect(() => {
    activeDoorTargetRef.current = activeDoorTarget;
  }, [activeDoorTarget]);
  useEffect(() => {
    squirtGunEnabledRef.current = squirtGunEnabled;
  }, [squirtGunEnabled]);
  useEffect(() => {
    grappleGunEnabledRef.current = grappleGunEnabled;
    if (!grappleGunEnabled) {
      grappleRef.current = null;
    }
  }, [grappleGunEnabled]);
  useEffect(() => {
    ignoreTimeLimitRef.current = ignoreTimeLimit;
    if (ignoreTimeLimit && playerRef.current.failed) {
      playerRef.current.failed = false;
      setHud((prev) => (prev.failed ? { ...prev, failed: false } : prev));
    }
  }, [ignoreTimeLimit]);
  useEffect(() => {
    adminMenuOpenRef.current = adminMenuOpen;
    if (adminMenuOpen) {
      keysHeldRef.current.clear();
      pointerStateRef.current.painting = false;
      pointerStateRef.current.erasing = false;
      pointerStateRef.current.panning = false;
    }
  }, [adminMenuOpen]);
  useEffect(() => {
    onWarpToLevelRef.current = onWarpToLevel;
  }, [onWarpToLevel]);

  // Immediately exit Build Mode if the level creator disables editing for other players
  useEffect(() => {
    if (!canEdit && mode === 'build') {
      commitSelectionRef.current?.({ keepSelection: false });
      modeRef.current = 'play';
      setMode('play');
      pointerStateRef.current.painting = false;
      pointerStateRef.current.erasing = false;
      pointerStateRef.current.selectMode = 'none';
      grappleRef.current = null;
      resetPlayerToStart(playerRef.current, tilesRef.current);
      setBannerNotice('The level creator turned off editing for other players.');
    }
  }, [canEdit, mode]);

  const recountCoins = useCallback(() => {
    let count = 0;
    for (const v of Object.values(tilesRef.current)) {
      if (v === 'c') count += 1;
    }
    totalCoinsRef.current = count;
  }, []);

  const showNotice = useCallback((text: string) => {
    setBannerNotice(text);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setBannerNotice(null);
    }, 2800);
  }, []);

  const persistTilesNow = useCallback(async () => {
    if (!canEditRef.current) return;
    if (selectionRef.current?.floating) {
      commitSelectionRef.current?.({ keepSelection: true });
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (maxWaitTimerRef.current !== null) {
      window.clearTimeout(maxWaitTimerRef.current);
      maxWaitTimerRef.current = null;
    }
    if (tileVersionRef.current === lastSavedVersionRef.current && !localDirtyRef.current) {
      return;
    }
    if (saveInFlightRef.current) {
      pendingSaveAfterFlightRef.current = true;
      return;
    }

    const versionAtStart = tileVersionRef.current;
    const tilesSnapshot = { ...tilesRef.current };
    const bgTilesSnapshot = { ...bgTilesRef.current };
    const fgTilesSnapshot = { ...fgTilesRef.current };
    const doorTargetsSnapshot = { ...doorTargetsRef.current };

    // Local-only offline levels or quota-halted sessions save straight to browser localStorage
    if (isLocalOnlyLevelId(initialLevel.id) || quotaHaltedRef.current) {
      saveLocalLevelDraft(
        initialLevel.id,
        tilesSnapshot,
        bgTilesSnapshot,
        levelWidthRef.current,
        fgTilesSnapshot,
        doorTargetsSnapshot,
        levelHeightRef.current,
        isVerticalRef.current
      );
      if (isLocalOnlyLevelId(initialLevel.id)) {
        setLevelMeta((prev) => {
          const updated: LevelRecord = {
            ...prev,
            width: levelWidthRef.current,
            height: levelHeightRef.current,
            isVertical: isVerticalRef.current,
            tiles: tilesSnapshot,
            bgTiles: bgTilesSnapshot,
            fgTiles: fgTilesSnapshot,
            doorTargets: doorTargetsSnapshot,
            bestTimeMs: null,
            bestTimePlayerId: null,
            bestTimePlayerName: null,
          };
          saveLocalOfflineLevel(profile.uid, updated);
          return updated;
        });
      }
      lastSavedVersionRef.current = versionAtStart;
      localDirtyRef.current = false;
      setSaveStatus('saved');
      return;
    }

    saveInFlightRef.current = true;
    setSaveStatus('saving');
    try {
      await saveLevelTiles(
        initialLevel.id,
        tilesSnapshot,
        bgTilesSnapshot,
        levelWidthRef.current,
        fgTilesSnapshot,
        doorTargetsSnapshot,
        levelHeightRef.current,
        isVerticalRef.current
      );
      clearLocalLevelDraft(initialLevel.id);
      lastSavedVersionRef.current = versionAtStart;
      const hasNewerEdits = tileVersionRef.current !== versionAtStart;
      if (!hasNewerEdits) {
        localDirtyRef.current = false;
        setSaveStatus('saved');
      } else {
        pendingSaveAfterFlightRef.current = true;
      }
      setLevelMeta((prev) =>
        prev.bestTimeMs == null
          ? prev
          : {
              ...prev,
              bestTimeMs: null,
              bestTimePlayerId: null,
              bestTimePlayerName: null,
            }
      );
    } catch (err) {
      saveLocalLevelDraft(
        initialLevel.id,
        tilesSnapshot,
        bgTilesSnapshot,
        levelWidthRef.current,
        fgTilesSnapshot,
        doorTargetsSnapshot
      );
      setSaveStatus('dirty');
      showNotice(formatSupabaseError(err, 'Could not save changes to server.'));
    } finally {
      saveInFlightRef.current = false;
      if (pendingSaveAfterFlightRef.current) {
        pendingSaveAfterFlightRef.current = false;
        void persistTilesNow();
      }
    }
  }, [initialLevel.id, profile.uid, showNotice]);

  const scheduleAutoSave = useCallback(() => {
    if (!canEditRef.current) return;
    localDirtyRef.current = true;
    setSaveStatus('dirty');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    // Live tile patches already broadcast instantly over WebSocket / Supabase Realtime,
    // so full-level Postgres saves debounce cleanly at 1.2s (or 2.0s over WS).
    const usingWs = transportRef.current === 'websocket';
    const debounceMs = isLocalOnlyLevelId(initialLevel.id) ? 500 : usingWs ? 2000 : 1200;
    saveTimerRef.current = window.setTimeout(() => {
      void persistTilesNow();
    }, debounceMs);

    if (!usingWs && !isLocalOnlyLevelId(initialLevel.id) && maxWaitTimerRef.current === null) {
      maxWaitTimerRef.current = window.setTimeout(() => {
        maxWaitTimerRef.current = null;
        if (localDirtyRef.current) {
          void persistTilesNow();
        }
      }, 3000);
    }
  }, [initialLevel.id, persistTilesNow]);

  const pushUndoEntry = useCallback((entry: UndoEntry) => {
    if (activeUndoBatchRef.current) {
      activeUndoBatchRef.current.push(entry);
    } else {
      undoStackRef.current.push([entry]);
      if (undoStackRef.current.length > 80) undoStackRef.current.shift();
    }
  }, []);

  const commitActiveUndoBatch = useCallback(() => {
    const batch = activeUndoBatchRef.current;
    activeUndoBatchRef.current = null;
    if (batch && batch.length > 0) {
      undoStackRef.current.push(batch);
      if (undoStackRef.current.length > 80) undoStackRef.current.shift();
    }
  }, []);

  const applyTileChange = useCallback(
    (
      tx: number,
      ty: number,
      nextCode: AnyTileCode | null,
      broadcast: boolean,
      layerOverride?: TileLayer,
      doorTargetOverride?: LevelDoorTarget | null,
      brushOpts?: { silent?: boolean; suppressBlockedNotice?: boolean; particleCount?: number }
    ): { status: 'changed' | 'blocked' | 'noop'; blockedReason?: string } => {
      if (tx < 0 || tx >= levelWidthRef.current || ty < 0 || ty >= levelHeightRef.current) {
        return { status: 'noop' };
      }
      const key = tileKey(tx, ty);
      const playAudio = broadcast && !brushOpts?.silent;
      const showBlocked = broadcast && !brushOpts?.suppressBlockedNotice;
      const particleCount = brushOpts?.particleCount ?? 6;

      // Determine target layer ('cover' secret foreground, 'fg' main layer, or 'bg' background wall)
      let targetLayer: TileLayer;
      if (nextCode === null) {
        if (layerOverride) {
          targetLayer = layerOverride;
        } else if (fgTilesRef.current[key]) {
          // Erase topmost layer first: secret foreground -> main tile -> background wall
          targetLayer = 'cover';
        } else if (tilesRef.current[key]) {
          targetLayer = 'fg';
        } else if (bgTilesRef.current[key]) {
          targetLayer = 'bg';
        } else {
          return { status: 'noop' };
        }
      } else if (isFgTileCode(nextCode)) {
        targetLayer = 'cover';
      } else if (isBgTileCode(nextCode)) {
        targetLayer = 'bg';
      } else {
        targetLayer = 'fg';
      }

      if (targetLayer === 'cover') {
        const currentCover = fgTilesRef.current[key] ?? null;
        const nextCover = nextCode as FgTileCode | null;
        if (currentCover === nextCover) return { status: 'noop' };

        // Secret foreground blocks can hide empty corridors, bridges, coins, gravity fields, and background walls,
        // but cannot share a cell with solid full-block terrain.
        if (nextCover !== null && isSolidTile(tilesRef.current[key])) {
          const reason = 'Erase the solid block first to place a secret foreground block here.';
          if (showBlocked && performance.now() - lastBlockedNoticeRef.current > 1600) {
            lastBlockedNoticeRef.current = performance.now();
            showNotice(reason);
          }
          return { status: 'blocked', blockedReason: reason };
        }

        if (
          nextCover !== null &&
          currentCover === null &&
          Object.keys(fgTilesRef.current).length >= MAX_TILES_PER_LEVEL
        ) {
          const reason = `Foreground block limit reached (${MAX_TILES_PER_LEVEL}).`;
          if (showBlocked) showNotice(reason);
          return { status: 'blocked', blockedReason: reason };
        }

        if (broadcast) {
          pushUndoEntry({ x: tx, y: ty, layer: 'cover', prev: currentCover });
        }

        if (nextCover === null) {
          delete fgTilesRef.current[key];
          fgAlphaMapRef.current.delete(key);
          tileVersionRef.current += 1;
          if (playAudio) soundFX.playEraseTile();
          if (!noGpu && particleCount > 0) {
            spawnParticles(
              particlesRef.current,
              tx * TILE_SIZE + 16,
              ty * TILE_SIZE + 16,
              particleCount,
              '#a78bfa',
              80,
              2.5
            );
          }
        } else {
          fgTilesRef.current[key] = nextCover;
          tileVersionRef.current += 1;
          if (!noGpu) tilePopTimersRef.current.set(`fg:${key}`, 1.0);
          if (playAudio) soundFX.playPlaceTile(nextCover);
          if (!noGpu && particleCount > 0) {
            spawnParticles(
              particlesRef.current,
              tx * TILE_SIZE + 16,
              ty * TILE_SIZE + 16,
              particleCount,
              '#c4b5fd',
              70,
              2.5
            );
          }
        }

        setLevelMeta((prev) =>
          prev.bestTimeMs == null
            ? prev
            : {
                ...prev,
                bestTimeMs: null,
                bestTimePlayerId: null,
                bestTimePlayerName: null,
              }
        );

        if (broadcast) {
          mpSessionRef.current?.sendTilePatch(tx, ty, nextCover, 'cover');
          scheduleAutoSave();
        }
        return { status: 'changed' };
      }

      if (targetLayer === 'bg') {
        const currentBg = bgTilesRef.current[key] ?? null;
        const nextBg = nextCode as BgTileCode | null;
        if (currentBg === nextBg) return { status: 'noop' };

        // Rule: Background blocks cannot share a cell with solid terrain blocks (Timber Bridges ARE allowed over background)
        if (nextBg !== null && blocksBackgroundTile(tilesRef.current[key])) {
          const reason = 'Erase the solid block first to place a background block here.';
          if (showBlocked && performance.now() - lastBlockedNoticeRef.current > 1600) {
            lastBlockedNoticeRef.current = performance.now();
            showNotice(reason);
          }
          return { status: 'blocked', blockedReason: reason };
        }

        if (
          nextBg !== null &&
          currentBg === null &&
          Object.keys(bgTilesRef.current).length >= MAX_TILES_PER_LEVEL
        ) {
          const reason = `Background block limit reached (${MAX_TILES_PER_LEVEL}).`;
          if (showBlocked) showNotice(reason);
          return { status: 'blocked', blockedReason: reason };
        }

        if (broadcast) {
          pushUndoEntry({ x: tx, y: ty, layer: 'bg', prev: currentBg });
        }

        if (nextBg === null) {
          delete bgTilesRef.current[key];
          tileVersionRef.current += 1;
          if (playAudio) soundFX.playEraseTile();
          if (!noGpu && particleCount > 0) {
            spawnParticles(
              particlesRef.current,
              tx * TILE_SIZE + 16,
              ty * TILE_SIZE + 16,
              Math.max(1, particleCount - 1),
              '#64748b',
              75,
              2.4
            );
          }
        } else {
          bgTilesRef.current[key] = nextBg;
          tileVersionRef.current += 1;
          if (!noGpu) tilePopTimersRef.current.set(`bg:${key}`, 1.0);
          if (playAudio) soundFX.playPlaceTile(nextBg);
          if (!noGpu && particleCount > 0) {
            spawnParticles(
              particlesRef.current,
              tx * TILE_SIZE + 16,
              ty * TILE_SIZE + 16,
              Math.max(1, particleCount - 1),
              '#94a3b8',
              65,
              2.2
            );
          }
        }

        setLevelMeta((prev) =>
          prev.bestTimeMs == null
            ? prev
            : {
                ...prev,
                bestTimeMs: null,
                bestTimePlayerId: null,
                bestTimePlayerName: null,
              }
        );

        if (broadcast) {
          mpSessionRef.current?.sendTilePatch(tx, ty, nextBg, 'bg');
          scheduleAutoSave();
        }
        return { status: 'changed' };
      }

      // === Main tile layer ('fg') ===
      const current = tilesRef.current[key] ?? null;
      const currentDoorTarget = doorTargetsRef.current[key] ?? null;
      const nextFg = nextCode as TileCode | null;
      const resolvedDoorTarget =
        nextFg === 'ld'
          ? doorTargetOverride !== undefined
            ? doorTargetOverride
            : activeDoorTargetRef.current
          : null;

      if (nextFg === 'ld' && !resolvedDoorTarget && broadcast) {
        const reason = 'Press Right Ctrl and pick a target level for the Level Door block first.';
        if (showBlocked && performance.now() - lastBlockedNoticeRef.current > 1600) {
          lastBlockedNoticeRef.current = performance.now();
          showNotice(reason);
        }
        return { status: 'blocked', blockedReason: reason };
      }

      const sameDoorTarget =
        nextFg !== 'ld' ||
        (currentDoorTarget?.levelId === resolvedDoorTarget?.levelId &&
          currentDoorTarget?.levelTitle === resolvedDoorTarget?.levelTitle);
      if (current === nextFg && sameDoorTarget) return { status: 'noop' };

      // Rule: Solid full-cell blocks cannot be placed on top of background blocks
      // (Timber Bridges, Interactive & Gravity Field blocks CAN be placed on top of background blocks)
      if (nextFg !== null && blocksBackgroundTile(nextFg) && bgTilesRef.current[key]) {
        const reason = 'Solid blocks cannot be placed on top of background blocks (bridges can!).';
        if (showBlocked && performance.now() - lastBlockedNoticeRef.current > 1600) {
          lastBlockedNoticeRef.current = performance.now();
          showNotice(reason);
        }
        return { status: 'blocked', blockedReason: reason };
      }

      // Solid full-cell blocks cannot overlap secret foreground cover blocks
      if (nextFg !== null && isSolidTile(nextFg) && fgTilesRef.current[key]) {
        const reason = 'Erase the secret foreground block first to place a solid block here.';
        if (showBlocked && performance.now() - lastBlockedNoticeRef.current > 1600) {
          lastBlockedNoticeRef.current = performance.now();
          showNotice(reason);
        }
        return { status: 'blocked', blockedReason: reason };
      }

      if (
        nextFg !== null &&
        current === null &&
        Object.keys(tilesRef.current).length >= MAX_TILES_PER_LEVEL
      ) {
        const reason = `Block limit reached (${MAX_TILES_PER_LEVEL}).`;
        if (showBlocked) showNotice(reason);
        return { status: 'blocked', blockedReason: reason };
      }

      // Keep spawn & goal unique when placing a new one
      if (nextFg === 'st' || nextFg === 'go') {
        for (const [k, v] of Object.entries(tilesRef.current)) {
          if (v === nextFg && k !== key) {
            delete tilesRef.current[k];
            const oldPos = parseTileKey(k);
            if (oldPos && broadcast) {
              mpSessionRef.current?.sendTilePatch(oldPos.x, oldPos.y, null, 'fg');
            }
          }
        }
      }

      if (broadcast) {
        pushUndoEntry({
          x: tx,
          y: ty,
          layer: 'fg',
          prev: current,
          prevDoorTarget: currentDoorTarget,
        });
      }

      if (nextFg === null) {
        delete tilesRef.current[key];
        delete doorTargetsRef.current[key];
        tileVersionRef.current += 1;
        if (playAudio) soundFX.playEraseTile();
        if (!noGpu && particleCount > 0) {
          spawnParticles(
            particlesRef.current,
            tx * TILE_SIZE + 16,
            ty * TILE_SIZE + 16,
            particleCount,
            '#94a3b8',
            85,
            2.6
          );
        }
      } else {
        tilesRef.current[key] = nextFg;
        if (nextFg === 'ld' && resolvedDoorTarget) {
          doorTargetsRef.current[key] = resolvedDoorTarget;
        } else {
          delete doorTargetsRef.current[key];
        }
        tileVersionRef.current += 1;
        if (!noGpu) tilePopTimersRef.current.set(key, 1.0);
        if (playAudio) soundFX.playPlaceTile(nextFg);
        if (!noGpu && particleCount > 0) {
          spawnParticles(
            particlesRef.current,
            tx * TILE_SIZE + 16,
            ty * TILE_SIZE + 16,
            particleCount,
            nextFg === 'ld' ? '#a78bfa' : '#e2e8f0',
            75,
            2.6
          );
        }
      }

      recountCoins();
      if (!broadcast && modeRef.current === 'play') {
        setHud((prev) =>
          prev.totalCoins === totalCoinsRef.current
            ? prev
            : { ...prev, totalCoins: totalCoinsRef.current }
        );
      }
      setLevelMeta((prev) =>
        prev.bestTimeMs == null
          ? prev
          : {
              ...prev,
              bestTimeMs: null,
              bestTimePlayerId: null,
              bestTimePlayerName: null,
            }
      );

      if (broadcast) {
        mpSessionRef.current?.sendTilePatch(
          tx,
          ty,
          nextFg,
          'fg',
          nextFg === 'ld' ? resolvedDoorTarget : null
        );
        scheduleAutoSave();
      }
      return { status: 'changed' };
    },
    [noGpu, pushUndoEntry, recountCoins, scheduleAutoSave, showNotice]
  );

  const applyBrushChange = useCallback(
    (cx: number, cy: number, nextCode: AnyTileCode | null) => {
      const toolForSize: EditorTool = nextCode === null ? 'erase' : nextCode;
      const effectiveSize = getEffectiveBrushSize(toolForSize, brushSizeRef.current);
      if (effectiveSize <= 1) {
        const cellKey = tileKey(cx, cy);
        if (strokeVisitedCellsRef.current.has(cellKey)) return;
        strokeVisitedCellsRef.current.add(cellKey);
        applyTileChange(cx, cy, nextCode, true);
        return;
      }

      const footprint = getBrushFootprint(
        cx,
        cy,
        effectiveSize,
        levelWidthRef.current,
        levelHeightRef.current
      );
      const particleCount = effectiveSize >= 5 ? 1 : effectiveSize >= 3 ? 2 : 4;
      let changedCount = 0;
      let blockedCount = 0;
      let firstBlockedReason: string | undefined;

      for (const cell of footprint.cells) {
        const cellKey = tileKey(cell.x, cell.y);
        if (strokeVisitedCellsRef.current.has(cellKey)) continue;
        strokeVisitedCellsRef.current.add(cellKey);
        const res = applyTileChange(cell.x, cell.y, nextCode, true, undefined, undefined, {
          silent: true,
          suppressBlockedNotice: true,
          particleCount,
        });
        if (res.status === 'changed') {
          changedCount += 1;
        } else if (res.status === 'blocked') {
          blockedCount += 1;
          if (!firstBlockedReason && res.blockedReason) {
            firstBlockedReason = res.blockedReason;
          }
        }
      }

      if (changedCount > 0) {
        if (nextCode === null) {
          soundFX.playEraseTile();
        } else {
          soundFX.playPlaceTile(nextCode);
        }
      } else if (blockedCount > 0 && firstBlockedReason) {
        if (performance.now() - lastBlockedNoticeRef.current > 1600) {
          lastBlockedNoticeRef.current = performance.now();
          showNotice(firstBlockedReason);
        }
      }
    },
    [applyTileChange, showNotice]
  );

  const countTilesInRect = useCallback((rx: number, ry: number, rw: number, rh: number): number => {
    let count = 0;
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) {
        const k = tileKey(x, y);
        if (tilesRef.current[k] || bgTilesRef.current[k] || fgTilesRef.current[k]) {
          count += 1;
        }
      }
    }
    return count;
  }, []);

  const syncSelectionUi = useCallback(() => {
    const sel = selectionRef.current;
    if (!sel) {
      setSelectionUi(null);
      return;
    }
    const tileCount = sel.floating ? sel.cells.length : countTilesInRect(sel.x, sel.y, sel.w, sel.h);
    setSelectionUi({
      x: sel.x,
      y: sel.y,
      w: sel.w,
      h: sel.h,
      floating: sel.floating,
      moved: sel.floating && (sel.x !== sel.origX || sel.y !== sel.origY),
      tileCount,
    });
  }, [countTilesInRect]);

  const liftSelectionIfNeeded = useCallback((): boolean => {
    const sel = selectionRef.current;
    if (!sel) return false;
    if (sel.floating) return true;

    const cells: SelectionTileCell[] = [];
    for (let ry = 0; ry < sel.h; ry++) {
      for (let rx = 0; rx < sel.w; rx++) {
        const tx = sel.origX + rx;
        const ty = sel.origY + ry;
        const k = tileKey(tx, ty);
        const fg = tilesRef.current[k];
        const bg = bgTilesRef.current[k];
        const cover = fgTilesRef.current[k];
        const doorTarget = doorTargetsRef.current[k];
        if (fg || bg || cover) {
          cells.push({
            rx,
            ry,
            ...(fg ? { fg } : {}),
            ...(bg ? { bg } : {}),
            ...(cover ? { cover } : {}),
            ...(fg === 'ld' && doorTarget ? { doorTarget: { ...doorTarget } } : {}),
          });
          delete tilesRef.current[k];
          delete bgTilesRef.current[k];
          delete fgTilesRef.current[k];
          delete doorTargetsRef.current[k];
          fgAlphaMapRef.current.delete(k);
        }
      }
    }

    if (cells.length === 0) {
      showNotice('Selected area is empty — drag over blocks to move them.');
      return false;
    }

    sel.cells = cells;
    sel.floating = true;
    tileVersionRef.current += 1;
    selectionPreviewVersionRef.current += 1;
    syncSelectionUi();
    return true;
  }, [showNotice, syncSelectionUi]);

  const commitFloatingSelection = useCallback(
    (opts?: { keepSelection?: boolean; persistNow?: boolean }) => {
      const keepSelection = opts?.keepSelection ?? true;
      const sel = selectionRef.current;
      if (!sel) return;

      if (!sel.floating) {
        if (!keepSelection) {
          selectionRef.current = null;
          selectionPreviewVersionRef.current += 1;
          syncSelectionUi();
        }
        return;
      }

      const maxW = levelWidthRef.current;
      const maxH = levelHeightRef.current;
      const moved = sel.x !== sel.origX || sel.y !== sel.origY;

      if (!moved) {
        for (const c of sel.cells) {
          const k = tileKey(sel.origX + c.rx, sel.origY + c.ry);
          if (c.fg) tilesRef.current[k] = c.fg;
          if (c.bg) bgTilesRef.current[k] = c.bg;
          if (c.cover) fgTilesRef.current[k] = c.cover;
          if (c.fg === 'ld' && c.doorTarget) {
            doorTargetsRef.current[k] = { ...c.doorTarget };
          }
        }
        sel.floating = false;
        sel.cells = [];
        if (!keepSelection) {
          selectionRef.current = null;
        }
        tileVersionRef.current += 1;
        selectionPreviewVersionRef.current += 1;
        syncSelectionUi();
        return;
      }

      const liftedByOrigKey = new Map<string, SelectionTileCell>();
      const affectedKeys = new Set<string>();

      let movingSpawn = false;
      let movingGoal = false;
      for (const c of sel.cells) {
        const ok = tileKey(sel.origX + c.rx, sel.origY + c.ry);
        liftedByOrigKey.set(ok, c);
        affectedKeys.add(ok);
        const dx = sel.x + c.rx;
        const dy = sel.y + c.ry;
        if (dx >= 0 && dx < maxW && dy >= 0 && dy < maxH) {
          affectedKeys.add(tileKey(dx, dy));
        }
        if (c.fg === 'st') movingSpawn = true;
        if (c.fg === 'go') movingGoal = true;
      }

      if (movingSpawn || movingGoal) {
        for (const [k, v] of Object.entries(tilesRef.current)) {
          if ((movingSpawn && v === 'st') || (movingGoal && v === 'go')) {
            affectedKeys.add(k);
          }
        }
      }

      const beforeState = new Map<
        string,
        {
          fg: TileCode | null;
          bg: BgTileCode | null;
          cover: FgTileCode | null;
          doorTarget: LevelDoorTarget | null;
        }
      >();
      for (const k of affectedKeys) {
        const lifted = liftedByOrigKey.get(k);
        beforeState.set(k, {
          fg: lifted ? lifted.fg ?? null : tilesRef.current[k] ?? null,
          bg: lifted ? lifted.bg ?? null : bgTilesRef.current[k] ?? null,
          cover: lifted ? lifted.cover ?? null : fgTilesRef.current[k] ?? null,
          doorTarget: lifted ? lifted.doorTarget ?? null : doorTargetsRef.current[k] ?? null,
        });
      }

      // Remove any stray duplicate spawn/goal outside destination before writing
      if (movingSpawn || movingGoal) {
        for (const [k, v] of Object.entries(tilesRef.current)) {
          if ((movingSpawn && v === 'st') || (movingGoal && v === 'go')) {
            delete tilesRef.current[k];
          }
        }
      }

      for (const c of sel.cells) {
        const dx = sel.x + c.rx;
        const dy = sel.y + c.ry;
        if (dx < 0 || dx >= maxW || dy < 0 || dy >= maxH) continue;
        const dk = tileKey(dx, dy);

        if (c.fg) {
          tilesRef.current[dk] = c.fg;
          if (c.fg === 'ld' && c.doorTarget) {
            doorTargetsRef.current[dk] = { ...c.doorTarget };
          } else {
            delete doorTargetsRef.current[dk];
          }
          if (blocksBackgroundTile(c.fg) && !c.bg) {
            delete bgTilesRef.current[dk];
          }
          if (isSolidTile(c.fg) && !c.cover) {
            delete fgTilesRef.current[dk];
            fgAlphaMapRef.current.delete(dk);
          }
        }
        if (c.bg) {
          if (!c.fg && blocksBackgroundTile(tilesRef.current[dk])) {
            delete tilesRef.current[dk];
            delete doorTargetsRef.current[dk];
          }
          bgTilesRef.current[dk] = c.bg;
        }
        if (c.cover) {
          if (!c.fg && isSolidTile(tilesRef.current[dk])) {
            delete tilesRef.current[dk];
            delete doorTargetsRef.current[dk];
          }
          fgTilesRef.current[dk] = c.cover;
        }
      }

      const undoBatch: UndoEntry[] = [];
      let popCount = 0;

      for (const k of affectedKeys) {
        const pos = parseTileKey(k, maxW, maxH);
        if (!pos) continue;
        const before = beforeState.get(k);
        if (!before) continue;

        const afterFg = tilesRef.current[k] ?? null;
        const afterDoor = afterFg === 'ld' ? doorTargetsRef.current[k] ?? null : null;
        const doorChanged =
          afterFg === 'ld' &&
          before.fg === 'ld' &&
          (afterDoor?.levelId !== before.doorTarget?.levelId ||
            afterDoor?.levelTitle !== before.doorTarget?.levelTitle);

        if (afterFg !== before.fg || doorChanged) {
          undoBatch.push({
            x: pos.x,
            y: pos.y,
            layer: 'fg',
            prev: before.fg,
            prevDoorTarget: before.doorTarget,
          });
          mpSessionRef.current?.sendTilePatch(pos.x, pos.y, afterFg, 'fg', afterDoor);
          if (!noGpu && afterFg !== null && popCount < 40) {
            tilePopTimersRef.current.set(k, 1.0);
            popCount += 1;
          }
        }

        const afterBg = bgTilesRef.current[k] ?? null;
        if (afterBg !== before.bg) {
          undoBatch.push({
            x: pos.x,
            y: pos.y,
            layer: 'bg',
            prev: before.bg,
          });
          mpSessionRef.current?.sendTilePatch(pos.x, pos.y, afterBg, 'bg');
          if (!noGpu && afterBg !== null && popCount < 40) {
            tilePopTimersRef.current.set(`bg:${k}`, 1.0);
            popCount += 1;
          }
        }

        const afterCover = fgTilesRef.current[k] ?? null;
        if (afterCover !== before.cover) {
          undoBatch.push({
            x: pos.x,
            y: pos.y,
            layer: 'cover',
            prev: before.cover,
          });
          mpSessionRef.current?.sendTilePatch(pos.x, pos.y, afterCover, 'cover');
          if (!noGpu && afterCover !== null && popCount < 40) {
            tilePopTimersRef.current.set(`fg:${k}`, 1.0);
            popCount += 1;
          }
        }
      }

      if (undoBatch.length > 0) {
        commitActiveUndoBatch();
        undoStackRef.current.push(undoBatch);
        if (undoStackRef.current.length > 80) undoStackRef.current.shift();
        soundFX.playPlaceTile('s');
      }

      sel.origX = sel.x;
      sel.origY = sel.y;
      sel.floating = false;
      sel.cells = [];
      if (!keepSelection) {
        selectionRef.current = null;
      }

      recountCoins();
      tileVersionRef.current += 1;
      selectionPreviewVersionRef.current += 1;
      syncSelectionUi();

      if (undoBatch.length > 0) {
        setLevelMeta((prev) =>
          prev.bestTimeMs == null
            ? prev
            : {
                ...prev,
                bestTimeMs: null,
                bestTimePlayerId: null,
                bestTimePlayerName: null,
              }
        );
        scheduleAutoSave();
        if (opts?.persistNow) {
          void persistTilesNow();
        }
      }
    },
    [commitActiveUndoBatch, noGpu, persistTilesNow, recountCoins, scheduleAutoSave, syncSelectionUi]
  );

  useEffect(() => {
    commitSelectionRef.current = commitFloatingSelection;
  }, [commitFloatingSelection]);

  const cancelFloatingSelection = useCallback(
    (clearBox = false) => {
      const sel = selectionRef.current;
      if (!sel) return;
      if (sel.floating) {
        for (const c of sel.cells) {
          const k = tileKey(sel.origX + c.rx, sel.origY + c.ry);
          if (c.fg) tilesRef.current[k] = c.fg;
          if (c.bg) bgTilesRef.current[k] = c.bg;
          if (c.cover) fgTilesRef.current[k] = c.cover;
          if (c.fg === 'ld' && c.doorTarget) {
            doorTargetsRef.current[k] = { ...c.doorTarget };
          }
        }
        sel.x = sel.origX;
        sel.y = sel.origY;
        sel.floating = false;
        sel.cells = [];
        tileVersionRef.current += 1;
      }
      if (clearBox) {
        selectionRef.current = null;
      }
      selectionPreviewVersionRef.current += 1;
      syncSelectionUi();
    },
    [syncSelectionUi]
  );

  const deleteSelectedArea = useCallback(() => {
    const sel = selectionRef.current;
    if (!sel || !canEditRef.current || modeRef.current !== 'build') return;

    const undoBatch: UndoEntry[] = [];
    if (sel.floating) {
      for (const c of sel.cells) {
        const tx = sel.origX + c.rx;
        const ty = sel.origY + c.ry;
        if (c.fg) {
          undoBatch.push({
            x: tx,
            y: ty,
            layer: 'fg',
            prev: c.fg,
            prevDoorTarget: c.doorTarget ?? null,
          });
          mpSessionRef.current?.sendTilePatch(tx, ty, null, 'fg');
        }
        if (c.bg) {
          undoBatch.push({ x: tx, y: ty, layer: 'bg', prev: c.bg });
          mpSessionRef.current?.sendTilePatch(tx, ty, null, 'bg');
        }
        if (c.cover) {
          undoBatch.push({ x: tx, y: ty, layer: 'cover', prev: c.cover });
          mpSessionRef.current?.sendTilePatch(tx, ty, null, 'cover');
        }
      }
    } else {
      for (let ry = 0; ry < sel.h; ry++) {
        for (let rx = 0; rx < sel.w; rx++) {
          const tx = sel.x + rx;
          const ty = sel.y + ry;
          const k = tileKey(tx, ty);
          const fg = tilesRef.current[k];
          const bg = bgTilesRef.current[k];
          const cover = fgTilesRef.current[k];
          const doorTarget = doorTargetsRef.current[k] ?? null;

          if (fg) {
            delete tilesRef.current[k];
            delete doorTargetsRef.current[k];
            undoBatch.push({
              x: tx,
              y: ty,
              layer: 'fg',
              prev: fg,
              prevDoorTarget: doorTarget,
            });
            mpSessionRef.current?.sendTilePatch(tx, ty, null, 'fg');
          }
          if (bg) {
            delete bgTilesRef.current[k];
            undoBatch.push({ x: tx, y: ty, layer: 'bg', prev: bg });
            mpSessionRef.current?.sendTilePatch(tx, ty, null, 'bg');
          }
          if (cover) {
            delete fgTilesRef.current[k];
            fgAlphaMapRef.current.delete(k);
            undoBatch.push({ x: tx, y: ty, layer: 'cover', prev: cover });
            mpSessionRef.current?.sendTilePatch(tx, ty, null, 'cover');
          }
        }
      }
    }

    selectionRef.current = null;
    selectionPreviewVersionRef.current += 1;
    syncSelectionUi();

    if (undoBatch.length > 0) {
      commitActiveUndoBatch();
      undoStackRef.current.push(undoBatch);
      if (undoStackRef.current.length > 80) undoStackRef.current.shift();
      soundFX.playEraseTile();
      recountCoins();
      tileVersionRef.current += 1;
      setLevelMeta((prev) =>
        prev.bestTimeMs == null
          ? prev
          : {
              ...prev,
              bestTimeMs: null,
              bestTimePlayerId: null,
              bestTimePlayerName: null,
            }
      );
      scheduleAutoSave();
      void persistTilesNow();
    }
  }, [commitActiveUndoBatch, persistTilesNow, recountCoins, scheduleAutoSave, syncSelectionUi]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      const sel = selectionRef.current;
      if (!sel || !canEditRef.current || modeRef.current !== 'build') return;
      if (!sel.floating && !liftSelectionIfNeeded()) return;
      const maxX = Math.max(0, levelWidthRef.current - sel.w);
      const maxY = Math.max(0, levelHeightRef.current - sel.h);
      const nextX = Math.max(0, Math.min(maxX, sel.x + dx));
      const nextY = Math.max(0, Math.min(maxY, sel.y + dy));
      if (nextX === sel.x && nextY === sel.y) return;
      sel.x = nextX;
      sel.y = nextY;
      syncSelectionUi();
    },
    [liftSelectionIfNeeded, syncSelectionUi]
  );

  // Auto-commit & clear selection whenever switching away from the Select tool
  useEffect(() => {
    if (selectedTool !== 'select' && selectionRef.current) {
      commitFloatingSelection({ keepSelection: false, persistNow: true });
    }
  }, [selectedTool, commitFloatingSelection]);

  const handleUndo = useCallback(() => {
    if (!canEditRef.current || modeRef.current !== 'build') return;
    if (selectionRef.current?.floating) {
      cancelFloatingSelection(false);
      return;
    }
    if (selectionRef.current) {
      selectionRef.current = null;
      selectionPreviewVersionRef.current += 1;
      syncSelectionUi();
    }
    commitActiveUndoBatch();
    const batch = undoStackRef.current.pop();
    if (!batch || batch.length === 0) return;

    let lastSoundKind: 'erase' | AnyTileCode | null = null;
    for (let i = batch.length - 1; i >= 0; i--) {
      const entry = batch[i];
      const key = tileKey(entry.x, entry.y);
      let restoredDoorTarget: LevelDoorTarget | null = null;
      if (entry.layer === 'cover') {
        if (entry.prev === null) {
          delete fgTilesRef.current[key];
          fgAlphaMapRef.current.delete(key);
          lastSoundKind = 'erase';
        } else if (isFgTileCode(entry.prev)) {
          fgTilesRef.current[key] = entry.prev;
          if (!noGpu) tilePopTimersRef.current.set(`fg:${key}`, 1.0);
          lastSoundKind = entry.prev;
        }
      } else if (entry.layer === 'bg') {
        if (entry.prev === null) {
          delete bgTilesRef.current[key];
          lastSoundKind = 'erase';
        } else if (isBgTileCode(entry.prev)) {
          bgTilesRef.current[key] = entry.prev;
          if (!noGpu) tilePopTimersRef.current.set(`bg:${key}`, 1.0);
          lastSoundKind = entry.prev;
        }
      } else {
        if (entry.prev === null) {
          delete tilesRef.current[key];
          delete doorTargetsRef.current[key];
          lastSoundKind = 'erase';
        } else if (!isBgTileCode(entry.prev) && !isFgTileCode(entry.prev)) {
          tilesRef.current[key] = entry.prev;
          if (entry.prev === 'ld' && entry.prevDoorTarget) {
            doorTargetsRef.current[key] = entry.prevDoorTarget;
            restoredDoorTarget = entry.prevDoorTarget;
          } else {
            delete doorTargetsRef.current[key];
          }
          if (!noGpu) tilePopTimersRef.current.set(key, 1.0);
          lastSoundKind = entry.prev;
        }
      }
      mpSessionRef.current?.sendTilePatch(
        entry.x,
        entry.y,
        entry.prev,
        entry.layer,
        restoredDoorTarget
      );
    }

    if (lastSoundKind === 'erase') {
      soundFX.playEraseTile();
    } else if (lastSoundKind) {
      soundFX.playPlaceTile(lastSoundKind);
    }

    recountCoins();
    tileVersionRef.current += 1;
    setLevelMeta((prev) =>
      prev.bestTimeMs == null
        ? prev
        : {
            ...prev,
            bestTimeMs: null,
            bestTimePlayerId: null,
            bestTimePlayerName: null,
          }
    );
    scheduleAutoSave();
  }, [cancelFloatingSelection, commitActiveUndoBatch, noGpu, recountCoins, scheduleAutoSave, syncSelectionUi]);

  const switchMode = useCallback((nextMode: PlayMode) => {
    if (nextMode === 'build' && !canEditRef.current) return;
    if (nextMode === 'play' && selectionRef.current) {
      commitSelectionRef.current?.({ keepSelection: false, persistNow: true });
    }
    modeRef.current = nextMode;
    setMode(nextMode);
    if (nextMode === 'play') {
      setNewRecordAchieved(false);
      grappleRef.current = null;
      resetPlayerToStart(playerRef.current, tilesRef.current);
      setHud((prev) => ({
        ...prev,
        runTime: 0,
        coins: 0,
        totalCoins: totalCoinsRef.current,
        deaths: 0,
        gravX: 0,
        gravY: 1,
        finished: false,
        failed: false,
        finishTime: 0,
      }));
    }
  }, []);

  // Allow the Right-Ctrl Admin Menu to equip the secret Level Door editor block directly
  useEffect(() => {
    if (!onRegisterEquipLevelDoor) return;
    onRegisterEquipLevelDoor((targetLevel: LevelRecord) => {
      if (!canEditRef.current) {
        showNotice('You do not have edit permissions on this level.');
        return;
      }
      const target: LevelDoorTarget = {
        levelId: targetLevel.id,
        levelTitle: targetLevel.title,
      };
      activeDoorTargetRef.current = target;
      selectedToolRef.current = 'ld';
      setSelectedTool('ld');
      if (modeRef.current !== 'build') {
        switchMode('build');
      }
      showNotice(`Secret Level Door ready → "${target.levelTitle}". Click to place in editor.`);
    });
    return () => {
      onRegisterEquipLevelDoor(null);
    };
  }, [onRegisterEquipLevelDoor, showNotice, switchMode]);

  const handleSyncPlaytestAll = useCallback(() => {
    mpSessionRef.current?.sendSyncPlaytest();
    switchMode('play');
    showNotice('Started collaborative playtest with everyone in the room!');
  }, [showNotice, switchMode]);

  const handleRestartRun = useCallback(() => {
    setNewRecordAchieved(false);
    grappleRef.current = null;
    resetPlayerToStart(playerRef.current, tilesRef.current);
    setHud((prev) => ({
      ...prev,
      runTime: 0,
      coins: 0,
      totalCoins: totalCoinsRef.current,
      deaths: 0,
      gravX: 0,
      gravY: 1,
      finished: false,
      failed: false,
      finishTime: 0,
    }));
  }, []);

  const handleGoalReached = useCallback(
    async (finishTimeSec: number) => {
      // Skip submitting a timed fastest-clear record if the admin bypassed the level timer
      if (
        ignoreTimeLimitRef.current &&
        timeLimitSecRef.current != null &&
        timeLimitSecRef.current > 0
      ) {
        return;
      }
      const clearMs = Math.max(100, Math.round(finishTimeSec * 1000));
      if (isLocalOnlyLevelId(initialLevel.id)) {
        setLevelMeta((prev) => {
          if (prev.bestTimeMs != null && clearMs >= prev.bestTimeMs) return prev;
          setNewRecordAchieved(true);
          const next: LevelRecord = {
            ...prev,
            bestTimeMs: clearMs,
            bestTimePlayerId: profile.uid,
            bestTimePlayerName: profile.username,
          };
          saveLocalOfflineLevel(profile.uid, next);
          return next;
        });
        return;
      }
      if (quotaHaltedRef.current) return;
      const res = await submitFastestClear(initialLevel.id, clearMs, profile);
      if (!res) return;
      if (res.isNewRecord) {
        setNewRecordAchieved(true);
        setLevelMeta((prev) => ({
          ...prev,
          bestTimeMs: res.bestTimeMs,
          bestTimePlayerId: profile.uid,
          bestTimePlayerName: res.bestTimePlayerName,
        }));
        showNotice(`New fastest clear: ${formatClearTime(res.bestTimeMs)}!`);
      } else {
        setLevelMeta((prev) => ({
          ...prev,
          bestTimeMs: res.bestTimeMs,
          bestTimePlayerName: res.bestTimePlayerName,
        }));
      }
    },
    [initialLevel.id, profile, showNotice]
  );

  const handleGoalReachedRef = useRef(handleGoalReached);
  useEffect(() => {
    handleGoalReachedRef.current = handleGoalReached;
  }, [handleGoalReached]);

  const handleSendEmote = useCallback((emote: string) => {
    localEmoteRef.current = { text: emote, until: Date.now() + 2600 };
    mpSessionRef.current?.sendEmote(emote);
  }, []);

  const handleShareLink = useCallback(async () => {
    const url = `${window.location.origin}${window.location.pathname}?level=${levelMeta.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      showNotice(`Share Level ID: ${levelMeta.id}`);
    }
  }, [levelMeta.id, showNotice]);

  const shiftVerticalStateForHeightResize = useCallback((deltaY: number, nextHeight: number) => {
    if (deltaY === 0) return;
    const width = VERTICAL_LEVEL_WIDTH;
    tilesRef.current = shiftTileMapVertically(tilesRef.current, deltaY, width, nextHeight);
    bgTilesRef.current = shiftTileMapVertically(bgTilesRef.current, deltaY, width, nextHeight);
    fgTilesRef.current = shiftTileMapVertically(fgTilesRef.current, deltaY, width, nextHeight);
    doorTargetsRef.current = shiftTileMapVertically(
      doorTargetsRef.current,
      deltaY,
      width,
      nextHeight
    );
    cameraRef.current.y += deltaY * TILE_SIZE;
    playerRef.current.y += deltaY * TILE_SIZE;
    playerRef.current.respawnY += deltaY * TILE_SIZE;
    for (const node of playerRef.current.scarfTrail) {
      node.y += deltaY * TILE_SIZE;
    }
    undoStackRef.current = undoStackRef.current
      .map((batch) =>
        batch
          .map((entry) => ({ ...entry, y: entry.y + deltaY }))
          .filter((entry) => entry.y >= 0 && entry.y < nextHeight)
      )
      .filter((batch) => batch.length > 0);
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (selectionRef.current) {
      commitFloatingSelection({ keepSelection: false });
    }
    const nextTimeLimit = editTimeLimitEnabled
      ? sanitizeTimeLimitSec(editTimeLimitSec) ?? 30
      : null;
    const vert = Boolean(levelMeta.isVertical);
    const currentWidth = vert ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(levelMeta.width);
    const currentHeight = sanitizeLevelHeight(levelMeta.height, vert);
    const nextWidth = vert ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(editWidth);
    const nextHeight = vert ? sanitizeLevelHeight(editHeight, true) : LEVEL_HEIGHT;
    const heightDeltaY = vert ? nextHeight - currentHeight : 0;
    const widthShrinking = !vert && nextWidth < currentWidth;
    const heightChanged = vert && heightDeltaY !== 0;
    const includeCurrentTiles = widthShrinking || heightChanged || localDirtyRef.current;

    // Prepare candidate tile maps before sending so bottom-anchored vertical resize persists cleanly
    let nextTiles = tilesRef.current;
    let nextBgTiles = bgTilesRef.current;
    let nextFgTiles = fgTilesRef.current;
    let nextDoorTargets = doorTargetsRef.current;
    if (heightChanged) {
      nextTiles = shiftTileMapVertically(tilesRef.current, heightDeltaY, nextWidth, nextHeight);
      nextBgTiles = shiftTileMapVertically(bgTilesRef.current, heightDeltaY, nextWidth, nextHeight);
      nextFgTiles = shiftTileMapVertically(fgTilesRef.current, heightDeltaY, nextWidth, nextHeight);
      nextDoorTargets = shiftTileMapVertically(
        doorTargetsRef.current,
        heightDeltaY,
        nextWidth,
        nextHeight
      );
    }

    setSavingSettings(true);
    try {
      if (!isLocalOnlyLevelId(levelMeta.id) && !quotaHaltedRef.current) {
        await updateLevelSettings(levelMeta.id, {
          title: editTitle,
          theme: editTheme,
          width: nextWidth,
          height: nextHeight,
          isVertical: vert,
          isPublic: editPublic,
          allowCollab: editCollab,
          requireAllCoins: editRequireAllCoins,
          allowDoubleJump: editAllowDoubleJump,
          timeLimitSec: nextTimeLimit,
          ...(includeCurrentTiles
            ? {
                tiles: nextTiles,
                bgTiles: nextBgTiles,
                fgTiles: nextFgTiles,
                doorTargets: nextDoorTargets,
              }
            : {}),
        });
      }
      levelWidthRef.current = nextWidth;
      levelHeightRef.current = nextHeight;
      if (heightChanged) {
        shiftVerticalStateForHeightResize(heightDeltaY, nextHeight);
        tileVersionRef.current += 1;
        recountCoins();
      } else if (widthShrinking) {
        tilesRef.current = sanitizeTilesMap(tilesRef.current, nextWidth, nextHeight);
        bgTilesRef.current = sanitizeBgTilesMap(
          bgTilesRef.current,
          nextWidth,
          tilesRef.current,
          nextHeight
        );
        fgTilesRef.current = sanitizeFgTilesMap(
          fgTilesRef.current,
          nextWidth,
          tilesRef.current,
          nextHeight
        );
        doorTargetsRef.current = sanitizeDoorTargetsMap(
          doorTargetsRef.current,
          nextWidth,
          tilesRef.current,
          nextHeight
        );
        tileVersionRef.current += 1;
        recountCoins();
      }
      if (includeCurrentTiles) {
        lastSavedVersionRef.current = tileVersionRef.current;
        localDirtyRef.current = false;
        setSaveStatus('saved');
        clearLocalLevelDraft(levelMeta.id);
      }
      setLevelMeta((prev) => {
        const nextMeta: LevelRecord = {
          ...prev,
          title: editTitle.trim() || prev.title,
          theme: editTheme,
          width: nextWidth,
          height: nextHeight,
          isVertical: vert,
          isPublic: editPublic,
          allowCollab: editCollab,
          requireAllCoins: editRequireAllCoins,
          allowDoubleJump: editAllowDoubleJump,
          timeLimitSec: nextTimeLimit,
          ...(includeCurrentTiles
            ? {
                tiles: { ...tilesRef.current },
                bgTiles: { ...bgTilesRef.current },
                fgTiles: { ...fgTilesRef.current },
                doorTargets: { ...doorTargetsRef.current },
              }
            : {}),
          bestTimeMs: null,
          bestTimePlayerId: null,
          bestTimePlayerName: null,
        };
        if (isLocalOnlyLevelId(levelMeta.id)) {
          saveLocalOfflineLevel(profile.uid, nextMeta);
        }
        return nextMeta;
      });
      setShowSettingsModal(false);
      showNotice(isLocalOnlyLevelId(levelMeta.id) ? 'Local level settings updated.' : 'Level settings updated.');
    } catch (err) {
      showNotice(formatSupabaseError(err, 'Could not update level settings.'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleQuickResizeDimension = async (delta: number) => {
    if (!isOwner || resizingWidth) return;
    if (selectionRef.current) {
      commitFloatingSelection({ keepSelection: false });
    }
    const vert = Boolean(levelMeta.isVertical);

    if (vert) {
      const currentHeight = sanitizeLevelHeight(levelMeta.height, true);
      const nextHeight = sanitizeLevelHeight(currentHeight + delta, true);
      if (nextHeight === currentHeight) return;
      const deltaY = nextHeight - currentHeight;
      setResizingWidth(true);
      try {
        const shiftedTiles = shiftTileMapVertically(
          tilesRef.current,
          deltaY,
          VERTICAL_LEVEL_WIDTH,
          nextHeight
        );
        const shiftedBg = shiftTileMapVertically(
          bgTilesRef.current,
          deltaY,
          VERTICAL_LEVEL_WIDTH,
          nextHeight
        );
        const shiftedFg = shiftTileMapVertically(
          fgTilesRef.current,
          deltaY,
          VERTICAL_LEVEL_WIDTH,
          nextHeight
        );
        const shiftedDoors = shiftTileMapVertically(
          doorTargetsRef.current,
          deltaY,
          VERTICAL_LEVEL_WIDTH,
          nextHeight
        );

        let cleanedTiles: Record<string, TileCode>;
        let cleanedBgTiles: Record<string, BgTileCode>;
        let cleanedFgTiles: Record<string, FgTileCode>;
        let cleanedDoorTargets: Record<string, LevelDoorTarget>;
        if (isLocalOnlyLevelId(levelMeta.id)) {
          cleanedTiles = sanitizeTilesMap(shiftedTiles, VERTICAL_LEVEL_WIDTH, nextHeight);
          cleanedBgTiles = sanitizeBgTilesMap(
            shiftedBg,
            VERTICAL_LEVEL_WIDTH,
            cleanedTiles,
            nextHeight
          );
          cleanedFgTiles = sanitizeFgTilesMap(
            shiftedFg,
            VERTICAL_LEVEL_WIDTH,
            cleanedTiles,
            nextHeight
          );
          cleanedDoorTargets = sanitizeDoorTargetsMap(
            shiftedDoors,
            VERTICAL_LEVEL_WIDTH,
            cleanedTiles,
            nextHeight
          );
        } else {
          const res = await updateLevelHeight(
            levelMeta.id,
            nextHeight,
            shiftedTiles,
            shiftedBg,
            shiftedFg,
            shiftedDoors
          );
          cleanedTiles = res.tiles;
          cleanedBgTiles = res.bgTiles;
          cleanedFgTiles = res.fgTiles;
          cleanedDoorTargets = res.doorTargets;
        }

        shiftVerticalStateForHeightResize(deltaY, nextHeight);
        tilesRef.current = cleanedTiles;
        bgTilesRef.current = cleanedBgTiles;
        fgTilesRef.current = cleanedFgTiles;
        doorTargetsRef.current = cleanedDoorTargets;
        tileVersionRef.current += 1;
        lastSavedVersionRef.current = tileVersionRef.current;
        levelHeightRef.current = nextHeight;
        localDirtyRef.current = false;
        setSaveStatus('saved');
        recountCoins();
        setLevelMeta((prev) => {
          const nextMeta: LevelRecord = {
            ...prev,
            width: VERTICAL_LEVEL_WIDTH,
            height: nextHeight,
            isVertical: true,
            tiles: cleanedTiles,
            bgTiles: cleanedBgTiles,
            fgTiles: cleanedFgTiles,
            doorTargets: cleanedDoorTargets,
            bestTimeMs: null,
            bestTimePlayerId: null,
            bestTimePlayerName: null,
          };
          if (isLocalOnlyLevelId(levelMeta.id)) {
            saveLocalOfflineLevel(profile.uid, nextMeta);
          }
          return nextMeta;
        });
        setEditHeight(nextHeight);
        showNotice(
          nextHeight > currentHeight
            ? `Extended level height to ${nextHeight} blocks.`
            : `Shortened level height to ${nextHeight} blocks.`
        );
      } catch (err) {
        showNotice(formatSupabaseError(err, 'Could not resize level height.'));
      } finally {
        setResizingWidth(false);
      }
      return;
    }

    const currentWidth = sanitizeLevelWidth(levelMeta.width);
    const nextWidth = sanitizeLevelWidth(currentWidth + delta);
    if (nextWidth === currentWidth) return;
    setResizingWidth(true);
    try {
      let cleanedTiles: Record<string, TileCode>;
      let cleanedBgTiles: Record<string, BgTileCode>;
      let cleanedFgTiles: Record<string, FgTileCode>;
      let cleanedDoorTargets: Record<string, LevelDoorTarget>;
      if (isLocalOnlyLevelId(levelMeta.id)) {
        cleanedTiles = sanitizeTilesMap(tilesRef.current, nextWidth, LEVEL_HEIGHT);
        cleanedBgTiles = sanitizeBgTilesMap(
          bgTilesRef.current,
          nextWidth,
          cleanedTiles,
          LEVEL_HEIGHT
        );
        cleanedFgTiles = sanitizeFgTilesMap(
          fgTilesRef.current,
          nextWidth,
          cleanedTiles,
          LEVEL_HEIGHT
        );
        cleanedDoorTargets = sanitizeDoorTargetsMap(
          doorTargetsRef.current,
          nextWidth,
          cleanedTiles,
          LEVEL_HEIGHT
        );
      } else {
        const res = await updateLevelWidth(
          levelMeta.id,
          nextWidth,
          tilesRef.current,
          bgTilesRef.current,
          fgTilesRef.current,
          doorTargetsRef.current
        );
        cleanedTiles = res.tiles;
        cleanedBgTiles = res.bgTiles;
        cleanedFgTiles = res.fgTiles;
        cleanedDoorTargets = res.doorTargets;
      }
      tilesRef.current = cleanedTiles;
      bgTilesRef.current = cleanedBgTiles;
      fgTilesRef.current = cleanedFgTiles;
      doorTargetsRef.current = cleanedDoorTargets;
      tileVersionRef.current += 1;
      lastSavedVersionRef.current = tileVersionRef.current;
      levelWidthRef.current = nextWidth;
      localDirtyRef.current = false;
      setSaveStatus('saved');
      recountCoins();
      setLevelMeta((prev) => {
        const nextMeta: LevelRecord = {
          ...prev,
          width: nextWidth,
          tiles: cleanedTiles,
          bgTiles: cleanedBgTiles,
          fgTiles: cleanedFgTiles,
          doorTargets: cleanedDoorTargets,
          bestTimeMs: null,
          bestTimePlayerId: null,
          bestTimePlayerName: null,
        };
        if (isLocalOnlyLevelId(levelMeta.id)) {
          saveLocalOfflineLevel(profile.uid, nextMeta);
        }
        return nextMeta;
      });
      setEditWidth(nextWidth);
      showNotice(
        nextWidth > currentWidth
          ? `Extended level length to ${nextWidth} blocks.`
          : `Shortened level length to ${nextWidth} blocks.`
      );
    } catch (err) {
      showNotice(formatSupabaseError(err, 'Could not resize level length.'));
    } finally {
      setResizingWidth(false);
    }
  };

  const handleQuickToggleAllowCollab = async () => {
    if (!isOwner || togglingCollab) return;
    const nextAllow = !levelMeta.allowCollab;
    setTogglingCollab(true);
    try {
      await setLevelAllowCollab(levelMeta.id, nextAllow);
      setLevelMeta((prev) => ({ ...prev, allowCollab: nextAllow }));
      setEditCollab(nextAllow);
      showNotice(
        nextAllow
          ? 'Other players can now edit this level.'
          : 'Editing locked — only you can edit this level.'
      );
    } catch {
      showNotice('Could not update editing permission.');
    } finally {
      setTogglingCollab(false);
    }
  };

  // Real-time Supabase Postgres level document subscription (skipped for local offline levels)
  useEffect(() => {
    if (isLocalOnlyLevelId(initialLevel.id)) return;
    const unsub = subscribeToLevelDocument(
      initialLevel.id,
      (updated) => {
        setLevelMeta(updated);
        // Apply remote tile snapshot only when we don't have unsaved local strokes, an in-flight save, or a lifted selection
        if (!localDirtyRef.current && !saveInFlightRef.current && !selectionRef.current?.floating) {
          tilesRef.current = { ...updated.tiles };
          bgTilesRef.current = { ...(updated.bgTiles ?? {}) };
          fgTilesRef.current = { ...(updated.fgTiles ?? {}) };
          doorTargetsRef.current = { ...(updated.doorTargets ?? {}) };
          tileVersionRef.current += 1;
          lastSavedVersionRef.current = tileVersionRef.current;
          recountCoins();
          if (modeRef.current === 'play') {
            setHud((prev) =>
              prev.totalCoins === totalCoinsRef.current
                ? prev
                : { ...prev, totalCoins: totalCoinsRef.current }
            );
          }
        }
      },
      () => {
        // Non-fatal subscription error
      }
    );
    return unsub;
  }, [initialLevel.id, recountCoins]);

  // Connect real-time One-Server Multiplayer Session
  useEffect(() => {
    const session = new MultiplayerSession(initialLevel.id, profile, {
      onPlayersChange: (playersMap) => {
        remotePlayersRef.current = playersMap;
        setOnlinePeers(Array.from(playersMap.values()));
      },
      onTilePatch: (patch: TilePatch) => {
        if (!allowCollabRef.current && patch.byUid && patch.byUid !== ownerIdRef.current) {
          return;
        }
        applyTileChange(patch.x, patch.y, patch.code, false, patch.layer, patch.doorTarget);
      },
      onSyncPlaytest: (byName) => {
        switchMode('play');
        showNotice(`${byName} started a collaborative playtest!`);
      },
      onTransportChange: (nextTransport) => {
        transportRef.current = nextTransport;
        setTransport(nextTransport);
      },
      onPlayerSquirt: (ev: SquirtEvent) => {
        if (ev.beam) {
          fireWaterBeamRef.current?.(
            ev.x,
            ev.y,
            ev.angle,
            ev.gravX,
            ev.gravY,
            ev.uid
          );
        } else {
          spawnWaterBurstRef.current?.(
            ev.x,
            ev.y,
            ev.angle,
            ev.vx,
            ev.vy,
            ev.gravX,
            ev.gravY,
            ev.uid
          );
        }
      },
    });
    mpSessionRef.current = session;

    return () => {
      if (selectionRef.current?.floating) {
        commitSelectionRef.current?.({ keepSelection: false });
      }
      if (localDirtyRef.current && canEditRef.current) {
        if (isLocalOnlyLevelId(initialLevel.id) || quotaHaltedRef.current) {
          saveLocalLevelDraft(
            initialLevel.id,
            tilesRef.current,
            bgTilesRef.current,
            levelWidthRef.current,
            fgTilesRef.current,
            doorTargetsRef.current,
            levelHeightRef.current,
            isVerticalRef.current
          );
        } else {
          void saveLevelTiles(
            initialLevel.id,
            tilesRef.current,
            bgTilesRef.current,
            levelWidthRef.current,
            fgTilesRef.current,
            doorTargetsRef.current,
            levelHeightRef.current,
            isVerticalRef.current
          ).catch(() => {
            saveLocalLevelDraft(
              initialLevel.id,
              tilesRef.current,
              bgTilesRef.current,
              levelWidthRef.current,
              fgTilesRef.current,
              doorTargetsRef.current,
              levelHeightRef.current,
              isVerticalRef.current
            );
          });
        }
      }
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (maxWaitTimerRef.current !== null) {
        window.clearTimeout(maxWaitTimerRef.current);
      }
      session.dispose();
      mpSessionRef.current = null;
    };
  }, [applyTileChange, initialLevel.id, profile, showNotice, switchMode]);

  // Keyboard bindings with clean separation of held vs edge-triggered inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const key = e.key.toLowerCase();

      if (key === 'tab') {
        e.preventDefault();
        if (canEditRef.current) {
          switchMode(modeRef.current === 'build' ? 'play' : 'build');
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 's') {
        e.preventDefault();
        void persistTilesNow();
        return;
      }

      if (key === 'r' && modeRef.current === 'play') {
        e.preventDefault();
        handleRestartRun();
        return;
      }

      if (modeRef.current === 'build') {
        if (key === 'e') {
          setSelectedTool('erase');
          return;
        }
        if (key === 'm' || key === 'v') {
          setSelectedTool('select');
          return;
        }
        if (selectionRef.current) {
          if (key === 'enter') {
            e.preventDefault();
            commitFloatingSelection({ keepSelection: true, persistNow: true });
            return;
          }
          if (key === 'escape') {
            e.preventDefault();
            if (selectionRef.current.floating) {
              cancelFloatingSelection(false);
            } else {
              cancelFloatingSelection(true);
            }
            return;
          }
          if (key === 'delete' || key === 'backspace') {
            e.preventDefault();
            deleteSelectedArea();
            return;
          }
          if (key === 'arrowleft') {
            e.preventDefault();
            nudgeSelection(-1, 0);
            return;
          }
          if (key === 'arrowright') {
            e.preventDefault();
            nudgeSelection(1, 0);
            return;
          }
          if (key === 'arrowup') {
            e.preventDefault();
            nudgeSelection(0, -1);
            return;
          }
          if (key === 'arrowdown') {
            e.preventDefault();
            nudgeSelection(0, 1);
            return;
          }
        }
        if (key === '[' || key === '-') {
          e.preventDefault();
          updateBrushSize((prev) => prev - 1);
          return;
        }
        if (key === ']' || key === '=' || key === '+') {
          e.preventDefault();
          updateBrushSize((prev) => prev + 1);
          return;
        }
        const num = Number(key);
        const publicTiles = TILE_CATALOG.filter((t) => !t.secret);
        if (num >= 1 && num <= 9 && publicTiles[num - 1]) {
          setSelectedTool(publicTiles[num - 1].code);
          return;
        }
      }

      if (
        (key === ' ' || key === 'w' || key === 'arrowup' || key === 's' || key === 'arrowdown') &&
        modeRef.current === 'play'
      ) {
        if (key === ' ' && !keysHeldRef.current.has(' ')) {
          spaceJustPressedRef.current = true;
        }
        const isJumpKey =
          key === ' ' ||
          (playerRef.current.gravY === 1 && (key === 'w' || key === 'arrowup')) ||
          (playerRef.current.gravY === -1 && (key === 's' || key === 'arrowdown' || key === 'w' || key === 'arrowup'));
        if (isJumpKey && !keysHeldRef.current.has(key)) {
          jumpJustPressedRef.current = true;
        }
        if (key === ' ') e.preventDefault();
      }

      keysHeldRef.current.add(key);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeldRef.current.delete(e.key.toLowerCase());
    };

    const onBlur = () => {
      keysHeldRef.current.clear();
      pointerStateRef.current.painting = false;
      pointerStateRef.current.erasing = false;
      pointerStateRef.current.panning = false;
      pointerStateRef.current.selectMode = 'none';
      strokeVisitedCellsRef.current.clear();
      commitActiveUndoBatch();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    cancelFloatingSelection,
    commitActiveUndoBatch,
    commitFloatingSelection,
    deleteSelectedArea,
    handleRestartRun,
    handleUndo,
    nudgeSelection,
    persistTilesNow,
    switchMode,
    updateBrushSize,
  ]);

  const triggerLevelDoorWarp = useCallback(
    async (target: LevelDoorTarget) => {
      if (warpingRef.current) return;
      warpingRef.current = true;
      soundFX.playDoorWarp();
      showNotice(`Entering "${target.levelTitle}"...`);
      try {
        let destination: LevelRecord | null = null;
        if (!isLocalOnlyLevelId(target.levelId)) {
          destination = await getLevelById(target.levelId);
        }
        if (!destination) {
          const locals = readLocalOfflineLevels(profile.uid);
          destination = locals.find((l) => l.id === target.levelId) ?? null;
        }
        if (destination && onWarpToLevelRef.current) {
          onWarpToLevelRef.current(destination);
          return;
        }
        warpingRef.current = false;
        showNotice(`Could not find level "${target.levelTitle}".`);
      } catch {
        warpingRef.current = false;
        showNotice(`Could not load "${target.levelTitle}".`);
      }
    },
    [profile.uid, showNotice]
  );

  const triggerLevelDoorWarpRef = useRef(triggerLevelDoorWarp);
  useEffect(() => {
    triggerLevelDoorWarpRef.current = triggerLevelDoorWarp;
  }, [triggerLevelDoorWarp]);

  const checkPlayerInLevelDoor = useCallback((player: LocalPlayer) => {
    if (
      modeRef.current !== 'play' ||
      player.finished ||
      player.failed ||
      warpingRef.current ||
      player.runTime < 0.65
    ) {
      return;
    }
    const minTx = Math.floor((player.x - player.halfW * 0.7) / TILE_SIZE);
    const maxTx = Math.floor((player.x + player.halfW * 0.7) / TILE_SIZE);
    const minTy = Math.floor((player.y - player.halfH * 0.7) / TILE_SIZE);
    const maxTy = Math.floor((player.y + player.halfH * 0.7) / TILE_SIZE);

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const key = tileKey(tx, ty);
        if (tilesRef.current[key] === 'ld') {
          const target = doorTargetsRef.current[key];
          if (target) {
            void triggerLevelDoorWarpRef.current(target);
            return;
          }
        }
      }
    }
  }, []);

  const spawnWaterBurst = useCallback(
    (
      originX: number,
      originY: number,
      aimAngle: number,
      inheritedVx: number,
      inheritedVy: number,
      gravX: number,
      gravY: number,
      ownerUid: string
    ) => {
      const dropCount = lowSpec || noGpu ? 4 : 6;
      const maxDrops = lowSpec || noGpu ? 32 : 84;

      for (let i = 0; i < dropCount; i++) {
        const spread = (Math.random() - 0.5) * 0.28;
        const speed = 360 + Math.random() * 140;
        const angle = aimAngle + spread;
        const maxLife = 0.85 + Math.random() * 0.45;
        waterDropsRef.current.push({
          x: originX + (Math.random() - 0.5) * 3,
          y: originY + (Math.random() - 0.5) * 3,
          vx: Math.cos(angle) * speed + inheritedVx * 0.2,
          vy: Math.sin(angle) * speed + inheritedVy * 0.2,
          life: maxLife,
          maxLife,
          radius: 2.6 + Math.random() * 1.8,
          ownerUid,
          gravX,
          gravY,
        });
      }

      if (waterDropsRef.current.length > maxDrops) {
        waterDropsRef.current.splice(0, waterDropsRef.current.length - maxDrops);
      }

      if (!noGpu) {
        spawnParticles(
          particlesRef.current,
          originX,
          originY,
          lowSpec ? 2 : 4,
          '#bae6fd',
          80,
          2.0
        );
      }
    },
    [lowSpec, noGpu]
  );

  const spawnWaterBurstRef = useRef(spawnWaterBurst);
  useEffect(() => {
    spawnWaterBurstRef.current = spawnWaterBurst;
  }, [spawnWaterBurst]);

  const applyBeamLaunchToLocal = useCallback(
    (player: LocalPlayer, nx: number, ny: number, hitX: number, hitY: number) => {
      const now = performance.now();
      if (now - lastWaterBeamKbAtRef.current < 160) return;
      lastWaterBeamKbAtRef.current = now;
      lastWaterKbAtRef.current = now;

      const push = 920;
      const lift = 420;
      let nextVx = player.vx * 0.35 + nx * push - player.gravX * lift;
      let nextVy = player.vy * 0.35 + ny * push - player.gravY * lift;
      const maxBeamKb = 1320;
      const mag = Math.hypot(nextVx, nextVy);
      if (mag > maxBeamKb) {
        const scale = maxBeamKb / mag;
        nextVx *= scale;
        nextVy *= scale;
      }

      player.vx = nextVx;
      player.vy = nextVy;
      player.grounded = false;
      player.squashX = 0.72;
      player.squashY = 1.28;
      if (!lowSpec && !noGpu) {
        cameraRef.current.shake = Math.max(cameraRef.current.shake, 7.5);
      }
      soundFX.playWaterBeamHit();
      if (!noGpu) {
        spawnParticles(
          particlesRef.current,
          hitX,
          hitY,
          lowSpec ? 6 : 16,
          '#bae6fd',
          260,
          3.4
        );
      }
    },
    [lowSpec, noGpu]
  );

  const fireWaterBeam = useCallback(
    (
      originX: number,
      originY: number,
      aimAngle: number,
      gravX: number,
      gravY: number,
      ownerUid: string
    ) => {
      const worldW = levelWidthRef.current * TILE_SIZE;
      const worldH = levelHeightRef.current * TILE_SIZE;
      const player = playerRef.current;
      const canHitLocal =
        modeRef.current === 'play' &&
        !player.finished &&
        !player.failed &&
        ownerUid !== profile.uid;

      // Subtle random jitter + very light gravity sag so it feels like a mostly-straight pressurized water beam
      const beamAngle = aimAngle + (Math.random() - 0.5) * 0.022;
      const dirX = Math.cos(beamAngle);
      const dirY = Math.sin(beamAngle);
      const maxDist = 760;
      const stepDist = 10;

      const points: Array<{ x: number; y: number }> = [{ x: originX, y: originY }];
      let endX = originX;
      let endY = originY;
      let hitSolidWall = false;
      let hitLocal = false;
      const hitRemotes = new Set<string>();
      const now = performance.now();

      for (let dist = stepDist; dist <= maxDist; dist += stepDist) {
        const sag = 0.00009 * dist * dist;
        const px = originX + dirX * dist + gravX * sag;
        const py = originY + dirY * dist + gravY * sag;

        const outOfBounds = px < -24 || px > worldW + 24 || py < -24 || py > worldH + 24;
        const tx = Math.floor(px / TILE_SIZE);
        const ty = Math.floor(py / TILE_SIZE);
        const solid = isSolidTile(tilesRef.current[tileKey(tx, ty)]);

        if (outOfBounds || solid) {
          endX = px;
          endY = py;
          hitSolidWall = solid;
          points.push({ x: px, y: py });
          break;
        }

        endX = px;
        endY = py;
        if (dist % 20 === 0 || dist + stepDist > maxDist) {
          points.push({ x: px, y: py });
        }

        // Massive launch knockback if the beam blasts the local player
        if (
          canHitLocal &&
          !hitLocal &&
          Math.abs(px - player.x) <= player.halfW + 10 &&
          Math.abs(py - player.y) <= player.halfH + 10
        ) {
          hitLocal = true;
          applyBeamLaunchToLocal(player, dirX, dirY, px, py);
        }

        // Immediate splash feedback when blasting remote players
        for (const [uid, peer] of remotePlayersRef.current) {
          if (uid === ownerUid || peer.mode !== 'play' || hitRemotes.has(uid)) continue;
          const vis = remoteVisualsRef.current.get(uid);
          const rx = vis ? vis.x : peer.x;
          const ry = vis ? vis.y : peer.y;
          if (Math.abs(px - rx) <= 20 && Math.abs(py - ry) <= 22) {
            hitRemotes.add(uid);
            if (!noGpu) {
              spawnParticles(
                particlesRef.current,
                px,
                py,
                lowSpec ? 5 : 14,
                '#bae6fd',
                240,
                3.2
              );
            }
            if (ownerUid === profile.uid && now - lastRemoteSplashSoundRef.current > 90) {
              lastRemoteSplashSoundRef.current = now;
              soundFX.playWaterBeamHit();
            }
          }
        }
      }

      waterBeamsRef.current.push({
        points,
        life: 0.24,
        maxLife: 0.24,
      });
      if (waterBeamsRef.current.length > 16) {
        waterBeamsRef.current.splice(0, waterBeamsRef.current.length - 16);
      }

      // High-velocity pressurized water droplets streaking along the beam
      const dropCount = lowSpec || noGpu ? 6 : 12;
      const maxDrops = lowSpec || noGpu ? 44 : 110;
      const beamLen = Math.hypot(endX - originX, endY - originY);
      const staggerSpan = Math.min(84, beamLen * 0.45);
      for (let i = 0; i < dropCount; i++) {
        const spread = (Math.random() - 0.5) * 0.032;
        const speed = 1040 + Math.random() * 200;
        const a = beamAngle + spread;
        const offset = (i / Math.max(1, dropCount)) * staggerSpan;
        const maxLife = 0.42 + Math.random() * 0.22;
        waterDropsRef.current.push({
          x: originX + dirX * offset + (Math.random() - 0.5) * 2,
          y: originY + dirY * offset + (Math.random() - 0.5) * 2,
          vx: Math.cos(a) * speed,
          vy: Math.sin(a) * speed,
          life: maxLife,
          maxLife,
          radius: 2.8 + Math.random() * 1.4,
          ownerUid,
          gravX,
          gravY,
          beam: true,
        });
      }
      if (waterDropsRef.current.length > maxDrops) {
        waterDropsRef.current.splice(0, waterDropsRef.current.length - maxDrops);
      }

      if (!noGpu) {
        spawnParticles(
          particlesRef.current,
          originX,
          originY,
          lowSpec ? 3 : 7,
          '#e0f2fe',
          150,
          2.6
        );
        if (hitSolidWall) {
          spawnParticles(
            particlesRef.current,
            endX,
            endY,
            lowSpec ? 4 : 10,
            '#7dd3fc',
            180,
            2.8
          );
        }
      }
    },
    [applyBeamLaunchToLocal, lowSpec, noGpu, profile.uid]
  );

  const fireWaterBeamRef = useRef(fireWaterBeam);
  useEffect(() => {
    fireWaterBeamRef.current = fireWaterBeam;
  }, [fireWaterBeam]);

  const stepWaterDrops = useCallback(
    (dt: number, player: LocalPlayer) => {
      const beams = waterBeamsRef.current;
      for (let i = beams.length - 1; i >= 0; i--) {
        beams[i].life -= dt;
        if (beams[i].life <= 0) {
          beams.splice(i, 1);
        }
      }

      const drops = waterDropsRef.current;
      if (drops.length === 0) return;
      const worldW = levelWidthRef.current * TILE_SIZE;
      const worldH = levelHeightRef.current * TILE_SIZE;
      const now = performance.now();
      const canHitLocal =
        modeRef.current === 'play' && !player.finished && !player.failed;

      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        const gravScale = d.beam ? 0.08 : 1;
        d.vx += d.gravX * 520 * gravScale * dt;
        d.vy += d.gravY * 520 * gravScale * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.life -= dt;

        // Check hit on local player from another player's squirt gun -> apply knockback!
        if (
          canHitLocal &&
          d.ownerUid !== profile.uid &&
          Math.abs(d.x - player.x) <= player.halfW + (d.beam ? 10 : 7) &&
          Math.abs(d.y - player.y) <= player.halfH + (d.beam ? 10 : 7)
        ) {
          const speed = Math.hypot(d.vx, d.vy) || 1;
          const nx = d.vx / speed;
          const ny = d.vy / speed;

          if (d.beam) {
            applyBeamLaunchToLocal(player, nx, ny, d.x, d.y);
          } else {
            const freshBurst = now - lastWaterKbAtRef.current > 95;
            const push = freshBurst ? 140 : 36;
            const lift = freshBurst ? 110 : 24;

            const nextVx = player.vx + nx * push - player.gravX * lift;
            const nextVy = player.vy + ny * push - player.gravY * lift;
            const maxKb = 460;
            player.vx =
              Math.abs(nextVx) > maxKb && Math.abs(nextVx) > Math.abs(player.vx)
                ? Math.sign(nextVx) * maxKb
                : nextVx;
            player.vy =
              Math.abs(nextVy) > maxKb && Math.abs(nextVy) > Math.abs(player.vy)
                ? Math.sign(nextVy) * maxKb
                : nextVy;

            if (freshBurst) {
              player.grounded = false;
              player.squashX = 0.84;
              player.squashY = 1.16;
              if (!lowSpec && !noGpu) {
                cameraRef.current.shake = Math.max(cameraRef.current.shake, 2.5);
              }
              soundFX.playWaterHit();
              lastWaterKbAtRef.current = now;
            }

            if (!noGpu) {
              spawnParticles(
                particlesRef.current,
                d.x,
                d.y,
                lowSpec ? 2 : 5,
                '#7dd3fc',
                115,
                2.6
              );
            }
          }
          drops.splice(i, 1);
          continue;
        }

        // Visual hit feedback when drops splash onto remote players in Play Mode
        let hitRemote = false;
        for (const [uid, peer] of remotePlayersRef.current) {
          if (uid === d.ownerUid || peer.mode !== 'play') continue;
          const vis = remoteVisualsRef.current.get(uid);
          const rx = vis ? vis.x : peer.x;
          const ry = vis ? vis.y : peer.y;
          if (Math.abs(d.x - rx) <= 18 && Math.abs(d.y - ry) <= 20) {
            hitRemote = true;
            if (!noGpu) {
              spawnParticles(
                particlesRef.current,
                d.x,
                d.y,
                lowSpec ? 2 : 5,
                d.beam ? '#bae6fd' : '#7dd3fc',
                d.beam ? 180 : 110,
                2.5
              );
            }
            if (d.ownerUid === profile.uid && now - lastRemoteSplashSoundRef.current > 95) {
              lastRemoteSplashSoundRef.current = now;
              if (d.beam) {
                soundFX.playWaterBeamHit();
              } else {
                soundFX.playWaterHit();
              }
            }
            break;
          }
        }
        if (hitRemote) {
          drops.splice(i, 1);
          continue;
        }

        const tx = Math.floor(d.x / TILE_SIZE);
        const ty = Math.floor(d.y / TILE_SIZE);
        const outOfBounds = d.x < -32 || d.x > worldW + 32 || d.y < -32 || d.y > worldH + 32;
        const hitSolid = isSolidTile(tilesRef.current[tileKey(tx, ty)]);

        if (d.life <= 0 || outOfBounds || hitSolid) {
          if (hitSolid && !noGpu) {
            spawnParticles(
              particlesRef.current,
              d.x,
              d.y,
              lowSpec ? 1 : 3,
              '#7dd3fc',
              75,
              2.2
            );
          }
          drops.splice(i, 1);
        }
      }
    },
    [applyBeamLaunchToLocal, lowSpec, noGpu, profile.uid]
  );

  const squirtWaterBurst = useCallback(
    (targetWx: number, targetWy: number, isBeam = false) => {
      const player = playerRef.current;
      const dx = targetWx - player.x;
      const dy = targetWy - player.y;
      const aimAngle =
        Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : player.facing === 1 ? 0 : Math.PI;

      if (Math.abs(dx) > 4) {
        player.facing = dx >= 0 ? 1 : -1;
      }
      squirtRecoilRef.current = isBeam ? 1.6 : 1.0;

      const nozzleX = player.x + Math.cos(aimAngle) * 18;
      const nozzleY = player.y + Math.sin(aimAngle) * 18;
      if (isBeam) {
        fireWaterBeam(
          nozzleX,
          nozzleY,
          aimAngle,
          player.gravX,
          player.gravY,
          profile.uid
        );
        mpSessionRef.current?.sendSquirt({
          x: nozzleX,
          y: nozzleY,
          angle: aimAngle,
          vx: player.vx,
          vy: player.vy,
          gravX: player.gravX,
          gravY: player.gravY,
          beam: true,
        });
        soundFX.playWaterBeam();
      } else {
        spawnWaterBurst(
          nozzleX,
          nozzleY,
          aimAngle,
          player.vx,
          player.vy,
          player.gravX,
          player.gravY,
          profile.uid
        );
        mpSessionRef.current?.sendSquirt({
          x: nozzleX,
          y: nozzleY,
          angle: aimAngle,
          vx: player.vx,
          vy: player.vy,
          gravX: player.gravX,
          gravY: player.gravY,
          beam: false,
        });
        soundFX.playSquirt();
      }
    },
    [fireWaterBeam, profile.uid, spawnWaterBurst]
  );

  const canPlayerOccupyPos = (px: number, py: number, halfW: number, halfH: number): boolean => {
    const minTx = Math.floor((px - halfW + 1) / TILE_SIZE);
    const maxTx = Math.floor((px + halfW - 1) / TILE_SIZE);
    const minTy = Math.floor((py - halfH + 1) / TILE_SIZE);
    const maxTy = Math.floor((py + halfH - 1) / TILE_SIZE);
    const tiles = tilesRef.current;
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        if (isSolidTile(tiles[tileKey(tx, ty)])) return false;
      }
    }
    return true;
  };

  const fireGrappleHook = useCallback((targetWx: number, targetWy: number) => {
    const player = playerRef.current;
    if (player.finished || player.failed) return;
    const dx = targetWx - player.x;
    const dy = targetWy - player.y;
    const aimAngle =
      Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : player.facing === 1 ? 0 : Math.PI;
    if (Math.abs(dx) > 4) {
      player.facing = dx >= 0 ? 1 : -1;
    }

    const nozzleX = player.x + Math.cos(aimAngle) * 18;
    const nozzleY = player.y + Math.sin(aimAngle) * 18;
    grappleRecoilRef.current = 1.0;
    grappleRef.current = {
      phase: 'flying',
      x: nozzleX,
      y: nozzleY,
      vx: Math.cos(aimAngle) * GRAPPLE_HOOK_SPEED,
      vy: Math.sin(aimAngle) * GRAPPLE_HOOK_SPEED,
      angle: aimAngle,
      length: GRAPPLE_MAX_RANGE,
      anchorTx: -1,
      anchorTy: -1,
      whipTime: 0.25,
      deathsAtStart: player.deaths,
    };
    soundFX.playGrappleFire();
  }, []);

  const detachGrapple = useCallback(
    (withJumpBoost: boolean) => {
      const g = grappleRef.current;
      if (!g) return;
      const player = playerRef.current;
      const wasLatched = g.phase === 'latched';
      grappleRef.current = null;
      if (wasLatched) {
        if (withJumpBoost) {
          // Classic grapple-sling launch opposite gravity while preserving swing momentum
          const boost = 370;
          if (player.gravY !== 0) {
            const targetVy = -player.gravY * boost;
            if (Math.sign(player.vy) !== Math.sign(targetVy) || Math.abs(player.vy) < boost) {
              player.vy = targetVy;
            }
          } else if (player.gravX !== 0) {
            const targetVx = -player.gravX * boost;
            if (Math.sign(player.vx) !== Math.sign(targetVx) || Math.abs(player.vx) < boost) {
              player.vx = targetVx;
            }
          }
          player.grounded = false;
          player.squashX = 0.8;
          player.squashY = 1.22;
          soundFX.playJump();
        } else {
          soundFX.playGrappleDetach();
        }
      }
    },
    []
  );

  const stepGrapplePhysics = useCallback(
    (dt: number, player: LocalPlayer, held: Set<string>, spacePressed: boolean) => {
      grappleRecoilRef.current = Math.max(0, grappleRecoilRef.current - dt * 8);
      const g = grappleRef.current;
      if (!g) return;

      if (
        modeRef.current !== 'play' ||
        !grappleGunEnabledRef.current ||
        player.finished ||
        player.failed ||
        player.deaths !== g.deathsAtStart
      ) {
        grappleRef.current = null;
        return;
      }

      if (g.whipTime > 0) {
        g.whipTime = Math.max(0, g.whipTime - dt);
      }

      const worldW = levelWidthRef.current * TILE_SIZE;
      const worldH = levelHeightRef.current * TILE_SIZE;

      if (g.phase === 'flying') {
        const totalDist = Math.hypot(g.vx * dt, g.vy * dt);
        const steps = Math.max(1, Math.ceil(totalDist / 8));
        const subDt = dt / steps;
        let latched = false;

        for (let s = 0; s < steps; s++) {
          g.x += g.vx * subDt;
          g.y += g.vy * subDt;
          const distFromPlayer = Math.hypot(g.x - player.x, g.y - player.y);
          const outOfBounds = g.x < 0 || g.x > worldW || g.y < 0 || g.y > worldH;

          const tx = Math.floor(g.x / TILE_SIZE);
          const ty = Math.floor(g.y / TILE_SIZE);
          const tileCode = tilesRef.current[tileKey(tx, ty)];
          const canLatch = isSolidTile(tileCode) || tileCode === 'p';

          if (canLatch) {
            g.phase = 'latched';
            g.anchorTx = tx;
            g.anchorTy = ty;
            g.length = Math.max(
              GRAPPLE_MIN_LENGTH,
              Math.min(GRAPPLE_MAX_RANGE, distFromPlayer * 0.94)
            );
            g.whipTime = 0.14;
            latched = true;

            // Gentle initial zip-tug so grappling from the floor smoothly lifts you into a swing
            const toX = (g.x - player.x) / Math.max(1, distFromPlayer);
            const toY = (g.y - player.y) / Math.max(1, distFromPlayer);
            player.vx += toX * 115;
            player.vy += toY * 115;
            if (toY * player.gravY < -0.2 || toX * player.gravX < -0.2) {
              player.grounded = false;
            }
            if (!lowSpec && !noGpu) {
              cameraRef.current.shake = Math.max(cameraRef.current.shake, 2.2);
              spawnParticles(particlesRef.current, g.x, g.y, 8, '#fb923c', 140, 2.4);
            }
            soundFX.playGrappleLatch();
            break;
          }

          if (outOfBounds || distFromPlayer >= GRAPPLE_MAX_RANGE) {
            g.phase = 'retracting';
            break;
          }
        }
        if (!latched && g.phase === 'flying') {
          g.length = Math.hypot(g.x - player.x, g.y - player.y);
        }
        return;
      }

      if (g.phase === 'retracting') {
        const dx = player.x - g.x;
        const dy = player.y - g.y;
        const dist = Math.hypot(dx, dy);
        const step = GRAPPLE_RETRACT_SPEED * dt;
        if (dist <= step + 18) {
          grappleRef.current = null;
        } else {
          g.x += (dx / dist) * step;
          g.y += (dy / dist) * step;
          g.length = dist;
        }
        return;
      }

      // === LATCHED: Full 2D physics pendulum rope + swing pumping + reeling ===
      if (spacePressed) {
        detachGrapple(true);
        return;
      }

      // Auto-retract if the anchored block was erased
      const anchorCode = tilesRef.current[tileKey(g.anchorTx, g.anchorTy)];
      if (!isSolidTile(anchorCode) && anchorCode !== 'p') {
        g.phase = 'retracting';
        soundFX.playGrappleDetach();
        return;
      }

      const isVertGrav = player.gravY !== 0;
      const reelIn = isVertGrav
        ? held.has('w') || held.has('arrowup')
        : (player.gravX === 1 && (held.has('a') || held.has('arrowleft'))) ||
          (player.gravX === -1 && (held.has('d') || held.has('arrowright')));
      const reelOut = isVertGrav
        ? held.has('s') || held.has('arrowdown')
        : (player.gravX === 1 && (held.has('d') || held.has('arrowright'))) ||
          (player.gravX === -1 && (held.has('a') || held.has('arrowleft')));

      if (reelIn) {
        g.length = Math.max(GRAPPLE_MIN_LENGTH, g.length - 265 * dt);
      } else if (reelOut) {
        g.length = Math.min(GRAPPLE_MAX_RANGE, g.length + 230 * dt);
      }

      const dx = player.x - g.x;
      const dy = player.y - g.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.001) return;

      const nx = dx / dist;
      const ny = dy / dist;
      g.angle = Math.atan2(-dy, -dx);

      // Tangential swing pumping (A/D in vertical gravity, W/S in horizontal gravity)
      const pumpDir = isVertGrav
        ? (held.has('d') || held.has('arrowright') ? 1 : 0) -
          (held.has('a') || held.has('arrowleft') ? 1 : 0)
        : (held.has('s') || held.has('arrowdown') ? 1 : 0) -
          (held.has('w') || held.has('arrowup') ? 1 : 0);

      if (pumpDir !== 0 && !player.grounded) {
        // Tangent vector perpendicular to rope pointing in desired swing direction
        const tx = -ny;
        const ty = nx;
        const desiredX = isVertGrav ? pumpDir : 0;
        const desiredY = isVertGrav ? 0 : pumpDir;
        const align = tx * desiredX + ty * desiredY;
        const swingThrust = 430 * dt;
        player.vx += tx * align * swingThrust;
        player.vy += ty * align * swingThrust;
      }

      // Active winch pull when reeling in under tension
      if (reelIn && dist >= g.length - 4) {
        const pullSpeed = 240;
        const towardVel = -(player.vx * nx + player.vy * ny);
        if (towardVel < pullSpeed) {
          const boost = Math.min(pullSpeed - towardVel, 980 * dt);
          player.vx -= nx * boost;
          player.vy -= ny * boost;
        }
        player.grounded = false;
      }

      // Enforce taut rope pendulum constraint when stretched beyond rope length
      if (dist > g.length) {
        const overshoot = dist - g.length;

        // Cancel outward radial velocity so energy converts cleanly into pendulum swing!
        const vRadial = player.vx * nx + player.vy * ny;
        if (vRadial > 0) {
          player.vx -= nx * vRadial;
          player.vy -= ny * vRadial;
        }

        // Pull player back onto the rope arc without ever clipping through solid tiles
        const pullMag = Math.min(overshoot, 20);
        const targetX = player.x - nx * pullMag;
        const targetY = player.y - ny * pullMag;
        let blocked = false;
        if (canPlayerOccupyPos(targetX, player.y, player.halfW, player.halfH)) {
          player.x = targetX;
        } else {
          blocked = true;
        }
        if (canPlayerOccupyPos(player.x, targetY, player.halfW, player.halfH)) {
          player.y = targetY;
        } else {
          blocked = true;
        }

        if (blocked && overshoot > 2) {
          const spring = Math.min(320, overshoot * 14);
          player.vx -= nx * spring * dt * 8;
          player.vy -= ny * spring * dt * 8;
        }

        // Lift off ground when the rope pulls against gravity
        if (ny * player.gravY > 0.2 || nx * player.gravX > 0.2) {
          player.grounded = false;
        }

        // Keep swing speed exhilarating yet well-behaved for collision stepping
        const speed = Math.hypot(player.vx, player.vy);
        const maxSwingSpeed = 920;
        if (speed > maxSwingSpeed) {
          const scale = maxSwingSpeed / speed;
          player.vx *= scale;
          player.vy *= scale;
        }
      }
    },
    [detachGrapple, lowSpec, noGpu]
  );

  // Isolated Game Loop:
  // - Standard Mode: 60fps 2D offscreen + WebGL Pixel Shader Compositor
  // - Low-End PC Mode: 30fps half-res 2D canvas (zero WebGL)
  // - No GPU Mode: 24fps pure CPU HTML/DOM blocks (zero <canvas>, zero WebGL, zero GPU transforms)
  useEffect(() => {
    if (noGpu) {
      const viewportEl = noGpuViewportRef.current;
      const worldEl = noGpuWorldRef.current;
      const tilesEl = noGpuTilesRef.current;
      const remotesEl = noGpuRemotesRef.current;
      const playerHostEl = noGpuPlayerContainerRef.current;
      const effectsEl = noGpuEffectsRef.current;
      const hoverEl = noGpuHoverRef.current;
      const selGhostEl = noGpuSelectionGhostRef.current;
      const selPreviewEl = noGpuSelectionPreviewRef.current;
      const selBoxEl = noGpuSelectionBoxRef.current;
      if (!viewportEl || !worldEl || !tilesEl || !remotesEl || !playerHostEl || !effectsEl || !hoverEl) return;

      offscreenCanvasRef.current = null;
      compositorRef.current = null;

      const localPlayerEl = createNoGpuPlayerElement(profile.avatarColor, profile.username);
      playerHostEl.replaceChildren(localPlayerEl);

      const remoteEls = new Map<string, { mode: PlayMode; el: HTMLDivElement }>();
      remotesEl.replaceChildren();

      let logicalW = Math.max(320, viewportEl.clientWidth || 640);
      let logicalH = Math.max(240, viewportEl.clientHeight || 480);
      const onResize = () => {
        logicalW = Math.max(320, viewportEl.clientWidth || 640);
        logicalH = Math.max(240, viewportEl.clientHeight || 480);
      };
      window.addEventListener('resize', onResize);

      let rafId = 0;
      let lastTime = performance.now();
      let lastHudSync = 0;
      let lastTileSig = '';
      let lastSkyColor = '';
      let lastBuildBorder = '';
      let lastWorldW = 0;
      let lastWorldH = 0;
      let lastNoGpuPreviewVer = -1;

      const tickNoGpu = (now: number) => {
        const rawDt = (now - lastTime) / 1000;
        // Calm ~24fps pure CPU cadence so machines without GPUs never glitch or black-screen
        if (rawDt < 0.040) {
          rafId = window.requestAnimationFrame(tickNoGpu);
          return;
        }
        lastTime = now;
        const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

        const w = logicalW;
        const h = logicalH;
        const worldW = levelWidthRef.current * TILE_SIZE;
        const worldH = levelHeightRef.current * TILE_SIZE;
        const cam = cameraRef.current;
        const player = playerRef.current;
        const held = keysHeldRef.current;

        if (particlesRef.current.length > 0) {
          particlesRef.current.length = 0;
        }

        if (modeRef.current === 'play') {
          const isLatched = grappleRef.current?.phase === 'latched';
          const spacePressed = spaceJustPressedRef.current;
          spaceJustPressedRef.current = false;
          const input = {
            left: held.has('a') || held.has('arrowleft'),
            right: held.has('d') || held.has('arrowright'),
            up: held.has('w') || held.has('arrowup'),
            down: held.has('s') || held.has('arrowdown'),
            jumpHeld:
              !isLatched &&
              (held.has(' ') ||
                (player.gravY === 1 && (held.has('w') || held.has('arrowup'))) ||
                (player.gravY === -1 &&
                  (held.has('s') || held.has('arrowdown') || held.has('w') || held.has('arrowup')))),
            jumpJustPressed: !isLatched && jumpJustPressedRef.current,
          };
          jumpJustPressedRef.current = false;

          const simEvents = stepPlayerPhysics(
            player,
            tilesRef.current,
            input,
            dt,
            particlesRef.current,
            springTimersRef.current,
            {
              requireAllCoins: requireAllCoinsRef.current,
              allowDoubleJump: allowDoubleJumpRef.current,
              totalCoins: totalCoinsRef.current,
              timeLimitSec: ignoreTimeLimitRef.current ? null : timeLimitSecRef.current,
              levelWidth: levelWidthRef.current,
              levelHeight: levelHeightRef.current,
            }
          );
          particlesRef.current.length = 0;

          stepGrapplePhysics(dt, player, held, spacePressed);

          if (simEvents.goalLockedTouched && now - lastGoalLockedNoticeRef.current > 2200) {
            lastGoalLockedNoticeRef.current = now;
            const remaining = Math.max(1, totalCoinsRef.current - player.coinsCount);
            showNotice(
              `Goal locked! Collect ${remaining} more Star Coin${remaining === 1 ? '' : 's'} to finish.`
            );
          }

          if (simEvents.goalJustReached) {
            void handleGoalReachedRef.current(player.finishTime);
          }

          checkPlayerInLevelDoor(player);
          squirtRecoilRef.current = Math.max(0, squirtRecoilRef.current - dt * 8);

          const targetCamX = Math.max(0, Math.min(worldW - w, player.x - w * 0.5));
          const targetCamY = Math.max(0, Math.min(worldH - h, player.y - h * 0.5));
          cam.x += (targetCamX - cam.x) * Math.min(1, dt * 8);
          cam.y += (targetCamY - cam.y) * Math.min(1, dt * 8);

          if (now - lastHudSync > 120 || simEvents.goalJustReached || simEvents.timeLimitExpired) {
            lastHudSync = now;
            setHud({
              runTime: player.runTime,
              coins: player.coinsCount,
              totalCoins: totalCoinsRef.current,
              deaths: player.deaths,
              gravX: player.gravX,
              gravY: player.gravY,
              finished: player.finished,
              failed: player.failed,
              finishTime: player.finishTime,
            });
          }
        } else {
          jumpJustPressedRef.current = false;
          spaceJustPressedRef.current = false;
          if (grappleRef.current) grappleRef.current = null;
          const panSpeed = 460;
          const hasSelection = Boolean(selectionRef.current);
          if (held.has('a') || (!hasSelection && held.has('arrowleft'))) cam.x -= panSpeed * dt;
          if (held.has('d') || (!hasSelection && held.has('arrowright'))) cam.x += panSpeed * dt;
          if (held.has('w') || (!hasSelection && held.has('arrowup'))) cam.y -= panSpeed * dt;
          if (held.has('s') || (!hasSelection && held.has('arrowdown'))) cam.y += panSpeed * dt;
          cam.x = Math.max(-w * 0.5, Math.min(worldW - w * 0.5, cam.x));
          cam.y = Math.max(-h * 0.5, Math.min(worldH - h * 0.5, cam.y));
        }

        stepWaterDrops(dt, player);

        const localGrapple = grappleRef.current;
        const localSquirtAngle =
          localGrapple && grappleGunEnabledRef.current
            ? Math.atan2(localGrapple.y - player.y, localGrapple.x - player.x)
            : mouseWorldRef.current
            ? Math.atan2(mouseWorldRef.current.y - player.y, mouseWorldRef.current.x - player.x)
            : player.facing === 1
            ? 0
            : Math.PI;

        // Broadcast multiplayer presence
        mpSessionRef.current?.sendPlayerState({
          mode: modeRef.current,
          x: player.x,
          y: player.y,
          vx: player.vx,
          vy: player.vy,
          gravX: player.gravX,
          gravY: player.gravY,
          facing: player.facing,
          grounded: player.grounded,
          animState: player.animState,
          cursorTileX: modeRef.current === 'build' ? hoverTileRef.current?.x ?? null : null,
          cursorTileY: modeRef.current === 'build' ? hoverTileRef.current?.y ?? null : null,
          selectedTile: selectedToolRef.current,
          squirtGun: squirtGunEnabledRef.current,
          squirtAngle: localSquirtAngle,
          grappleGun: grappleGunEnabledRef.current,
          grappleActive: Boolean(localGrapple && modeRef.current === 'play'),
          grappleX: localGrapple?.x ?? 0,
          grappleY: localGrapple?.y ?? 0,
        });

        // Sky color (flat solid color, zero gradients)
        const skyColor = NO_GPU_SKY_COLORS[themeRef.current];
        if (skyColor !== lastSkyColor) {
          viewportEl.style.backgroundColor = skyColor;
          lastSkyColor = skyColor;
        }

        // World camera offset via plain left/top (zero CSS transform)
        if (worldW !== lastWorldW) {
          worldEl.style.width = `${worldW}px`;
          lastWorldW = worldW;
        }
        if (worldH !== lastWorldH) {
          worldEl.style.height = `${worldH}px`;
          lastWorldH = worldH;
        }
        worldEl.style.left = `${-Math.round(cam.x)}px`;
        worldEl.style.top = `${-Math.round(cam.y)}px`;
        const borderVal = modeRef.current === 'build' ? '2px solid rgba(255, 255, 255, 0.35)' : 'none';
        if (borderVal !== lastBuildBorder) {
          worldEl.style.border = borderVal;
          lastBuildBorder = borderVal;
        }

        const goalLocked =
          modeRef.current === 'play' &&
          requireAllCoinsRef.current &&
          totalCoinsRef.current > 0 &&
          player.coinsCount < totalCoinsRef.current;

        const revealedFgKeys =
          modeRef.current === 'play'
            ? computeRevealedFgKeys(player, fgTilesRef.current)
            : undefined;
        const revealedSig =
          revealedFgKeys && revealedFgKeys.size > 0
            ? Array.from(revealedFgKeys).sort().join(',')
            : '';

        // Rebuild tile DOM layer ONLY when tiles, mode, collected coins, goal lock, checkpoint, or secret reveal change
        const tileSig = `${tileVersionRef.current}|${modeRef.current}|${
          modeRef.current === 'play' ? player.collectedCoins.size : -1
        }|${modeRef.current === 'play' ? player.activeCheckpointKey ?? '' : ''}|${
          goalLocked ? '1' : '0'
        }|${revealedSig}`;
        if (tileSig !== lastTileSig) {
          lastTileSig = tileSig;
          renderNoGpuTilesToDom(tilesEl, tilesRef.current, {
            bgTiles: bgTilesRef.current,
            fgTiles: fgTilesRef.current,
            doorTargets: doorTargetsRef.current,
            revealedFgKeys,
            isBuildMode: modeRef.current === 'build',
            collectedCoins: modeRef.current === 'play' ? player.collectedCoins : undefined,
            activeCheckpointKey: modeRef.current === 'play' ? player.activeCheckpointKey : null,
            goalLocked,
          });
        }

        // Local player div (only visible in Play Mode)
        if (modeRef.current === 'play') {
          localPlayerEl.style.display = 'block';
          updateNoGpuPlayerDom(localPlayerEl, {
            x: player.x,
            y: player.y,
            gravX: player.gravX,
            gravY: player.gravY,
            facing: player.facing,
            color: profile.avatarColor,
            username: profile.username,
            hurtFlash: player.hurtFlashTimer > 0,
          });
        } else {
          localPlayerEl.style.display = 'none';
        }

        // Pure CPU HTML/DOM rendering for Admin Guns, Physics Ropes & Water Drops (zero CSS transforms)
        const hasRemoteGun = Array.from(remotePlayersRef.current.values()).some(
          (p) => p.mode === 'play' && (p.squirtGun || p.grappleGun || p.grappleActive)
        );
        const showLocalSquirt = modeRef.current === 'play' && squirtGunEnabledRef.current;
        const showLocalGrapple = modeRef.current === 'play' && grappleGunEnabledRef.current;
        const activeLocalGrapple = showLocalGrapple ? grappleRef.current : null;
        if (
          showLocalSquirt ||
          showLocalGrapple ||
          hasRemoteGun ||
          waterDropsRef.current.length > 0 ||
          waterBeamsRef.current.length > 0
        ) {
          const frag = document.createDocumentFragment();
          const appendGun = (gx: number, gy: number, angle: number, isGrapple: boolean) => {
            const gunEl = document.createElement('div');
            gunEl.style.position = 'absolute';
            gunEl.style.left = `${Math.round(gx + Math.cos(angle) * 12 - 5)}px`;
            gunEl.style.top = `${Math.round(gy + Math.sin(angle) * 12 - 4)}px`;
            gunEl.style.width = '10px';
            gunEl.style.height = '7px';
            gunEl.style.backgroundColor = isGrapple ? '#475569' : '#06b6d4';
            gunEl.style.border = isGrapple ? '1px solid #f97316' : '1px solid #facc15';
            gunEl.style.pointerEvents = 'none';
            frag.appendChild(gunEl);
          };
          const appendNoGpuRope = (
            sx: number,
            sy: number,
            ex: number,
            ey: number,
            ropeLen: number,
            gx: number,
            gy: number,
            latched: boolean
          ) => {
            const dist = Math.hypot(ex - sx, ey - sy);
            const segs = Math.max(4, Math.min(24, Math.ceil(dist / 16)));
            const pts = sampleGrappleRopePoints(sx, sy, ex, ey, ropeLen, gx, gy, 0, segs);
            for (const pt of pts) {
              const dot = document.createElement('div');
              dot.style.position = 'absolute';
              dot.style.left = `${Math.round(pt.x - 2)}px`;
              dot.style.top = `${Math.round(pt.y - 2)}px`;
              dot.style.width = '4px';
              dot.style.height = '4px';
              dot.style.backgroundColor = latched ? '#fbbf24' : '#cbd5e1';
              dot.style.pointerEvents = 'none';
              frag.appendChild(dot);
            }
            const claw = document.createElement('div');
            claw.style.position = 'absolute';
            claw.style.left = `${Math.round(ex - 4)}px`;
            claw.style.top = `${Math.round(ey - 4)}px`;
            claw.style.width = '8px';
            claw.style.height = '8px';
            claw.style.backgroundColor = latched ? '#f97316' : '#f1f5f9';
            claw.style.border = '1px solid #0f172a';
            claw.style.pointerEvents = 'none';
            frag.appendChild(claw);
          };

          if (showLocalSquirt) {
            const aimTarget = mouseWorldRef.current;
            const aimAngle = aimTarget
              ? Math.atan2(aimTarget.y - player.y, aimTarget.x - player.x)
              : player.facing === 1
              ? 0
              : Math.PI;
            appendGun(player.x, player.y, aimAngle, false);
          }
          if (showLocalGrapple) {
            const aimAngle = activeLocalGrapple
              ? Math.atan2(activeLocalGrapple.y - player.y, activeLocalGrapple.x - player.x)
              : mouseWorldRef.current
              ? Math.atan2(mouseWorldRef.current.y - player.y, mouseWorldRef.current.x - player.x)
              : player.facing === 1
              ? 0
              : Math.PI;
            if (activeLocalGrapple) {
              appendNoGpuRope(
                player.x + Math.cos(aimAngle) * 14,
                player.y + Math.sin(aimAngle) * 14,
                activeLocalGrapple.x,
                activeLocalGrapple.y,
                activeLocalGrapple.length,
                player.gravX,
                player.gravY,
                activeLocalGrapple.phase === 'latched'
              );
            }
            appendGun(player.x, player.y, aimAngle, true);
          }
          for (const [uid, peer] of remotePlayersRef.current) {
            if (peer.mode === 'play') {
              const vis = remoteVisualsRef.current.get(uid);
              const px = vis ? vis.x : peer.x;
              const py = vis ? vis.y : peer.y;
              if (peer.grappleActive && peer.grappleX !== undefined && peer.grappleY !== undefined) {
                const dist = Math.hypot(peer.grappleX - px, peer.grappleY - py);
                appendNoGpuRope(
                  px,
                  py,
                  peer.grappleX,
                  peer.grappleY,
                  dist,
                  peer.gravX,
                  peer.gravY,
                  true
                );
              }
              if (peer.squirtGun) {
                appendGun(px, py, peer.squirtAngle ?? (peer.facing === 1 ? 0 : Math.PI), false);
              } else if (peer.grappleGun) {
                appendGun(px, py, peer.squirtAngle ?? (peer.facing === 1 ? 0 : Math.PI), true);
              }
            }
          }
          for (const beam of waterBeamsRef.current) {
            const ratio = Math.max(0.2, Math.min(1, beam.life / beam.maxLife));
            for (const pt of beam.points) {
              const segEl = document.createElement('div');
              segEl.style.position = 'absolute';
              segEl.style.left = `${Math.round(pt.x - 4)}px`;
              segEl.style.top = `${Math.round(pt.y - 4)}px`;
              segEl.style.width = '8px';
              segEl.style.height = '8px';
              segEl.style.borderRadius = '4px';
              segEl.style.backgroundColor = '#38bdf8';
              segEl.style.border = '1px solid #f0f9ff';
              segEl.style.opacity = ratio.toFixed(2);
              segEl.style.pointerEvents = 'none';
              frag.appendChild(segEl);
            }
          }
          for (const d of waterDropsRef.current) {
            const dropEl = document.createElement('div');
            dropEl.style.position = 'absolute';
            const size = d.beam ? 7 : 6;
            const half = Math.floor(size / 2);
            dropEl.style.left = `${Math.round(d.x - half)}px`;
            dropEl.style.top = `${Math.round(d.y - half)}px`;
            dropEl.style.width = `${size}px`;
            dropEl.style.height = `${size}px`;
            dropEl.style.borderRadius = `${half}px`;
            dropEl.style.backgroundColor = d.beam ? '#e0f2fe' : '#38bdf8';
            dropEl.style.pointerEvents = 'none';
            frag.appendChild(dropEl);
          }
          effectsEl.replaceChildren(frag);
        } else if (effectsEl.childElementCount > 0) {
          effectsEl.replaceChildren();
        }

        // Remote players & builder cursors (velocity-assisted smoothing)
        const nowMs = Date.now();
        const activeUids = new Set<string>();
        for (const [uid, peer] of remotePlayersRef.current) {
          activeUids.add(uid);
          const ageSec =
            peer.mode === 'play'
              ? Math.max(0, Math.min(0.22, (nowMs - peer.lastSeen) / 1000))
              : 0;
          const targetX = peer.x + peer.vx * ageSec;
          const targetY = peer.y + peer.vy * ageSec;
          const targetA = getTargetAngleForGravity(peer.gravX, peer.gravY);

          let vis = remoteVisualsRef.current.get(uid);
          if (!vis) {
            vis = { x: targetX, y: targetY, angle: targetA };
            remoteVisualsRef.current.set(uid, vis);
          } else {
            const dx = targetX - vis.x;
            const dy = targetY - vis.y;
            if (dx * dx + dy * dy > 240 * 240) {
              vis.x = targetX;
              vis.y = targetY;
              vis.angle = targetA;
            } else {
              const blend = Math.min(1, dt * 20);
              vis.x += dx * blend;
              vis.y += dy * blend;
              vis.angle += (targetA - vis.angle) * blend;
            }
          }

          let entry = remoteEls.get(uid);
          if (!entry || entry.mode !== peer.mode) {
            if (entry) entry.el.remove();
            if (peer.mode === 'play') {
              const el = createNoGpuPlayerElement(peer.avatarColor, peer.username);
              remotesEl.appendChild(el);
              entry = { mode: 'play', el };
            } else {
              const el = document.createElement('div');
              el.style.position = 'absolute';
              el.style.width = `${TILE_SIZE}px`;
              el.style.height = `${TILE_SIZE}px`;
              el.style.boxSizing = 'border-box';
              el.style.border = `2px solid ${peer.avatarColor}`;
              el.style.pointerEvents = 'none';
              const tag = document.createElement('div');
              tag.style.position = 'absolute';
              tag.style.left = '0px';
              tag.style.top = '-16px';
              tag.style.backgroundColor = peer.avatarColor;
              tag.style.color = '#0f172a';
              tag.style.fontSize = '10px';
              tag.style.fontWeight = '700';
              tag.style.padding = '0 4px';
              tag.style.whiteSpace = 'nowrap';
              tag.textContent = peer.username;
              el.appendChild(tag);
              remotesEl.appendChild(el);
              entry = { mode: 'build', el };
            }
            remoteEls.set(uid, entry);
          }

          if (peer.mode === 'play') {
            updateNoGpuPlayerDom(entry.el, {
              x: vis.x,
              y: vis.y,
              gravX: peer.gravX,
              gravY: peer.gravY,
              facing: peer.facing,
              color: peer.avatarColor,
              username: peer.username,
            });
          } else if (peer.cursorTileX !== null && peer.cursorTileY !== null) {
            entry.el.style.display = 'block';
            entry.el.style.left = `${peer.cursorTileX * TILE_SIZE}px`;
            entry.el.style.top = `${peer.cursorTileY * TILE_SIZE}px`;
          } else {
            entry.el.style.display = 'none';
          }
        }
        for (const [uid, entry] of remoteEls) {
          if (!activeUids.has(uid)) {
            entry.el.remove();
            remoteEls.delete(uid);
          }
        }
        for (const uid of remoteVisualsRef.current.keys()) {
          if (!activeUids.has(uid)) {
            remoteVisualsRef.current.delete(uid);
          }
        }

        // Build Mode area selection & floating move preview (pure CPU HTML/DOM)
        const activeSel = modeRef.current === 'build' && canEditRef.current ? selectionRef.current : null;
        if (selGhostEl && selPreviewEl && selBoxEl) {
          if (activeSel) {
            if (activeSel.floating && (activeSel.x !== activeSel.origX || activeSel.y !== activeSel.origY)) {
              selGhostEl.style.display = 'block';
              selGhostEl.style.left = `${activeSel.origX * TILE_SIZE}px`;
              selGhostEl.style.top = `${activeSel.origY * TILE_SIZE}px`;
              selGhostEl.style.width = `${activeSel.w * TILE_SIZE}px`;
              selGhostEl.style.height = `${activeSel.h * TILE_SIZE}px`;
            } else {
              selGhostEl.style.display = 'none';
            }

            if (activeSel.floating) {
              if (lastNoGpuPreviewVer !== selectionPreviewVersionRef.current) {
                lastNoGpuPreviewVer = selectionPreviewVersionRef.current;
                const prevTiles: Record<string, TileCode> = {};
                const prevBg: Record<string, BgTileCode> = {};
                const prevFg: Record<string, FgTileCode> = {};
                const prevDoors: Record<string, LevelDoorTarget> = {};
                for (const c of activeSel.cells) {
                  const rk = tileKey(c.rx, c.ry);
                  if (c.fg) prevTiles[rk] = c.fg;
                  if (c.bg) prevBg[rk] = c.bg;
                  if (c.cover) prevFg[rk] = c.cover;
                  if (c.fg === 'ld' && c.doorTarget) prevDoors[rk] = c.doorTarget;
                }
                renderNoGpuTilesToDom(selPreviewEl, prevTiles, {
                  bgTiles: prevBg,
                  fgTiles: prevFg,
                  doorTargets: prevDoors,
                  isBuildMode: true,
                });
              }
              selPreviewEl.style.display = 'block';
              selPreviewEl.style.left = `${activeSel.x * TILE_SIZE}px`;
              selPreviewEl.style.top = `${activeSel.y * TILE_SIZE}px`;
              selPreviewEl.style.width = `${activeSel.w * TILE_SIZE}px`;
              selPreviewEl.style.height = `${activeSel.h * TILE_SIZE}px`;
            } else {
              selPreviewEl.style.display = 'none';
              if (lastNoGpuPreviewVer !== -1) {
                lastNoGpuPreviewVer = -1;
                selPreviewEl.replaceChildren();
              }
            }

            selBoxEl.style.display = 'block';
            selBoxEl.style.left = `${activeSel.x * TILE_SIZE}px`;
            selBoxEl.style.top = `${activeSel.y * TILE_SIZE}px`;
            selBoxEl.style.width = `${activeSel.w * TILE_SIZE}px`;
            selBoxEl.style.height = `${activeSel.h * TILE_SIZE}px`;
            selBoxEl.style.border = activeSel.floating
              ? '2px dashed #fbbf24'
              : '2px dashed #38bdf8';
            selBoxEl.style.backgroundColor = activeSel.floating
              ? 'rgba(251, 191, 36, 0.14)'
              : 'rgba(56, 189, 248, 0.14)';
            const selLabel = activeSel.floating
              ? `Moving ${activeSel.w}×${activeSel.h}`
              : `${activeSel.w}×${activeSel.h} · Drag`;
            if (selBoxEl.textContent !== selLabel) {
              selBoxEl.textContent = selLabel;
            }
          } else {
            selGhostEl.style.display = 'none';
            selPreviewEl.style.display = 'none';
            selBoxEl.style.display = 'none';
            if (lastNoGpuPreviewVer !== -1) {
              lastNoGpuPreviewVer = -1;
              selPreviewEl.replaceChildren();
            }
          }
        }

        // Build Mode hover box (supports 1x1 through 7x7 brush sizes)
        const hoverInsideSel =
          Boolean(activeSel) &&
          Boolean(hoverTileRef.current) &&
          hoverTileRef.current!.x >= activeSel!.x &&
          hoverTileRef.current!.x < activeSel!.x + activeSel!.w &&
          hoverTileRef.current!.y >= activeSel!.y &&
          hoverTileRef.current!.y < activeSel!.y + activeSel!.h;

        if (
          modeRef.current === 'build' &&
          canEditRef.current &&
          hoverTileRef.current &&
          !(selectedToolRef.current === 'select' && (hoverInsideSel || pointerStateRef.current.selectMode !== 'none'))
        ) {
          const tool = selectedToolRef.current;
          const effectiveSize = getEffectiveBrushSize(tool, brushSizeRef.current);
          const footprint = getBrushFootprint(
            hoverTileRef.current.x,
            hoverTileRef.current.y,
            effectiveSize,
            levelWidthRef.current,
            levelHeightRef.current
          );
          const boxW = (footprint.maxX - footprint.minX + 1) * TILE_SIZE;
          const boxH = (footprint.maxY - footprint.minY + 1) * TILE_SIZE;

          hoverEl.style.display = 'block';
          hoverEl.style.left = `${footprint.minX * TILE_SIZE}px`;
          hoverEl.style.top = `${footprint.minY * TILE_SIZE}px`;
          hoverEl.style.width = `${boxW}px`;
          hoverEl.style.height = `${boxH}px`;

          const isErase = tool === 'erase';
          const isSelect = tool === 'select';
          let blockedCount = 0;
          if (!isErase && !isSelect) {
            for (const cell of footprint.cells) {
              const cellKey = tileKey(cell.x, cell.y);
              const cellBlocked =
                (isBgTileCode(tool) && blocksBackgroundTile(tilesRef.current[cellKey])) ||
                (isFgTileCode(tool) && isSolidTile(tilesRef.current[cellKey])) ||
                (!isBgTileCode(tool) &&
                  !isFgTileCode(tool) &&
                  ((blocksBackgroundTile(tool) && Boolean(bgTilesRef.current[cellKey])) ||
                    (isSolidTile(tool) && Boolean(fgTilesRef.current[cellKey]))));
              if (cellBlocked) blockedCount += 1;
            }
          }
          const allBlocked =
            !isErase && !isSelect && footprint.cells.length > 0 && blockedCount === footprint.cells.length;

          if (isSelect) {
            hoverEl.style.border = '2px dashed #38bdf8';
            hoverEl.style.backgroundColor = 'rgba(56, 189, 248, 0.14)';
          } else if (isErase || allBlocked) {
            hoverEl.style.border = '2px solid #fb7185';
            hoverEl.style.backgroundColor = 'rgba(244, 63, 94, 0.28)';
          } else if (isFgTileCode(tool)) {
            hoverEl.style.border = '2px solid #a78bfa';
            hoverEl.style.backgroundColor = 'rgba(167, 139, 250, 0.22)';
          } else if (isBgTileCode(tool)) {
            hoverEl.style.border = '2px solid #38bdf8';
            hoverEl.style.backgroundColor = 'rgba(56, 189, 248, 0.20)';
          } else {
            hoverEl.style.border = '2px solid #34d399';
            hoverEl.style.backgroundColor = 'rgba(52, 211, 153, 0.20)';
          }
          const badgeLabel = effectiveSize > 1 ? `${effectiveSize}×${effectiveSize}` : '';
          if (hoverEl.textContent !== badgeLabel) {
            hoverEl.textContent = badgeLabel;
          }
        } else {
          hoverEl.style.display = 'none';
        }

        rafId = window.requestAnimationFrame(tickNoGpu);
      };

      rafId = window.requestAnimationFrame(tickNoGpu);
      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', onResize);
        remoteEls.clear();
        remotesEl.replaceChildren();
        playerHostEl.replaceChildren();
        effectsEl.replaceChildren();
      };
    }

    const displayCanvas = displayCanvasRef.current;
    if (!displayCanvas) return;

    let renderCtx: CanvasRenderingContext2D | null = null;
    let offscreen: HTMLCanvasElement | null = null;
    let compositor: PixelShaderCompositor | null = null;

    if (lowSpec) {
      // Low-End PC Mode: ZERO WebGL context, ZERO offscreen buffer copies — direct 0.5x 2D canvas
      renderCtx = displayCanvas.getContext('2d', { alpha: false });
      offscreenCanvasRef.current = null;
      compositorRef.current = null;
    } else {
      offscreen = document.createElement('canvas');
      offscreenCanvasRef.current = offscreen;
      renderCtx = offscreen.getContext('2d');
      compositor = new PixelShaderCompositor(displayCanvas);
      compositorRef.current = compositor;
    }

    if (!renderCtx) return;
    const ctx = renderCtx;

    let logicalW = 640;
    let logicalH = 480;
    const renderScale = lowSpec ? 0.5 : 1;

    const resize = () => {
      const parent = displayCanvas.parentElement;
      if (!parent) return;
      logicalW = Math.max(320, parent.clientWidth);
      logicalH = Math.max(240, parent.clientHeight);
      const targetW = Math.max(160, Math.round(logicalW * renderScale));
      const targetH = Math.max(120, Math.round(logicalH * renderScale));
      if (displayCanvas.width !== targetW || displayCanvas.height !== targetH) {
        displayCanvas.width = targetW;
        displayCanvas.height = targetH;
      }
      if (offscreen && (offscreen.width !== logicalW || offscreen.height !== logicalH)) {
        offscreen.width = logicalW;
        offscreen.height = logicalH;
      }
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsedTime = 0;
    let lastHudSync = 0;

    const tick = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      // In Low-End Mode, cap to a calm 30fps to cut CPU/GPU usage in half
      if (lowSpec && rawDt < 0.031) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      elapsedTime += dt;

      const w = logicalW;
      const h = logicalH;
      const viewW = w / CAMERA_ZOOM;
      const viewH = h / CAMERA_ZOOM;
      const worldW = levelWidthRef.current * TILE_SIZE;
      const worldH = levelHeightRef.current * TILE_SIZE;
      const cam = cameraRef.current;
      const player = playerRef.current;
      const held = keysHeldRef.current;

      // Update tile pop animations (skipped in Low-End Mode)
      if (!lowSpec) {
        for (const [k, v] of tilePopTimersRef.current) {
          const next = v - dt * 5.2;
          if (next <= 0) tilePopTimersRef.current.delete(k);
          else tilePopTimersRef.current.set(k, next);
        }
      } else if (tilePopTimersRef.current.size > 0) {
        tilePopTimersRef.current.clear();
      }

      // Trim excess particles in Low-End Mode
      if (lowSpec && particlesRef.current.length > 20) {
        particlesRef.current.splice(0, particlesRef.current.length - 20);
      }

      if (modeRef.current === 'play') {
        const isLatched = grappleRef.current?.phase === 'latched';
        const spacePressed = spaceJustPressedRef.current;
        spaceJustPressedRef.current = false;
        const input = {
          left: held.has('a') || held.has('arrowleft'),
          right: held.has('d') || held.has('arrowright'),
          up: held.has('w') || held.has('arrowup'),
          down: held.has('s') || held.has('arrowdown'),
          jumpHeld:
            !isLatched &&
            (held.has(' ') ||
              (player.gravY === 1 && (held.has('w') || held.has('arrowup'))) ||
              (player.gravY === -1 && (held.has('s') || held.has('arrowdown') || held.has('w') || held.has('arrowup')))),
          jumpJustPressed: !isLatched && jumpJustPressedRef.current,
        };
        jumpJustPressedRef.current = false;

        const simEvents = stepPlayerPhysics(
          player,
          tilesRef.current,
          input,
          dt,
          particlesRef.current,
          springTimersRef.current,
          {
            requireAllCoins: requireAllCoinsRef.current,
            allowDoubleJump: allowDoubleJumpRef.current,
            totalCoins: totalCoinsRef.current,
            timeLimitSec: ignoreTimeLimitRef.current ? null : timeLimitSecRef.current,
            levelWidth: levelWidthRef.current,
            levelHeight: levelHeightRef.current,
          }
        );

        stepGrapplePhysics(dt, player, held, spacePressed);

        if (!lowSpec && simEvents.shakeIntensity > cam.shake) {
          cam.shake = simEvents.shakeIntensity;
        }

        if (simEvents.goalLockedTouched && now - lastGoalLockedNoticeRef.current > 2200) {
          lastGoalLockedNoticeRef.current = now;
          const remaining = Math.max(1, totalCoinsRef.current - player.coinsCount);
          showNotice(
            `Goal locked! Collect ${remaining} more Star Coin${remaining === 1 ? '' : 's'} to finish.`
          );
        }

        if (simEvents.goalJustReached) {
          void handleGoalReachedRef.current(player.finishTime);
        }

        checkPlayerInLevelDoor(player);
        squirtRecoilRef.current = Math.max(0, squirtRecoilRef.current - dt * 8);

        // Smooth predictive camera tracking
        const lookAheadX = player.vx * 0.16;
        const lookAheadY = player.vy * 0.09;
        const targetCamX = Math.max(
          0,
          Math.min(Math.max(0, worldW - viewW), player.x + lookAheadX - viewW * 0.5)
        );
        const targetCamY = Math.max(
          0,
          Math.min(Math.max(0, worldH - viewH), player.y + lookAheadY - viewH * 0.5)
        );
        cam.x += (targetCamX - cam.x) * Math.min(1, dt * 7.5);
        cam.y += (targetCamY - cam.y) * Math.min(1, dt * 7.5);

        if (now - lastHudSync > 80 || simEvents.goalJustReached || simEvents.timeLimitExpired) {
          lastHudSync = now;
          setHud({
            runTime: player.runTime,
            coins: player.coinsCount,
            totalCoins: totalCoinsRef.current,
            deaths: player.deaths,
            gravX: player.gravX,
            gravY: player.gravY,
            finished: player.finished,
            failed: player.failed,
            finishTime: player.finishTime,
          });
        }
      } else {
        // Build Mode: smooth camera panning with WASD / Arrow keys (arrows nudge selection when active)
        jumpJustPressedRef.current = false;
        spaceJustPressedRef.current = false;
        if (grappleRef.current) grappleRef.current = null;
        const panSpeed = 460 / CAMERA_ZOOM;
        const hasSelection = Boolean(selectionRef.current);
        if (held.has('a') || (!hasSelection && held.has('arrowleft'))) cam.x -= panSpeed * dt;
        if (held.has('d') || (!hasSelection && held.has('arrowright'))) cam.x += panSpeed * dt;
        if (held.has('w') || (!hasSelection && held.has('arrowup'))) cam.y -= panSpeed * dt;
        if (held.has('s') || (!hasSelection && held.has('arrowdown'))) cam.y += panSpeed * dt;
        cam.x = Math.max(-viewW * 0.5, Math.min(worldW - viewW * 0.5, cam.x));
        cam.y = Math.max(-viewH * 0.5, Math.min(worldH - viewH * 0.5, cam.y));

        // Update particles in build mode too
        for (let i = particlesRef.current.length - 1; i >= 0; i--) {
          const p = particlesRef.current[i];
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= 0.92;
          p.vy *= 0.92;
          p.life -= dt;
          if (p.life <= 0) particlesRef.current.splice(i, 1);
        }
      }

      stepWaterDrops(dt, player);

      // Camera shake decay
      cam.shake = Math.max(0, cam.shake - dt * 24);
      const shakeX = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake * 2 : 0;
      const shakeY = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake * 2 : 0;

      const localGrapple = grappleRef.current;
      const localSquirtAngle =
        localGrapple && grappleGunEnabledRef.current
          ? Math.atan2(localGrapple.y - player.y, localGrapple.x - player.x)
          : mouseWorldRef.current
          ? Math.atan2(mouseWorldRef.current.y - player.y, mouseWorldRef.current.x - player.x)
          : player.facing === 1
          ? 0
          : Math.PI;

      // Broadcast local player & cursor state to multiplayer peers
      mpSessionRef.current?.sendPlayerState({
        mode: modeRef.current,
        x: player.x,
        y: player.y,
        vx: player.vx,
        vy: player.vy,
        gravX: player.gravX,
        gravY: player.gravY,
        facing: player.facing,
        grounded: player.grounded,
        animState: player.animState,
        cursorTileX: modeRef.current === 'build' ? hoverTileRef.current?.x ?? null : null,
        cursorTileY: modeRef.current === 'build' ? hoverTileRef.current?.y ?? null : null,
        selectedTile: selectedToolRef.current,
        squirtGun: squirtGunEnabledRef.current,
        squirtAngle: localSquirtAngle,
        grappleGun: grappleGunEnabledRef.current,
        grappleActive: Boolean(localGrapple && modeRef.current === 'play'),
        grappleX: localGrapple?.x ?? 0,
        grappleY: localGrapple?.y ?? 0,
      });

      // === RENDER 2D WORLD ===
      ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
      drawParallaxBackdrop(ctx, w, h, cam.x, cam.y, themeRef.current, elapsedTime, lowSpec);

      ctx.save();
      ctx.scale(CAMERA_ZOOM, CAMERA_ZOOM);
      const snappedCamX = Math.round((cam.x + shakeX) * CAMERA_ZOOM) / CAMERA_ZOOM;
      const snappedCamY = Math.round((cam.y + shakeY) * CAMERA_ZOOM) / CAMERA_ZOOM;
      ctx.translate(-snappedCamX, -snappedCamY);

      // Compute visible tile viewport bounds
      const minVisX = Math.max(0, Math.floor(cam.x / TILE_SIZE) - 1);
      const maxVisX = Math.min(levelWidthRef.current - 1, Math.ceil((cam.x + viewW) / TILE_SIZE) + 1);
      const minVisY = Math.max(0, Math.floor(cam.y / TILE_SIZE) - 1);
      const maxVisY = Math.min(levelHeightRef.current - 1, Math.ceil((cam.y + viewH) / TILE_SIZE) + 1);

      // Pass 1: Draw visible Terraria-style Background Wall blocks (under-bleed behind solid & foreground blocks)
      const bgRenderOpts = {
        lowSpec,
        solidTiles: tilesRef.current,
        fgTiles: fgTilesRef.current,
      };
      for (let ty = minVisY; ty <= maxVisY; ty++) {
        for (let tx = minVisX; tx <= maxVisX; tx++) {
          const key = tileKey(tx, ty);
          const bgCode = bgTilesRef.current[key];
          if (!bgCode) continue;

          const pop = lowSpec ? 0 : tilePopTimersRef.current.get(`bg:${key}`);
          if (pop && pop > 0) {
            const scale = 1 + Math.sin(pop * Math.PI) * 0.12;
            const cx = tx * TILE_SIZE + TILE_SIZE * 0.5;
            const cy = ty * TILE_SIZE + TILE_SIZE * 0.5;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(scale, scale);
            ctx.translate(-cx, -cy);
            drawBgTile(ctx, bgTilesRef.current, tx, ty, bgCode, bgRenderOpts);
            ctx.restore();
          } else {
            drawBgTile(ctx, bgTilesRef.current, tx, ty, bgCode, bgRenderOpts);
          }
        }
      }

      // World boundary & subtle editor grid in Build Mode
      if (modeRef.current === 'build') {
        const pal = THEME_PALETTES[themeRef.current];
        ctx.strokeStyle = pal.gridColor;
        ctx.lineWidth = 1;
        const startCol = Math.max(0, Math.floor(cam.x / TILE_SIZE));
        const endCol = Math.min(levelWidthRef.current, Math.ceil((cam.x + viewW) / TILE_SIZE));
        const startRow = Math.max(0, Math.floor(cam.y / TILE_SIZE));
        const endRow = Math.min(levelHeightRef.current, Math.ceil((cam.y + viewH) / TILE_SIZE));

        ctx.beginPath();
        for (let c = startCol; c <= endCol; c++) {
          ctx.moveTo(c * TILE_SIZE + 0.5, startRow * TILE_SIZE);
          ctx.lineTo(c * TILE_SIZE + 0.5, endRow * TILE_SIZE);
        }
        for (let r = startRow; r <= endRow; r++) {
          ctx.moveTo(startCol * TILE_SIZE, r * TILE_SIZE + 0.5);
          ctx.lineTo(endCol * TILE_SIZE, r * TILE_SIZE + 0.5);
        }
        ctx.stroke();

        // Crisp world border outline
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 2;
        ctx.strokeRect(0, 0, worldW, worldH);
      }

      // Pass 2: Draw visible main tiles with seamless 8-neighbor auto-tiling (connected with foreground blocks)
      const tileRenderOpts = {
        collectedCoins: modeRef.current === 'play' ? player.collectedCoins : undefined,
        activeCheckpointKey: modeRef.current === 'play' ? player.activeCheckpointKey : null,
        springTimers: springTimersRef.current,
        lowSpec,
        fgTiles: fgTilesRef.current,
        doorTargets: doorTargetsRef.current,
        goalLocked:
          modeRef.current === 'play' &&
          requireAllCoinsRef.current &&
          totalCoinsRef.current > 0 &&
          player.coinsCount < totalCoinsRef.current,
      };

      for (let ty = minVisY; ty <= maxVisY; ty++) {
        for (let tx = minVisX; tx <= maxVisX; tx++) {
          const key = tileKey(tx, ty);
          const code = tilesRef.current[key];
          if (!code) continue;

          const pop = lowSpec ? 0 : tilePopTimersRef.current.get(key);
          if (pop && pop > 0) {
            const scale = 1 + Math.sin(pop * Math.PI) * 0.16;
            const cx = tx * TILE_SIZE + TILE_SIZE * 0.5;
            const cy = ty * TILE_SIZE + TILE_SIZE * 0.5;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(scale, scale);
            ctx.translate(-cx, -cy);
            drawTile(ctx, tilesRef.current, tx, ty, code, elapsedTime, tileRenderOpts);
            ctx.restore();
          } else {
            drawTile(ctx, tilesRef.current, tx, ty, code, elapsedTime, tileRenderOpts);
          }
        }
      }

      // Render Remote Players (both active runners AND live builder cursors!)
      const nowMs = Date.now();
      for (const uid of remoteVisualsRef.current.keys()) {
        if (!remotePlayersRef.current.has(uid)) {
          remoteVisualsRef.current.delete(uid);
        }
      }
      for (const [uid, peer] of remotePlayersRef.current) {
        // Velocity-assisted prediction (capped to 0.22s) + fast smooth catch-up
        const ageSec =
          peer.mode === 'play'
            ? Math.max(0, Math.min(0.22, (nowMs - peer.lastSeen) / 1000))
            : 0;
        const targetX = peer.x + peer.vx * ageSec;
        const targetY = peer.y + peer.vy * ageSec;
        const targetA = getTargetAngleForGravity(peer.gravX, peer.gravY);

        let vis = remoteVisualsRef.current.get(uid);
        if (!vis) {
          vis = {
            x: targetX,
            y: targetY,
            angle: targetA,
          };
          remoteVisualsRef.current.set(uid, vis);
        } else {
          const dx = targetX - vis.x;
          const dy = targetY - vis.y;
          if (dx * dx + dy * dy > 240 * 240) {
            vis.x = targetX;
            vis.y = targetY;
            vis.angle = targetA;
          } else {
            const blend = Math.min(1, dt * 20);
            vis.x += dx * blend;
            vis.y += dy * blend;
            vis.angle += (targetA - vis.angle) * blend;
          }
        }

        const activeEmote = peer.emote && peer.emoteUntil && peer.emoteUntil > nowMs ? peer.emote : null;

        if (peer.mode === 'play') {
          if (peer.grappleActive && peer.grappleX !== undefined && peer.grappleY !== undefined) {
            const rAngle = Math.atan2(peer.grappleY - vis.y, peer.grappleX - vis.x);
            const rDist = Math.hypot(peer.grappleX - vis.x, peer.grappleY - vis.y);
            drawGrappleRopeAndHook(
              ctx,
              vis.x + Math.cos(rAngle) * 14,
              vis.y + Math.sin(rAngle) * 14,
              peer.grappleX,
              peer.grappleY,
              rAngle,
              rDist,
              peer.gravX,
              peer.gravY,
              0,
              true,
              lowSpec
            );
          }
          drawCharacter(ctx, {
            x: vis.x,
            y: vis.y,
            angle: vis.angle,
            facing: peer.facing,
            color: peer.avatarColor,
            animState: peer.animState,
            runCycle: elapsedTime * 11,
            username: peer.username,
            emote: activeEmote,
            time: elapsedTime,
            lowSpec,
          });
          if (peer.squirtGun) {
            drawSquirtGun(
              ctx,
              vis.x,
              vis.y,
              peer.squirtAngle ?? (peer.facing === 1 ? 0 : Math.PI),
              0,
              lowSpec
            );
          } else if (peer.grappleGun) {
            const gAngle =
              peer.grappleActive && peer.grappleX !== undefined && peer.grappleY !== undefined
                ? Math.atan2(peer.grappleY - vis.y, peer.grappleX - vis.x)
                : peer.squirtAngle ?? (peer.facing === 1 ? 0 : Math.PI);
            drawGrappleGun(ctx, vis.x, vis.y, gAngle, 0, !peer.grappleActive, lowSpec);
          }
        } else if (peer.cursorTileX !== null && peer.cursorTileY !== null) {
          const rx = peer.cursorTileX * TILE_SIZE;
          const ry = peer.cursorTileY * TILE_SIZE;
          ctx.save();
          ctx.strokeStyle = peer.avatarColor;
          ctx.lineWidth = 2.5;
          ctx.strokeRect(rx + 1, ry + 1, TILE_SIZE - 2, TILE_SIZE - 2);
          ctx.fillStyle = peer.avatarColor;
          ctx.globalAlpha = 0.18;
          ctx.fillRect(rx, ry, TILE_SIZE, TILE_SIZE);
          ctx.globalAlpha = 1;

          ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
          const tw = ctx.measureText(peer.username).width;
          ctx.fillStyle = peer.avatarColor;
          ctx.fillRect(rx, ry - 18, tw + 10, 15);
          ctx.fillStyle = '#0f172a';
          ctx.fillText(peer.username, rx + 5, ry - 7);
          ctx.restore();
        }
      }

      // Draw Local Player Character in Play Mode (under secret foreground covers!)
      if (modeRef.current === 'play') {
        const activeGrapple = grappleGunEnabledRef.current ? grappleRef.current : null;
        if (activeGrapple) {
          const ropeAngle = Math.atan2(activeGrapple.y - player.y, activeGrapple.x - player.x);
          drawGrappleRopeAndHook(
            ctx,
            player.x + Math.cos(ropeAngle) * 14,
            player.y + Math.sin(ropeAngle) * 14,
            activeGrapple.x,
            activeGrapple.y,
            activeGrapple.angle,
            activeGrapple.length,
            player.gravX,
            player.gravY,
            activeGrapple.whipTime,
            activeGrapple.phase === 'latched',
            lowSpec
          );
        }

        const myEmote =
          localEmoteRef.current && localEmoteRef.current.until > nowMs
            ? localEmoteRef.current.text
            : null;
        drawCharacter(ctx, {
          x: player.x,
          y: player.y,
          angle: player.visualAngle,
          facing: player.facing,
          color: profile.avatarColor,
          animState: player.animState,
          runCycle: player.runCycle,
          squashX: player.squashX,
          squashY: player.squashY,
          hurtFlash: player.hurtFlashTimer > 0,
          scarfTrail: player.scarfTrail,
          username: profile.username,
          emote: myEmote,
          time: elapsedTime,
          lowSpec,
        });

        // Draw Admin Squirt Gun or Grapple Gun held by the player when toggled on
        if (squirtGunEnabledRef.current) {
          const aimPt = mouseWorldRef.current;
          const aimAngle = aimPt
            ? Math.atan2(aimPt.y - player.y, aimPt.x - player.x)
            : player.facing === 1
            ? 0
            : Math.PI;
          drawSquirtGun(ctx, player.x, player.y, aimAngle, squirtRecoilRef.current, lowSpec);
        } else if (grappleGunEnabledRef.current) {
          const aimPt = mouseWorldRef.current;
          const aimAngle = activeGrapple
            ? Math.atan2(activeGrapple.y - player.y, activeGrapple.x - player.x)
            : aimPt
            ? Math.atan2(aimPt.y - player.y, aimPt.x - player.x)
            : player.facing === 1
            ? 0
            : Math.PI;
          drawGrappleGun(
            ctx,
            player.x,
            player.y,
            aimAngle,
            grappleRecoilRef.current,
            !activeGrapple,
            lowSpec
          );
        }
      }

      // Draw active Squirt Gun hydro beams & water drops
      for (const beam of waterBeamsRef.current) {
        drawWaterBeam(ctx, beam, lowSpec);
      }
      for (const drop of waterDropsRef.current) {
        drawWaterDrop(ctx, drop, lowSpec);
      }

      // Draw pooled particles
      for (const p of particlesRef.current) {
        const alpha = Math.max(0, p.life / p.maxLife);
        if (lowSpec) {
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
        } else {
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.45 + alpha * 0.55), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Pass 4: Draw Secret Foreground Cover blocks ON TOP of players, items, bridges, and background walls
      const revealedFgKeys =
        modeRef.current === 'play'
          ? computeRevealedFgKeys(player, fgTilesRef.current)
          : null;
      const fgBlend = Math.min(1, dt * 10);

      for (let ty = minVisY; ty <= maxVisY; ty++) {
        for (let tx = minVisX; tx <= maxVisX; tx++) {
          const key = tileKey(tx, ty);
          const fgCode = fgTilesRef.current[key];
          if (!fgCode) continue;

          if (modeRef.current === 'play') {
            const targetAlpha = revealedFgKeys?.has(key) ? 0.16 : 1.0;
            let alpha = targetAlpha;
            if (!lowSpec) {
              const prevAlpha = fgAlphaMapRef.current.get(key) ?? 1.0;
              alpha = prevAlpha + (targetAlpha - prevAlpha) * fgBlend;
              if (Math.abs(alpha - targetAlpha) < 0.01) alpha = targetAlpha;
              fgAlphaMapRef.current.set(key, alpha);
            }
            drawFgTile(ctx, tilesRef.current, fgTilesRef.current, tx, ty, fgCode, elapsedTime, {
              alpha,
              lowSpec,
            });
          } else {
            const pop = lowSpec ? 0 : tilePopTimersRef.current.get(`fg:${key}`);
            if (pop && pop > 0) {
              const scale = 1 + Math.sin(pop * Math.PI) * 0.14;
              const cx = tx * TILE_SIZE + TILE_SIZE * 0.5;
              const cy = ty * TILE_SIZE + TILE_SIZE * 0.5;
              ctx.save();
              ctx.translate(cx, cy);
              ctx.scale(scale, scale);
              ctx.translate(-cx, -cy);
              drawFgTile(ctx, tilesRef.current, fgTilesRef.current, tx, ty, fgCode, elapsedTime, {
                alpha: 0.72,
                lowSpec,
                editorOverlay: true,
              });
              ctx.restore();
            } else {
              drawFgTile(ctx, tilesRef.current, fgTilesRef.current, tx, ty, fgCode, elapsedTime, {
                alpha: 0.72,
                lowSpec,
                editorOverlay: true,
              });
            }
          }
        }
      }

      // Pass 4.9: Draw active area selection marquee & floating moved blocks in Build Mode
      const activeSel = modeRef.current === 'build' && canEditRef.current ? selectionRef.current : null;
      if (activeSel) {
        ctx.save();

        // Translucent origin ghost outline when floating selection has been moved
        if (activeSel.floating && (activeSel.x !== activeSel.origX || activeSel.y !== activeSel.origY)) {
          const gx = activeSel.origX * TILE_SIZE;
          const gy = activeSel.origY * TILE_SIZE;
          const gw = activeSel.w * TILE_SIZE;
          const gh = activeSel.h * TILE_SIZE;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
          ctx.fillRect(gx, gy, gw, gh);
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(gx + 1, gy + 1, gw - 2, gh - 2);
          ctx.setLineDash([]);
        }

        // Floating blocks preview (bg -> main -> secret cover)
        if (activeSel.floating && activeSel.cells.length > 0) {
          const floatFgMap: Record<string, TileCode> = {};
          const floatBgMap: Record<string, BgTileCode> = {};
          const floatCoverMap: Record<string, FgTileCode> = {};
          const floatDoorMap: Record<string, LevelDoorTarget> = {};
          for (const c of activeSel.cells) {
            const dk = tileKey(activeSel.x + c.rx, activeSel.y + c.ry);
            if (c.fg) floatFgMap[dk] = c.fg;
            if (c.bg) floatBgMap[dk] = c.bg;
            if (c.cover) floatCoverMap[dk] = c.cover;
            if (c.fg === 'ld' && c.doorTarget) floatDoorMap[dk] = c.doorTarget;
          }

          const floatBgOpts = {
            lowSpec,
            solidTiles: floatFgMap,
            fgTiles: floatCoverMap,
          };

          ctx.globalAlpha = 0.92;
          for (const c of activeSel.cells) {
            if (!c.bg) continue;
            const dx = activeSel.x + c.rx;
            const dy = activeSel.y + c.ry;
            if (dx < minVisX - 1 || dx > maxVisX + 1 || dy < minVisY - 1 || dy > maxVisY + 1) continue;
            drawBgTile(ctx, floatBgMap, dx, dy, c.bg, floatBgOpts);
          }
          for (const c of activeSel.cells) {
            if (!c.fg) continue;
            const dx = activeSel.x + c.rx;
            const dy = activeSel.y + c.ry;
            if (dx < minVisX - 1 || dx > maxVisX + 1 || dy < minVisY - 1 || dy > maxVisY + 1) continue;
            const dk = tileKey(dx, dy);
            drawTile(ctx, floatFgMap, dx, dy, c.fg, elapsedTime, {
              lowSpec,
              fgTiles: floatCoverMap,
              doorTargets: floatDoorMap,
              doorPreviewTitle: c.fg === 'ld' ? floatDoorMap[dk]?.levelTitle : undefined,
            });
          }
          for (const c of activeSel.cells) {
            if (!c.cover) continue;
            const dx = activeSel.x + c.rx;
            const dy = activeSel.y + c.ry;
            if (dx < minVisX - 1 || dx > maxVisX + 1 || dy < minVisY - 1 || dy > maxVisY + 1) continue;
            drawFgTile(ctx, floatFgMap, floatCoverMap, dx, dy, c.cover, elapsedTime, {
              alpha: 0.72,
              lowSpec,
              editorOverlay: true,
            });
          }
          ctx.globalAlpha = 1;
        }

        // Selection marquee box
        const sx = activeSel.x * TILE_SIZE;
        const sy = activeSel.y * TILE_SIZE;
        const sw = activeSel.w * TILE_SIZE;
        const sh = activeSel.h * TILE_SIZE;

        ctx.fillStyle = activeSel.floating
          ? 'rgba(251, 191, 36, 0.12)'
          : 'rgba(56, 189, 248, 0.13)';
        ctx.fillRect(sx, sy, sw, sh);

        // Dark contrast under-stroke + marching-ants dashed border
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.lineWidth = 3;
        ctx.strokeRect(sx + 1, sy + 1, sw - 2, sh - 2);

        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = lowSpec ? 0 : -(elapsedTime * 28);
        ctx.strokeStyle = activeSel.floating ? '#fbbf24' : '#38bdf8';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 1, sy + 1, sw - 2, sh - 2);
        ctx.setLineDash([]);

        // Crisp corner handles
        const handleSize = 6;
        ctx.fillStyle = activeSel.floating ? '#fbbf24' : '#38bdf8';
        ctx.fillRect(sx - 2, sy - 2, handleSize, handleSize);
        ctx.fillRect(sx + sw - handleSize + 2, sy - 2, handleSize, handleSize);
        ctx.fillRect(sx - 2, sy + sh - handleSize + 2, handleSize, handleSize);
        ctx.fillRect(sx + sw - handleSize + 2, sy + sh - handleSize + 2, handleSize, handleSize);

        // Top-left compact selection pill
        const badgeText = activeSel.floating
          ? `Moving ${activeSel.w}×${activeSel.h} · Enter to place`
          : `${activeSel.w}×${activeSel.h} · Drag to move`;
        ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
        const tw = ctx.measureText(badgeText).width;
        const badgeY = sy >= 22 ? sy - 20 : sy + 4;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.fillRect(sx + 2, badgeY, tw + 10, 16);
        ctx.strokeStyle = activeSel.floating ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.7)';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx + 2.5, badgeY + 0.5, tw + 9, 15);
        ctx.fillStyle = activeSel.floating ? '#fde68a' : '#bae6fd';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, sx + 7, badgeY + 8);

        ctx.restore();
      }

      // Pass 5: Draw local hover preview in Build Mode on top of all layers (supports 1x1–7x7 brushes)
      const hoverInsideActiveSel =
        Boolean(activeSel) &&
        Boolean(hoverTileRef.current) &&
        hoverTileRef.current!.x >= activeSel!.x &&
        hoverTileRef.current!.x < activeSel!.x + activeSel!.w &&
        hoverTileRef.current!.y >= activeSel!.y &&
        hoverTileRef.current!.y < activeSel!.y + activeSel!.h;

      if (
        modeRef.current === 'build' &&
        canEditRef.current &&
        hoverTileRef.current &&
        !(selectedToolRef.current === 'select' && (hoverInsideActiveSel || pointerStateRef.current.selectMode !== 'none'))
      ) {
        const hx = hoverTileRef.current.x;
        const hy = hoverTileRef.current.y;
        const tool = selectedToolRef.current;

        if (tool === 'select') {
          const px = hx * TILE_SIZE;
          const py = hy * TILE_SIZE;
          ctx.save();
          ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
          ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.8;
          ctx.strokeRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2);
          ctx.restore();
        } else {
          const effectiveSize = getEffectiveBrushSize(tool, brushSizeRef.current);
          const footprint = getBrushFootprint(
            hx,
            hy,
            effectiveSize,
            levelWidthRef.current,
            levelHeightRef.current
          );

          let blockedCount = 0;
          ctx.save();
          for (const cell of footprint.cells) {
            const px = cell.x * TILE_SIZE;
            const py = cell.y * TILE_SIZE;
            const cellKey = tileKey(cell.x, cell.y);
            const isBlocked =
              tool !== 'erase' &&
              ((isBgTileCode(tool) && blocksBackgroundTile(tilesRef.current[cellKey])) ||
                (isFgTileCode(tool) && isSolidTile(tilesRef.current[cellKey])) ||
                (!isBgTileCode(tool) &&
                  !isFgTileCode(tool) &&
                  ((blocksBackgroundTile(tool) && Boolean(bgTilesRef.current[cellKey])) ||
                    (isSolidTile(tool) && Boolean(fgTilesRef.current[cellKey])))));
            if (isBlocked) blockedCount += 1;

            if (tool === 'erase') {
              ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
              ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
            } else if (isBlocked) {
              ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
              ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
              ctx.strokeStyle = '#fb7185';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(px + 7, py + 7);
              ctx.lineTo(px + TILE_SIZE - 7, py + TILE_SIZE - 7);
              ctx.moveTo(px + TILE_SIZE - 7, py + 7);
              ctx.lineTo(px + 7, py + TILE_SIZE - 7);
              ctx.stroke();
            } else if (isFgTileCode(tool)) {
              drawFgTile(ctx, tilesRef.current, fgTilesRef.current, cell.x, cell.y, tool, elapsedTime, {
                alpha: 0.56,
                lowSpec,
                editorOverlay: true,
              });
            } else if (isBgTileCode(tool)) {
              ctx.globalAlpha = 0.58;
              drawBgTile(ctx, bgTilesRef.current, cell.x, cell.y, tool, bgRenderOpts);
              ctx.globalAlpha = 1;
            } else {
              ctx.globalAlpha = tool === 'ld' ? 0.78 : 0.48;
              drawTile(ctx, tilesRef.current, cell.x, cell.y, tool, elapsedTime, {
                lowSpec,
                fgTiles: fgTilesRef.current,
                doorPreviewTitle: tool === 'ld' ? activeDoorTargetRef.current?.levelTitle : undefined,
              });
              ctx.globalAlpha = 1;
            }
          }

          const boxX = footprint.minX * TILE_SIZE;
          const boxY = footprint.minY * TILE_SIZE;
          const boxW = (footprint.maxX - footprint.minX + 1) * TILE_SIZE;
          const boxH = (footprint.maxY - footprint.minY + 1) * TILE_SIZE;
          const allBlocked =
            tool !== 'erase' && footprint.cells.length > 0 && blockedCount === footprint.cells.length;

          // Subtle inner grid dividers for multi-tile brushes
          if (effectiveSize > 1) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = footprint.minX + 1; x <= footprint.maxX; x++) {
              ctx.moveTo(x * TILE_SIZE + 0.5, boxY);
              ctx.lineTo(x * TILE_SIZE + 0.5, boxY + boxH);
            }
            for (let y = footprint.minY + 1; y <= footprint.maxY; y++) {
              ctx.moveTo(boxX, y * TILE_SIZE + 0.5);
              ctx.lineTo(boxX + boxW, y * TILE_SIZE + 0.5);
            }
            ctx.stroke();
          }

          ctx.strokeStyle =
            tool === 'erase' || allBlocked
              ? '#fb7185'
              : isFgTileCode(tool) || tool === 'ld'
              ? '#a78bfa'
              : isBgTileCode(tool)
              ? '#38bdf8'
              : '#34d399';
          ctx.lineWidth = 2;
          ctx.strokeRect(boxX + 1, boxY + 1, boxW - 2, boxH - 2);

          // Compact brush dimension badge on multi-tile footprints
          if (effectiveSize > 1) {
            const label = `${effectiveSize}×${effectiveSize}`;
            ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
            ctx.fillRect(boxX + 3, boxY + 3, tw + 8, 15);
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, boxX + 7, boxY + 10.5);
          }
          ctx.restore();
        }
      }

      ctx.restore();

      // === APPLY LIVE PIXEL SHADER OVERLAY (ONLY IN STANDARD MODE) ===
      if (compositor && offscreen) {
        compositor.present(offscreen, shaderModeRef.current);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      compositor?.dispose();
    };
  }, [
    checkPlayerInLevelDoor,
    lowSpec,
    noGpu,
    profile.avatarColor,
    profile.username,
    stepGrapplePhysics,
    stepWaterDrops,
  ]);

  // Viewport pointer interaction for Build Mode painting/panning & Play Mode Squirt Gun
  const getWorldPointFromEvent = (e: React.PointerEvent<HTMLElement>) => {
    const surface = noGpu ? noGpuViewportRef.current : displayCanvasRef.current;
    if (!surface) return null;
    const rect = surface.getBoundingClientRect();
    const zoom = noGpu ? 1 : CAMERA_ZOOM;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    return {
      x: sx / zoom + cameraRef.current.x,
      y: sy / zoom + cameraRef.current.y,
    };
  };

  const getTileFromEvent = (e: React.PointerEvent<HTMLElement>) => {
    const pt = getWorldPointFromEvent(e);
    if (!pt) return null;
    const tx = Math.floor(pt.x / TILE_SIZE);
    const ty = Math.floor(pt.y / TILE_SIZE);
    if (tx < 0 || tx >= levelWidthRef.current || ty < 0 || ty >= levelHeightRef.current) return null;
    return { x: tx, y: ty };
  };

  const getClampedTileFromEvent = (e: React.PointerEvent<HTMLElement>) => {
    const pt = getWorldPointFromEvent(e);
    if (!pt) return null;
    const maxW = levelWidthRef.current;
    const maxH = levelHeightRef.current;
    const tx = Math.max(0, Math.min(maxW - 1, Math.floor(pt.x / TILE_SIZE)));
    const ty = Math.max(0, Math.min(maxH - 1, Math.floor(pt.y / TILE_SIZE)));
    return { x: tx, y: ty };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const worldPt = getWorldPointFromEvent(e);
    if (worldPt) {
      mouseWorldRef.current = worldPt;
    }

    if (modeRef.current !== 'build') {
      if (!adminMenuOpenRef.current && worldPt) {
        if (squirtGunEnabledRef.current) {
          if (e.button === 0) {
            squirtWaterBurst(worldPt.x, worldPt.y, false);
          } else if (e.button === 2) {
            e.preventDefault();
            squirtWaterBurst(worldPt.x, worldPt.y, true);
          }
        } else if (grappleGunEnabledRef.current) {
          if (e.button === 0) {
            fireGrappleHook(worldPt.x, worldPt.y);
          } else if (e.button === 2) {
            e.preventDefault();
            detachGrapple(false);
          }
        }
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    const ps = pointerStateRef.current;
    ps.lastMouseX = e.clientX;
    ps.lastMouseY = e.clientY;
    ps.lastPaintedKey = null;

    if (e.button === 1 || e.shiftKey) {
      ps.panning = true;
      return;
    }

    if (!canEditRef.current) return;

    // Area Select & Move tool
    if (selectedToolRef.current === 'select') {
      if (e.button === 2) {
        if (selectionRef.current) {
          cancelFloatingSelection(!selectionRef.current.floating);
        }
        return;
      }
      if (e.button !== 0) return;

      const tile = getTileFromEvent(e);
      const sel = selectionRef.current;

      // Check if clicking inside existing selection -> lift & drag-move it
      if (
        sel &&
        tile &&
        tile.x >= sel.x &&
        tile.x < sel.x + sel.w &&
        tile.y >= sel.y &&
        tile.y < sel.y + sel.h
      ) {
        if (!sel.floating && !liftSelectionIfNeeded()) {
          return;
        }
        ps.selectMode = 'move';
        ps.grabOffsetX = tile.x - sel.x;
        ps.grabOffsetY = tile.y - sel.y;
        e.currentTarget.style.cursor = 'grabbing';
        return;
      }

      // Clicking outside existing selection -> commit if floating, then start new marquee if on the map
      const wasFloating = Boolean(sel?.floating);
      if (sel) {
        commitFloatingSelection({ keepSelection: false, persistNow: true });
      }
      if (!tile) return;

      if (wasFloating) {
        // Allow click-outside to simply drop/place without immediately creating a 1×1 box unless dragged
        ps.selectMode = 'marquee';
        ps.selectAnchorX = tile.x;
        ps.selectAnchorY = tile.y;
        ps.lastPaintedKey = '__drop_outside__';
        return;
      }

      ps.selectMode = 'marquee';
      ps.selectAnchorX = tile.x;
      ps.selectAnchorY = tile.y;
      selectionRef.current = {
        origX: tile.x,
        origY: tile.y,
        x: tile.x,
        y: tile.y,
        w: 1,
        h: 1,
        floating: false,
        cells: [],
      };
      syncSelectionUi();
      return;
    }

    const tile = getTileFromEvent(e);
    if (!tile) return;

    if (e.button === 2 || selectedToolRef.current === 'erase') {
      ps.erasing = true;
      ps.lastPaintedKey = tileKey(tile.x, tile.y);
      strokeVisitedCellsRef.current.clear();
      activeUndoBatchRef.current = [];
      applyBrushChange(tile.x, tile.y, null);
    } else if (e.button === 0) {
      ps.painting = true;
      ps.lastPaintedKey = tileKey(tile.x, tile.y);
      strokeVisitedCellsRef.current.clear();
      activeUndoBatchRef.current = [];
      applyBrushChange(tile.x, tile.y, selectedToolRef.current);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const ps = pointerStateRef.current;
    const worldPt = getWorldPointFromEvent(e);
    if (worldPt) {
      mouseWorldRef.current = worldPt;
    }
    const tile = getTileFromEvent(e);
    hoverTileRef.current = tile;

    if (ps.panning) {
      const zoom = noGpu ? 1 : CAMERA_ZOOM;
      const dx = e.clientX - ps.lastMouseX;
      const dy = e.clientY - ps.lastMouseY;
      ps.lastMouseX = e.clientX;
      ps.lastMouseY = e.clientY;
      cameraRef.current.x -= dx / zoom;
      cameraRef.current.y -= dy / zoom;
      return;
    }

    if (modeRef.current !== 'build' || !canEditRef.current) {
      e.currentTarget.style.cursor = '';
      return;
    }

    if (selectedToolRef.current === 'select') {
      if (ps.selectMode === 'marquee') {
        const clamped = getClampedTileFromEvent(e);
        if (!clamped) return;
        if (
          ps.lastPaintedKey === '__drop_outside__' &&
          clamped.x === ps.selectAnchorX &&
          clamped.y === ps.selectAnchorY
        ) {
          return;
        }
        ps.lastPaintedKey = null;
        const minX = Math.min(ps.selectAnchorX, clamped.x);
        const minY = Math.min(ps.selectAnchorY, clamped.y);
        const maxX = Math.max(ps.selectAnchorX, clamped.x);
        const maxY = Math.max(ps.selectAnchorY, clamped.y);
        selectionRef.current = {
          origX: minX,
          origY: minY,
          x: minX,
          y: minY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          floating: false,
          cells: [],
        };
        e.currentTarget.style.cursor = 'crosshair';
        return;
      }

      if (ps.selectMode === 'move' && selectionRef.current) {
        const clamped = getClampedTileFromEvent(e);
        if (!clamped) return;
        const sel = selectionRef.current;
        const maxX = Math.max(0, levelWidthRef.current - sel.w);
        const maxY = Math.max(0, levelHeightRef.current - sel.h);
        const nextX = Math.max(0, Math.min(maxX, clamped.x - ps.grabOffsetX));
        const nextY = Math.max(0, Math.min(maxY, clamped.y - ps.grabOffsetY));
        if (nextX !== sel.x || nextY !== sel.y) {
          sel.x = nextX;
          sel.y = nextY;
        }
        e.currentTarget.style.cursor = 'grabbing';
        return;
      }

      const sel = selectionRef.current;
      const insideSel =
        Boolean(sel) &&
        Boolean(tile) &&
        tile!.x >= sel!.x &&
        tile!.x < sel!.x + sel!.w &&
        tile!.y >= sel!.y &&
        tile!.y < sel!.y + sel!.h;
      e.currentTarget.style.cursor = insideSel ? 'grab' : '';
      return;
    }

    e.currentTarget.style.cursor = '';
    if (!tile) return;
    const key = tileKey(tile.x, tile.y);
    if (key === ps.lastPaintedKey) return;

    if (ps.erasing) {
      ps.lastPaintedKey = key;
      applyBrushChange(tile.x, tile.y, null);
    } else if (ps.painting && selectedToolRef.current !== 'erase') {
      ps.lastPaintedKey = key;
      applyBrushChange(tile.x, tile.y, selectedToolRef.current);
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLElement>) => {
    const ps = pointerStateRef.current;
    const wasEditing = ps.painting || ps.erasing;
    const prevSelectMode = ps.selectMode;
    ps.painting = false;
    ps.erasing = false;
    ps.panning = false;
    ps.selectMode = 'none';
    ps.lastPaintedKey = null;
    strokeVisitedCellsRef.current.clear();
    commitActiveUndoBatch();
    if (e?.currentTarget) {
      e.currentTarget.style.cursor = '';
    }
    if (prevSelectMode !== 'none') {
      syncSelectionUi();
    }
    if (wasEditing && localDirtyRef.current && canEditRef.current) {
      void persistTilesNow();
    }
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLElement>) => {
    if (modeRef.current === 'play') {
      const g = grappleRef.current;
      if (grappleGunEnabledRef.current && g && g.phase === 'latched' && Math.abs(e.deltaY) >= 4) {
        const delta = e.deltaY < 0 ? -26 : 26;
        g.length = Math.max(GRAPPLE_MIN_LENGTH, Math.min(GRAPPLE_MAX_RANGE, g.length + delta));
      }
      return;
    }
    if (!canEditRef.current) return;
    if (selectedToolRef.current === 'select') return;
    if (Math.abs(e.deltaY) < 4) return;
    const now = performance.now();
    if (now - lastWheelBrushRef.current < 70) return;
    lastWheelBrushRef.current = now;
    updateBrushSize((prev) => (e.deltaY < 0 ? prev + 1 : prev - 1));
  };

  const cycleShaderMode = () => {
    setShaderMode((prev) =>
      prev === 'subtle' ? 'crisp' : prev === 'crisp' ? 'off' : 'subtle'
    );
  };

  const handleToggleMute = () => {
    setMuted(soundFX.toggleMute());
  };

  const filteredPalette =
    paletteTab === 'background'
      ? BG_TILE_CATALOG
      : paletteTab === 'foreground'
      ? FG_TILE_CATALOG
      : TILE_CATALOG.filter((t) => !t.secret && t.category === paletteTab);
  const shaderLabel =
    shaderMode === 'subtle' ? 'Pixel: Subtle' : shaderMode === 'crisp' ? 'Pixel: Crisp' : 'Pixel: Off';

  const gravityLabel =
    hud.gravY === 1 ? 'Down' : hud.gravY === -1 ? 'Up' : hud.gravX === -1 ? 'Left' : 'Right';

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950 select-none">
      {/* Full-Viewport Game Stage: Pure CPU HTML/DOM (No GPU) OR Isolated Canvas (Standard / Low-End) */}
      {noGpu ? (
        <div
          ref={noGpuViewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleViewportWheel}
          onPointerLeave={() => {
            hoverTileRef.current = null;
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={`relative w-full h-full overflow-hidden ${
            mode === 'build' || squirtGunEnabled || grappleGunEnabled
              ? 'cursor-crosshair'
              : 'cursor-default'
          }`}
        >
          <div
            ref={noGpuWorldRef}
            style={{
              position: 'absolute',
              left: '0px',
              top: '0px',
              width: `${(isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(levelMeta.width)) * TILE_SIZE}px`,
              height: `${sanitizeLevelHeight(levelMeta.height, isVertical) * TILE_SIZE}px`,
              pointerEvents: 'none',
            }}
          >
            <div ref={noGpuTilesRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
            <div ref={noGpuRemotesRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
            <div
              ref={noGpuSelectionGhostRef}
              style={{
                display: 'none',
                position: 'absolute',
                boxSizing: 'border-box',
                pointerEvents: 'none',
                zIndex: 4,
                border: '1px dashed rgba(148, 163, 184, 0.75)',
                backgroundColor: 'rgba(15, 23, 42, 0.24)',
              }}
            />
            <div
              ref={noGpuSelectionPreviewRef}
              style={{
                display: 'none',
                position: 'absolute',
                pointerEvents: 'none',
                zIndex: 5,
                opacity: 0.92,
              }}
            />
            <div
              ref={noGpuSelectionBoxRef}
              style={{
                display: 'none',
                position: 'absolute',
                boxSizing: 'border-box',
                pointerEvents: 'none',
                zIndex: 6,
                padding: '2px 5px',
                fontSize: '10px',
                fontWeight: 700,
                lineHeight: '13px',
                color: '#f8fafc',
                textShadow: '0 1px 2px #0f172a',
              }}
            />
            <div
              ref={noGpuHoverRef}
              style={{
                display: 'none',
                position: 'absolute',
                width: `${TILE_SIZE}px`,
                height: `${TILE_SIZE}px`,
                boxSizing: 'border-box',
                pointerEvents: 'none',
                zIndex: 6,
                padding: '2px 4px',
                fontSize: '10px',
                fontWeight: 700,
                lineHeight: '12px',
                color: '#ffffff',
                textShadow: '0 1px 2px #0f172a',
              }}
            />
            <div ref={noGpuPlayerContainerRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
            <div ref={noGpuEffectsRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 7 }} />
          </div>
        </div>
      ) : (
        <canvas
          key={lowSpec ? 'low' : 'std'}
          ref={displayCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleViewportWheel}
          onPointerLeave={() => {
            hoverTileRef.current = null;
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={`block w-full h-full ${lowSpec ? 'pixel-crisp' : ''} ${
            mode === 'build' || squirtGunEnabled || grappleGunEnabled
              ? 'cursor-crosshair'
              : 'cursor-default'
          }`}
        />
      )}

      {/* Low-Occlusion Perimeter HUD Overlay (pointer-events-none wrapper, ZERO backdrop-filter!) */}
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 sm:p-4">
        {/* TOP PERIMETER BAR */}
        <div className="flex items-start justify-between gap-3 flex-wrap">
          {/* Top-Left: Navigation, Level Name & Collaborator Count */}
          <div className={`pointer-events-auto flex items-center gap-2 bg-slate-950/92 border border-slate-800 rounded-xl px-2.5 py-1.5 ${noGpu ? '' : 'shadow-lg'}`}>
            <button
              type="button"
              onClick={onExitLobby}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Lobby</span>
            </button>
            <div className="h-4 w-px bg-slate-800" />
            <div className="px-1.5">
              <div className="font-display text-sm font-bold text-white leading-tight max-w-[180px] sm:max-w-[240px] truncate">
                {levelMeta.title}
              </div>
              <div className="text-[11px] text-slate-400 font-mono-num flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <Users className="w-3 h-3 text-emerald-400" />
                <span>{onlinePeers.length + 1} in room</span>
                <span aria-hidden="true">·</span>
                <span>{transport === 'websocket' ? 'Live Server' : 'Realtime Sync'}</span>
                <span aria-hidden="true">·</span>
                {levelMeta.bestTimeMs != null ? (
                  <span
                    title={`Fastest clear: ${formatClearTime(levelMeta.bestTimeMs)} by ${
                      levelMeta.bestTimePlayerName || 'Explorer'
                    }`}
                    className="inline-flex items-center gap-1 text-amber-300"
                  >
                    <Trophy className="w-3 h-3 text-amber-400" />
                    <span>
                      {formatClearTime(levelMeta.bestTimeMs)} ({levelMeta.bestTimePlayerName || 'Explorer'})
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <Trophy className="w-3 h-3 text-slate-500" />
                    <span>Hasn&apos;t been beaten yet</span>
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleShareLink()}
              title="Copy level invite link"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 transition-colors cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Invite</span>
                </>
              )}
            </button>
          </div>

          {/* Top-Center: Build / Play Switch & Collaborative Test Trigger */}
          <div className="pointer-events-auto flex items-center gap-2 bg-slate-950/92 border border-slate-800 rounded-xl p-1.5 shadow-lg">
            {canEdit && (
              <div className="flex items-center bg-slate-900 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => switchMode('build')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'build'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Hammer className="w-3.5 h-3.5" />
                  <span>Build</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('play')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'play'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Play</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleSyncPlaytestAll}
              title="Launch collaborative playtest for everyone in this level"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Test Together</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => void persistTilesNow()}
                disabled={saveStatus === 'saving'}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
              >
                <Save className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  {saveStatus === 'saving'
                    ? 'Saving...'
                    : saveStatus === 'dirty'
                    ? 'Save'
                    : 'Saved'}
                </span>
              </button>
            )}

            {isOwner && (
              <button
                type="button"
                role="switch"
                aria-checked={levelMeta.allowCollab}
                disabled={togglingCollab}
                onClick={() => void handleQuickToggleAllowCollab()}
                title={
                  levelMeta.allowCollab
                    ? 'Other players can edit this level. Click to lock editing to creator only.'
                    : 'Only you can edit this level. Click to let other players edit.'
                }
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer ${
                  levelMeta.allowCollab
                    ? 'bg-emerald-950/75 border-emerald-400/50 text-emerald-300 hover:bg-emerald-900/70'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {levelMeta.allowCollab ? (
                  <Unlock className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span>Others Can Edit: {levelMeta.allowCollab ? 'ON' : 'OFF'}</span>
              </button>
            )}
          </div>

          {/* Top-Right: Play Telemetry OR Utility Controls */}
          <div className="pointer-events-auto flex items-center gap-2 bg-slate-950/92 border border-slate-800 rounded-xl px-2.5 py-1.5 shadow-lg">
            {mode === 'play' && (
              <>
                <div className="flex items-center gap-3 px-2 text-xs font-mono-num">
                  {levelMeta.timeLimitSec != null && levelMeta.timeLimitSec > 0 ? (
                    ignoreTimeLimit ? (
                      <span
                        title="Time limit ignored (Admin Menu)"
                        className="inline-flex items-center gap-1 font-semibold text-amber-300"
                      >
                        <TimerOff className="w-3.5 h-3.5" />
                        <span>∞ · {hud.runTime.toFixed(1)}s</span>
                      </span>
                    ) : (
                      (() => {
                        const remaining = Math.max(0, levelMeta.timeLimitSec - hud.runTime);
                        return (
                          <span
                            title={`Reach the goal within ${levelMeta.timeLimitSec} seconds`}
                            className={`inline-flex items-center gap-1 font-semibold ${
                              remaining <= 5
                                ? 'text-rose-400'
                                : remaining <= 10
                                ? 'text-amber-300'
                                : 'text-slate-200'
                            }`}
                          >
                            <Timer className="w-3.5 h-3.5" />
                            <span>{remaining.toFixed(1)}s left</span>
                          </span>
                        );
                      })()
                    )
                  ) : (
                    <span className="text-slate-200 font-semibold">
                      {hud.runTime.toFixed(1)}s
                    </span>
                  )}
                  <span
                    title={
                      levelMeta.requireAllCoins && hud.totalCoins > 0
                        ? 'All Star Coins are required to unlock the Goal'
                        : 'Collected Star Coins'
                    }
                    className={`inline-flex items-center gap-1 font-semibold ${
                      levelMeta.requireAllCoins && hud.totalCoins > 0 && hud.coins >= hud.totalCoins
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {levelMeta.requireAllCoins && hud.totalCoins > 0 && (
                      hud.coins >= hud.totalCoins ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Lock className="w-3 h-3 text-amber-400" />
                      )
                    )}
                    <span>
                      {hud.coins}/{hud.totalCoins} coins
                    </span>
                  </span>
                  <span className="flex items-center gap-1 text-cyan-300 font-semibold">
                    {hud.gravY === 1 && <ArrowDown className="w-3.5 h-3.5" />}
                    {hud.gravY === -1 && <ArrowUp className="w-3.5 h-3.5" />}
                    {hud.gravX === -1 && <ArrowLeft className="w-3.5 h-3.5" />}
                    {hud.gravX === 1 && <ArrowRight className="w-3.5 h-3.5" />}
                    <span>{gravityLabel}</span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleRestartRun}
                  title="Restart run (R)"
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <div className="h-4 w-px bg-slate-800" />
              </>
            )}

            {noGpu ? (
              <span
                title="No GPU Mode active (pure CPU HTML blocks, zero canvas, zero WebGL)"
                className="px-2.5 py-1.5 rounded-lg bg-amber-950/80 border border-amber-400/50 text-xs font-mono-num text-amber-300 whitespace-nowrap"
              >
                No GPU Mode
              </span>
            ) : lowSpec ? (
              <span
                title="Low-End PC Mode active (half-res 2D, 30fps, no WebGL)"
                className="px-2.5 py-1.5 rounded-lg bg-emerald-950/70 border border-emerald-400/40 text-xs font-mono-num text-emerald-300 whitespace-nowrap"
              >
                Low-End 30fps
              </span>
            ) : (
              <button
                type="button"
                onClick={cycleShaderMode}
                title="Toggle pixel shader intensity"
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-mono-num text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                {shaderLabel}
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleMute}
              title={muted ? 'Unmute sound' : 'Mute sound'}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setEditTitle(levelMeta.title);
                  setEditTheme(levelMeta.theme);
                  setEditWidth(sanitizeLevelWidth(levelMeta.width));
                  setEditHeight(sanitizeLevelHeight(levelMeta.height, Boolean(levelMeta.isVertical)));
                  setEditPublic(levelMeta.isPublic);
                  setEditCollab(levelMeta.allowCollab);
                  setEditRequireAllCoins(Boolean(levelMeta.requireAllCoins));
                  setEditAllowDoubleJump(Boolean(levelMeta.allowDoubleJump));
                  setEditTimeLimitEnabled(
                    levelMeta.timeLimitSec != null && levelMeta.timeLimitSec > 0
                  );
                  setEditTimeLimitSec(String(levelMeta.timeLimitSec ?? 30));
                  setShowSettingsModal(true);
                }}
                title="Level settings"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Transient Room Notice */}
        {bannerNotice && (
          <div className="self-center mt-2 px-4 py-2 rounded-lg bg-slate-950/95 border border-emerald-400/40 text-xs font-medium text-emerald-200 shadow-lg">
            {bannerNotice}
          </div>
        )}

        {/* BOTTOM DOCK: Editor Block Palette (Build) OR Quick Emotes & Hints (Play) */}
        <div className="mt-auto flex items-end justify-center">
          {mode === 'build' && canEdit ? (
            <div className="pointer-events-auto max-w-full bg-slate-950/95 border border-slate-800 rounded-2xl p-2 shadow-2xl flex flex-col gap-2">
              <div className="flex items-center justify-between gap-4 px-1">
                <div className="flex items-center gap-1 bg-slate-900 p-0.5 rounded-lg">
                  {(['terrain', 'gravity', 'interactive', 'background', 'foreground'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setPaletteTab(cat)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold capitalize transition-colors whitespace-nowrap cursor-pointer ${
                        paletteTab === cat
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {cat === 'gravity'
                        ? 'Gravity Fields'
                        : cat === 'foreground'
                        ? 'Foreground'
                        : cat}
                    </button>
                  ))}
                </div>

                <div className="hidden xl:flex items-center gap-2 text-[11px] text-slate-400 font-mono-num">
                  <span>Drag Paint</span>
                  <span aria-hidden="true">·</span>
                  <span>M Select</span>
                  <span aria-hidden="true">·</span>
                  <span>[ / ] Brush</span>
                  <span aria-hidden="true">·</span>
                  <span>WASD Pan</span>
                  <span aria-hidden="true">·</span>
                  <span>Tab Play</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <div
                    className="flex items-center rounded-lg bg-slate-900 border border-slate-800 overflow-hidden"
                    title="Brush size ([ / ] or scroll wheel). Click size to quick-cycle."
                  >
                    <button
                      type="button"
                      disabled={brushSize <= MIN_BRUSH_SIZE}
                      onClick={() => updateBrushSize((prev) => prev - 1)}
                      title="Smaller brush ([ or -)"
                      className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 transition-colors cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateBrushSize((prev) =>
                          prev === 1 ? 2 : prev === 2 ? 3 : prev === 3 ? 5 : prev === 5 ? 7 : 1
                        )
                      }
                      title={
                        SINGLE_TILE_ONLY_TOOLS.has(selectedTool)
                          ? `This tool does not use multi-tile brushes (saved at ${brushSize}×${brushSize})`
                          : 'Click to cycle brush sizes (1×1, 2×2, 3×3, 5×5, 7×7)'
                      }
                      className="flex items-center gap-1 px-2 py-1 text-[11px] font-mono-num font-semibold border-x border-slate-800 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Paintbrush className="w-3 h-3 text-cyan-400" />
                      <span
                        className={
                          SINGLE_TILE_ONLY_TOOLS.has(selectedTool)
                            ? 'text-slate-400'
                            : 'text-cyan-300'
                        }
                      >
                        {getEffectiveBrushSize(selectedTool, brushSize)}×
                        {getEffectiveBrushSize(selectedTool, brushSize)}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={brushSize >= MAX_BRUSH_SIZE}
                      onClick={() => updateBrushSize((prev) => prev + 1)}
                      title="Larger brush (] or +)"
                      className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isOwner && (
                    <div
                      className="flex items-center rounded-lg bg-slate-900 border border-slate-800 overflow-hidden"
                      title={
                        isVertical
                          ? 'Shorten or extend level height (tall vertical level)'
                          : 'Shorten or extend level length (width in blocks)'
                      }
                    >
                      <button
                        type="button"
                        disabled={
                          resizingWidth ||
                          (isVertical
                            ? sanitizeLevelHeight(levelMeta.height, true) <= MIN_LEVEL_HEIGHT
                            : levelMeta.width <= MIN_LEVEL_WIDTH)
                        }
                        onClick={() => void handleQuickResizeDimension(-16)}
                        title={
                          isVertical
                            ? 'Shorten level height by 16 blocks'
                            : 'Shorten level by 16 blocks'
                        }
                        className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 transition-colors cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span
                        className={`px-2 py-1 text-[11px] font-mono-num font-semibold border-x border-slate-800 whitespace-nowrap ${
                          isVertical ? 'text-cyan-300' : 'text-emerald-300'
                        }`}
                      >
                        {isVertical
                          ? `${sanitizeLevelHeight(levelMeta.height, true)}h`
                          : `${levelMeta.width}w`}
                      </span>
                      <button
                        type="button"
                        disabled={
                          resizingWidth ||
                          (isVertical
                            ? sanitizeLevelHeight(levelMeta.height, true) >= MAX_LEVEL_HEIGHT
                            : levelMeta.width >= MAX_LEVEL_WIDTH)
                        }
                        onClick={() => void handleQuickResizeDimension(16)}
                        title={
                          isVertical
                            ? 'Extend level height by 16 blocks'
                            : 'Extend level by 16 blocks'
                        }
                        className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedTool('select')}
                    title="Select & Move Area (M or V)"
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      selectedTool === 'select'
                        ? 'bg-sky-500 text-slate-950'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    <BoxSelect className="w-3.5 h-3.5" />
                    <span>Select</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUndo}
                    title="Undo (Ctrl+Z)"
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedTool('erase')}
                    title="Eraser (E)"
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      selectedTool === 'erase'
                        ? 'bg-rose-500 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300'
                    }`}
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Erase</span>
                  </button>
                </div>
              </div>

              {selectedTool === 'select' && (
                <div
                  className={`flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-xl border text-xs ${
                    selectionUi?.floating
                      ? 'bg-amber-950/75 border-amber-400/50'
                      : 'bg-sky-950/75 border-sky-400/45'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {selectionUi?.floating ? (
                      <Move className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    ) : (
                      <BoxSelect className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    )}
                    {selectionUi ? (
                      <span
                        className={`font-semibold truncate ${
                          selectionUi.floating ? 'text-amber-100' : 'text-sky-100'
                        }`}
                      >
                        {selectionUi.floating ? 'Moving' : 'Selected'}{' '}
                        <strong className="font-mono-num text-white">
                          {selectionUi.w}×{selectionUi.h}
                        </strong>{' '}
                        <span className="text-slate-300 font-normal">
                          ({selectionUi.tileCount} {selectionUi.tileCount === 1 ? 'block' : 'blocks'}) ·{' '}
                          {selectionUi.floating
                            ? 'Drag or Arrow keys to position · Enter to place · Esc to cancel'
                            : 'Drag inside box or use Arrow keys to move · Del to clear'}
                        </span>
                      </span>
                    ) : (
                      <span className="text-sky-100 font-medium truncate">
                        Drag across the map to select an area, then drag inside the box (or use Arrow keys) to move it.
                      </span>
                    )}
                  </div>
                  {selectionUi && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {selectionUi.floating && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              commitFloatingSelection({ keepSelection: true, persistNow: true })
                            }
                            title="Place moved blocks (Enter)"
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-[11px] transition-colors cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>Place</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => cancelFloatingSelection(false)}
                            title="Cancel move and return blocks (Esc)"
                            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-[11px] transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Revert</span>
                          </button>
                        </>
                      )}
                      {selectionUi.tileCount > 0 && (
                        <button
                          type="button"
                          onClick={deleteSelectedArea}
                          title="Delete selected blocks (Del)"
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 font-semibold text-[11px] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      )}
                      {!selectionUi.floating && (
                        <button
                          type="button"
                          onClick={() => cancelFloatingSelection(true)}
                          title="Clear selection (Esc)"
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-[11px] transition-colors cursor-pointer"
                        >
                          Deselect
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {selectedTool === 'ld' && (
                <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-xl bg-violet-950/80 border border-violet-400/50 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <TileSwatch code="ld" size={20} noGpu={noGpu} />
                    <DoorOpen className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                    <span className="text-violet-200 font-semibold truncate">
                      Secret Block: Level Door →{' '}
                      <strong className="text-white">
                        {activeDoorTarget?.levelTitle ?? 'Pick a level'}
                      </strong>
                    </span>
                  </div>
                  {onOpenAdminMenu && (
                    <button
                      type="button"
                      onClick={onOpenAdminMenu}
                      className="px-2.5 py-1 rounded-lg bg-violet-500 hover:bg-violet-400 text-slate-950 font-bold text-[11px] shrink-0 transition-colors cursor-pointer"
                    >
                      Change Level
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {filteredPalette.map((item) => {
                  const active = selectedTool === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => setSelectedTool(item.code)}
                      title={item.description}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition-all shrink-0 cursor-pointer ${
                        active
                          ? 'bg-slate-800 border-emerald-400 text-white'
                          : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      <TileSwatch code={item.code} size={24} noGpu={noGpu} />
                      <span className="text-xs font-semibold whitespace-nowrap">
                        {item.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="pointer-events-auto flex items-center gap-3 bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-1.5 shadow-lg">
              <span className="hidden sm:inline text-[11px] text-slate-400 font-mono-num">
                WASD Move · S/↓ Drop · Space Jump · R Restart{canEdit ? ' · Tab Build' : ''}
              </span>
              {squirtGunEnabled && (
                <>
                  <div className="hidden sm:block h-3.5 w-px bg-slate-800" />
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300">
                    <Droplets className="w-3.5 h-3.5" />
                    <span>LMB Squirt · RMB Beam</span>
                  </span>
                </>
              )}
              {grappleGunEnabled && (
                <>
                  <div className="hidden sm:block h-3.5 w-px bg-slate-800" />
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-300">
                    <Anchor className="w-3.5 h-3.5" />
                    <span>LMB Grapple · RMB/Space Release</span>
                  </span>
                </>
              )}
              <div className="hidden sm:block h-3.5 w-px bg-slate-800" />
              <div className="flex items-center gap-1">
                {EMOTE_OPTIONS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => handleSendEmote(em)}
                    className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Playtest Course Clear Modal */}
      {mode === 'play' && hud.finished && (
        <div className="fixed inset-0 z-40 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-emerald-400/50 p-6 text-center space-y-5 shadow-2xl">
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-extrabold text-white">Course Cleared</h2>
              <p className="text-xs text-slate-400">{levelMeta.title}</p>
              {newRecordAchieved && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-400/15 border border-amber-400/50 text-xs font-bold text-amber-300">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  <span>New Fastest Record!</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-800 font-mono-num">
              <div>
                <div className="text-[11px] text-slate-400">Time</div>
                <div className="text-lg font-bold text-emerald-400">
                  {formatClearTime(Math.round(hud.finishTime * 1000))}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Coins</div>
                <div className="text-lg font-bold text-amber-300">
                  {hud.coins}/{hud.totalCoins}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Falls</div>
                <div className="text-lg font-bold text-slate-200">{hud.deaths}</div>
              </div>
            </div>

            {levelMeta.bestTimeMs != null && (
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono-num">
                <span className="flex items-center gap-1.5 text-slate-400">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  <span>Fastest Clear</span>
                </span>
                <span className="text-amber-300 font-semibold">
                  {formatClearTime(levelMeta.bestTimeMs)}{' '}
                  <span className="text-slate-300 font-normal">
                    by {levelMeta.bestTimePlayerName || 'Explorer'}
                  </span>
                </span>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleRestartRun}
                className="flex-1 px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-bold transition-colors cursor-pointer"
              >
                Play Again
              </button>
              {canEdit ? (
                <button
                  type="button"
                  onClick={() => switchMode('build')}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  Edit Level
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onExitLobby}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  Back to Lobby
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Time Limit Expired ("You Lose") Modal */}
      {mode === 'play' && hud.failed && !hud.finished && (
        <div className="fixed inset-0 z-40 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-rose-500/50 p-6 text-center space-y-5 shadow-2xl">
            <div className="space-y-1.5">
              <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400 mx-auto">
                <Timer className="w-6 h-6" />
              </div>
              <h2 className="font-display text-2xl font-extrabold text-white">You Lose</h2>
              <p className="text-xs text-slate-300">
                Time&apos;s up! You didn&apos;t reach the goal within{' '}
                <span className="font-mono-num font-semibold text-rose-300">
                  {levelMeta.timeLimitSec}s
                </span>
                .
              </p>
              <p className="text-[11px] text-slate-500">{levelMeta.title}</p>
            </div>

            <div className="grid grid-cols-2 gap-3 py-3 border-y border-slate-800 font-mono-num">
              <div>
                <div className="text-[11px] text-slate-400">Coins</div>
                <div className="text-lg font-bold text-amber-300">
                  {hud.coins}/{hud.totalCoins}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Falls</div>
                <div className="text-lg font-bold text-slate-200">{hud.deaths}</div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleRestartRun}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-bold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={onExitLobby}
                className="flex-1 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Main Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner Level Settings Modal */}
      {showSettingsModal && isOwner && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-white">Level Settings</h2>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Level Title</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Sky Theme</label>
                <div className="grid grid-cols-4 gap-2">
                  {THEME_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setEditTheme(t.id)}
                      className={`py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        editTheme === t.id
                          ? 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                          : 'bg-slate-950 border-slate-800 text-slate-300'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white">
                        {isVertical ? 'Level Height' : 'Level Length (Width)'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-medium text-slate-400">
                        {isVertical ? 'Vertical · Locked' : 'Horizontal · Locked'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {isVertical
                        ? `Extend or shorten how tall your level reaches (${MIN_LEVEL_HEIGHT}–${MAX_LEVEL_HEIGHT} blocks)`
                        : `Extend or shorten how far your level stretches (${MIN_LEVEL_WIDTH}–${MAX_LEVEL_WIDTH} blocks)`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={isVertical ? MIN_LEVEL_HEIGHT : MIN_LEVEL_WIDTH}
                      max={isVertical ? MAX_LEVEL_HEIGHT : MAX_LEVEL_WIDTH}
                      value={isVertical ? editHeight : editWidth}
                      onChange={(e) =>
                        isVertical
                          ? setEditHeight(Number(e.target.value))
                          : setEditWidth(Number(e.target.value))
                      }
                      className="w-20 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono-num text-white text-right focus:outline-none focus:border-emerald-400"
                    />
                    <span className="text-xs font-mono-num text-slate-400">
                      {isVertical ? 'h' : 'w'}
                    </span>
                  </div>
                </div>

                <input
                  type="range"
                  min={isVertical ? MIN_LEVEL_HEIGHT : MIN_LEVEL_WIDTH}
                  max={isVertical ? MAX_LEVEL_HEIGHT : MAX_LEVEL_WIDTH}
                  step={8}
                  value={
                    isVertical
                      ? sanitizeLevelHeight(editHeight, true)
                      : sanitizeLevelWidth(editWidth)
                  }
                  onChange={(e) =>
                    isVertical
                      ? setEditHeight(Number(e.target.value))
                      : setEditWidth(Number(e.target.value))
                  }
                  className={`w-full cursor-pointer ${
                    isVertical ? 'accent-cyan-400' : 'accent-emerald-400'
                  }`}
                />

                <div className="flex items-center gap-1.5 flex-wrap">
                  {LEVEL_LENGTH_PRESETS.map((preset) => {
                    const active = isVertical
                      ? sanitizeLevelHeight(editHeight, true) === preset
                      : sanitizeLevelWidth(editWidth) === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          isVertical ? setEditHeight(preset) : setEditWidth(preset)
                        }
                        className={`px-2 py-1 rounded-md text-[11px] font-mono-num font-semibold border transition-colors cursor-pointer ${
                          active
                            ? isVertical
                              ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                              : 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {preset}
                        {isVertical ? 'h' : 'w'}
                      </button>
                    );
                  })}
                </div>

                {isVertical
                  ? sanitizeLevelHeight(editHeight, true) <
                      sanitizeLevelHeight(levelMeta.height, true) && (
                      <p className="text-[11px] text-amber-300">
                        Shortening the level height will trim any blocks in the top{' '}
                        {sanitizeLevelHeight(levelMeta.height, true) -
                          sanitizeLevelHeight(editHeight, true)}{' '}
                        rows.
                      </p>
                    )
                  : sanitizeLevelWidth(editWidth) < sanitizeLevelWidth(levelMeta.width) && (
                      <p className="text-[11px] text-amber-300">
                        Shortening the level will trim any blocks placed beyond column{' '}
                        {sanitizeLevelWidth(editWidth)}.
                      </p>
                    )}
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editPublic}
                    onChange={(e) => setEditPublic(e.target.checked)}
                    className="accent-emerald-400 w-4 h-4"
                  />
                  <span className="text-xs font-semibold text-white">
                    Public in One-Server Lobby
                  </span>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCollab}
                    onChange={(e) => setEditCollab(e.target.checked)}
                    className="accent-emerald-400 w-4 h-4"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Allow Others to Edit This Level
                    </div>
                    <div className="text-[11px] text-slate-400">
                      When off, only you can edit blocks; everyone else can only play
                    </div>
                  </div>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editRequireAllCoins}
                    onChange={(e) => setEditRequireAllCoins(e.target.checked)}
                    className="accent-amber-400 w-4 h-4"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Require All Coins to Finish
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Players must collect every Star Coin to unlock the Goal
                    </div>
                  </div>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editAllowDoubleJump}
                    onChange={(e) => setEditAllowDoubleJump(e.target.checked)}
                    className="accent-sky-400 w-4 h-4"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Enable Double Jump
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Players can jump a second time in mid-air across any gravity direction
                    </div>
                  </div>
                </label>

                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editTimeLimitEnabled}
                      onChange={(e) => setEditTimeLimitEnabled(e.target.checked)}
                      className="accent-rose-400 w-4 h-4"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Time Limit (Reach Goal Before Time Runs Out)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Players lose if they do not finish within the set time
                      </div>
                    </div>
                  </label>

                  {editTimeLimitEnabled && (
                    <div className="pl-6 space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={5}
                          max={3600}
                          required
                          value={editTimeLimitSec}
                          onChange={(e) => setEditTimeLimitSec(e.target.value)}
                          className="w-24 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono-num text-white focus:outline-none focus:border-rose-400"
                        />
                        <span className="text-xs text-slate-400">seconds (5–3600)</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {[15, 30, 60, 120].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => setEditTimeLimitSec(String(sec))}
                            className={`px-2 py-1 rounded-md text-[11px] font-mono-num font-semibold border transition-colors cursor-pointer ${
                              Number(editTimeLimitSec) === sec
                                ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-4 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {savingSettings ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
