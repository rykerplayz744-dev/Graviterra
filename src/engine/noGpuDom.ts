import {
  BgTileCode,
  FgTileCode,
  LevelDoorTarget,
  LevelTheme,
  TILE_SIZE,
  TileCode,
  baseToFgTileCode,
  fgToBaseTileCode,
  isSolidTile,
  parseTileKey,
  tileKey,
} from '../types/game';

export const NO_GPU_SKY_COLORS: Record<LevelTheme, string> = {
  meadow: '#2563eb',
  sunset: '#9d174d',
  twilight: '#0f172a',
  alpine: '#0284c7',
};

/**
 * Pure CPU HTML/CSS tile renderer with ZERO <canvas>, ZERO WebGL, ZERO GPU transforms/filters.
 * Preserves seamless auto-tiling borders across connected grass, stone, ice, bridges, background walls,
 * secret foreground covers, and gravity zones.
 */
export function renderNoGpuTilesToDom(
  container: HTMLDivElement,
  tiles: Record<string, TileCode>,
  options?: {
    bgTiles?: Record<string, BgTileCode>;
    fgTiles?: Record<string, FgTileCode>;
    doorTargets?: Record<string, LevelDoorTarget>;
    revealedFgKeys?: Set<string>;
    isBuildMode?: boolean;
    collectedCoins?: Set<string>;
    activeCheckpointKey?: string | null;
    goalLocked?: boolean;
  }
) {
  const frag = document.createDocumentFragment();

  // Pass 1: Background wall tiles (rendered behind foreground interactive & gravity blocks)
  const bgTiles = options?.bgTiles;
  if (bgTiles) {
    const bgColors: Record<BgTileCode, { fill: string; edge: string }> = {
      bg_s: { fill: '#283345', edge: '#18202c' },
      bg_w: { fill: '#4a2810', edge: '#2d1607' },
      bg_b: { fill: '#572228', edge: '#361317' },
      bg_d: { fill: '#3b2010', edge: '#241208' },
      bg_i: { fill: '#0e3f63', edge: '#072740' },
      bg_l: { fill: 'rgba(15, 23, 42, 0.35)', edge: '#1e293b' },
    };
    for (const [key, code] of Object.entries(bgTiles)) {
      const pos = parseTileKey(key);
      if (!pos) continue;
      const cfg = bgColors[code];
      if (!cfg) continue;

      const el = document.createElement('div');
      const style = el.style;
      style.position = 'absolute';
      style.left = `${pos.x * TILE_SIZE}px`;
      style.top = `${pos.y * TILE_SIZE}px`;
      style.width = `${TILE_SIZE}px`;
      style.height = `${TILE_SIZE}px`;
      style.boxSizing = 'border-box';
      style.pointerEvents = 'none';
      style.backgroundColor = cfg.fill;

      const fgTiles = options?.fgTiles;
      const hasConn = (dx: number, dy: number) => {
        const k = tileKey(pos.x + dx, pos.y + dy);
        return Boolean(bgTiles[k]) || isSolidTile(tiles[k]) || Boolean(fgTiles && fgTiles[k]);
      };
      if (!hasConn(0, -1)) style.borderTop = `2px solid ${cfg.edge}`;
      if (!hasConn(0, 1)) style.borderBottom = `2px solid ${cfg.edge}`;
      if (!hasConn(-1, 0)) style.borderLeft = `2px solid ${cfg.edge}`;
      if (!hasConn(1, 0)) style.borderRight = `2px solid ${cfg.edge}`;

      if (code === 'bg_l') {
        style.color = '#334155';
        style.fontSize = '22px';
        style.lineHeight = `${TILE_SIZE - 4}px`;
        style.textAlign = 'center';
        el.textContent = '+';
      }

      frag.appendChild(el);
    }
  }

  // Pass 2: Foreground tiles (terrain, gravity fields, interactive items)
  for (const [key, code] of Object.entries(tiles)) {
    const pos = parseTileKey(key);
    if (!pos) continue;

    if (code === 'c' && options?.collectedCoins?.has(key)) continue;

    const el = document.createElement('div');
    const style = el.style;
    style.position = 'absolute';
    style.left = `${pos.x * TILE_SIZE}px`;
    style.top = `${pos.y * TILE_SIZE}px`;
    style.width = `${TILE_SIZE}px`;
    style.height = `${TILE_SIZE}px`;
    style.boxSizing = 'border-box';
    style.pointerEvents = 'none';

    const fgTiles = options?.fgTiles;
    const matchFg = baseToFgTileCode(code);
    const same = (dx: number, dy: number) => {
      const k = tileKey(pos.x + dx, pos.y + dy);
      return tiles[k] === code || Boolean(matchFg && fgTiles && fgTiles[k] === matchFg);
    };

    if (code === 'g') {
      style.backgroundColor = '#6b3f24';
      if (!same(0, -1)) style.borderTop = '8px solid #2ec964';
      if (!same(0, 1)) style.borderBottom = '4px solid #3b1e0e';
      if (!same(-1, 0)) style.borderLeft = '3px solid #472613';
      if (!same(1, 0)) style.borderRight = '3px solid #3f2110';
    } else if (code === 's') {
      style.backgroundColor = '#526075';
      if (!same(0, -1)) style.borderTop = '3px solid #94a3b8';
      if (!same(0, 1)) style.borderBottom = '4px solid #1e293b';
      if (!same(-1, 0)) style.borderLeft = '3px solid #7c8ca3';
      if (!same(1, 0)) style.borderRight = '3px solid #334155';
    } else if (code === 'p') {
      style.height = '14px';
      style.backgroundColor = '#d97706';
      style.borderTop = '2px solid #fde68a';
      style.borderBottom = '4px solid #78350f';
    } else if (code === 'i') {
      style.backgroundColor = '#38bdf8';
      if (!same(0, -1)) style.borderTop = '4px solid #e0f2fe';
      if (!same(0, 1)) style.borderBottom = '4px solid #0369a1';
      if (!same(-1, 0)) style.borderLeft = '2px solid #bae6fd';
      if (!same(1, 0)) style.borderRight = '2px solid #0284c7';
    } else if (code === 'gu' || code === 'gd' || code === 'gl' || code === 'gr') {
      const cfg = {
        gu: { bg: 'rgba(34, 211, 238, 0.25)', edge: '#22d3ee', sym: '↑' },
        gd: { bg: 'rgba(251, 191, 36, 0.25)', edge: '#fbbf24', sym: '↓' },
        gl: { bg: 'rgba(52, 211, 153, 0.25)', edge: '#34d399', sym: '←' },
        gr: { bg: 'rgba(251, 113, 133, 0.25)', edge: '#fb7185', sym: '→' },
      }[code];
      style.backgroundColor = cfg.bg;
      if (!same(0, -1)) style.borderTop = `2px solid ${cfg.edge}`;
      if (!same(0, 1)) style.borderBottom = `2px solid ${cfg.edge}`;
      if (!same(-1, 0)) style.borderLeft = `2px solid ${cfg.edge}`;
      if (!same(1, 0)) style.borderRight = `2px solid ${cfg.edge}`;
      style.color = cfg.edge;
      style.fontSize = '15px';
      style.fontWeight = '700';
      style.lineHeight = `${TILE_SIZE - 4}px`;
      style.textAlign = 'center';
      el.textContent = cfg.sym;
    } else if (code === 'c') {
      style.left = `${pos.x * TILE_SIZE + 8}px`;
      style.top = `${pos.y * TILE_SIZE + 6}px`;
      style.width = '16px';
      style.height = '20px';
      style.backgroundColor = '#facc15';
      style.border = '2px solid #b45309';
    } else if (code === 'sp') {
      style.top = `${pos.y * TILE_SIZE + 12}px`;
      style.height = '20px';
      style.backgroundColor = '#475569';
      style.borderTop = '8px solid #ec4899';
    } else if (code === 'k') {
      style.backgroundColor = 'transparent';
      style.color = '#ef4444';
      style.fontSize = '16px';
      style.fontWeight = '800';
      style.lineHeight = `${TILE_SIZE}px`;
      style.textAlign = 'center';
      el.textContent = '▲▲';
    } else if (code === 'ch') {
      const active = options?.activeCheckpointKey === key;
      style.left = `${pos.x * TILE_SIZE + 12}px`;
      style.width = '16px';
      style.borderLeft = '3px solid #e2e8f0';
      const flag = document.createElement('div');
      flag.style.width = '13px';
      flag.style.height = '11px';
      flag.style.marginTop = '4px';
      flag.style.backgroundColor = active ? '#10b981' : '#3b82f6';
      el.appendChild(flag);
    } else if (code === 'st') {
      style.top = `${pos.y * TILE_SIZE + 22}px`;
      style.height = '10px';
      style.backgroundColor = '#1e293b';
      style.borderTop = '4px solid #4ade80';
    } else if (code === 'go') {
      style.left = `${pos.x * TILE_SIZE + 4}px`;
      style.top = `${pos.y * TILE_SIZE + 2}px`;
      style.width = '24px';
      style.height = '30px';
      if (options?.goalLocked) {
        style.backgroundColor = '#1e293b';
        style.border = '4px solid #64748b';
        style.color = '#facc15';
        style.fontSize = '12px';
        style.fontWeight = '800';
        style.lineHeight = '22px';
        style.textAlign = 'center';
        el.textContent = '★';
      } else {
        style.backgroundColor = '#fef08a';
        style.border = '4px solid #f59e0b';
      }
    } else if (code === 'ld') {
      style.left = `${pos.x * TILE_SIZE + 4}px`;
      style.top = `${pos.y * TILE_SIZE + 2}px`;
      style.width = '24px';
      style.height = '30px';
      style.backgroundColor = '#1e1b4b';
      style.border = '3px solid #c4b5fd';
      const doorTitle = options?.doorTargets?.[key]?.levelTitle;
      if (doorTitle) {
        const tag = document.createElement('div');
        tag.style.position = 'absolute';
        tag.style.left = '-28px';
        tag.style.top = '-16px';
        tag.style.width = '80px';
        tag.style.textAlign = 'center';
        tag.style.backgroundColor = '#0f172a';
        tag.style.color = '#e9d5ff';
        tag.style.fontSize = '9px';
        tag.style.fontWeight = '700';
        tag.style.overflow = 'hidden';
        tag.style.whiteSpace = 'nowrap';
        tag.textContent = doorTitle;
        el.appendChild(tag);
      }
    }

    frag.appendChild(el);
  }

  // Pass 3: Secret Foreground Cover blocks (rendered on top of players & items; translucent when entered or editing)
  const fgTiles = options?.fgTiles;
  if (fgTiles) {
    for (const [key, code] of Object.entries(fgTiles)) {
      const pos = parseTileKey(key);
      if (!pos) continue;
      const baseCode = fgToBaseTileCode(code);
      const revealed = Boolean(options?.revealedFgKeys?.has(key));

      const el = document.createElement('div');
      const style = el.style;
      style.position = 'absolute';
      style.left = `${pos.x * TILE_SIZE}px`;
      style.top = `${pos.y * TILE_SIZE}px`;
      style.width = `${TILE_SIZE}px`;
      style.height = `${TILE_SIZE}px`;
      style.boxSizing = 'border-box';
      style.pointerEvents = 'none';
      style.zIndex = '4';
      style.opacity = options?.isBuildMode ? '0.68' : revealed ? '0.16' : '1';

      const same = (dx: number, dy: number) => {
        const k = tileKey(pos.x + dx, pos.y + dy);
        return tiles[k] === baseCode || fgTiles[k] === code;
      };

      if (baseCode === 'g') {
        style.backgroundColor = '#6b3f24';
        if (!same(0, -1)) style.borderTop = '8px solid #2ec964';
        if (!same(0, 1)) style.borderBottom = '4px solid #3b1e0e';
        if (!same(-1, 0)) style.borderLeft = '3px solid #472613';
        if (!same(1, 0)) style.borderRight = '3px solid #3f2110';
      } else if (baseCode === 's') {
        style.backgroundColor = '#526075';
        if (!same(0, -1)) style.borderTop = '3px solid #94a3b8';
        if (!same(0, 1)) style.borderBottom = '4px solid #1e293b';
        if (!same(-1, 0)) style.borderLeft = '3px solid #7c8ca3';
        if (!same(1, 0)) style.borderRight = '3px solid #334155';
      } else {
        style.backgroundColor = '#38bdf8';
        if (!same(0, -1)) style.borderTop = '4px solid #e0f2fe';
        if (!same(0, 1)) style.borderBottom = '4px solid #0369a1';
        if (!same(-1, 0)) style.borderLeft = '2px solid #bae6fd';
        if (!same(1, 0)) style.borderRight = '2px solid #0284c7';
      }

      frag.appendChild(el);
    }
  }

  container.replaceChildren(frag);
}

