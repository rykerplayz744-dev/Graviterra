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
  tileKey,
} from '../types/game';

interface NeighborMask {
  n: boolean;
  s: boolean;
  e: boolean;
  w: boolean;
  ne: boolean;
  nw: boolean;
  se: boolean;
  sw: boolean;
}

function hash2D(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function getNeighborMask(
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  matchCode: TileCode,
  fgTiles?: Record<string, FgTileCode>
): NeighborMask {
  const matchFg = fgTiles ? baseToFgTileCode(matchCode) : null;
  const same = (x: number, y: number) => {
    const k = tileKey(x, y);
    if (tiles[k] === matchCode) return true;
    if (matchFg && fgTiles && fgTiles[k] === matchFg) return true;
    return false;
  };
  return {
    n: same(tx, ty - 1),
    s: same(tx, ty + 1),
    e: same(tx + 1, ty),
    w: same(tx - 1, ty),
    ne: same(tx + 1, ty - 1),
    nw: same(tx - 1, ty - 1),
    se: same(tx + 1, ty + 1),
    sw: same(tx - 1, ty + 1),
  };
}

/**
 * Checks whether a neighboring cell holds ANY solid terrain block or secret foreground block,
 * used to keep shared corners flush (square) so zero sky gaps ever peek between touching blocks.
 */
function getAnySolidOrFgMask(
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  fgTiles?: Record<string, FgTileCode>
): { n: boolean; s: boolean; e: boolean; w: boolean } {
  const has = (x: number, y: number) => {
    const k = tileKey(x, y);
    return isSolidTile(tiles[k]) || Boolean(fgTiles && fgTiles[k]);
  };
  return {
    n: has(tx, ty - 1),
    s: has(tx, ty + 1),
    e: has(tx + 1, ty),
    w: has(tx - 1, ty),
  };
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rTL: number,
  rTR: number,
  rBR: number,
  rBL: number
) {
  ctx.beginPath();
  ctx.moveTo(x + rTL, y);
  ctx.lineTo(x + w - rTR, y);
  if (rTR > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + rTR);
  ctx.lineTo(x + w, y + h - rBR);
  if (rBR > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - rBR, y + h);
  ctx.lineTo(x + rBL, y + h);
  if (rBL > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - rBL);
  ctx.lineTo(x, y + rTL);
  if (rTL > 0) ctx.quadraticCurveTo(x, y, x + rTL, y);
  ctx.closePath();
}

function traceRoundedTilePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  rTL: number,
  rTR: number,
  rBR: number,
  rBL: number
) {
  traceRoundedRect(ctx, x, y, s, s, rTL, rTR, rBR, rBL);
}

/**
 * Seamless 8-neighbor auto-tiling Grass Turf block (Super Mario Maker 2 style):
 * Connects horizontally, vertically down, in steps, arches, pillars, and overhangs.
 */
function drawGrassTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  time: number,
  fgTiles?: Record<string, FgTileCode>
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const m = getNeighborMask(tiles, tx, ty, 'g', fgTiles);
  const solidAdj = getAnySolidOrFgMask(tiles, tx, ty, fgTiles);
  const seed = hash2D(tx, ty);

  const r = 7;
  const rTL = !solidAdj.n && !solidAdj.w ? r : 0;
  const rTR = !solidAdj.n && !solidAdj.e ? r : 0;
  const rBR = !solidAdj.s && !solidAdj.e ? r : 0;
  const rBL = !solidAdj.s && !solidAdj.w ? r : 0;

  ctx.save();
  traceRoundedTilePath(ctx, x, y, s, rTL, rTR, rBR, rBL);
  ctx.clip();

  // Rich organic soil base with vertical depth variation
  const soilGrad = ctx.createLinearGradient(x, y, x, y + s);
  if (!m.n) {
    soilGrad.addColorStop(0, '#7c4d2d');
    soilGrad.addColorStop(0.65, '#6b3f24');
    soilGrad.addColorStop(1, '#5d361e');
  } else {
    soilGrad.addColorStop(0, '#6a3e23');
    soilGrad.addColorStop(1, '#58321b');
  }
  ctx.fillStyle = soilGrad;
  ctx.fillRect(x, y, s, s);

  // Seamless organic strata & pebbles (deterministic per tile so zero flicker)
  ctx.fillStyle = 'rgba(255, 224, 185, 0.08)';
  const p1x = x + 5 + Math.floor(seed * 12);
  const p1y = y + 11 + Math.floor(hash2D(tx + 3, ty) * 12);
  ctx.beginPath();
  ctx.ellipse(p1x, p1y, 4.5, 2.8, seed * 1.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(42, 20, 8, 0.22)';
  const p2x = x + 15 + Math.floor(hash2D(tx, ty + 7) * 11);
  const p2y = y + 18 + Math.floor(hash2D(tx + 9, ty + 2) * 9);
  ctx.beginPath();
  ctx.ellipse(p2x, p2y, 3.8, 2.4, -seed, 0, Math.PI * 2);
  ctx.fill();

  if (seed > 0.45) {
    ctx.fillStyle = 'rgba(161, 114, 77, 0.24)';
    ctx.fillRect(x + 6 + Math.floor(seed * 14), y + 23, 5, 3);
  }

  // Exposed Left / Right Cliff Bark Rims (so vertical columns look seamless & sculpted!)
  if (!m.w) {
    ctx.fillStyle = '#472613';
    ctx.fillRect(x, y, 3.5, s);
    ctx.fillStyle = '#8b5a36';
    ctx.fillRect(x + 3.5, y, 2, s);
  }
  if (!m.e) {
    ctx.fillStyle = '#3f2110';
    ctx.fillRect(x + s - 3.5, y, 3.5, s);
    ctx.fillStyle = '#502c17';
    ctx.fillRect(x + s - 5.5, y, 2, s);
  }

  // Exposed Underside Shadow Rim
  if (!m.s) {
    ctx.fillStyle = '#3b1e0e';
    ctx.fillRect(x, y + s - 4.5, s, 4.5);
    ctx.fillStyle = '#4f2a15';
    ctx.fillRect(x, y + s - 6.5, s, 2);
  }

  // Inner Corner Concave Shadows / Grass Wraps (for L-shapes, stairs & T-junctions!)
  if (m.n && m.w && !m.nw) {
    // Inner top-left step corner -> lush grass corner wrap!
    ctx.fillStyle = '#1f7a3f';
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 0.5);
    ctx.fill();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 0.5);
    ctx.fill();
  }
  if (m.n && m.e && !m.ne) {
    // Inner top-right step corner -> lush grass corner wrap!
    ctx.fillStyle = '#1f7a3f';
    ctx.beginPath();
    ctx.arc(x + s, y, 10, Math.PI * 0.5, Math.PI);
    ctx.fill();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(x + s, y, 6.5, Math.PI * 0.5, Math.PI);
    ctx.fill();
  }
  if (m.s && m.w && !m.sw) {
    ctx.fillStyle = '#3b1e0e';
    ctx.beginPath();
    ctx.arc(x, y + s, 6.5, Math.PI * 1.5, Math.PI * 2);
    ctx.fill();
  }
  if (m.s && m.e && !m.se) {
    ctx.fillStyle = '#3b1e0e';
    ctx.beginPath();
    ctx.arc(x + s, y + s, 6.5, Math.PI, Math.PI * 1.5);
    ctx.fill();
  }

  // Lush Seamless Top Grass Turf Cap when North is open
  if (!m.n) {
    // Dark grass drop shadow on soil
    ctx.fillStyle = 'rgba(28, 16, 7, 0.35)';
    ctx.fillRect(x, y + 8, s, 4);

    // Rich emerald turf body
    const grassGrad = ctx.createLinearGradient(x, y, x, y + 11);
    grassGrad.addColorStop(0, '#6ee787');
    grassGrad.addColorStop(0.35, '#2ec964');
    grassGrad.addColorStop(1, '#15803d');
    ctx.fillStyle = grassGrad;
    ctx.fillRect(x, y, s, 9);

    // Scalloped overhanging grass tufts seamlessly tiling across X
    ctx.fillStyle = '#15803d';
    for (let i = 0; i < 4; i++) {
      const cx = x + 4 + i * 8;
      const drop = 9.5 + ((tx + i) % 2) * 2.2;
      ctx.beginPath();
      ctx.arc(cx, drop - 1.5, 4.2, 0, Math.PI);
      ctx.fill();
    }

    // Bright sunlit top rim
    ctx.fillStyle = '#a7f3a0';
    ctx.fillRect(x, y, s, 2.5);

    // Corner side grass overhangs when left/right edges are exposed
    if (!m.w) {
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(x, y + 6, 4.5, 7);
    }
    if (!m.e) {
      ctx.fillStyle = '#15803d';
      ctx.fillRect(x + s - 4.5, y + 6, 4.5, 7);
    }
  }

  ctx.restore();

  // Gentle swaying surface grass blades sticking slightly above exposed grass tops
  if (!m.n) {
    const sway = Math.sin(time * 2.4 + tx * 0.7) * 1.4;
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    if (seed > 0.25) {
      ctx.beginPath();
      ctx.moveTo(x + 9, y + 1);
      ctx.quadraticCurveTo(x + 9 + sway, y - 3, x + 7 + sway * 1.3, y - 5);
      ctx.stroke();
    }
    if (seed < 0.72) {
      ctx.beginPath();
      ctx.moveTo(x + 22, y + 1);
      ctx.quadraticCurveTo(x + 22 + sway, y - 2.5, x + 24 + sway * 1.2, y - 4.5);
      ctx.stroke();
    }
  }

  // Subtle dark outer outline strictly along exposed edges
  ctx.strokeStyle = 'rgba(15, 23, 18, 0.45)';
  ctx.lineWidth = 1.25;
  if (!m.n) {
    ctx.beginPath();
    ctx.moveTo(x + rTL, y + 0.5);
    ctx.lineTo(x + s - rTR, y + 0.5);
    ctx.stroke();
  }
  if (!m.s) {
    ctx.beginPath();
    ctx.moveTo(x + rBL, y + s - 0.5);
    ctx.lineTo(x + s - rBR, y + s - 0.5);
    ctx.stroke();
  }
  if (!m.w) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, y + rTL);
    ctx.lineTo(x + 0.5, y + s - rBL);
    ctx.stroke();
  }
  if (!m.e) {
    ctx.beginPath();
    ctx.moveTo(x + s - 0.5, y + rTR);
    ctx.lineTo(x + s - 0.5, y + s - rBR);
    ctx.stroke();
  }
}

