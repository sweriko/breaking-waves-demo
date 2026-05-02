/**
 * FFT Ocean — JONSWAP spectrum initialization (CPU-side).
 *
 * Generates the initial JONSWAP spectrum on the CPU (runs once), creates all
 * storage buffers and the array texture used by the GPU FFT pipeline.
 *
 * Reference: Tessendorf 2004, garrettgunnell/water FFTWater.compute
 */

import { HalfFloatType, RepeatWrapping, LinearFilter } from 'three';
import { StorageBufferAttribute, StorageTexture } from 'three/webgpu';

// ─── Constants ──────────────────────────────────────────────────────────────
export const FFT_N      = 256;
export const FFT_LOG_N  = 8;
export const FFT_SIZE   = FFT_N * FFT_N;        // 65 536
export const NUM_CASCADES = 4;
export const NUM_SLICES   = NUM_CASCADES * 2;    // 8 (displacement + slope)

export const CASCADE_LENGTHS = [1024, 256, 64, 16];

interface SpectrumSetting {
  scale: number;
  windSpeed: number;
  windDirection: number;
  fetch: number;
  spreadBlend: number;
  swell: number;
  peakEnhancement: number;
  shortWavesFade: number;
}

interface ComputedSpectrum {
  scale: number;
  angle: number;
  spreadBlend: number;
  swell: number;
  alpha: number;
  peakOmega: number;
  gamma: number;
  shortWavesFade: number;
}

const DEFAULT_SPECTRUMS: SpectrumSetting[] = [
  { scale: 0.4, windSpeed: 10, windDirection:  0, fetch: 100000, spreadBlend: 0.78, swell: 0.85, peakEnhancement: 3.3, shortWavesFade: 0.01 },
  { scale: 0.2, windSpeed:  6, windDirection: 30, fetch:  50000, spreadBlend: 0.55, swell: 0.45, peakEnhancement: 3.3, shortWavesFade: 0.01 },
  { scale: 0.35,windSpeed:  8, windDirection:  0, fetch:  50000, spreadBlend: 0.65, swell: 0.55, peakEnhancement: 3.3, shortWavesFade: 0.01 },
  { scale: 0.15,windSpeed:  5, windDirection: 45, fetch:  20000, spreadBlend: 0.50, swell: 0.30, peakEnhancement: 3.3, shortWavesFade: 0.01 },
  { scale: 0.25,windSpeed:  6, windDirection:  0, fetch:  20000, spreadBlend: 0.50, swell: 0.25, peakEnhancement: 3.3, shortWavesFade: 0.01 },
  { scale: 0.12,windSpeed:  4, windDirection: 60, fetch:  10000, spreadBlend: 0.40, swell: 0.15, peakEnhancement: 3.3, shortWavesFade: 0.02 },
  { scale: 0.15,windSpeed:  3, windDirection:  0, fetch:   5000, spreadBlend: 0.30, swell: 0.10, peakEnhancement: 3.3, shortWavesFade: 0.04 },
  { scale: 0.08,windSpeed:  2, windDirection: 90, fetch:   3000, spreadBlend: 0.20, swell: 0.05, peakEnhancement: 3.3, shortWavesFade: 0.10 },
];

// ─── Storage: FFT internal buffers ──────────────────────────────────────────
export const initialSpectrumBuf = new StorageBufferAttribute(FFT_SIZE * NUM_CASCADES, 4);
export const spectrumBuf        = new StorageBufferAttribute(FFT_SIZE * NUM_SLICES, 4);

// ─── Storage: FFT output (single texture array, hardware bilinear) ─────────
export const DISP_LAYER_BASE  = 0;
export const SLOPE_LAYER_BASE = NUM_CASCADES;  // 4

const oceanArrayTex = new StorageTexture(FFT_N, FFT_N);
oceanArrayTex.type = HalfFloatType;
oceanArrayTex.wrapS = oceanArrayTex.wrapT = RepeatWrapping;
oceanArrayTex.magFilter = LinearFilter;
oceanArrayTex.minFilter = LinearFilter;
(oceanArrayTex.image as any).depth = NUM_CASCADES * 2;
(oceanArrayTex as any).isArrayTexture = true;

