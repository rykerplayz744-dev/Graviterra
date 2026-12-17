import React, { useEffect, useRef } from 'react';
import { TILE_SIZE, TileCode, tileKey } from '../types/game';
import { drawTile } from '../engine/autotile';

interface TileSwatchProps {
  code: TileCode;
  size?: number;
}

export const TileSwatch: React.FC<TileSwatchProps> = ({ code, size = 26 }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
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
  }, [code]);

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