/**
 * Seamless 8-neighbor auto-tiling Carved Temple Stone Masonry
 */
function drawStoneTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  fgTiles?: Record<string, FgTileCode>
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const m = getNeighborMask(tiles, tx, ty, 's', fgTiles);
  const solidAdj = getAnySolidOrFgMask(tiles, tx, ty, fgTiles);
  const seed = hash2D(tx, ty);

  const r = 5;
  const rTL = !solidAdj.n && !solidAdj.w ? r : 0;
  const rTR = !solidAdj.n && !solidAdj.e ? r : 0;
  const rBR = !solidAdj.s && !solidAdj.e ? r : 0;
  const rBL = !solidAdj.s && !solidAdj.w ? r : 0;

  ctx.save();
  traceRoundedTilePath(ctx, x, y, s, rTL, rTR, rBR, rBL);
  ctx.clip();

  // Slate stone base
  const grad = ctx.createLinearGradient(x, y, x, y + s);
  grad.addColorStop(0, '#64748b');
  grad.addColorStop(1, '#475569');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, s, s);

  // Running bond brick mortar lines that line up seamlessly across neighboring stone blocks!
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.34)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  // Mid horizontal mortar
  ctx.moveTo(x, y + s * 0.5);
  ctx.lineTo(x + s, y + s * 0.5);
  // Staggered vertical joints
  const topJoint = (tx + ty) % 2 === 0 ? s * 0.5 : s * 0.25;
  const botJoint = (tx + ty) % 2 === 0 ? s * 0.15 : s * 0.72;
  ctx.moveTo(x + topJoint, y);
  ctx.lineTo(x + topJoint, y + s * 0.5);
  ctx.moveTo(x + botJoint, y + s * 0.5);
  ctx.lineTo(x + botJoint, y + s);
  ctx.stroke();

  // Subtle carved stone specular variation
  if (seed > 0.5) {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.08)';
    ctx.fillRect(x + 2, y + 2, s * 0.45, s * 0.42);
  } else {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.1)';
    ctx.fillRect(x + s * 0.45, y + s * 0.52, s * 0.5, s * 0.42);
  }

  // Chiseled outer bevels on exposed faces
  if (!m.n) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x, y, s, 3);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(x, y + 3, s, 2.5);
  }
  if (!m.w) {
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(x, y, 3, s);
  }
  if (!m.e) {
    ctx.fillStyle = '#334155';
    ctx.fillRect(x + s - 3.5, y, 3.5, s);
  }
  if (!m.s) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y + s - 4, s, 4);
  }

  // Inner corner bevel highlights
  if (m.n && m.w && !m.nw) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x, y, 5, 5);
  }
  if (m.n && m.e && !m.ne) {
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(x + s - 5, y, 5, 5);
  }
  if (m.s && m.w && !m.sw) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y + s - 5, 5, 5);
  }
  if (m.s && m.e && !m.se) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + s - 5, y + s - 5, 5, 5);
  }

  ctx.restore();
}

/**
 * Seamless Horizontal Auto-Tiling Timber Semisolid Bridge
 */
function drawBridgeTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const left = tiles[tileKey(tx - 1, ty)] === 'p';
  const right = tiles[tileKey(tx + 1, ty)] === 'p';

  const plankH = 12;
  const rL = left ? 0 : 4;
  const rR = right ? 0 : 4;

  // Underside support timber beam
  ctx.fillStyle = '#78350f';
  ctx.fillRect(x + (left ? 0 : 4), y + plankH - 1, s - (left ? 0 : 4) - (right ? 0 : 4), 5);

  // Main warm wood deck
  ctx.save();
  traceRoundedTilePath(ctx, x, y, s, rL, rR, 0, 0);
  ctx.clip();

  const woodGrad = ctx.createLinearGradient(x, y, x, y + plankH);
  woodGrad.addColorStop(0, '#f59e0b');
  woodGrad.addColorStop(0.28, '#d97706');
  woodGrad.addColorStop(1, '#92400e');
  ctx.fillStyle = woodGrad;
  ctx.fillRect(x, y, s, plankH);

  // Individual plank divisions
  ctx.fillStyle = 'rgba(69, 26, 3, 0.45)';
  ctx.fillRect(x + s * 0.5 - 0.75, y, 1.5, plankH);
  if (!left) ctx.fillRect(x, y, 2, plankH);
  if (!right) ctx.fillRect(x + s - 2, y, 2, plankH);

  // Top warm highlight
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(x, y, s, 2);

  // Iron rivets
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.arc(x + 7, y + 6, 1.5, 0, Math.PI * 2);
  ctx.arc(x + s - 7, y + 6, 1.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * Seamless 8-neighbor Auto-Tiling Glacial Ice Block
 */
function drawIceTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  fgTiles?: Record<string, FgTileCode>
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const m = getNeighborMask(tiles, tx, ty, 'i', fgTiles);
  const solidAdj = getAnySolidOrFgMask(tiles, tx, ty, fgTiles);

  const r = 6;
  const rTL = !solidAdj.n && !solidAdj.w ? r : 0;
  const rTR = !solidAdj.n && !solidAdj.e ? r : 0;
  const rBR = !solidAdj.s && !solidAdj.e ? r : 0;
  const rBL = !solidAdj.s && !solidAdj.w ? r : 0;

  ctx.save();
  traceRoundedTilePath(ctx, x, y, s, rTL, rTR, rBR, rBL);
  ctx.clip();

  const iceGrad = ctx.createLinearGradient(x, y, x + s, y + s);
  iceGrad.addColorStop(0, '#bae6fd');
  iceGrad.addColorStop(0.5, '#38bdf8');
  iceGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = iceGrad;
  ctx.fillRect(x, y, s, s);

  // Diagonal crystal reflection band
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.beginPath();
  ctx.moveTo(x + 4, y);
  ctx.lineTo(x + 14, y);
  ctx.lineTo(x, y + 14);
  ctx.lineTo(x, y + 4);
  ctx.closePath();
  ctx.fill();

  // Frosted outer edge rims
  if (!m.n) {
    ctx.fillStyle = '#f0f9ff';
    ctx.fillRect(x, y, s, 4);
  }
  if (!m.w) {
    ctx.fillStyle = 'rgba(240, 249, 255, 0.7)';
    ctx.fillRect(x, y, 3, s);
  }
  if (!m.e) {
    ctx.fillStyle = 'rgba(7, 89, 133, 0.55)';
    ctx.fillRect(x + s - 3, y, 3, s);
  }
  if (!m.s) {
    ctx.fillStyle = 'rgba(7, 89, 133, 0.75)';
    ctx.fillRect(x, y + s - 4, s, 4);
  }

  ctx.restore();
}

/**
 * Auto-Connecting Luminous Gravity Field Zones (Up, Down, Left, Right)
 */
function drawGravityFieldTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  code: 'gu' | 'gd' | 'gl' | 'gr',
  time: number
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const m = getNeighborMask(tiles, tx, ty, code);

  const palette = {
    gu: { bg: 'rgba(34, 211, 238, 0.22)', edge: '#22d3ee', arrow: '#a5f3fc', dirX: 0, dirY: -1 },
    gd: { bg: 'rgba(251, 191, 36, 0.22)', edge: '#fbbf24', arrow: '#fef08a', dirX: 0, dirY: 1 },
    gl: { bg: 'rgba(52, 211, 153, 0.22)', edge: '#34d399', arrow: '#a7f3d0', dirX: -1, dirY: 0 },
    gr: { bg: 'rgba(251, 113, 133, 0.22)', edge: '#fb7185', arrow: '#fecdd3', dirX: 1, dirY: 0 },
  }[code];

  const pulse = 0.85 + Math.sin(time * 3.5 + (tx + ty) * 0.45) * 0.15;

  ctx.save();
  ctx.fillStyle = palette.bg;
  ctx.fillRect(x, y, s, s);

  // Seamless luminous perimeter only on outer exposed edges of the field zone
  ctx.fillStyle = palette.edge;
  ctx.globalAlpha = 0.75 * pulse;
  const bw = 2.5;
  if (!m.n) ctx.fillRect(x, y, s, bw);
  if (!m.s) ctx.fillRect(x, y + s - bw, s, bw);
  if (!m.w) ctx.fillRect(x, y, bw, s);
  if (!m.e) ctx.fillRect(x + s - bw, y, bw, s);

  // Animated streaming directional chevrons inside the field
  ctx.beginPath();
  ctx.rect(x, y, s, s);
  ctx.clip();

  const phase = (time * 1.45) % 1;
  ctx.strokeStyle = palette.arrow;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = -1; i <= 1; i++) {
    const offset = (phase + i) * s;
    const cx = x + s * 0.5 + palette.dirX * (offset - s * 0.5);
    const cy = y + s * 0.5 + palette.dirY * (offset - s * 0.5);
    const distFromCenter =
      Math.abs(cx - (x + s * 0.5)) / (s * 0.65) + Math.abs(cy - (y + s * 0.5)) / (s * 0.65);
    ctx.globalAlpha = Math.max(0, 0.9 - distFromCenter * 0.65);

    ctx.beginPath();
    if (code === 'gu') {
      ctx.moveTo(cx - 6, cy + 3);
      ctx.lineTo(cx, cy - 3.5);
      ctx.lineTo(cx + 6, cy + 3);
    } else if (code === 'gd') {
      ctx.moveTo(cx - 6, cy - 3);
      ctx.lineTo(cx, cy + 3.5);
      ctx.lineTo(cx + 6, cy - 3);
    } else if (code === 'gl') {
      ctx.moveTo(cx + 3, cy - 6);
      ctx.lineTo(cx - 3.5, cy);
      ctx.lineTo(cx + 3, cy + 6);
    } else {
      ctx.moveTo(cx - 3, cy - 6);
      ctx.lineTo(cx + 3.5, cy);
      ctx.lineTo(cx - 3, cy + 6);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function drawSpikesTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;

  // Auto-orient spikes onto whichever adjacent block is solid
  const solidS = isSolidTile(tiles[tileKey(tx, ty + 1)]);
  const solidN = isSolidTile(tiles[tileKey(tx, ty - 1)]);
  const solidW = isSolidTile(tiles[tileKey(tx - 1, ty)]);
  const solidE = isSolidTile(tiles[tileKey(tx + 1, ty)]);

  let rot = 0; // pointing UP (standing on floor)
  if (!solidS) {
    if (solidN) rot = Math.PI;
    else if (solidW) rot = Math.PI * 0.5;
    else if (solidE) rot = -Math.PI * 0.5;
  }

  ctx.save();
  ctx.translate(x + s * 0.5, y + s * 0.5);
  ctx.rotate(rot);
  ctx.translate(-s * 0.5, -s * 0.5);

  // Dark steel base bar
  ctx.fillStyle = '#334155';
  ctx.fillRect(2, s - 5, s - 4, 5);

  // Three crisp metallic spikes with crimson tips
  for (let i = 0; i < 3; i++) {
    const sx = 2 + i * 9.33;
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(sx, s - 4);
    ctx.lineTo(sx + 4.66, 7);
    ctx.lineTo(sx + 9.33, s - 4);
    ctx.closePath();
    ctx.fill();

    // Right-side shadow facet
    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(sx + 4.66, 7);
    ctx.lineTo(sx + 9.33, s - 4);
    ctx.lineTo(sx + 4.66, s - 4);
    ctx.closePath();
    ctx.fill();

    // Subtle danger crimson tip
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(sx + 3.1, 12.5);
    ctx.lineTo(sx + 4.66, 7);
    ctx.lineTo(sx + 6.2, 12.5);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function drawSpringTile(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  time: number,
  bouncePhase: number
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const compress = bouncePhase > 0 ? Math.sin(bouncePhase * Math.PI) * 7 : Math.sin(time * 3) * 0.8;

  ctx.save();
  // Base pedestal
  ctx.fillStyle = '#475569';
  ctx.fillRect(x + 4, y + s - 6, s - 8, 6);

  // Coil spring zigzag
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x + 10, y + s - 6);
  ctx.lineTo(x + s - 10, y + 18 + compress * 0.5);
  ctx.lineTo(x + 10, y + 13 + compress * 0.75);
  ctx.stroke();

  // Cushioned bouncy pink-coral cap
  const capY = y + 9 + compress;
  ctx.fillStyle = '#ec4899';
  ctx.beginPath();
  ctx.roundRect(x + 2, capY, s - 4, 9, [6, 6, 2, 2]);
  ctx.fill();
  ctx.fillStyle = '#fbcfe8';
  ctx.beginPath();
  ctx.roundRect(x + 6, capY + 2, s - 12, 3, 2);
  ctx.fill();
  ctx.restore();
}

function drawCoinTile(ctx: CanvasRenderingContext2D, tx: number, ty: number, time: number) {
  const s = TILE_SIZE;
  const cx = tx * s + s * 0.5;
  const cy = ty * s + s * 0.5 + Math.sin(time * 3.8 + tx * 0.9) * 3.2;
  const spinWidth = Math.max(2.5, Math.abs(Math.cos(time * 3.2 + tx * 0.6)) * 10);

  ctx.save();
  // Soft warm glow
  ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.fill();

  // Gold coin body
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.ellipse(cx, cy, spinWidth, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fde047';
  ctx.beginPath();
  ctx.ellipse(cx - spinWidth * 0.12, cy, spinWidth * 0.72, 7.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Center sheen bar
  if (spinWidth > 4) {
    ctx.fillStyle = '#fef9c3';
    ctx.fillRect(cx - 1.2, cy - 4.5, 2.4, 9);
  }
  ctx.restore();
}

function drawCheckpointTile(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  time: number,
  activated: boolean
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;

  ctx.save();
  // Stone base & flagpole
  ctx.fillStyle = '#475569';
  ctx.fillRect(x + 8, y + s - 5, 16, 5);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(x + 14.5, y + 3, 3, s - 8);
  ctx.fillStyle = activated ? '#fde047' : '#94a3b8';
  ctx.beginPath();
  ctx.arc(x + 16, y + 3, 3.5, 0, Math.PI * 2);
  ctx.fill();

  // Smooth waving banner
  const wave = Math.sin(time * 5 + tx) * 2.5;
  ctx.fillStyle = activated ? '#10b981' : '#3b82f6';
  ctx.beginPath();
  ctx.moveTo(x + 17.5, y + 5);
  ctx.quadraticCurveTo(x + 25, y + 5 + wave, x + 31, y + 9 + wave * 0.7);
  ctx.lineTo(x + 17.5, y + 16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSpawnTile(ctx: CanvasRenderingContext2D, tx: number, ty: number, time: number) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const pulse = 0.75 + Math.sin(time * 3) * 0.25;

  ctx.save();
  // Luminous emerald beam
  const beam = ctx.createLinearGradient(x, y + s, x, y);
  beam.addColorStop(0, `rgba(74, 222, 128, ${0.35 * pulse})`);
  beam.addColorStop(1, 'rgba(74, 222, 128, 0)');
  ctx.fillStyle = beam;
  ctx.fillRect(x + 5, y + 2, s - 10, s - 6);

  // Pedestal base
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.roundRect(x + 3, y + s - 7, s - 6, 7, [4, 4, 1, 1]);
  ctx.fill();
  ctx.fillStyle = '#4ade80';
  ctx.fillRect(x + 7, y + s - 5, s - 14, 2.5);
  ctx.restore();
}

function drawGoalTile(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  time: number,
  locked = false
) {
  const s = TILE_SIZE;
  const cx = tx * s + s * 0.5;
  const cy = ty * s + s * 0.5;

  ctx.save();
  if (locked) {
    // Locked steel arch with crossed barrier bars until all Star Coins are collected
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 13, Math.PI, 0);
    ctx.lineTo(cx + 13, ty * s + s - 1);
    ctx.lineTo(cx - 13, ty * s + s - 1);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 13, Math.PI, 0);
    ctx.lineTo(cx + 13, ty * s + s - 1);
    ctx.moveTo(cx - 13, cy - 2);
    ctx.lineTo(cx - 13, ty * s + s - 1);
    ctx.stroke();

    // Small golden coin-lock padlock icon in center
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy - 1, 4, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx - 5, cy - 1, 10, 8);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - 1, cy + 1, 2, 4);
    ctx.restore();
    return;
  }

  // Swirling radiant portal aura
  const aura = ctx.createRadialGradient(cx, cy, 2, cx, cy, 20);
  aura.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
  aura.addColorStop(0.5, 'rgba(245, 158, 11, 0.55)');
  aura.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, 20, 0, Math.PI * 2);
  ctx.fill();

  // Carved golden arch frame
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy - 2, 13, Math.PI, 0);
  ctx.lineTo(cx + 13, ty * s + s - 1);
  ctx.moveTo(cx - 13, cy - 2);
  ctx.lineTo(cx - 13, ty * s + s - 1);
  ctx.stroke();

  // Inner spinning energy ring
  ctx.strokeStyle = '#fef9c3';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 7 + Math.sin(time * 5) * 1.5, time * 3, time * 3 + Math.PI * 1.35);
  ctx.stroke();
  ctx.restore();
}

