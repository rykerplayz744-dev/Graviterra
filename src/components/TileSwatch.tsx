import React, { useEffect, useRef } from 'react';
import {
  AnyTileCode,
  BG_TILE_META_BY_CODE,
  BgTileCode,
  FG_TILE_META_BY_CODE,
  FgTileCode,
  TILE_META_BY_CODE,
  TILE_SIZE,
  TileCode,
  isBgTileCode,
  isFgTileCode,
  tileKey,
} from '../types/game';
import { drawBgTile, drawFgTile, drawTile } from '../engine/autotile';

interface TileSwatchProps {
  code: AnyTileCode;
  size?: number;
  noGpu?: boolean;
}

const NO_GPU_SYMBOLS: Partial<Record<AnyTileCode, string>> = {
  gu: '↑',
  gd: '↓',
  gl: '←',
  gr: '→',
  k: '▲',
  c: '●',
  go: '◎',
  ld: 'Π',
  bg_l: '+',
  fg_g: '◇',
  fg_s: '◇',
  fg_i: '◇',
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
    if (isBgTileCode(code)) {
      const singleBgMap: Record<string, BgTileCode> = { [tileKey(0, 0)]: code };
      drawBgTile(ctx, singleBgMap, 0, 0, code);
      return;
    }
    if (isFgTileCode(code)) {
      const singleFgMap: Record<string, FgTileCode> = { [tileKey(0, 0)]: code };
      drawFgTile(ctx, {}, singleFgMap, 0, 0, code, 0.8, { alpha: 0.9, editorOverlay: true });
      return;
    }

    const singleMap: Record<string, TileCode> = { [tileKey(0, 0)]: code };
    if (code === 'k') {
      singleMap[tileKey(0, 1)] = 's';
    }
    drawTile(ctx, singleMap, 0, 0, code, 0.8);
  }, [code, noGpu]);

  if (noGpu) {
    const isBg = isBgTileCode(code);
    const isFg = isFgTileCode(code);
    const accent = isBg
      ? BG_TILE_META_BY_CODE[code]?.accentColor || '#334155'
      : isFg
      ? FG_TILE_META_BY_CODE[code]?.accentColor || '#34d399'
      : TILE_META_BY_CODE[code]?.accentColor || '#94a3b8';
    const isGrass = code === 'g' || code === 'fg_g';
    return (
      <span
        style={{
          width: size,
          height: size,
          backgroundColor: isGrass ? '#6b3f24' : accent,
          borderTop: isGrass ? '6px solid #2ec964' : undefined,
        }}
        className={`inline-flex items-center justify-center shrink-0 rounded-sm text-[11px] font-bold border ${
          isBg
            ? 'text-slate-200 border-white/20'
            : isFg
            ? 'text-sky-100 border-sky-300/70'
            : 'text-slate-950 border-black/30'
        }`}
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
