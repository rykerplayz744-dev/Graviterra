import {
  LEVEL_HEIGHT,
  LEVEL_WIDTH,
  TILE_SIZE,
  TileCode,
  isSemisolidTile,
  isSolidTile,
  tileKey,
} from '../types/game';
import { soundFX } from './sound';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface LocalPlayer {
  x: number; // Center X in world pixels
  y: number; // Center Y in world pixels
  vx: number;
  vy: number;
  halfW: number;
  halfH: number;
  gravX: number; // -1, 0, or 1
  gravY: number; // -1, 0, or 1
  visualAngle: number; // Smoothly interpolated radians for gravity rotation
  facing: number; // -1 or 1 along local lateral axis
  grounded: boolean;
  onIce: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  airJumpsUsed: number;
  gravCooldown: number;
  dropThroughTimer: number;
  squashX: number;
  squashY: number;
  runCycle: number;
  animState: 'idle' | 'run' | 'jump' | 'fall';
  respawnX: number;
  respawnY: number;
  respawnGravX: number;
  respawnGravY: number;
  activeCheckpointKey: string | null;
  collectedCoins: Set<string>;
  coinsCount: number;
  deaths: number;
  finished: boolean;
  failed: boolean;
  finishTime: number;
  runTime: number;
  hitstopTimer: number;
  hurtFlashTimer: number;
  physicsAccumulator: number;
  pendingJumpPress: boolean;
  scarfTrail: Array<{ x: number; y: number }>;
}

export interface InputSnapshot {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jumpHeld: boolean;
  jumpJustPressed: boolean;
}

export interface SimulationEvents {
  shakeIntensity: number;
  goalJustReached: boolean;
  goalLockedTouched: boolean;
  timeLimitExpired: boolean;
}

const PHYSICS_FIXED_DT = 1 / 60;
const GRAVITY_ACCEL = 1180;
const MAX_FALL_SPEED = 640;
const MOVE_SPEED = 248;
const JUMP_SPEED = 455;
const DOUBLE_JUMP_SPEED = 430;
const SPRING_SPEED = 665;

export function findSpawnPoint(tiles: Record<string, TileCode>): { x: number; y: number } {
  for (const [key, code] of Object.entries(tiles)) {
    if (code === 'st') {
      const [tx, ty] = key.split('_').map(Number);
      return {
        x: tx * TILE_SIZE + TILE_SIZE * 0.5,
        y: ty * TILE_SIZE + TILE_SIZE * 0.5,
      };
    }
  }
  return { x: 5 * TILE_SIZE + 16, y: 20 * TILE_SIZE + 16 };
}

export function createLocalPlayer(tiles: Record<string, TileCode>): LocalPlayer {
  const spawn = findSpawnPoint(tiles);
  const trail = Array.from({ length: 6 }, () => ({ x: spawn.x, y: spawn.y }));
  return {
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    halfW: 11,
    halfH: 13,
    gravX: 0,
    gravY: 1,
    visualAngle: 0,
    facing: 1,
    grounded: false,
    onIce: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    airJumpsUsed: 0,
    gravCooldown: 0,
    dropThroughTimer: 0,
    squashX: 1,
    squashY: 1,
    runCycle: 0,
    animState: 'idle',
    respawnX: spawn.x,
    respawnY: spawn.y,
    respawnGravX: 0,
    respawnGravY: 1,
    activeCheckpointKey: null,
    collectedCoins: new Set<string>(),
    coinsCount: 0,
    deaths: 0,
    finished: false,
    failed: false,
    finishTime: 0,
    runTime: 0,
    hitstopTimer: 0,
    hurtFlashTimer: 0,
    physicsAccumulator: 0,
    pendingJumpPress: false,
    scarfTrail: trail,
  };
}