function drawLevelDoorTile(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  time: number,
  targetTitle?: string
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const cx = x + s * 0.5;
  const cy = y + s * 0.5;

  ctx.save();
  // Soft arcane violet-cyan portal glow
  const aura = ctx.createRadialGradient(cx, cy, 2, cx, cy, 22);
  aura.addColorStop(0, 'rgba(167, 139, 250, 0.85)');
  aura.addColorStop(0.55, 'rgba(56, 189, 248, 0.42)');
  aura.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, 22, 0, Math.PI * 2);
  ctx.fill();

  // Dark arched doorway interior
  ctx.fillStyle = '#1e1b4b';
  ctx.beginPath();
  ctx.arc(cx, y + 13, 11.5, Math.PI, 0);
  ctx.lineTo(cx + 11.5, y + s - 1);
  ctx.lineTo(cx - 11.5, y + s - 1);
  ctx.closePath();
  ctx.fill();

  // Swirling portal vortex inside the door
  const innerGrad = ctx.createLinearGradient(cx, y + 4, cx, y + s - 2);
  innerGrad.addColorStop(0, '#c084fc');
  innerGrad.addColorStop(0.5, '#38bdf8');
  innerGrad.addColorStop(1, '#312e81');
  ctx.fillStyle = innerGrad;
  ctx.globalAlpha = 0.72 + Math.sin(time * 4.5) * 0.16;
  ctx.beginPath();
  ctx.arc(cx, y + 14, 7.5, Math.PI, 0);
  ctx.lineTo(cx + 7.5, y + s - 2.5);
  ctx.lineTo(cx - 7.5, y + s - 2.5);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // Carved violet arch frame & threshold
  ctx.strokeStyle = '#c4b5fd';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, y + 13, 11.5, Math.PI, 0);
  ctx.lineTo(cx + 11.5, y + s - 1);
  ctx.moveTo(cx - 11.5, y + 13);
  ctx.lineTo(cx - 11.5, y + s - 1);
  ctx.stroke();

  // Keystone gem at the top of the arch
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(cx, y + 2.5, 2.4, 0, Math.PI * 2);
  ctx.fill();

  // Floating destination level title tag above the door
  if (targetTitle) {
    const label = targetTitle.length > 20 ? `${targetTitle.slice(0, 19)}…` : targetTitle;
    ctx.font = '700 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(cx - tw * 0.5 - 5, y - 18, tw + 10, 14, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 181, 253, 0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#e9d5ff';
    ctx.fillText(label, cx, y - 8);
  }
  ctx.restore();
}

function drawLowSpecTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  code: TileCode,
  options?: {
    collectedCoins?: Set<string>;
    activeCheckpointKey?: string | null;
    goalLocked?: boolean;
    fgTiles?: Record<string, FgTileCode>;
    doorTargets?: Record<string, LevelDoorTarget>;
  }
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const key = tileKey(tx, ty);
  const fgTiles = options?.fgTiles;

  if (code === 'g') {
    const m = getNeighborMask(tiles, tx, ty, 'g', fgTiles);
    ctx.fillStyle = '#6b3f24';
    ctx.fillRect(x, y, s, s);
    if (!m.w) {
      ctx.fillStyle = '#472613';
      ctx.fillRect(x, y, 3, s);
    }
    if (!m.e) {
      ctx.fillStyle = '#3f2110';
      ctx.fillRect(x + s - 3, y, 3, s);
    }
    if (!m.s) {
      ctx.fillStyle = '#3b1e0e';
      ctx.fillRect(x, y + s - 4, s, 4);
    }
    if (!m.n) {
      ctx.fillStyle = '#2ec964';
      ctx.fillRect(x, y, s, 9);
      ctx.fillStyle = '#86efac';
      ctx.fillRect(x, y, s, 2);
    }
    if (m.n && m.w && !m.nw) {
      ctx.fillStyle = '#2ec964';
      ctx.fillRect(x, y, 7, 7);
    }
    if (m.n && m.e && !m.ne) {
      ctx.fillStyle = '#2ec964';
      ctx.fillRect(x + s - 7, y, 7, 7);
    }
    return;
  }

  if (code === 's') {
    const m = getNeighborMask(tiles, tx, ty, 's', fgTiles);
    ctx.fillStyle = '#526075';
    ctx.fillRect(x, y, s, s);
    if (!m.n) {
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(x, y, s, 3);
    }
    if (!m.w) {
      ctx.fillStyle = '#7c8ca3';
      ctx.fillRect(x, y, 3, s);
    }
    if (!m.e) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(x + s - 3, y, 3, s);
    }
    if (!m.s) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x, y + s - 4, s, 4);
    }
    return;
  }

  if (code === 'p') {
    ctx.fillStyle = '#d97706';
    ctx.fillRect(x, y, s, 11);
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(x, y, s, 2);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(x, y + 11, s, 4);
    return;
  }

  if (code === 'i') {
    const m = getNeighborMask(tiles, tx, ty, 'i', fgTiles);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x, y, s, s);
    if (!m.n) {
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(x, y, s, 4);
    }
    if (!m.s) {
      ctx.fillStyle = '#0369a1';
      ctx.fillRect(x, y + s - 4, s, 4);
    }
    return;
  }

  if (code === 'gu' || code === 'gd' || code === 'gl' || code === 'gr') {
    const m = getNeighborMask(tiles, tx, ty, code);
    const colors = {
      gu: { bg: 'rgba(34, 211, 238, 0.24)', edge: '#22d3ee' },
      gd: { bg: 'rgba(251, 191, 36, 0.24)', edge: '#fbbf24' },
      gl: { bg: 'rgba(52, 211, 153, 0.24)', edge: '#34d399' },
      gr: { bg: 'rgba(251, 113, 133, 0.24)', edge: '#fb7185' },
    }[code];
    ctx.fillStyle = colors.bg;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = colors.edge;
    if (!m.n) ctx.fillRect(x, y, s, 2);
    if (!m.s) ctx.fillRect(x, y + s - 2, s, 2);
    if (!m.w) ctx.fillRect(x, y, 2, s);
    if (!m.e) ctx.fillRect(x + s - 2, y, 2, s);

    // Single lightweight static chevron indicator
    const cx = x + 16;
    const cy = y + 16;
    ctx.strokeStyle = colors.edge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (code === 'gu') {
      ctx.moveTo(cx - 5, cy + 3);
      ctx.lineTo(cx, cy - 3);
      ctx.lineTo(cx + 5, cy + 3);
    } else if (code === 'gd') {
      ctx.moveTo(cx - 5, cy - 3);
      ctx.lineTo(cx, cy + 3);
      ctx.lineTo(cx + 5, cy - 3);
    } else if (code === 'gl') {
      ctx.moveTo(cx + 3, cy - 5);
      ctx.lineTo(cx - 3, cy);
      ctx.lineTo(cx + 3, cy + 5);
    } else {
      ctx.moveTo(cx - 3, cy - 5);
      ctx.lineTo(cx + 3, cy);
      ctx.lineTo(cx - 3, cy + 5);
    }
    ctx.stroke();
    return;
  }

  if (code === 'c') {
    if (options?.collectedCoins?.has(key)) return;
    ctx.fillStyle = '#facc15';
    ctx.fillRect(x + 9, y + 7, 14, 18);
    ctx.fillStyle = '#fef9c3';
    ctx.fillRect(x + 13, y + 10, 4, 10);
    return;
  }

  if (code === 'sp') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(x + 5, y + s - 6, s - 10, 6);
    ctx.fillStyle = '#ec4899';
    ctx.fillRect(x + 3, y + 10, s - 6, 9);
    return;
  }

  if (code === 'ch') {
    const active = options?.activeCheckpointKey === key;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(x + 14, y + 4, 3, s - 6);
    ctx.fillStyle = active ? '#10b981' : '#3b82f6';
    ctx.fillRect(x + 17, y + 5, 13, 10);
    return;
  }

  if (code === 'st') {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 4, y + s - 7, s - 8, 7);
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(x + 8, y + s - 5, s - 16, 3);
    return;
  }

  if (code === 'go') {
    if (options?.goalLocked) {
      ctx.fillStyle = '#475569';
      ctx.fillRect(x + 4, y + 4, s - 8, s - 4);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x + 8, y + 8, s - 16, s - 10);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(x + 12, y + 14, 8, 8);
      return;
    }
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(x + 4, y + 4, s - 8, s - 4);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(x + 9, y + 9, s - 18, s - 12);
    return;
  }

  if (code === 'ld') {
    ctx.fillStyle = '#c4b5fd';
    ctx.fillRect(x + 4, y + 2, s - 8, s - 2);
    ctx.fillStyle = '#1e1b4b';
    ctx.fillRect(x + 7, y + 6, s - 14, s - 8);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x + 10, y + 9, s - 20, s - 13);
    const doorTitle = options?.doorTargets?.[key]?.levelTitle;
    if (doorTitle) {
      const label = doorTitle.length > 18 ? `${doorTitle.slice(0, 17)}…` : doorTitle;
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e9d5ff';
      ctx.fillText(label, x + s * 0.5, y - 4);
    }
    return;
  }

  if (code === 'k') {
    drawSpikesTile(ctx, tiles, tx, ty);
  }
}

