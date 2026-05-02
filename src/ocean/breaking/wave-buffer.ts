import { StorageBufferAttribute } from 'three/webgpu';
import { storage, uniform } from 'three/tsl';

// ═══════════════════════════════════════════════════════════════════════════
// Wave entity storage — CPU-updated, GPU-read.
//
// Active slots are packed contiguous at [0, uActiveWaveCount). The vertex
// shader loops only over active slots; inactive ones cost zero.
//
// Per-wave layout (WAVE_STRIDE = 6 vec4s = 24 floats = 96 bytes):
//   v0: (spawnX, spawnZ, dirX, dirZ)              — world origin + unit dir
//   v1: (spawnTime, amp, wavelength, active01)    — timing/amp + gate
//   v2: (speed, breakDist, breakAmp, breakRamp)   — break dynamics
//   v3: (phase, halfW, alongFeather, breakOnsetEnd)
//   v4: (peakLatN, peelSign, peelW, farW)         — archetype-derived
//   v5: (plateau, biasScale, invOneMinusPlateau, _pad)
//
// All "derived" fields are baked on the CPU at spawn time so the vertex
// shader never recomputes per-vertex values that depend only on the wave.
// ═══════════════════════════════════════════════════════════════════════════

export const MAX_WAVES = 8;
export const WAVE_STRIDE = 6;          // vec4s per wave
export const WAVE_FLOATS = WAVE_STRIDE * 4;

export const ARCHETYPE_CLEAN_RIGHT = 0;
export const ARCHETYPE_CLEAN_LEFT  = 1;
export const ARCHETYPE_A_FRAME     = 2;
export const ARCHETYPE_CLOSEOUT    = 3;

// Archetype taper / plateau tuning.
//   PLATEAU is the FRACTION of the lateral half-width where amp stays at full
//   peak — beyond that the cosine taper falls toward zero at the wave's edge.
const TAPER_PEEL_SIDE  = 0.7;
const TAPER_FAR_SIDE   = 1.5;
const TAPER_AFRAME     = 1.0;
const TAPER_CLOSEOUT   = 1.0;
const PLATEAU_R_L      = 0.6;
const PLATEAU_AFRAME   = 0.5;
const PLATEAU_CLOSEOUT = 0.35;
const ALONG_FEATHER_MUL = 0.15;

// CPU-side mirror.
export interface WaveSlot {
  active: boolean;
  spawnX: number;
  spawnZ: number;
  dirX: number;
  dirZ: number;
  spawnTime: number;
  amp: number;
  wavelength: number;
  width: number;
  speed: number;
  breakDist: number;
  breakAmp: number;
  breakRamp: number;
  archetype: number;
  peelStrength: number;
  phase: number;
}

export function makeInactiveSlot(): WaveSlot {
  return {
    active: false,
    spawnX: 0, spawnZ: 0,
    dirX: 1, dirZ: 0,
    spawnTime: 0,
    amp: 0, wavelength: 10, width: 10,
    speed: 1,
    breakDist: 20, breakAmp: 0, breakRamp: 4,
    archetype: ARCHETYPE_CLOSEOUT,
    peelStrength: 0,
    phase: 0,
  };
}

// ── GPU buffer ─────────────────────────────────────────────────────────────
export const waveBuf = new StorageBufferAttribute(MAX_WAVES * WAVE_STRIDE, 4);
export const waveSt  = storage(waveBuf, 'vec4', MAX_WAVES * WAVE_STRIDE);

export const waveArray = waveBuf.array as Float32Array;

export const uActiveWaveCount = uniform(0);

// Archetype-derived params shared by GPU baking AND CPU consumers.
export interface ArchetypeParams {
  peakLatN: number;
  biasScale: number;
}
const _archScratch: ArchetypeParams = { peakLatN: 0, biasScale: 0 };
export function deriveArchetypeParams(s: WaveSlot, out: ArchetypeParams = _archScratch): ArchetypeParams {
  const isRight  = s.archetype === ARCHETYPE_CLEAN_RIGHT ? 1 : 0;
  const isLeft   = s.archetype === ARCHETYPE_CLEAN_LEFT  ? 1 : 0;
  const isAframe = s.archetype === ARCHETYPE_A_FRAME     ? 1 : 0;
  const isSide   = isRight + isLeft;
  out.peakLatN = -(1 - TAPER_PEEL_SIDE) * isRight + (1 - TAPER_PEEL_SIDE) * isLeft;
  out.biasScale = s.peelStrength * (isSide + isAframe);
  return out;
}

// Bake wave-constant terms once per spawn (instead of once per vertex).
export function writeSlot(idx: number, s: WaveSlot): void {
  const base = idx * WAVE_FLOATS;
  const a = waveArray;

  const halfW = s.width * 0.5;
  const alongFeather = s.wavelength * ALONG_FEATHER_MUL;
  const breakOnsetEnd = s.breakDist + s.breakRamp;

  const isRight  = s.archetype === ARCHETYPE_CLEAN_RIGHT ? 1 : 0;
  const isLeft   = s.archetype === ARCHETYPE_CLEAN_LEFT  ? 1 : 0;
  const isAframe = s.archetype === ARCHETYPE_A_FRAME     ? 1 : 0;
  const isClose  = s.archetype === ARCHETYPE_CLOSEOUT    ? 1 : 0;
  const isSide   = isRight + isLeft;

  const { peakLatN, biasScale } = deriveArchetypeParams(s);
  const peelSign = -isRight + isLeft;

  const peelW =
      TAPER_PEEL_SIDE * isSide
    + TAPER_AFRAME    * isAframe
    + TAPER_CLOSEOUT  * isClose;
  const farW =
      TAPER_FAR_SIDE * isSide
    + TAPER_AFRAME   * isAframe
    + TAPER_CLOSEOUT * isClose;

  const plateau =
      PLATEAU_R_L      * isSide
    + PLATEAU_AFRAME   * isAframe
    + PLATEAU_CLOSEOUT * isClose;

  const invOneMinusPlateau = 1 / Math.max(1 - plateau, 0.001);

  // v0
  a[base     ] = s.spawnX;
  a[base + 1 ] = s.spawnZ;
  a[base + 2 ] = s.dirX;
  a[base + 3 ] = s.dirZ;
  // v1
  a[base + 4 ] = s.spawnTime;
  a[base + 5 ] = s.amp;
  a[base + 6 ] = s.wavelength;
  a[base + 7 ] = s.active ? 1.0 : 0.0;
  // v2
  a[base + 8 ] = s.speed;
  a[base + 9 ] = s.breakDist;
  a[base + 10] = s.breakAmp;
  a[base + 11] = s.breakRamp;
  // v3
  a[base + 12] = s.phase;
  a[base + 13] = halfW;
  a[base + 14] = alongFeather;
  a[base + 15] = breakOnsetEnd;
  // v4
  a[base + 16] = peakLatN;
  a[base + 17] = peelSign;
  a[base + 18] = peelW;
  a[base + 19] = farW;
  // v5
  a[base + 20] = plateau;
  a[base + 21] = biasScale;
  a[base + 22] = invOneMinusPlateau;
  a[base + 23] = 0;
}

export function markWaveBufDirty(slotOffset: number, slotCount: number): void {
  if (slotCount <= 0) return;
  waveBuf.addUpdateRange(slotOffset * WAVE_FLOATS, slotCount * WAVE_FLOATS);
  waveBuf.needsUpdate = true;
}
