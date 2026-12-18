import React, { useEffect, useRef } from 'react';
import { TILE_META_BY_CODE, TILE_SIZE, TileCode, tileKey } from '../types/game';
import { drawTile } from '../engine/autotile';

interface TileSwatchProps {
  code: TileCode;
  size?: number;
  noGpu?: boolean;
}

const NO_GPU_SYMBOLS: Partial<Record<TileCode, string>> = {
  gu: '↑',
  gd: '↓',
  gl: '←',
  gr: '→',
  k: '▲',
  c: '●',
  go: '◎',
};

export const TileSwatch: React.FC<TileSwatchProps> = ({ code, size = 26, noGpu = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (noGpu) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
    const singleMap: Record<string, TileCode> = { [tileKey(0, 0)]: code };
    if (code === 'k') {
      singleMap[tileKey(0, 1)] = 's';
    }
    drawTile(ctx, singleMap, 0, 0, code, 0.8);
  }, [code, noGpu]);

  if (noGpu) {
    const accent = TILE_META_BY_CODE[code]?.accentColor || '#94a3b8';
    const isGrass = code === 'g';
    return (
      <span
        style={{
          width: size,
          height: size,
          backgroundColor: isGrass ? '#6b3f24' : accent,
          borderTop: isGrass ? '6px solid #2ec964' : undefined,
        }}
        className="inline-flex items-center justify-center shrink-0 rounded-sm text-[11px] font-bold text-slate-950 border border-black/30"
      >
        {NO_GPU_SYMBOLS[code] || ''}
      </span>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      width={TILE_SIZE}
      height={TILE_SIZE}
      style={{ width: size, height: size }}
      className="block shrink-0"
    />
  );
};