export function resetPlayerToStart(player: LocalPlayer, tiles: Record<string, TileCode>) {
  const spawn = findSpawnPoint(tiles);
  player.x = spawn.x;
  player.y = spawn.y;
  player.vx = 0;
  player.vy = 0;
  player.gravX = 0;
  player.gravY = 1;
  player.visualAngle = 0;
  player.facing = 1;
  player.grounded = false;
  player.onIce = false;
  player.coyoteTimer = 0;
  player.jumpBufferTimer = 0;
  player.airJumpsUsed = 0;
  player.gravCooldown = 0;
  player.dropThroughTimer = 0;
  player.squashX = 1;
  player.squashY = 1;
  player.respawnX = spawn.x;
  player.respawnY = spawn.y;
  player.respawnGravX = 0;
  player.respawnGravY = 1;
  player.activeCheckpointKey = null;
  player.collectedCoins.clear();
  player.coinsCount = 0;
  player.deaths = 0;
  player.finished = false;
  player.failed = false;
  player.finishTime = 0;
  player.runTime = 0;
  player.hitstopTimer = 0;
  player.hurtFlashTimer = 0;
  player.physicsAccumulator = 0;
  player.pendingJumpPress = false;
  player.scarfTrail = Array.from({ length: 6 }, () => ({ x: spawn.x, y: spawn.y }));
}

export function getTargetAngleForGravity(gx: number, gy: number): number {
  if (gy === 1) return 0;
  if (gy === -1) return Math.PI;
  if (gx === 1) return -Math.PI * 0.5;
  return Math.PI * 0.5;
}

function lerpAngle(current: number, target: number, factor: number): number {
  let diff = ((target - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * factor;
}

export function spawnParticles(
  particles: Particle[],
  x: number,
  y: number,
  count: number,
  color: string,
  speed = 130,
  size = 3.5
) {
  for (let i = 0; i < count; i++) {
    if (particles.length > 260) particles.shift();
    const angle = Math.random() * Math.PI * 2;
    const mag = (0.35 + Math.random() * 0.75) * speed;
    const life = 0.25 + Math.random() * 0.35;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * mag,
      vy: Math.sin(angle) * mag,
      life,
      maxLife: life,
      size: size * (0.7 + Math.random() * 0.6),
      color,
    });
  }
}

function respawnAtCheckpoint(player: LocalPlayer, particles: Particle[]) {
  spawnParticles(particles, player.x, player.y, 18, '#f87171', 190, 4.5);
  soundFX.playHurt();
  player.deaths += 1;
  player.x = player.respawnX;
  player.y = player.respawnY;
  player.vx = 0;
  player.vy = 0;
  player.gravX = player.respawnGravX;
  player.gravY = player.respawnGravY;
  player.visualAngle = getTargetAngleForGravity(player.gravX, player.gravY);
  player.grounded = false;
  player.coyoteTimer = 0;
  player.jumpBufferTimer = 0;
  player.airJumpsUsed = 0;
  player.dropThroughTimer = 0;
  player.hitstopTimer = 0.055;
  player.hurtFlashTimer = 0.22;
  player.scarfTrail = Array.from({ length: 6 }, () => ({ x: player.x, y: player.y }));
  spawnParticles(particles, player.x, player.y, 12, '#4ade80', 120, 3.5);
}

/**
 * Fixed-timestep 60Hz wrapper around the 4-directional gravity platformer physics step.
 * Running simulation in fixed 1/60s slices guarantees identical spring bounce heights,
 * jump arcs, variable jump cuts, and gravity timing across Standard (60/144Hz),
 * Low-End (30fps), and No GPU Mode (24fps).
 */
export function stepPlayerPhysics(
  player: LocalPlayer,
  tiles: Record<string, TileCode>,
  input: InputSnapshot,
  dt: number,
  particles: Particle[],
  springTimers: Map<string, number>,
  options?: {
    requireAllCoins?: boolean;
    allowDoubleJump?: boolean;
    totalCoins?: number;
    timeLimitSec?: number | null;
    levelWidth?: number;
    levelHeight?: number;
  }
): SimulationEvents {
  const combined: SimulationEvents = {
    shakeIntensity: 0,
    goalJustReached: false,
    goalLockedTouched: false,
    timeLimitExpired: false,
  };

  if (input.jumpJustPressed) {
    player.pendingJumpPress = true;
  }

  player.physicsAccumulator = Math.min(player.physicsAccumulator + Math.max(0, dt), 0.1);

  let stepsRun = 0;
  while (player.physicsAccumulator >= PHYSICS_FIXED_DT && stepsRun < 6) {
    const stepInput: InputSnapshot = {
      ...input,
      jumpJustPressed: player.pendingJumpPress,
    };
    player.pendingJumpPress = false;

    const ev = stepPlayerPhysicsFixed(
      player,
      tiles,
      stepInput,
      PHYSICS_FIXED_DT,
      particles,
      springTimers,
      options
    );
    if (ev.shakeIntensity > combined.shakeIntensity) combined.shakeIntensity = ev.shakeIntensity;
    if (ev.goalJustReached) combined.goalJustReached = true;
    if (ev.goalLockedTouched) combined.goalLockedTouched = true;
    if (ev.timeLimitExpired) combined.timeLimitExpired = true;

    player.physicsAccumulator -= PHYSICS_FIXED_DT;
    stepsRun += 1;

    if (player.finished || player.failed) {
      player.physicsAccumulator = 0;
      break;
    }
  }

  return combined;
}

