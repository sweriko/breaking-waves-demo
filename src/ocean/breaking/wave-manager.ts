import {
  MAX_WAVES, WaveSlot, makeInactiveSlot, writeSlot,
  markWaveBufDirty, uActiveWaveCount,
  ARCHETYPE_CLEAN_RIGHT, ARCHETYPE_CLEAN_LEFT, ARCHETYPE_A_FRAME, ARCHETYPE_CLOSEOUT,
} from './wave-buffer';

// ═══════════════════════════════════════════════════════════════════════════
// Demo wave scheduler — constant incoming swells.
//
// One wave is spawned every `spacing` seconds at the spawn line, travels
// along (dirX, dirZ), breaks at `breakDist` from spawn, and is retired once
// it has finished closing out and faded to zero.
//
// The breaking-wave shader (../waves.ts) is what actually paints the wave
// on the surface; this scheduler just owns the storage-buffer slot life-
// cycle.
// ═══════════════════════════════════════════════════════════════════════════

export const managerParams = {
  enabled: true,

  // Cadence — one wave every `spacing` seconds. The scheduler also enforces
  // a minimum lateral separation of one wavelength so two waves don't
  // overlap.
  spacing: 6.0,

  // Spawn geometry. The demo mesh is centered at (0,0); waves spawn at
  // x = +spawnX, travel toward −x (dirX = −1), and break around x = 0.
  // Spawn line is kept close to the break point so the first wave throws
  // its lip within ~7s of demo start instead of 20+s.
  spawnX: 80,
  spawnZ: 0,
  dirX: -1,
  dirZ: 0,

  // Break + life parameters
  breakDistMin: 70,
  breakDistMax: 90,
  // Wavelength sets both wave size and (via dispersion) wave speed.
  wavelengthMin: 70.0,
  wavelengthMax: 74.0,
  ampMin: 14.0,
  ampMax: 16.0,
  // Lateral footprint of the wave's crest (full width, metres).
  width: 600,
  widthJitter: 0.05,
  // Peel strength controls how laterally biased the active break is — high
  // values produce a peeling shoulder that sweeps across the crest.
  peelStrengthMin: 1.4,
  peelStrengthMax: 2.0,

  // Break amplitude (the bt curve's height — controls lip throw / barrel
  // depth via waves.ts:waveProfile).
  breakAmpMin: 1.48,
  breakAmpMax: 1.52,

  // Archetype distribution.
  weightRight: 0.35,
  weightLeft:  0.35,
  weightAFrame: 0.20,
  weightCloseout: 0.10,
};

const GRAVITY = 9.81;
// Wave is fully amp-faded by frontDist = breakDist + TAIL_FADE_END_RAMPS
// · breakRamp (waves.ts). Hold for a bit longer before retiring the slot.
const CLOSEOUT_END_BREAKRAMP_MUL = 5.0;
const MIN_SPACING_WAVELENGTHS = 1.0;

export class WaveManager {
  readonly slots: WaveSlot[] = [];
  private nextSpawnAt = 0;
  private firstTickT = 0;

  private _activeCount = 0;
  private dirtyMin = MAX_WAVES;
  private dirtyMax = -1;

  constructor() {
    for (let i = 0; i < MAX_WAVES; i++) this.slots.push(makeInactiveSlot());
    this.markDirty(0, MAX_WAVES - 1);
    this.flush();
  }

  tick(t: number): void {
    if (this.firstTickT === 0) {
      this.firstTickT = t;
      this.nextSpawnAt = t;  // first wave spawns immediately
    }

    // Retire finished waves — iterate from tail so swap-and-pop doesn't skip.
    for (let i = this._activeCount - 1; i >= 0; i--) {
      const s = this.slots[i];
      const frontDist = (t - s.spawnTime) * s.speed;
      const closeoutEnd = s.breakDist + s.breakRamp * CLOSEOUT_END_BREAKRAMP_MUL;
      if (frontDist > closeoutEnd + s.wavelength + 5) {
        this.retireAt(i);
      }
    }

    if (managerParams.enabled) {
      while (t >= this.nextSpawnAt && this._activeCount < MAX_WAVES) {
        if (!this.canSpawn(t)) break;
        this.spawn(t);
        this.nextSpawnAt = t + managerParams.spacing;
      }
    }

    this.flush();
  }

