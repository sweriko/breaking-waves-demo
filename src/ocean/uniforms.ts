import { Color, Vector2 } from 'three';
import { uniform } from 'three/tsl';

// ═════════════════════════════════════════════════════════════════════════════
// Ocean / FFT / look uniforms shared between displacement, FFT compute, and
// the surface material. Values mirror the surfing-game build, trimmed to
// what the demo actually exercises (no rim, no shore foam, no zone fade).
// ═════════════════════════════════════════════════════════════════════════════

export const params = {
  // Trochoidal swell steepness used by waveProfile()
  steepness: 0.5,

  // FFT chop / micro-detail
  fftSpeed: 1.0,
  fftGravity: 9.81,
  fftRepeatTime: 200.0,
  fftLambdaX: 0.6,
  fftLambdaY: 0.6,
  fftScale: 0.15,
  fftNormalStrength: 0.08,

  // Surface look
  roughnessWater: 0.03,
  envIntensity: 0.85,
  scatterColor: '#004a3a',
  bubbleColor: '#1a6e5a',
  scatterStrength: 3.5,
  scatterShadow: 1.0,
  bubbleDensity: 0.39,
  wavePeakScatter: 2.3,
  heightModifier: 1.9,
  sssStrength: 0.5,
  waterShallowColor: '#1a8a7a',
  waterDeepColor: '#001820',

  // Foam
  foamColor: '#f4faff',
  foamIntensity: 0.39,
  foamScale: 0.025,
  foamDetailMul: 4.4,
  foamDensity: 1.0,
  foamOnsetDelay: 0.0,
  foamLipStrength: 0.68,
  foamLipExp: 1.0,
  foamBodyStrength: 1.5,
};

// Per-frame time uniform — written each frame from main.ts.
export const uTime = uniform(0.0);

// Swell shape
export const uSteepness = uniform(params.steepness);

// FFT pipeline
export const uFFTSpeed = uniform(params.fftSpeed);
export const uFFTGravity = uniform(params.fftGravity);
export const uFFTRepeatTime = uniform(params.fftRepeatTime);
export const uFFTLambda = uniform(new Vector2(params.fftLambdaX, params.fftLambdaY));
export const uFFTScale = uniform(params.fftScale);
export const uFFTNormalStrength = uniform(params.fftNormalStrength);

// Material
export const uRoughnessWater = uniform(params.roughnessWater);
export const uEnvIntensity = uniform(params.envIntensity);
export const uScatterColor = uniform(new Color(params.scatterColor));
export const uBubbleColor = uniform(new Color(params.bubbleColor));
export const uScatterStrength = uniform(params.scatterStrength);
export const uScatterShadow = uniform(params.scatterShadow);
export const uBubbleDensity = uniform(params.bubbleDensity);
export const uWavePeakScatter = uniform(params.wavePeakScatter);
export const uHeightModifier = uniform(params.heightModifier);
export const uSssStrength = uniform(params.sssStrength);
export const uWaterShallowColor = uniform(new Color(params.waterShallowColor));
export const uWaterDeepColor = uniform(new Color(params.waterDeepColor));

// Foam
export const uFoamColor = uniform(new Color(params.foamColor));
export const uFoamIntensity = uniform(params.foamIntensity);
export const uFoamScale = uniform(params.foamScale);
export const uFoamDetailMul = uniform(params.foamDetailMul);
export const uFoamDensity = uniform(params.foamDensity);
export const uFoamOnsetDelay = uniform(params.foamOnsetDelay);
export const uFoamLipStrength = uniform(params.foamLipStrength);
export const uFoamLipExp = uniform(params.foamLipExp);
export const uFoamBodyStrength = uniform(params.foamBodyStrength);