/**
 * Updates a pure-CPU HTML player avatar div without CSS transforms or GPU compositing layers.
 */
export function updateNoGpuPlayerDom(
  el: HTMLDivElement,
  params: {
    x: number;
    y: number;
    gravX: number;
    gravY: number;
    facing: number;
    color: string;
    username: string;
    hurtFlash?: boolean;
  }
) {
  const { x, y, gravX, gravY, facing, color, username, hurtFlash } = params;
  el.style.left = `${Math.round(x - 11)}px`;
  el.style.top = `${Math.round(y - 13)}px`;

  // Compute world look direction from gravity + character-local facing
  const worldLookX = gravY !== 0 ? facing * (gravY === -1 ? -1 : 1) : 0;
  const worldLookY = gravX !== 0 ? facing * (gravX === 1 ? -1 : 1) : 0;

  const body = el.firstElementChild as HTMLDivElement | null;
  if (!body) return;
  body.style.backgroundColor = hurtFlash ? '#ffffff' : color;

  // Position boots edge on whichever side gravity pulls toward
  body.style.borderTop = gravY === -1 ? '4px solid #0f172a' : '2px solid #f8fafc';
  body.style.borderBottom = gravY === 1 ? '4px solid #0f172a' : '2px solid #f8fafc';
  body.style.borderLeft = gravX === -1 ? '4px solid #0f172a' : '2px solid #f8fafc';
  body.style.borderRight = gravX === 1 ? '4px solid #0f172a' : '2px solid #f8fafc';

  const visor = body.firstElementChild as HTMLDivElement | null;
  if (visor) {
    const vx = 5 + worldLookX * 3 - gravX * 2;
    const vy = 6 + worldLookY * 3 - gravY * 2;
    visor.style.left = `${vx}px`;
    visor.style.top = `${vy}px`;
  }

  const label = el.lastElementChild as HTMLDivElement | null;
  if (label && label.textContent !== username) {
    label.textContent = username;
  }
}

export function createNoGpuPlayerElement(color: string, username: string): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.style.position = 'absolute';
  wrapper.style.width = '22px';
  wrapper.style.height = '26px';
  wrapper.style.pointerEvents = 'none';

  const body = document.createElement('div');
  body.style.position = 'relative';
  body.style.width = '22px';
  body.style.height = '26px';
  body.style.boxSizing = 'border-box';
  body.style.backgroundColor = color;

  const visor = document.createElement('div');
  visor.style.position = 'absolute';
  visor.style.width = '8px';
  visor.style.height = '5px';
  visor.style.backgroundColor = '#0f172a';
  visor.style.borderBottom = '2px solid #38bdf8';
  body.appendChild(visor);

  const label = document.createElement('div');
  label.style.position = 'absolute';
  label.style.left = '-28px';
  label.style.top = '-18px';
  label.style.width = '78px';
  label.style.textAlign = 'center';
  label.style.fontSize = '10px';
  label.style.fontWeight = '700';
  label.style.color = '#f8fafc';
  label.style.whiteSpace = 'nowrap';
  label.textContent = username;

  wrapper.appendChild(body);
  wrapper.appendChild(label);
  return wrapper;
}