export function drawTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  tx: number,
  ty: number,
  code: TileCode,
  time: number,
  options?: {
    collectedCoins?: Set<string>;
    activeCheckpointKey?: string | null;
    springTimers?: Map<string, number>;
    lowSpec?: boolean;
    goalLocked?: boolean;
    fgTiles?: Record<string, FgTileCode>;
    doorTargets?: Record<string, LevelDoorTarget>;
    doorPreviewTitle?: string;
  }
) {
  if (options?.lowSpec) {
    drawLowSpecTile(ctx, tiles, tx, ty, code, options);
    return;
  }

  const key = tileKey(tx, ty);
  const fgTiles = options?.fgTiles;
  switch (code) {
    case 'g':
      drawGrassTile(ctx, tiles, tx, ty, time, fgTiles);
      break;
    case 's':
      drawStoneTile(ctx, tiles, tx, ty, fgTiles);
      break;
    case 'p':
      drawBridgeTile(ctx, tiles, tx, ty);
      break;
    case 'i':
      drawIceTile(ctx, tiles, tx, ty, fgTiles);
      break;
    case 'gu':
    case 'gd':
    case 'gl':
    case 'gr':
      drawGravityFieldTile(ctx, tiles, tx, ty, code, time);
      break;
    case 'k':
      drawSpikesTile(ctx, tiles, tx, ty);
      break;
    case 'sp':
      drawSpringTile(ctx, tx, ty, time, options?.springTimers?.get(key) ?? 0);
      break;
    case 'c':
      if (!options?.collectedCoins?.has(key)) {
        drawCoinTile(ctx, tx, ty, time);
      }
      break;
    case 'ch':
      drawCheckpointTile(ctx, tx, ty, time, options?.activeCheckpointKey === key);
      break;
    case 'st':
      drawSpawnTile(ctx, tx, ty, time);
      break;
    case 'go':
      drawGoalTile(ctx, tx, ty, time, Boolean(options?.goalLocked));
      break;
    case 'ld':
      drawLevelDoorTile(
        ctx,
        tx,
        ty,
        time,
        options?.doorPreviewTitle ?? options?.doorTargets?.[key]?.levelTitle
      );
      break;
  }
}

/**
 * Renders a walk-through Foreground Secret block ('fg_g', 'fg_s', 'fg_i') ON TOP OF
 * terrain, items, and players. Auto-tiles seamlessly into adjacent matching normal blocks
 * so hidden rooms blend in completely until the player walks inside.
 */
export function drawFgTile(
  ctx: CanvasRenderingContext2D,
  tiles: Record<string, TileCode>,
  fgTiles: Record<string, FgTileCode>,
  tx: number,
  ty: number,
  code: FgTileCode,
  time: number,
  options?: {
    alpha?: number;
    lowSpec?: boolean;
    editorOverlay?: boolean;
  }
) {
  const alpha = options?.alpha ?? 1;
  if (alpha <= 0.01) return;

  const baseCode = fgToBaseTileCode(code);
  ctx.save();
  ctx.globalAlpha *= alpha;

  if (options?.lowSpec) {
    drawLowSpecTile(ctx, tiles, tx, ty, baseCode, { fgTiles });
  } else if (baseCode === 'g') {
    drawGrassTile(ctx, tiles, tx, ty, time, fgTiles);
  } else if (baseCode === 's') {
    drawStoneTile(ctx, tiles, tx, ty, fgTiles);
  } else {
    drawIceTile(ctx, tiles, tx, ty, fgTiles);
  }

  // In Build Mode, add a subtle secret-veil hatch mark so builders can spot foreground covers easily
  if (options?.editorOverlay) {
    const s = TILE_SIZE;
    const x = tx * s;
    const y = ty * s;
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.42)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x + 4, y + s - 4);
    ctx.lineTo(x + s - 4, y + 4);
    ctx.stroke();
  }

  ctx.restore();
}

const BG_TERRARIA_BLEED = 8;

function getBgNeighborMask(
  bgTiles: Record<string, BgTileCode>,
  tx: number,
  ty: number,
  solidTiles?: Record<string, TileCode>,
  fgTiles?: Record<string, FgTileCode>
): {
  m: NeighborMask;
  solidN: boolean;
  solidS: boolean;
  solidE: boolean;
  solidW: boolean;
} {
  const isCoverOrSolid = (x: number, y: number) => {
    const k = tileKey(x, y);
    return Boolean((solidTiles && isSolidTile(solidTiles[k])) || (fgTiles && fgTiles[k]));
  };
  const hasConnected = (x: number, y: number) =>
    Boolean(bgTiles[tileKey(x, y)]) || isCoverOrSolid(x, y);

  return {
    m: {
      n: hasConnected(tx, ty - 1),
      s: hasConnected(tx, ty + 1),
      e: hasConnected(tx + 1, ty),
      w: hasConnected(tx - 1, ty),
      ne: hasConnected(tx + 1, ty - 1),
      nw: hasConnected(tx - 1, ty - 1),
      se: hasConnected(tx + 1, ty + 1),
      sw: hasConnected(tx - 1, ty + 1),
    },
    solidN: isCoverOrSolid(tx, ty - 1),
    solidS: isCoverOrSolid(tx, ty + 1),
    solidE: isCoverOrSolid(tx + 1, ty),
    solidW: isCoverOrSolid(tx - 1, ty),
  };
}

/**
 * Terraria-style seamless auto-tiling background wall blocks drawn behind foreground tiles and players.
 * Extends 8px underneath adjacent solid & foreground blocks so rounded terrain corners sit cleanly
 * over the background wall with zero sky triangle gaps.
 */
