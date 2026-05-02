import { uniform } from 'three/tsl';

// ═══════════════════════════════════════════════════════════════════════════
// Global breaking-wave look params — apply uniformly to every active wave.
// (Per-wave amp/wavelength/width/breakDist live in the storage buffer.)
// ═══════════════════════════════════════════════════════════════════════════
export const breakingParams = {
  curlAmount: 1.50,
  lipSpeed: 2.0,
  closeout: 0.0,
  barrelRadius: 0.450,
  lipThickness: 0.000,
  lipWidth: 0.200,
  lipTaper: 1.20,
  throwAmount: 0.57,
  faceSteepness: 0.0,
  breakNoise: 0.05,
  innerShrinkBase: 0.5,
  innerShrinkFft:  0.5,
};

export const uCurlAmount      = uniform(breakingParams.curlAmount);
export const uLipSpeed        = uniform(breakingParams.lipSpeed);
export const uCloseout        = uniform(breakingParams.closeout);
export const uBarrelRadius    = uniform(breakingParams.barrelRadius);
export const uLipThickness    = uniform(breakingParams.lipThickness);
export const uLipWidth        = uniform(breakingParams.lipWidth);
export const uLipTaper        = uniform(breakingParams.lipTaper);
export const uThrowAmount     = uniform(breakingParams.throwAmount);
export const uFaceSteepness   = uniform(breakingParams.faceSteepness);
export const uBreakNoise      = uniform(breakingParams.breakNoise);
export const uInnerShrinkBase = uniform(breakingParams.innerShrinkBase);
export const uInnerShrinkFft  = uniform(breakingParams.innerShrinkFft);
