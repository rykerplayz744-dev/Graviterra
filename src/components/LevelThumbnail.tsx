import React, { useEffect, useRef } from 'react';
import {
  BgTileCode,
  FgTileCode,
  MAX_LEVEL_HEIGHT,
  MAX_LEVEL_WIDTH,
  LevelTheme,
  TILE_SIZE,
  TileCode,
  parseTileKey,
} from '../types/game';
import { drawBgTile, drawFgTile, drawParallaxBackdrop, drawTile } from '../engine/autotile';
import { NO_GPU_SKY_COLORS } from '../engine/noGpuDom';
import { PerfMode } from '../lib/preferences';

interface LevelThumbnailProps {
  tiles: Record<string, TileCode>;
  bgTiles?: Record<string, BgTileCode>;
  fgTiles?: Record<string, FgTileCode>;
  theme: LevelTheme;
  perfMode?: PerfMode;
}

export const LevelThumbnail: React.FC<LevelThumbnailProps> = ({
  tiles,
  bgTiles = {},
  fgTiles = {},
  theme,
  perfMode = 'standard',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lowSpec = perfMode === 'low';
  const noGpu = perfMode === 'nogpu';

  useEffect(() => {
    if (noGpu) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    let minX = MAX_LEVEL_WIDTH;
    let maxX = 0;
    let minY = MAX_LEVEL_HEIGHT;
    let maxY = 0;
    const entries = Object.entries(tiles);
    const bgEntries = Object.entries(bgTiles);
    const fgEntries = Object.entries(fgTiles);
    for (const [k] of [...bgEntries, ...entries, ...fgEntries]) {
      const pos = parseTileKey(k);
      if (!pos) continue;
      if (pos.x < minX) minX = pos.x;
      if (pos.x > maxX) maxX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.y > maxY) maxY = pos.y;
    }

    drawParallaxBackdrop(ctx, w, h, 80, 40, theme, 1.2, lowSpec);

    if (entries.length === 0 && bgEntries.length === 0 && fgEntries.length === 0) return;

    const spanCols = Math.max(18, maxX - minX + 4);
    const spanRows = Math.max(10, maxY - minY + 4);
    const scale = Math.min(w / (spanCols * TILE_SIZE), h / (spanRows * TILE_SIZE));

    const worldCenterX = ((minX + maxX + 1) * 0.5) * TILE_SIZE;
    const worldCenterY = ((minY + maxY + 1) * 0.5) * TILE_SIZE;

    ctx.save();
    ctx.translate(w * 0.5 - worldCenterX * scale, h * 0.5 - worldCenterY * scale);
    ctx.scale(scale, scale);

    for (const [key, code] of bgEntries) {
      const pos = parseTileKey(key);
      if (!pos) continue;
      drawBgTile(ctx, bgTiles, pos.x, pos.y, code, {
        lowSpec,
        solidTiles: tiles,
        fgTiles,
      });
    }

    for (const [key, code] of entries) {
      const pos = parseTileKey(key);
      if (!pos) continue;
      drawTile(ctx, tiles, pos.x, pos.y, code, 1.2, { lowSpec, fgTiles });
    }

    for (const [key, code] of fgEntries) {
      const pos = parseTileKey(key);
      if (!pos) continue;
      drawFgTile(ctx, tiles, fgTiles, pos.x, pos.y, code, 1.2, { lowSpec, alpha: 1 });
    }

    ctx.restore();
  }, [tiles, bgTiles, fgTiles, theme, lowSpec, noGpu]);

  if (noGpu) {
    const count =
      Object.keys(tiles).length + Object.keys(bgTiles).length + Object.keys(fgTiles).length;
    const gravCount = Object.values(tiles).filter(
      (c) => c === 'gu' || c === 'gd' || c === 'gl' || c === 'gr'
    ).length;

    return (
      <div
        style={{ backgroundColor: NO_GPU_SKY_COLORS[theme] }}
        className="w-full h-40 flex flex-col justify-end p-3 select-none"
      >
        <div className="h-3 w-2/3 bg-emerald-400 border-b-4 border-amber-900 mb-2" />
        <div className="text-xs font-mono-num text-white bg-slate-950/80 px-2.5 py-1 rounded self-start">
          {count} blocks · {gravCount} gravity tiles
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      width={lowSpec ? 180 : 360}
      height={lowSpec ? 96 : 192}
      className={`w-full h-40 object-cover block bg-slate-900 ${lowSpec ? 'pixel-crisp' : ''}`}
    />
  );
};