function stepPlayerPhysicsFixed(
  player: LocalPlayer,
  tiles: Record<string, TileCode>,
  input: InputSnapshot,
  dt: number,
  particles: Particle[],
  springTimers: Map<string, number>,
  options?: {
    requireAllCoins?: boolean;
    allowDoubleJump?: boolean;
    totalCoins?: number;
    timeLimitSec?: number | null;
    levelWidth?: number;
    levelHeight?: number;
  }
): SimulationEvents {
  const events: SimulationEvents = {
    shakeIntensity: 0,
    goalJustReached: false,
    goalLockedTouched: false,
    timeLimitExpired: false,
  };

  // Update spring bounce visual timers
  for (const [k, val] of springTimers) {
    const next = val - dt * 3.5;
    if (next <= 0) springTimers.delete(k);
    else springTimers.set(k, next);
  }

  // Update particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.94;
    p.vy *= 0.94;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }

  // Smooth squash & visual angle recovery
  player.squashX += (1 - player.squashX) * Math.min(1, dt * 14);
  player.squashY += (1 - player.squashY) * Math.min(1, dt * 14);
  const targetAngle = getTargetAngleForGravity(player.gravX, player.gravY);
  player.visualAngle = lerpAngle(player.visualAngle, targetAngle, Math.min(1, dt * 14));

  if (player.hurtFlashTimer > 0) player.hurtFlashTimer = Math.max(0, player.hurtFlashTimer - dt);
  if (player.gravCooldown > 0) player.gravCooldown = Math.max(0, player.gravCooldown - dt);
  if (player.dropThroughTimer > 0) player.dropThroughTimer = Math.max(0, player.dropThroughTimer - dt);

  if (player.hitstopTimer > 0) {
    player.hitstopTimer = Math.max(0, player.hitstopTimer - dt);
    return events;
  }

  if (player.finished || player.failed) {
    player.vx *= 0.85;
    player.vy *= 0.85;
    return events;
  }

  player.runTime += dt;

  // Enforce optional level time limit
  if (
    options?.timeLimitSec != null &&
    options.timeLimitSec > 0 &&
    player.runTime >= options.timeLimitSec
  ) {
    player.runTime = options.timeLimitSec;
    player.failed = true;
    player.vx = 0;
    player.vy = 0;
    player.hurtFlashTimer = 0.3;
    events.timeLimitExpired = true;
    events.shakeIntensity = 7;
    soundFX.playHurt();
    return events;
  }

  // Determine intuitive lateral movement axis & jump input relative to current gravity!
  const isVerticalGrav = player.gravY !== 0;
  let lateralInput = 0;
  let jumpPressed = input.jumpJustPressed;
  let jumpHeld = input.jumpHeld;

  if (isVerticalGrav) {
    // Downward or Upward gravity: A/D always moves Left/Right intuitively!
    if (input.left) lateralInput -= 1;
    if (input.right) lateralInput += 1;
    if (player.gravY === 1 && input.up) {
      jumpHeld = true;
    } else if (player.gravY === -1 && (input.down || input.up)) {
      jumpHeld = true;
    }
    // Pressing Down or S in normal downward gravity drops through semisolid bridges
    if (player.gravX === 0 && player.gravY === 1 && input.down) {
      player.dropThroughTimer = 0.18;
    }
  } else {
    // Sideways wall gravity (Left or Right): W/S runs Up/Down along the wall!
    if (input.up) lateralInput -= 1;
    if (input.down) lateralInput += 1;
    // Pressing away from the wall also helps jump cleanly
    if (player.gravX === 1 && input.left) jumpHeld = true;
    if (player.gravX === -1 && input.right) jumpHeld = true;
  }

  if (lateralInput !== 0) {
    // Sprite local +X rotates to world -X when upside-down (gravY = -1)
    // and to world -Y when on a right wall (gravX = 1), so invert local facing for those two orientations.
    const invertFacing = player.gravY === -1 || player.gravX === 1;
    player.facing = (lateralInput > 0 ? 1 : -1) * (invertFacing ? -1 : 1);
  }

  if (jumpPressed) {
    player.jumpBufferTimer = 0.12;
  } else if (player.jumpBufferTimer > 0) {
    player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - dt);
  }

  if (player.grounded) {
    player.coyoteTimer = 0.11;
    player.airJumpsUsed = 0;
  } else if (player.coyoteTimer > 0) {
    player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
  }

  // Lateral velocity acceleration (slippery on Glacial Ice!)
  const accel = player.grounded ? (player.onIce ? 520 : 2100) : 1350;
  const friction = player.grounded ? (player.onIce ? 180 : 1900) : 280;
  const targetLat = lateralInput * MOVE_SPEED;

  if (isVerticalGrav) {
    if (lateralInput !== 0) {
      const diff = targetLat - player.vx;
      const step = Math.sign(diff) * Math.min(Math.abs(diff), accel * dt);
      player.vx += step;
    } else {
      const decel = Math.min(Math.abs(player.vx), friction * dt);
      player.vx -= Math.sign(player.vx) * decel;
    }
  } else {
    if (lateralInput !== 0) {
      const diff = targetLat - player.vy;
      const step = Math.sign(diff) * Math.min(Math.abs(diff), accel * dt);
      player.vy += step;
    } else {
      const decel = Math.min(Math.abs(player.vy), friction * dt);
      player.vy -= Math.sign(player.vy) * decel;
    }
  }

  // Execute buffered jump with coyote time
  if (player.jumpBufferTimer > 0 && player.coyoteTimer > 0) {
    if (isVerticalGrav) {
      player.vy = -player.gravY * JUMP_SPEED;
    } else {
      player.vx = -player.gravX * JUMP_SPEED;
    }
    player.grounded = false;
    player.coyoteTimer = 0;
    player.jumpBufferTimer = 0;
    player.squashX = 0.78;
    player.squashY = 1.28;
    soundFX.playJump();
    spawnParticles(
      particles,
      player.x + player.gravX * player.halfW,
      player.y + player.gravY * player.halfH,
      7,
      '#e2e8f0',
      90,
      3
    );
  } else if (
    options?.allowDoubleJump &&
    jumpPressed &&
    !player.grounded &&
    player.coyoteTimer <= 0 &&
    player.airJumpsUsed < 1
  ) {
    // Mid-air Double Jump (aligned opposite to active gravity direction)
    if (isVerticalGrav) {
      player.vy = -player.gravY * DOUBLE_JUMP_SPEED;
    } else {
      player.vx = -player.gravX * DOUBLE_JUMP_SPEED;
    }
    player.airJumpsUsed += 1;
    player.jumpBufferTimer = 0;
    player.squashX = 0.72;
    player.squashY = 1.32;
    soundFX.playDoubleJump();
    spawnParticles(
      particles,
      player.x + player.gravX * player.halfW,
      player.y + player.gravY * player.halfH,
      10,
      '#38bdf8',
      125,
      3.4
    );
  }

  // Variable jump height cut when jump button is released early
  if (!jumpHeld) {
    if (isVerticalGrav && Math.sign(player.vy) === -player.gravY && Math.abs(player.vy) > 170) {
      player.vy *= Math.pow(0.42, dt * 12);
    } else if (!isVerticalGrav && Math.sign(player.vx) === -player.gravX && Math.abs(player.vx) > 170) {
      player.vx *= Math.pow(0.42, dt * 12);
    }
  }

  // Apply gravity along active gravity vector
  if (isVerticalGrav) {
    player.vy += player.gravY * GRAVITY_ACCEL * dt;
    if (player.gravY > 0 && player.vy > MAX_FALL_SPEED) player.vy = MAX_FALL_SPEED;
    if (player.gravY < 0 && player.vy < -MAX_FALL_SPEED) player.vy = -MAX_FALL_SPEED;
  } else {
    player.vx += player.gravX * GRAVITY_ACCEL * dt;
    if (player.gravX > 0 && player.vx > MAX_FALL_SPEED) player.vx = MAX_FALL_SPEED;
    if (player.gravX < 0 && player.vx < -MAX_FALL_SPEED) player.vx = -MAX_FALL_SPEED;
  }

  // Sub-step movement & AABB tile collision resolution (prevents tunneling)
  const wasGrounded = player.grounded;
  const prevImpactSpeed = isVerticalGrav ? Math.abs(player.vy) : Math.abs(player.vx);
  player.grounded = false;
  player.onIce = false;

  const subSteps = 2;
  const subDt = dt / subSteps;

  for (let step = 0; step < subSteps; step++) {
    // Move & resolve X
    const prevX = player.x;
    player.x += player.vx * subDt;
    resolveAxisX(player, tiles, prevX);

    // Move & resolve Y
    const prevY = player.y;
    player.y += player.vy * subDt;
    resolveAxisY(player, tiles, prevY);
  }

  // Landing feedback (squash + dust + sound)
  if (!wasGrounded && player.grounded && prevImpactSpeed > 140) {
    const impact = Math.min(1, prevImpactSpeed / 500);
    player.squashX = 1 + 0.24 * impact;
    player.squashY = 1 - 0.22 * impact;
    soundFX.playLand(impact);
    spawnParticles(
      particles,
      player.x + player.gravX * player.halfW,
      player.y + player.gravY * player.halfH,
      Math.round(4 + impact * 5),
      '#cbd5e1',
      75,
      2.8
    );
  }

  // Out-of-bounds void check (all 4 directions since gravity can pull anywhere!)
  const maxW = (options?.levelWidth ?? LEVEL_WIDTH) * TILE_SIZE;
  const maxH = (options?.levelHeight ?? LEVEL_HEIGHT) * TILE_SIZE;
  if (
    player.x < -TILE_SIZE * 2 ||
    player.x > maxW + TILE_SIZE * 2 ||
    player.y < -TILE_SIZE * 2 ||
    player.y > maxH + TILE_SIZE * 2
  ) {
    respawnAtCheckpoint(player, particles);
    events.shakeIntensity = 7;
    return events;
  }

  // Check interactive tiles overlapping player bounds
  const minTx = Math.floor((player.x - player.halfW + 2) / TILE_SIZE);
  const maxTx = Math.floor((player.x + player.halfW - 2) / TILE_SIZE);
  const minTy = Math.floor((player.y - player.halfH + 2) / TILE_SIZE);
  const maxTy = Math.floor((player.y + player.halfH - 2) / TILE_SIZE);

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const key = tileKey(tx, ty);
      const code = tiles[key];
      if (!code) continue;

      if (code === 'c' && !player.collectedCoins.has(key)) {
        player.collectedCoins.add(key);
        player.coinsCount += 1;
        soundFX.playCoin();
        spawnParticles(
          particles,
          tx * TILE_SIZE + 16,
          ty * TILE_SIZE + 16,
          10,
          '#fde047',
          130,
          3.2
        );
      } else if (code === 'ch' && player.activeCheckpointKey !== key) {
        player.activeCheckpointKey = key;
        player.respawnX = tx * TILE_SIZE + 16;
        player.respawnY = ty * TILE_SIZE + 16;
        player.respawnGravX = player.gravX;
        player.respawnGravY = player.gravY;
        soundFX.playCheckpoint();
        spawnParticles(
          particles,
          tx * TILE_SIZE + 16,
          ty * TILE_SIZE + 12,
          14,
          '#34d399',
          150,
          3.8
        );
      } else if (code === 'sp') {
        const springCd = springTimers.get(key) ?? 0;
        if (springCd <= 0.25) {
          springTimers.set(key, 1.0);
          if (isVerticalGrav) {
            player.vy = -player.gravY * SPRING_SPEED;
          } else {
            player.vx = -player.gravX * SPRING_SPEED;
          }
          player.grounded = false;
          player.airJumpsUsed = 0;
          player.squashX = 0.7;
          player.squashY = 1.38;
          events.shakeIntensity = Math.max(events.shakeIntensity, 4);
          soundFX.playSpring();
          spawnParticles(
            particles,
            tx * TILE_SIZE + 16,
            ty * TILE_SIZE + 16,
            12,
            '#f472b6',
            165,
            3.6
          );
        }
      } else if (code === 'k') {
        // Forgiving spike hitbox so gameplay feels fair and crisp
        const cx = tx * TILE_SIZE + 16;
        const cy = ty * TILE_SIZE + 16;
        if (Math.abs(player.x - cx) < 16 && Math.abs(player.y - cy) < 16) {
          respawnAtCheckpoint(player, particles);
          events.shakeIntensity = 9;
          return events;
        }
      } else if (code === 'go') {
        const totalCoins = options?.totalCoins ?? 0;
        const goalLocked = Boolean(
          options?.requireAllCoins && totalCoins > 0 && player.coinsCount < totalCoins
        );
        if (goalLocked) {
          events.goalLockedTouched = true;
        } else {
          player.finished = true;
          player.finishTime = player.runTime;
          events.goalJustReached = true;
          events.shakeIntensity = 6;
          soundFX.playGoal();
          spawnParticles(particles, tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, 28, '#fde047', 240, 4.5);
          spawnParticles(particles, tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, 18, '#38bdf8', 200, 4);
          return events;
        }
      } else if (code === 'gu' || code === 'gd' || code === 'gl' || code === 'gr') {
        const targetGX = code === 'gl' ? -1 : code === 'gr' ? 1 : 0;
        const targetGY = code === 'gu' ? -1 : code === 'gd' ? 1 : 0;
        if (
          (player.gravX !== targetGX || player.gravY !== targetGY) &&
          player.gravCooldown <= 0
        ) {
          const prevGravX = player.gravX;
          const prevGravY = player.gravY;
          player.gravX = targetGX;
          player.gravY = targetGY;
          player.gravCooldown = 0.16;
          player.grounded = false;
          player.airJumpsUsed = 0;
          // Give gentle momentum boost into the new gravity direction
          player.vx = player.vx * 0.65 + targetGX * 120;
          player.vy = player.vy * 0.65 + targetGY * 120;
          // Keep character facing aligned with movement direction across gravity transitions
          if (targetGY !== 0) {
            if (Math.abs(player.vx) > 5) {
              player.facing = (player.vx > 0 ? 1 : -1) * (targetGY === -1 ? -1 : 1);
            } else if (prevGravY !== 0 && prevGravY !== targetGY) {
              player.facing = -player.facing;
            }
          } else if (targetGX !== 0) {
            if (Math.abs(player.vy) > 5) {
              player.facing = (player.vy > 0 ? 1 : -1) * (targetGX === 1 ? -1 : 1);
            } else if (prevGravX !== 0 && prevGravX !== targetGX) {
              player.facing = -player.facing;
            }
          }
          player.squashX = 0.82;
          player.squashY = 1.24;
          events.shakeIntensity = Math.max(events.shakeIntensity, 4.5);
          soundFX.playGravityShift(targetGX, targetGY);
          const color =
            code === 'gu'
              ? '#22d3ee'
              : code === 'gd'
              ? '#fbbf24'
              : code === 'gl'
              ? '#34d399'
              : '#fb7185';
          spawnParticles(particles, player.x, player.y, 16, color, 175, 4);
        }
      }
    }
  }

  // Update animation state & smooth scarf trail
  const latSpeed = isVerticalGrav ? Math.abs(player.vx) : Math.abs(player.vy);
  const fallSpeed = isVerticalGrav ? player.vy * player.gravY : player.vx * player.gravX;

  if (player.grounded) {
    if (latSpeed > 22) {
      player.animState = 'run';
      player.runCycle += dt * (latSpeed * 0.055);
    } else {
      player.animState = 'idle';
      player.runCycle += dt * 2.5;
    }
  } else {
    player.animState = fallSpeed < 0 ? 'jump' : 'fall';
  }

  // Smooth Verlet-like trailing scarf nodes aligned to world forward & gravity vectors
  if (player.scarfTrail.length > 0) {
    const forwardWorldX = Math.cos(player.visualAngle) * player.facing;
    const forwardWorldY = Math.sin(player.visualAngle) * player.facing;
    player.scarfTrail[0].x = player.x;
    player.scarfTrail[0].y = player.y;
    for (let i = 1; i < player.scarfTrail.length; i++) {
      const prev = player.scarfTrail[i - 1];
      const curr = player.scarfTrail[i];
      curr.x += (prev.x - curr.x) * Math.min(1, dt * 18) - forwardWorldX * 0.4 + player.gravX * 0.25;
      curr.y += (prev.y - curr.y) * Math.min(1, dt * 18) - forwardWorldY * 0.4 + player.gravY * 0.25;
    }
  }

  return events;
}