export function drawBgTile(
  ctx: CanvasRenderingContext2D,
  bgTiles: Record<string, BgTileCode>,
  tx: number,
  ty: number,
  code: BgTileCode,
  options?: {
    lowSpec?: boolean;
    solidTiles?: Record<string, TileCode>;
    fgTiles?: Record<string, FgTileCode>;
  }
) {
  const s = TILE_SIZE;
  const x = tx * s;
  const y = ty * s;
  const { m, solidN, solidS, solidE, solidW } = getBgNeighborMask(
    bgTiles,
    tx,
    ty,
    options?.solidTiles,
    options?.fgTiles
  );
  const lowSpec = Boolean(options?.lowSpec);

  // Terraria-style under-bleed: extend behind adjacent solid/foreground blocks so rounded corners never expose sky,
  // while never poking diagonally into open sky when a diagonal neighbor is empty.
  const padL = solidW ? BG_TERRARIA_BLEED : 0;
  const padR = solidE ? BG_TERRARIA_BLEED : 0;
  const padT = solidN ? BG_TERRARIA_BLEED : 0;
  const padB = solidS ? BG_TERRARIA_BLEED : 0;
  const bx = x - padL;
  const by = y - padT;
  const bw = s + padL + padR;
  const bh = s + padT + padB;

  const traceTerrariaBgPath = (rTL: number, rTR: number, rBR: number, rBL: number) => {
    traceRoundedRect(ctx, x, y, s, s, rTL, rTR, rBR, rBL);
    if (padL > 0) ctx.rect(x - padL, y, padL, s);
    if (padR > 0) ctx.rect(x + s, y, padR, s);
    if (padT > 0) ctx.rect(x, y - padT, s, padT);
    if (padB > 0) ctx.rect(x, y + s, s, padB);
    if (padL > 0 && padT > 0 && m.nw) ctx.rect(x - padL, y - padT, padL, padT);
    if (padR > 0 && padT > 0 && m.ne) ctx.rect(x + s, y - padT, padR, padT);
    if (padR > 0 && padB > 0 && m.se) ctx.rect(x + s, y + s, padR, padB);
    if (padL > 0 && padB > 0 && m.sw) ctx.rect(x - padL, y + s, padL, padB);
  };

  if (code === 'bg_l') {
    // Open lattice window grate with sky peeking through
    ctx.save();
    traceTerrariaBgPath(0, 0, 0, 0);
    ctx.clip();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.fillRect(bx, by, bw, bh);

    // Recessed lattice cross-bars
    ctx.fillStyle = '#334155';
    ctx.fillRect(x + s * 0.5 - 1.5, by, 3, bh);
    ctx.fillRect(bx, y + s * 0.5 - 1.5, bw, 3);
    if (!lowSpec) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.fillRect(x + s * 0.5 - 1.5, by, 1, bh);
      ctx.fillRect(bx, y + s * 0.5 - 1.5, bw, 1);
    }

    // Outer frame sill only on open sky-exposed edges
    ctx.fillStyle = '#1e293b';
    if (!m.n) ctx.fillRect(bx, by, bw, 3);
    if (!m.s) ctx.fillRect(bx, by + bh - 3, bw, 3);
    if (!m.w) ctx.fillRect(bx, by, 3, bh);
    if (!m.e) ctx.fillRect(bx + bw - 3, by, 3, bh);
    ctx.restore();
    return;
  }

  if (lowSpec) {
    const flatPalette: Record<Exclude<BgTileCode, 'bg_l'>, { fill: string; edge: string }> = {
      bg_s: { fill: '#283345', edge: '#18202c' },
      bg_w: { fill: '#4a2810', edge: '#2d1607' },
      bg_b: { fill: '#572228', edge: '#361317' },
      bg_d: { fill: '#3b2010', edge: '#241208' },
      bg_i: { fill: '#0e3f63', edge: '#072740' },
    };
    const pal = flatPalette[code];
    ctx.save();
    traceTerrariaBgPath(0, 0, 0, 0);
    ctx.clip();
    ctx.fillStyle = pal.fill;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = pal.edge;
    if (!m.n) ctx.fillRect(bx, by, bw, 3);
    if (!m.s) ctx.fillRect(bx, by + bh - 3, bw, 3);
    if (!m.w) ctx.fillRect(bx, by, 3, bh);
    if (!m.e) ctx.fillRect(bx + bw - 3, by, 3, bh);
    ctx.restore();
    return;
  }

  const seed = hash2D(tx + 31, ty + 17);
  const r = 4;
  const rTL = !m.n && !m.w ? r : 0;
  const rTR = !m.n && !m.e ? r : 0;
  const rBR = !m.s && !m.e ? r : 0;
  const rBL = !m.s && !m.w ? r : 0;

  ctx.save();
  traceTerrariaBgPath(rTL, rTR, rBR, rBL);
  ctx.clip();

  if (code === 'bg_s') {
    // Recessed Temple Stone Wall
    ctx.fillStyle = '#273244';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = seed > 0.5 ? 'rgba(15, 23, 42, 0.22)' : 'rgba(148, 163, 184, 0.06)';
    ctx.fillRect(x + 2, y + 2, s * 0.45, s * 0.44);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, y + s * 0.5);
    ctx.lineTo(bx + bw, y + s * 0.5);
    const j1 = (tx + ty) % 2 === 0 ? s * 0.5 : s * 0.22;
    const j2 = (tx + ty) % 2 === 0 ? s * 0.18 : s * 0.72;
    ctx.moveTo(x + j1, by);
    ctx.lineTo(x + j1, y + s * 0.5);
    ctx.moveTo(x + j2, y + s * 0.5);
    ctx.lineTo(x + j2, by + bh);
    ctx.stroke();
  } else if (code === 'bg_w') {
    // Recessed Timber Planks Wall
    ctx.fillStyle = '#4a2810';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#3d200c';
    ctx.fillRect(bx, y + 10, bw, 2);
    ctx.fillRect(bx, y + 21, bw, 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.07)';
    ctx.fillRect(bx, y + 2, bw, 2);
    ctx.fillRect(bx, y + 13, bw, 2);
    ctx.fillRect(bx, y + 24, bw, 2);
    // Staggered vertical plank seams
    const seam1 = (tx + ty) % 2 === 0 ? 12 : 22;
    const seam2 = (tx + ty) % 2 === 0 ? 24 : 8;
    ctx.fillStyle = '#291407';
    ctx.fillRect(x + seam1, by, 1.5, 11 + padT);
    ctx.fillRect(x + seam2, y + 11, 1.5, 11);
    ctx.fillRect(x + seam1, y + 22, 1.5, 10 + padB);
  } else if (code === 'bg_b') {
    // Recessed Fortress Brick Wall
    ctx.fillStyle = '#5b2329';
    ctx.fillRect(bx, by, bw, bh);
    if (seed > 0.55) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(x, y + 8, s * 0.5, 8);
    } else if (seed < 0.3) {
      ctx.fillStyle = 'rgba(254, 202, 202, 0.07)';
      ctx.fillRect(x + s * 0.5, y + 16, s * 0.5, 8);
    }
    ctx.fillStyle = '#2e1115';
    for (let row = 0; row < 4; row++) {
      const ry = y + row * 8;
      ctx.fillRect(bx, ry, bw, 1.5);
      const offset = (row + tx) % 2 === 0 ? 15 : 5;
      ctx.fillRect(x + offset, ry, 1.5, 8);
      if (offset < 10) {
        ctx.fillRect(x + offset + 16, ry, 1.5, 8);
      }
    }
  } else if (code === 'bg_d') {
    // Recessed Cavern Soil Wall
    ctx.fillStyle = '#3b2010';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = 'rgba(20, 8, 3, 0.32)';
    ctx.beginPath();
    ctx.ellipse(x + 8 + seed * 10, y + 10 + hash2D(tx, ty + 5) * 10, 4.5, 2.5, seed, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(146, 98, 62, 0.14)';
    ctx.fillRect(x + 14 + Math.floor(seed * 9), y + 21, 5, 3);
  } else if (code === 'bg_i') {
    // Recessed Glacial Frost Wall
    ctx.fillStyle = '#0e3f63';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = 'rgba(125, 211, 252, 0.12)';
    ctx.beginPath();
    ctx.moveTo(x + 2, y);
    ctx.lineTo(x + 12, y);
    ctx.lineTo(x, y + 12);
    ctx.lineTo(x, y + 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(7, 30, 52, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
  }

  // Subtle dark recessed edge framing strictly on open sky-exposed sides (never against solid blocks!)
  ctx.fillStyle = 'rgba(2, 6, 23, 0.42)';
  if (!m.n) ctx.fillRect(bx, by, bw, 2.5);
  if (!m.s) ctx.fillRect(bx, by + bh - 2.5, bw, 2.5);
  if (!m.w) ctx.fillRect(bx, by, 2.5, bh);
  if (!m.e) ctx.fillRect(bx + bw - 2.5, by, 2.5, bh);

  ctx.restore();
}

export interface ThemePalette {
  skyTop: string;
  skyMid: string;
  skyBot: string;
  sunColor: string;
  mountainFar: string;
  mountainNear: string;
  cloudColor: string;
  gridColor: string;
}

export const THEME_PALETTES: Record<LevelTheme, ThemePalette> = {
  meadow: {
    skyTop: '#1d4ed8',
    skyMid: '#38bdf8',
    skyBot: '#fef3c7',
    sunColor: 'rgba(254, 240, 138, 0.7)',
    mountainFar: '#60a5fa',
    mountainNear: '#2d6a4f',
    cloudColor: 'rgba(255, 255, 255, 0.72)',
    gridColor: 'rgba(15, 23, 42, 0.14)',
  },
  sunset: {
    skyTop: '#312e81',
    skyMid: '#db2777',
    skyBot: '#fdba74',
    sunColor: 'rgba(253, 224, 71, 0.78)',
    mountainFar: '#7e22ce',
    mountainNear: '#4c1d95',
    cloudColor: 'rgba(254, 215, 170, 0.55)',
    gridColor: 'rgba(255, 255, 255, 0.13)',
  },
  twilight: {
    skyTop: '#020617',
    skyMid: '#0f172a',
    skyBot: '#1e3a5f',
    sunColor: 'rgba(186, 230, 253, 0.55)',
    mountainFar: '#1e293b',
    mountainNear: '#0f172a',
    cloudColor: 'rgba(148, 163, 184, 0.18)',
    gridColor: 'rgba(148, 163, 184, 0.14)',
  },
  alpine: {
    skyTop: '#0369a1',
    skyMid: '#7dd3fc',
    skyBot: '#e0f2fe',
    sunColor: 'rgba(255, 255, 255, 0.85)',
    mountainFar: '#94a3b8',
    mountainNear: '#475569',
    cloudColor: 'rgba(255, 255, 255, 0.85)',
    gridColor: 'rgba(15, 23, 42, 0.14)',
  },
};

export function drawParallaxBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camX: number,
  camY: number,
  theme: LevelTheme,
  time: number,
  lowSpec = false
) {
  const pal = THEME_PALETTES[theme];

  if (lowSpec) {
    // Ultra-fast flat sky bands with zero gradients, clouds, or mountain vertex loops
    ctx.fillStyle = pal.skyMid;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = pal.skyTop;
    ctx.fillRect(0, 0, width, height * 0.34);
    ctx.fillStyle = pal.mountainNear;
    ctx.fillRect(0, height * 0.84, width, height * 0.16);
    return;
  }

  // Rich atmospheric sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, pal.skyTop);
  sky.addColorStop(0.58, pal.skyMid);
  sky.addColorStop(1, pal.skyBot);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Keep vertical parallax subtle and bounded so tall 256-block towers never pull mountains off-screen
  const parallaxCamY = Math.max(-200, Math.min(720, camY));

  // Sun / Moon disc with soft atmospheric halo
  const sunX = width * 0.76 - camX * 0.03;
  const sunY = height * 0.22 - parallaxCamY * 0.02;
  const halo = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 120);
  halo.addColorStop(0, pal.sunColor);
  halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 120, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 252, 235, 0.9)';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 24, 0, Math.PI * 2);
  ctx.fill();

  // Twinkling stars for twilight theme
  if (theme === 'twilight') {
    ctx.fillStyle = '#f8fafc';
    for (let i = 0; i < 36; i++) {
      const sx = ((i * 197) % (width + 200)) - ((camX * 0.04) % (width + 200));
      const sy = (i * 89) % (height * 0.55);
      const alpha = 0.3 + 0.65 * Math.abs(Math.sin(time * 1.4 + i));
      ctx.globalAlpha = alpha;
      ctx.fillRect(((sx % width) + width) % width, sy, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  // Soft drifting clouds
  ctx.fillStyle = pal.cloudColor;
  for (let i = 0; i < 7; i++) {
    const rawX = i * 290 + time * (8 + (i % 3) * 3) - camX * 0.12;
    const cx = ((rawX % (width + 320)) + (width + 320)) % (width + 320) - 160;
    const cy = 62 + (i % 4) * 52 - parallaxCamY * 0.05;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 56, 18, 0, 0, Math.PI * 2);
    ctx.ellipse(cx - 28, cy + 5, 34, 14, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 30, cy + 4, 38, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Far parallax mountain range
  ctx.fillStyle = pal.mountainFar;
  ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.moveTo(0, height);
  const farStep = 140;
  const farOffset = -(camX * 0.18) % farStep;
  for (let sx = farOffset - farStep; sx <= width + farStep * 2; sx += farStep) {
    const idx = Math.floor((sx - farOffset + camX * 0.18) / farStep);
    const peakH = 140 + Math.abs(Math.sin(idx * 1.7)) * 120;
    ctx.lineTo(sx, height - peakH - parallaxCamY * 0.06);
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  // Near parallax rolling hills
  ctx.fillStyle = pal.mountainNear;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.moveTo(0, height);
  const nearStep = 180;
  const nearOffset = -(camX * 0.32) % nearStep;
  for (let sx = nearOffset - nearStep; sx <= width + nearStep * 2; sx += nearStep) {
    const idx = Math.floor((sx - nearOffset + camX * 0.32) / nearStep);
    const hillH = 75 + Math.abs(Math.cos(idx * 2.1)) * 65;
    ctx.lineTo(sx, height - hillH - parallaxCamY * 0.1);
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}
