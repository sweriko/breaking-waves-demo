/**
 * Canonical ocean displacement.
 *
 * Given a world-space (X, Z), returns vec4(dx, dy, dz, foamMask). The
 * displaced world position is (X + dx, dy, Z + dz). foamMask drives both
 * per-vertex FFT attenuation here AND per-pixel foam coverage in the
 * material.
 *
 * Contributions:
 *   1. Parametric breaking waves — winner-take-all over up to MAX_WAVES
 *      active wave slots (see breaking/waves.ts).
 *   2. FFT ambient — statistical wave detail from 4 cascades, attenuated
 *      per-vertex where a breaking wave is active so chop doesn't fight
 *      the authored barrel shape.
 */

import { Fn, vec2, vec4, float } from 'three/tsl';
import { sampleDisplacement } from './fft-compute';
import { uFFTScale } from './uniforms';
import { sampleBreakingWaves } from './breaking/waves';

export const totalDisplacement: any = Fn(([worldXRaw, worldZRaw]: any) => {
  const wx = float(worldXRaw);
  const wz = float(worldZRaw);
  const worldXZ = vec2(wx, wz);

  // Parametric breaking-wave contribution. Returns vec4(dx, dy, dz, foamMask).
  const bw = sampleBreakingWaves(worldXZ, uFFTScale);
  const bwDx     = float((bw as any).x);
  const bwDy     = float((bw as any).y);
  const bwDz     = float((bw as any).z);
  const foamMask = float((bw as any).w);

  // Suppress FFT chop where the wave is breaking — prevents micro-detail
  // from fighting the authored barrel curl.
  const fftHeightBlend = float(1.0).sub(foamMask.mul(float(0.3)));
  const fftChopBlend   = float(1.0).sub(foamMask.mul(float(0.15)));

  const fft = sampleDisplacement(worldXZ);
  const fftX = float((fft as any).x).mul(uFFTScale).mul(fftChopBlend);
  const fftY = float((fft as any).y).mul(uFFTScale).mul(fftHeightBlend);
  const fftZ = float((fft as any).z).mul(uFFTScale).mul(fftChopBlend);

  return vec4(
    fftX.add(bwDx),
    fftY.add(bwDy),
    fftZ.add(bwDz),
    foamMask,
  );
});