function resolveAxisX(player: LocalPlayer, tiles: Record<string, TileCode>, prevX: number) {
  const minTy = Math.floor((player.y - player.halfH + 1) / TILE_SIZE);
  const maxTy = Math.floor((player.y + player.halfH - 1) / TILE_SIZE);
  const minTx = Math.floor((player.x - player.halfW) / TILE_SIZE);
  const maxTx = Math.floor((player.x + player.halfW) / TILE_SIZE);

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const code = tiles[tileKey(tx, ty)];
      if (!isSolidTile(code)) continue;
      const tileLeft = tx * TILE_SIZE;
      const tileRight = tileLeft + TILE_SIZE;

      if (player.vx > 0 && prevX + player.halfW <= tileLeft + 6) {
        player.x = tileLeft - player.halfW;
        player.vx = 0;
        if (player.gravX === 1) {
          player.grounded = true;
          if (code === 'i') player.onIce = true;
        }
      } else if (player.vx < 0 && prevX - player.halfW >= tileRight - 6) {
        player.x = tileRight + player.halfW;
        player.vx = 0;
        if (player.gravX === -1) {
          player.grounded = true;
          if (code === 'i') player.onIce = true;
        }
      }
    }
  }
}

function resolveAxisY(player: LocalPlayer, tiles: Record<string, TileCode>, prevY: number) {
  const minTx = Math.floor((player.x - player.halfW + 1) / TILE_SIZE);
  const maxTx = Math.floor((player.x + player.halfW - 1) / TILE_SIZE);
  const minTy = Math.floor((player.y - player.halfH) / TILE_SIZE);
  const maxTy = Math.floor((player.y + player.halfH) / TILE_SIZE);

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const code = tiles[tileKey(tx, ty)];
      const solid = isSolidTile(code);
      const semi = isSemisolidTile(code);
      if (!solid && !semi) continue;

      const tileTop = ty * TILE_SIZE;
      const tileBottom = tileTop + TILE_SIZE;

      if (semi) {
        // Semisolid bridge blocks landing from above in downward gravity unless player is dropping through with Down/S
        if (
          player.gravY === 1 &&
          player.dropThroughTimer <= 0 &&
          player.vy >= 0 &&
          prevY + player.halfH <= tileTop + 6
        ) {
          player.y = tileTop - player.halfH;
          player.vy = 0;
          player.grounded = true;
        }
        continue;
      }

      if (player.vy > 0 && prevY + player.halfH <= tileTop + 6) {
        player.y = tileTop - player.halfH;
        player.vy = 0;
        if (player.gravY === 1) {
          player.grounded = true;
          if (code === 'i') player.onIce = true;
        }
      } else if (player.vy < 0 && prevY - player.halfH >= tileBottom - 6) {
        player.y = tileBottom + player.halfH;
        player.vy = 0;
        if (player.gravY === -1) {
          player.grounded = true;
          if (code === 'i') player.onIce = true;
        }
      }
    }
  }
}

