import { LevelTheme, TileCode, tileKey } from '../types/game';

function fillRect(
  tiles: Record<string, TileCode>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  code: TileCode
) {
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      tiles[tileKey(x, y)] = code;
    }
  }
}

/**
 * A signature showcase level demonstrating:
 * - Seamless auto-tiling grass islands, vertical cliffs, overhangs & carved stone arches
 * - Timber semisolid bridges, slippery glacial ice, springs, coins, checkpoint
 * - 4-way gravity field zones (Up ceiling walk, Right wall run, Down restoration)
 */
export function createSkyMeadowTiles(): Record<string, TileCode> {
  const tiles: Record<string, TileCode> = {};

  // Starting lush grass island (thick organic shape with overhang)
  fillRect(tiles, 2, 24, 13, 28, 'g');
  fillRect(tiles, 4, 29, 11, 29, 'g');
  // Small raised step to show seamless inner-corner auto-tiling
  fillRect(tiles, 9, 22, 13, 23, 'g');
  tiles[tileKey(4, 23)] = 'st';

  // Introductory coins and timber bridge over gap
  fillRect(tiles, 15, 22, 19, 22, 'p');
  tiles[tileKey(16, 20)] = 'c';
  tiles[tileKey(17, 19)] = 'c';
  tiles[tileKey(18, 20)] = 'c';

  // Second island with stone ruin pillar & bounce pad
  fillRect(tiles, 21, 23, 29, 27, 'g');
  fillRect(tiles, 23, 28, 27, 28, 'g');
  fillRect(tiles, 25, 19, 26, 22, 's');
  tiles[tileKey(23, 22)] = 'sp';
  tiles[tileKey(25, 17)] = 'c';
  tiles[tileKey(26, 17)] = 'c';

  // Gravity-Up Field column lifting player to the inverted ceiling island!
  fillRect(tiles, 28, 12, 30, 22, 'gu');
  tiles[tileKey(29, 17)] = 'gu';

  // Inverted sky island (walk upside-down on its underside!)
  fillRect(tiles, 27, 8, 44, 11, 'g');
  fillRect(tiles, 31, 6, 40, 7, 'g');
  // Inverted stone bump & spikes along underside for platforming fun
  fillRect(tiles, 34, 12, 36, 12, 's');
  tiles[tileKey(35, 13)] = 'k';
  tiles[tileKey(32, 13)] = 'c';
  tiles[tileKey(38, 13)] = 'c';
  tiles[tileKey(39, 13)] = 'c';

  // Mid-level stone safety platform below with spikes & checkpoint
  fillRect(tiles, 31, 24, 42, 26, 's');
  tiles[tileKey(34, 23)] = 'k';
  tiles[tileKey(35, 23)] = 'k';
  tiles[tileKey(40, 23)] = 'ch';

  // Gravity-Down field at the end of the inverted island drops you safely to ice runway
  fillRect(tiles, 43, 12, 45, 20, 'gd');

  // Glacial ice runway island
  fillRect(tiles, 42, 21, 50, 23, 'i');
  tiles[tileKey(45, 19)] = 'c';
  tiles[tileKey(47, 19)] = 'c';

  // Sideways Gravity-Right zone -> run UP the right stone tower wall!
  fillRect(tiles, 50, 13, 52, 20, 'gr');
  fillRect(tiles, 53, 8, 55, 24, 's');
  tiles[tileKey(51, 15)] = 'c';
  tiles[tileKey(51, 11)] = 'c';

  // Gravity-Down exit zone onto the final Summit Goal Island
  fillRect(tiles, 53, 5, 57, 7, 'gd');
  fillRect(tiles, 56, 10, 62, 13, 'g');
  fillRect(tiles, 57, 14, 61, 14, 'g');
  tiles[tileKey(59, 9)] = 'go';
  tiles[tileKey(57, 9)] = 'c';

  return tiles;
}