export { oceanArrayTex };

// ─── Hash / RNG ─────────────────────────────────────────────────────────────
function hash(n: number): number {
  n = n >>> 0;
  n = ((n << 13) ^ n) >>> 0;
  const n2 = (Math.imul(n, n)) >>> 0;
  const t  = ((Math.imul(n2, 15731)) + 0x789221) >>> 0;
  n = ((Math.imul(n, t)) + 0x76312589) >>> 0;
  return (n & 0x7fffffff) / 0x7fffffff;
}

function uniformToGaussian(u1: number, u2: number): [number, number] {
  const R     = Math.sqrt(-2.0 * Math.log(Math.max(u1, 1e-10)));
  const theta = 2.0 * Math.PI * u2;
  return [R * Math.cos(theta), R * Math.sin(theta)];
}

// ─── JONSWAP math ───────────────────────────────────────────────────────────
function jonswapAlpha(fetch: number, windSpeed: number, g: number): number {
  return 0.076 * Math.pow(g * fetch / (windSpeed * windSpeed), -0.22);
}

function jonswapPeakFrequency(fetch: number, windSpeed: number, g: number): number {
  return 22.0 * Math.pow(windSpeed * fetch / (g * g), -0.33);
}

function computeSpectrum(s: SpectrumSetting, g: number): ComputedSpectrum {
  return {
    scale: s.scale, angle: s.windDirection / 180.0 * Math.PI,
    spreadBlend: s.spreadBlend, swell: Math.max(s.swell, 0.01),
    alpha: jonswapAlpha(s.fetch, s.windSpeed, g),
    peakOmega: jonswapPeakFrequency(s.fetch, s.windSpeed, g),
    gamma: s.peakEnhancement, shortWavesFade: s.shortWavesFade,
  };
}

function dispersion(kMag: number, depth: number, g: number): number {
  return Math.sqrt(g * kMag * Math.tanh(Math.min(kMag * depth, 20)));
}

function dispersionDerivative(kMag: number, depth: number, g: number): number {
  const th = Math.tanh(Math.min(kMag * depth, 20));
  const ch = Math.cosh(Math.min(kMag * depth, 20));
  return g * (depth * kMag / (ch * ch) + th) / dispersion(kMag, depth, g) / 2.0;
}

function tmaCorrection(omega: number, depth: number, g: number): number {
  const omegaH = omega * Math.sqrt(depth / g);
  if (omegaH <= 1.0) return 0.5 * omegaH * omegaH;
  if (omegaH <  2.0) return 1.0 - 0.5 * (2.0 - omegaH) * (2.0 - omegaH);
  return 1.0;
}

function jonswap(omega: number, sp: ComputedSpectrum, g: number, depth: number): number {
  const sigma = omega <= sp.peakOmega ? 0.07 : 0.09;
  const diff = omega - sp.peakOmega;
  const r = Math.exp(-(diff * diff) / (2 * sigma * sigma * sp.peakOmega * sp.peakOmega));
  const oo = 1.0 / omega;
  const po = sp.peakOmega / omega;
  return sp.scale * tmaCorrection(omega, depth, g) * sp.alpha * g * g
    * oo * oo * oo * oo * oo
    * Math.exp(-1.25 * po * po * po * po)
    * Math.pow(Math.abs(sp.gamma), r);
}

function normalizationFactor(s: number): number {
  const s2 = s * s, s3 = s2 * s, s4 = s3 * s;
  if (s < 5) return -0.000564 * s4 + 0.00776 * s3 - 0.044 * s2 + 0.192 * s + 0.163;
  return -4.80e-08 * s4 + 1.07e-05 * s3 - 9.53e-04 * s2 + 5.90e-02 * s + 3.93e-01;
}

function cosine2s(theta: number, s: number): number {
  return normalizationFactor(s) * Math.pow(Math.abs(Math.cos(0.5 * theta)), 2.0 * s);
}