  /** Reset; useful when params change drastically (e.g. spacing/breakDist). */
  clear(t: number): void {
    for (let i = 0; i < this._activeCount; i++) this.slots[i].active = false;
    this.markDirty(0, this._activeCount - 1);
    this._activeCount = 0;
    this.firstTickT = 0;
    this.nextSpawnAt = t;
    this.flush();
  }

  activeCount(): number {
    return this._activeCount;
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private canSpawn(t: number): boolean {
    const latest = this.mostRecentActiveWave();
    if (!latest) return true;
    const latestFrontDist = (t - latest.spawnTime) * latest.speed;
    const minSpacing = latest.wavelength * MIN_SPACING_WAVELENGTHS;
    return latestFrontDist >= minSpacing;
  }

  private spawn(t: number): void {
    const idx = this._activeCount;
    const s = this.slots[idx];
    const p = managerParams;

    const len = Math.hypot(p.dirX, p.dirZ) || 1;
    const dirX = p.dirX / len;
    const dirZ = p.dirZ / len;

    s.active = true;
    s.spawnTime = t;
    s.spawnX = p.spawnX;
    s.spawnZ = p.spawnZ;
    s.dirX = dirX;
    s.dirZ = dirZ;

    s.amp = rand(p.ampMin, p.ampMax);
    s.wavelength = rand(p.wavelengthMin, p.wavelengthMax);
    s.width = p.width * rand(1 - p.widthJitter, 1 + p.widthJitter);

    // Deep-water phase speed c = sqrt(g·λ / 2π) — same as the surfing game.
    s.speed = Math.sqrt(GRAVITY * s.wavelength / (2 * Math.PI));

    s.breakDist = rand(p.breakDistMin, p.breakDistMax);
    s.breakAmp  = rand(p.breakAmpMin, p.breakAmpMax);
    s.breakRamp = s.wavelength * 1.0;

    const archetype = pickArchetype();
    s.archetype = archetype;
    s.peelStrength =
      archetype === ARCHETYPE_CLOSEOUT
        ? 0
        : rand(p.peelStrengthMin, p.peelStrengthMax);

    s.phase = rand(0, 1000);

    this._activeCount += 1;
    this.markDirty(idx, idx);
  }

  private retireAt(idx: number): void {
    const tail = this._activeCount - 1;
    if (idx !== tail) {
      const tmp = this.slots[idx];
      this.slots[idx] = this.slots[tail];
      this.slots[tail] = tmp;
      this.markDirty(idx, idx);
    }
    this.slots[tail].active = false;
    this._activeCount -= 1;
    this.markDirty(tail, tail);
  }

  private mostRecentActiveWave(): WaveSlot | null {
    let best: WaveSlot | null = null;
    for (let i = 0; i < this._activeCount; i++) {
      const s = this.slots[i];
      if (!best || s.spawnTime > best.spawnTime) best = s;
    }
    return best;
  }

  private markDirty(minIdx: number, maxIdx: number): void {
    if (minIdx < this.dirtyMin) this.dirtyMin = minIdx;
    if (maxIdx > this.dirtyMax) this.dirtyMax = maxIdx;
  }

  private flush(): void {
    if (this.dirtyMax < this.dirtyMin) {
      uActiveWaveCount.value = this._activeCount;
      return;
    }
    for (let i = this.dirtyMin; i <= this.dirtyMax; i++) {
      writeSlot(i, this.slots[i]);
    }
    markWaveBufDirty(this.dirtyMin, this.dirtyMax - this.dirtyMin + 1);
    uActiveWaveCount.value = this._activeCount;
    this.dirtyMin = MAX_WAVES;
    this.dirtyMax = -1;
  }
}

export const waveManager = new WaveManager();

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

function pickArchetype(): number {
  const p = managerParams;
  const total = p.weightRight + p.weightLeft + p.weightAFrame + p.weightCloseout;
  if (total <= 0) return ARCHETYPE_CLOSEOUT;
  let r = Math.random() * total;
  if ((r -= p.weightRight) < 0)    return ARCHETYPE_CLEAN_RIGHT;
  if ((r -= p.weightLeft) < 0)     return ARCHETYPE_CLEAN_LEFT;
  if ((r -= p.weightAFrame) < 0)   return ARCHETYPE_A_FRAME;
  return ARCHETYPE_CLOSEOUT;
}