export function createStarterSandboxTiles(): Record<string, TileCode> {
  const tiles: Record<string, TileCode> = {};

  // Lush starting meadow
  fillRect(tiles, 4, 23, 16, 26, 'g');
  fillRect(tiles, 6, 27, 14, 27, 'g');
  tiles[tileKey(7, 22)] = 'st';

  // Stepping stone & bridge
  fillRect(tiles, 19, 22, 23, 22, 'p');
  tiles[tileKey(21, 20)] = 'c';

  // Goal island
  fillRect(tiles, 26, 21, 35, 25, 'g');
  fillRect(tiles, 28, 26, 33, 26, 'g');
  tiles[tileKey(31, 20)] = 'go';

  return tiles;
}

export function createVerticalTowerTiles(height: number): Record<string, TileCode> {
  const tiles: Record<string, TileCode> = {};
  const base = Math.max(24, height) - 1;

  // Lush bottom foundation island with Spawn Pad
  fillRect(tiles, 4, base - 3, 27, base - 1, 'g');
  fillRect(tiles, 6, base, 25, base, 'g');
  tiles[tileKey(8, base - 4)] = 'st';

  // First climb: spring pad & timber bridge platforms
  tiles[tileKey(15, base - 4)] = 'sp';
  fillRect(tiles, 18, base - 8, 25, base - 8, 'p');
  tiles[tileKey(20, base - 10)] = 'c';
  tiles[tileKey(22, base - 10)] = 'c';

  // Left stone ledge + sideways Gravity-Left wall run going upward!
  fillRect(tiles, 5, base - 12, 13, base - 10, 's');
  tiles[tileKey(8, base - 13)] = 'ch';
  fillRect(tiles, 3, base - 20, 4, base - 11, 's');
  fillRect(tiles, 5, base - 19, 6, base - 14, 'gl');
  tiles[tileKey(6, base - 17)] = 'c';

  // Gravity-Down restoration onto a mid-tower ice ledge & summit goal island
  fillRect(tiles, 5, base - 22, 10, base - 20, 'gd');
  fillRect(tiles, 10, base - 18, 18, base - 17, 'i');
  tiles[tileKey(14, base - 19)] = 'sp';
  fillRect(tiles, 18, base - 23, 27, base - 21, 'g');
  tiles[tileKey(23, base - 24)] = 'go';
  tiles[tileKey(20, base - 24)] = 'c';

  return tiles;
}

export function createVerticalSandboxTiles(height: number): Record<string, TileCode> {
  const tiles: Record<string, TileCode> = {};
  const base = Math.max(24, height) - 1;

  // Starting bottom grass island
  fillRect(tiles, 6, base - 4, 25, base - 2, 'g');
  fillRect(tiles, 8, base - 1, 23, base - 1, 'g');
  tiles[tileKey(10, base - 5)] = 'st';
  tiles[tileKey(18, base - 5)] = 'sp';

  // Stepping timber bridge & coin
  fillRect(tiles, 12, base - 10, 19, base - 10, 'p');
  tiles[tileKey(15, base - 12)] = 'c';

  // Upper starter goal platform (plenty of open sky above to build higher!)
  fillRect(tiles, 10, base - 16, 21, base - 14, 'g');
  tiles[tileKey(16, base - 17)] = 'go';

  return tiles;
}

export interface LevelTemplate {
  id: string;
  name: string;
  description: string;
  theme: LevelTheme;
  createTiles: () => Record<string, TileCode>;
  createVerticalTiles: (height: number) => Record<string, TileCode>;
}

export const LEVEL_TEMPLATES: LevelTemplate[] = [
  {
    id: 'sky-meadow',
    name: 'Gravity Meadow Showcase',
    description: 'Pre-built gravity course with ceiling runs, wall runs, springs, and ice.',
    theme: 'meadow',
    createTiles: createSkyMeadowTiles,
    createVerticalTiles: createVerticalTowerTiles,
  },
  {
    id: 'clean-sandbox',
    name: 'Fresh Collaborative Canvas',
    description: 'Clean twin grass islands with spawn and goal ready for building together.',
    theme: 'alpine',
    createTiles: createStarterSandboxTiles,
    createVerticalTiles: createVerticalSandboxTiles,
  },
];