function spreadPower(omega: number, peakOmega: number): number {
  return omega > peakOmega
    ? 9.77 * Math.pow(Math.abs(omega / peakOmega), -2.5)
    : 6.97 * Math.pow(Math.abs(omega / peakOmega), 5.0);
}

function directionSpectrum(theta: number, omega: number, sp: ComputedSpectrum): number {
  const s = spreadPower(omega, sp.peakOmega)
    + 16 * Math.tanh(Math.min(omega / sp.peakOmega, 20)) * sp.swell * sp.swell;
  return sp.spreadBlend * cosine2s(theta - sp.angle, s)
    + (1 - sp.spreadBlend) * (2.0 / Math.PI) * Math.cos(theta) * Math.cos(theta);
}

function shortWavesFade(kLen: number, sp: ComputedSpectrum): number {
  return Math.exp(-sp.shortWavesFade * sp.shortWavesFade * kLen * kLen);
}

// ─── Generate initial spectrum ──────────────────────────────────────────────
export function generateSpectrum(
  seed   = 0, gravity = 9.81, depth = 20.0,
  lowCutoff = 0.0001, highCutoff = 9000.0,
  windSpeedMul = 1.0, windDirOffset = 0.0,
): void {
  const N = FFT_N, data = initialSpectrumBuf.array as Float32Array;

  const specs: ComputedSpectrum[] = DEFAULT_SPECTRUMS.map(s => {
    return computeSpectrum({ ...s, windSpeed: s.windSpeed * windSpeedMul, windDirection: s.windDirection + windDirOffset }, gravity);
  });

  for (let cascade = 0; cascade < NUM_CASCADES; cascade++) {
    const lengthScale = CASCADE_LENGTHS[cascade];
    const deltaK = 2.0 * Math.PI / lengthScale;
    const halfN = N / 2.0;
    const sp1 = specs[cascade * 2], sp2 = specs[cascade * 2 + 1];

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const idx = (cascade * FFT_SIZE + y * N + x) * 4;
        const kx = (x - halfN) * deltaK, ky = (y - halfN) * deltaK;
        const kLen = Math.sqrt(kx * kx + ky * ky);

        let s = ((x + N * y + N + seed) >>> 0);
        s = (s + cascade + Math.floor(hash(s) * 10)) >>> 0;
        const [, g1y] = uniformToGaussian(hash(s), hash((s * 2) >>> 0));
        const [g2x] = uniformToGaussian(hash((s * 3) >>> 0), hash((s * 4) >>> 0));

        if (kLen >= lowCutoff && kLen <= highCutoff) {
          const kAngle = Math.atan2(ky, kx);
          const omega = dispersion(kLen, depth, gravity);
          const dOmegadk = dispersionDerivative(kLen, depth, gravity);
          let spec = jonswap(omega, sp1, gravity, depth) * directionSpectrum(kAngle, omega, sp1) * shortWavesFade(kLen, sp1);
          if (sp2.scale > 0) spec += jonswap(omega, sp2, gravity, depth) * directionSpectrum(kAngle, omega, sp2) * shortWavesFade(kLen, sp2);
          const factor = Math.sqrt(2.0 * spec * Math.abs(dOmegadk) / kLen * deltaK * deltaK);
          data[idx] = g2x * factor; data[idx + 1] = g1y * factor;
        } else { data[idx] = data[idx + 1] = 0; }
        data[idx + 2] = 0; data[idx + 3] = 0;
      }
    }
  }

  for (let cascade = 0; cascade < NUM_CASCADES; cascade++) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const idx = (cascade * FFT_SIZE + y * N + x) * 4;
        const conjIdx = (cascade * FFT_SIZE + ((N - y) % N) * N + ((N - x) % N)) * 4;
        data[idx + 2] = data[conjIdx]; data[idx + 3] = -data[conjIdx + 1];
      }
    }
  }

  initialSpectrumBuf.needsUpdate = true;
}

generateSpectrum();