/**
 * Renders an expressive, smoothly animated platformer explorer with flowing scarf,
 * squash-and-stretch, blinking visor eyes, gravity rotation, and clean nameplate.
 */
export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  params: {
    x: number;
    y: number;
    angle: number;
    facing: number;
    color: string;
    animState: 'idle' | 'run' | 'jump' | 'fall';
    runCycle: number;
    squashX?: number;
    squashY?: number;
    hurtFlash?: boolean;
    scarfTrail?: Array<{ x: number; y: number }>;
    username?: string;
    emote?: string | null;
    time: number;
    lowSpec?: boolean;
  }
) {
  const {
    x,
    y,
    angle,
    facing,
    color,
    animState,
    runCycle,
    squashX = 1,
    squashY = 1,
    hurtFlash = false,
    scarfTrail,
    username,
    emote,
    time,
    lowSpec = false,
  } = params;

  // Flowing scarf trail in world space (skipped in Low-End Mode)
  if (!lowSpec && scarfTrail && scarfTrail.length >= 2) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < scarfTrail.length; i++) {
      ctx.lineWidth = Math.max(2, 6.5 - i * 0.9);
      ctx.globalAlpha = 0.85 - i * 0.1;
      ctx.beginPath();
      ctx.moveTo(scarfTrail[i - 1].x, scarfTrail[i - 1].y);
      ctx.lineTo(scarfTrail[i].x, scarfTrail[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (!lowSpec) {
    ctx.scale(squashX, squashY);
  }

  if (lowSpec) {
    // Fast flat-rect character for weak CPUs / integrated graphics
    const stride = animState === 'run' ? Math.sin(runCycle) * 4.5 : 0;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-7 + stride, 9, 6, 4);
    ctx.fillRect(1 - stride, 9, 6, 4);
    ctx.fillStyle = hurtFlash ? '#ffffff' : color;
    ctx.fillRect(-8, -3, 16, 12);
    ctx.fillStyle = hurtFlash ? '#ffffff' : '#f8fafc';
    ctx.fillRect(-8, -14, 16, 12);
    const eyeOffsetX = facing * 2.5;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-5 + eyeOffsetX * 0.7, -10, 10, 5);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(-3 + eyeOffsetX * 0.9, -9, 2, 3);
    ctx.fillRect(1 + eyeOffsetX * 0.9, -9, 2, 3);
    ctx.restore();

    if (username) {
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(username, x, y - 22);
    }
    return;
  }

  const bob = animState === 'idle' ? Math.sin(time * 4.5) * 1.1 : 0;
  const stride = animState === 'run' ? Math.sin(runCycle) * 5.5 : 0;

  // Feet / boots
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.ellipse(-4 + stride, 11, 3.8, 2.8, 0, 0, Math.PI * 2);
  ctx.ellipse(4 - stride, 11, 3.8, 2.8, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tunic / torso
  ctx.fillStyle = hurtFlash ? '#ffffff' : color;
  ctx.beginPath();
  ctx.roundRect(-8.5, -3 + bob, 17, 13, 6);
  ctx.fill();

  // Subtle torso highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.beginPath();
  ctx.roundRect(-6.5, -1.5 + bob, 7, 5, 3);
  ctx.fill();

  // Adventurer helmet / hood
  ctx.fillStyle = hurtFlash ? '#ffffff' : '#f8fafc';
  ctx.beginPath();
  ctx.arc(0, -6.5 + bob, 8.8, 0, Math.PI * 2);
  ctx.fill();

  // Colored hood rim
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(0, -6.5 + bob, 8.6, Math.PI * 0.85, Math.PI * 2.15);
  ctx.stroke();

  // Dark visor + expressive blinking eyes
  const eyeOffsetX = facing * 2.8;
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.roundRect(-5.2 + eyeOffsetX * 0.65, -9.8 + bob, 10.4, 5.8, 3);
  ctx.fill();

  const blink = Math.sin(time * 1.15) > 0.985;
  ctx.fillStyle = '#38bdf8';
  if (blink) {
    ctx.fillRect(-3 + eyeOffsetX * 0.85, -7 + bob, 2.4, 1);
    ctx.fillRect(1.2 + eyeOffsetX * 0.85, -7 + bob, 2.4, 1);
  } else {
    ctx.beginPath();
    ctx.arc(-1.8 + eyeOffsetX * 0.85, -6.9 + bob, 1.45, 0, Math.PI * 2);
    ctx.arc(2.4 + eyeOffsetX * 0.85, -6.9 + bob, 1.45, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Clean upright nameplate (always upright even when character is upside-down!)
  if (username) {
    ctx.save();
    ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    const textW = ctx.measureText(username).width;
    const tagY = y - 24;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(x - textW * 0.5 - 6, tagY - 10, textW + 12, 15, 4);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(username, x, tagY + 1);
    ctx.restore();
  }

  // Optional floating emote bubble
  if (emote) {
    ctx.save();
    ctx.font = '700 12px "Outfit", system-ui, sans-serif';
    ctx.textAlign = 'center';
    const ew = ctx.measureText(emote).width;
    const ey = y - 44;
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.roundRect(x - ew * 0.5 - 8, ey - 11, ew + 16, 18, 6);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillText(emote, x, ey + 2);
    ctx.restore();
  }
}
