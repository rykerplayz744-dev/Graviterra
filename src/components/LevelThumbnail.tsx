import React, { useEffect, useRef } from 'react';
import {
  LEVEL_HEIGHT,
  LEVEL_WIDTH,
  LevelTheme,
  TILE_SIZE,
  TileCode,
  parseTileKey,
} from '../types/game';
import { drawParallaxBackdrop, drawTile } from '../engine/autotile';

interface LevelThumbnailProps {
  tiles: Record<string, TileCode>;
  theme: LevelTheme;
  lowSpec?: boolean;
}

export const LevelThumbnail: React.FC<LevelThumbnailProps> = ({ tiles, theme, lowSpec = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Find bounding box of tiles to frame thumbnail nicely
    let minX = LEVEL_WIDTH;
    let maxX = 0;
    let minY = LEVEL_HEIGHT;
    let maxY = 0;
    const entries = Object.entries(tiles);
    for (const [k] of entries) {
      const pos = parseTileKey(k);
      if (!pos) continue;
      if (pos.x < minX) minX = pos.x;
      if (pos.x > maxX) maxX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.y > maxY) maxY = pos.y;
    }

    drawParallaxBackdrop(ctx, w, h, 80, 40, theme, 1.2, lowSpec);

    if (entries.length === 0) return;

    const spanCols = Math.max(18, maxX - minX + 4);
    const spanRows = Math.max(10, maxY - minY + 4);
    const scale = Math.min(w / (spanCols * TILE_SIZE), h / (spanRows * TILE_SIZE));

    const worldCenterX = ((minX + maxX + 1) * 0.5) * TILE_SIZE;
    const worldCenterY = ((minY + maxY + 1) * 0.5) * TILE_SIZE;

    ctx.save();
    ctx.translate(w * 0.5 - worldCenterX * scale, h * 0.5 - worldCenterY * scale);
    ctx.scale(scale, scale);

    for (const [key, code] of entries) {
      const pos = parseTileKey(key);
      if (!pos) continue;
      drawTile(ctx, tiles, pos.x, pos.y, code, 1.2, { lowSpec });
    }

    ctx.restore();
  }, [tiles, theme, lowSpec]);

  return (
    <canvas
      ref={canvasRef}
      width={lowSpec ? 180 : 360}
      height={lowSpec ? 96 : 192}
      className={`w-full h-40 object-cover block bg-slate-900 ${lowSpec ? 'pixel-crisp' : ''}`}
    />
  );
};
