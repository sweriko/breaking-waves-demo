import {
  Fn, Loop, If, vec2, vec3, vec4, float, uint,
  sin, cos, clamp, abs, sqrt,
  mix, step, smoothstep, pow, max, min, PI,
} from 'three/tsl';
import {
  uSteepness, uTime,
  uFoamOnsetDelay, uFoamLipStrength, uFoamLipExp, uFoamBodyStrength,
} from '../uniforms';
import {
  uBarrelRadius, uLipThickness, uFaceSteepness,
  uThrowAmount, uLipWidth, uLipTaper,
  uBreakNoise, uCloseout, uLipSpeed, uCurlAmount,
  uInnerShrinkBase, uInnerShrinkFft,
} from './uniforms';
import { WAVE_STRIDE, waveSt, uActiveWaveCount } from './wave-buffer';

// ═══════════════════════════════════════════════════════════════════════════
// Parametric breaking-wave compositor.
//
// composeWaves     — winner-take-all loop over active wave slots.
// waveProfile      — parametric cross-section of one wave cycle (s ∈ [0,1]):
//                    blends a trochoidal swell into a breaking shape, then
//                    rotates the lip and shrinks the front face inward to
//                    open the barrel cavity.
// sampleBreakingWaves — the single entry point used by displacement.ts.
//                    Returns vec4(dx, dy, dz, foamMask).
// ═══════════════════════════════════════════════════════════════════════════

const FRONT_MIN = 0.45;
const FRONT_MAX = 0.55;

// Wave timeline (units of breakRamp past breakDist):
//   [0,        0.5·BR]    — lip onset
//   [0.5·BR,   0.75·BR]   — bt → 0 (geometry → swell), amp → RESIDUAL_FRAC·amp
//   [0.75·BR,  2.5·BR]    — stable residual swell
//   [2.5·BR,   4·BR]      — gradual fade-out to zero
const CL_START_BASE = 0.5;
const CL_WIDTH_FRAC = 0.25;
const TAIL_FADE_START_RAMPS = 2.5;
const TAIL_FADE_END_RAMPS   = 4.0;
const RESIDUAL_FRAC = 0.28;

// Foam-specific feathers (wider than the geometric envelope, to keep coarse-
// vertex foam transitions smooth). Constants here for clarity even though the
// demo mesh is uniformly dense.
const FOAM_FEATHER_M = 50.0;
const FOAM_LAT_FEATHER_M = 25.0;

const vv = (x: any): any => (x as any).toVar();

interface ComposedWave {
  rawAmp: any;
  rawBT: any;
  barrelCl: any;
  ampFade: any;
  onsetPhase: any;
  s: any;
  wavelength: any;
  dirX: any;
  dirZ: any;
  dominance: any;
  foamMask: any;
  foamGeoMask: any;
}

function composeWaves(xz: any): ComposedWave {
  const bestScore    = vv(float(0.0));
  const bestAmp      = vv(float(0.0));
  const bestBT       = vv(float(0.0));
  const bestBarrelCl = vv(float(0.0));
  const bestAmpFade  = vv(float(1.0));
  const bestOnset    = vv(float(0.0));
  const bestS        = vv(float(0.0));
  const bestWL       = vv(float(10.0));
  const bestDX       = vv(float(1.0));
  const bestDZ       = vv(float(0.0));
  const bestDom      = vv(float(0.0));
  const bestFoam     = vv(float(0.0));
  const bestFoamGeo  = vv(float(0.0));

  const clStartFrac = vv(float(CL_START_BASE).sub(uCloseout));
  const clEndFrac   = vv(clStartFrac.add(float(CL_WIDTH_FRAC)));
  const xzX = vv(float(xz.x));
  const xzZ = vv(float(xz.y));

  Loop({ type: 'uint', start: 0, end: uint(uActiveWaveCount) }, ({ i }: any) => {
    const base: any = vv(i.mul(uint(WAVE_STRIDE)));

    const v0: any = vv(waveSt.element(base));
    const v1: any = vv(waveSt.element(base.add(uint(1))));
    const v2: any = vv(waveSt.element(base.add(uint(2))));
    const v3: any = vv(waveSt.element(base.add(uint(3))));
    const v4: any = vv(waveSt.element(base.add(uint(4))));
    const v5: any = vv(waveSt.element(base.add(uint(5))));

    const spawnX = float(v0.x);
    const spawnZ = float(v0.y);
    const dirX   = float(v0.z);
    const dirZ   = float(v0.w);

    const spawnTime = float(v1.x);
    const amp       = float(v1.y);
    const wavelength: any = vv(float(v1.z));
    const active01  = float(v1.w);

    const speed     = float(v2.x);
    const breakDist: any = vv(float(v2.y));
    const breakAmp  = float(v2.z);
    const breakRamp = float(v2.w);

    const phase         = float(v3.x);
    const halfW: any    = vv(float(v3.y));
    const alongFeather  = float(v3.z);
    const breakOnsetEnd = float(v3.w);

    const peakLatN = float(v4.x);
    const peelSign = float(v4.y);
    const peelW    = float(v4.z);
    const farW     = float(v4.w);

    const plateau            = float(v5.x);
    const biasScale          = float(v5.y);
    const invOneMinusPlateau = float(v5.z);

    const localX = xzX.sub(spawnX);
    const localZ = xzZ.sub(spawnZ);
    const distAlong: any = vv(localX.mul(dirX).add(localZ.mul(dirZ)));
    const distLat: any   = vv(localX.mul(dirZ.negate()).add(localZ.mul(dirX)));

    const frontDist = uTime.sub(spawnTime).mul(speed);
    const fromBack: any = vv(distAlong.sub(frontDist.sub(wavelength)));

    const absLat: any = vv(abs(distLat));
    const inAlong = step(float(0.0), fromBack).mul(step(fromBack, wavelength));
    const inLat   = step(absLat, halfW);
    const gate    = inAlong.mul(inLat).mul(active01);

    If(gate.greaterThan(float(0.5)), () => {
      const s = clamp(fromBack.div(max(wavelength, float(0.0001))), float(0.0), float(1.0));

      const alongMask = smoothstep(float(0.0), alongFeather, fromBack)
        .mul(float(1.0).sub(smoothstep(wavelength.sub(alongFeather), wavelength, fromBack)));

      const latFeather = halfW.mul(float(0.1));
      const latMask = float(1.0).sub(smoothstep(halfW.sub(latFeather), halfW, absLat));

      const foamAlongFeather = max(alongFeather, min(float(FOAM_FEATHER_M), wavelength.mul(float(0.5))));
      const foamLatFeather   = max(latFeather, min(float(FOAM_LAT_FEATHER_M), halfW));
      const foamAlongMask = smoothstep(float(0.0), foamAlongFeather, fromBack)
        .mul(float(1.0).sub(smoothstep(wavelength.sub(foamAlongFeather), wavelength, fromBack)));
      const foamLatMask = float(1.0).sub(smoothstep(halfW.sub(foamLatFeather), halfW, absLat));

      const latN: any = vv(clamp(distLat.div(max(halfW, float(0.1))), float(-1.0), float(1.0)));

      const delta = latN.sub(peakLatN);
      const biasVal = abs(delta).negate().mul(biasScale);

      const onPeelSide = step(float(0.0001), delta.mul(peelSign));
      const activeW = mix(farW, peelW, onPeelSide);
      const distFromPeak = abs(delta);
      const normDist = clamp(distFromPeak.div(max(activeW, float(0.01))), float(0.0), float(1.0));

      const excessN = max(normDist.sub(plateau), float(0.0));
      const taperProgress = clamp(excessN.mul(invOneMinusPlateau), float(0.0), float(1.0));
      const cosPhase = cos(taperProgress.mul(PI).mul(float(0.5)));
      const latEnv: any = vv(cosPhase.mul(cosPhase));

      const mask: any = vv(alongMask.mul(latMask).mul(latEnv));
      const foamGeoMaskI: any = vv(foamAlongMask.mul(foamLatMask).mul(latEnv));

      const noiseVal = sin(distLat.mul(float(0.4)).add(phase)).mul(float(0.8));
      const noiseShift = noiseVal.mul(uBreakNoise).mul(wavelength).mul(float(0.15));

      const effDistAlong: any = vv(distAlong.add(biasVal.mul(wavelength)).add(noiseShift));

      const closeoutStart: any = vv(breakDist.add(breakRamp.mul(clStartFrac)));
      const closeoutEnd        = breakDist.add(breakRamp.mul(clEndFrac));

      const buildupPhase = smoothstep(float(0.0), max(breakDist, float(0.0001)), effDistAlong);
      const ampMult      = mix(float(RESIDUAL_FRAC), float(1.0), buildupPhase);
      const onsetPhase: any = vv(smoothstep(breakDist, breakOnsetEnd, effDistAlong));
      const shoalBulge   = smoothstep(breakDist.mul(float(0.7)), breakDist, effDistAlong)
        .mul(float(1.0).sub(onsetPhase));
      const barrelCl: any  = vv(smoothstep(closeoutStart, closeoutEnd, effDistAlong));

      const tailFadeStart = breakDist.add(breakRamp.mul(float(TAIL_FADE_START_RAMPS)));
      const tailFadeEnd   = breakDist.add(breakRamp.mul(float(TAIL_FADE_END_RAMPS)));
      const tailFade      = smoothstep(tailFadeStart, tailFadeEnd, effDistAlong);
      const closeFade: any = vv(float(1.0).sub(barrelCl));
      const residualFade   = mix(float(1.0), float(RESIDUAL_FRAC), barrelCl);
      const ampFade: any   = vv(residualFade.mul(float(1.0).sub(tailFade)));

      const rawAmpI: any = vv(
        amp.mul(ampMult).mul(float(1.0).add(shoalBulge.mul(float(0.55)))).mul(ampFade),
      );
      const rawBtI = breakAmp.mul(onsetPhase).mul(closeFade);

      const foamRise = smoothstep(uFoamOnsetDelay, float(1.0), barrelCl);
      const foamI: any = vv(foamRise.mul(float(1.0).sub(tailFade)).mul(foamGeoMaskI));

      const scoreI: any = vv(mask.mul(rawAmpI.add(float(0.001))));

      const wins = step(bestScore.add(float(0.0001)), scoreI);
      (bestAmp      as any).assign(mix(bestAmp,      rawAmpI,    wins));
      (bestBT       as any).assign(mix(bestBT,       rawBtI,     wins));
      (bestBarrelCl as any).assign(mix(bestBarrelCl, barrelCl,   wins));
      (bestAmpFade  as any).assign(mix(bestAmpFade,  ampFade,    wins));
      (bestOnset    as any).assign(mix(bestOnset,    onsetPhase, wins));
      (bestS        as any).assign(mix(bestS,        s,          wins));
      (bestWL       as any).assign(mix(bestWL,       wavelength, wins));
      (bestDX       as any).assign(mix(bestDX,       dirX,       wins));
      (bestDZ       as any).assign(mix(bestDZ,       dirZ,       wins));
      (bestDom      as any).assign(mix(bestDom,      mask,         wins));
      (bestFoam     as any).assign(mix(bestFoam,     foamI,        wins));
      (bestFoamGeo  as any).assign(mix(bestFoamGeo,  foamGeoMaskI, wins));
      (bestScore    as any).assign(max(bestScore, scoreI));
    });
  });

  return {
    rawAmp:      bestAmp,
    rawBT:       bestBT,
    barrelCl:    bestBarrelCl,
    ampFade:     bestAmpFade,
    onsetPhase:  bestOnset,
    s:           bestS,
    wavelength:  bestWL,
    dirX:        bestDX,
    dirZ:        bestDZ,
    dominance:   bestDom,
    foamMask:    bestFoam,
    foamGeoMask: bestFoamGeo,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// waveProfile — parametric cross-section of one wave cycle.
// Runs once per vertex. Returns vec3(profX, profY, profYNorm).
// ═══════════════════════════════════════════════════════════════════════════
const waveProfile: any = Fn(([s_raw, bt_raw, lipBt_raw, rawBt_raw, fftScaleArg]: any) => {
  const s     = float(s_raw);
  const bt    = float(bt_raw);
  const lipBt = float(lipBt_raw);
  const rawBt = float(rawBt_raw);
  const fftScale = float(fftScaleArg);

  const frontMask = smoothstep(float(FRONT_MIN), float(FRONT_MAX), s);

  // Trochoidal swell (pre-break)
  const swellX = s.add(uSteepness.div(PI.mul(float(2.0))).mul(sin(PI.mul(float(2.0)).mul(s))));
  const swellY = sin(PI.mul(s));

  // Breaking back face
  const sBack   = min(s.mul(float(2.0)), float(1.0));
  const breakBackX = sBack.mul(float(2.0).sub(sBack)).mul(float(0.5));
  const breakBackY = pow(sBack, float(0.7).sub(float(0.2).mul(bt)));

  // Breaking front face
  const sFront = max(s.mul(float(2.0)).sub(float(1.0)), float(0.0));
  const faceExp = float(1.0).add(uFaceSteepness.mul(bt).mul(float(2.0)));
  const faceInner = pow(sFront, faceExp);
  const faceShape = faceInner.mul(faceInner);
  const breakFaceX = float(0.5).add(faceShape.mul(float(0.5)));
  const breakFaceY = float(1.0).sub(faceShape);

  const breakBlend = smoothstep(float(0.0), float(0.8), bt);
  const profX = mix(
    mix(swellX, breakBackX, breakBlend),
    mix(swellX, breakFaceX, breakBlend),
    frontMask,
  );
  const profY = mix(
    mix(swellY, breakBackY, breakBlend),
    mix(swellY, breakFaceY, breakBlend),
    frontMask,
  );

  // Barrel interior radius.
  const btClamped: any = vv(max(bt, float(0.0)));
  const btPow = pow(btClamped, float(0.85));
  const radiusBase = float(1.0).sub(btPow).mul(float(0.25));
  const radiusPeak = btPow.mul(uBarrelRadius);
  const peakExp = max(mix(float(8.0), float(2.0),
    clamp(uLipWidth.div(float(0.25)), float(0.0), float(1.0))), float(1.0));
  const interiorRadius = radiusBase.mul(float(1.0).add(cos(PI.mul(profY.sub(float(1.0))))).mul(float(0.5)))
    .add(radiusPeak.mul(pow(profY, peakExp)));

  // Lip rotation. pow(lipBt, 1.5) factored as lipBt·sqrt(lipBt).
  const lipRamp = lipBt.mul(sqrt(max(lipBt, float(0.0))));
  const lipExpFront = mix(float(8.0), float(2.0),
    clamp(uLipThickness.div(float(0.50)), float(0.0), float(1.0)));
  const lipExp = mix(float(4.0), lipExpFront, frontMask);
  const phi = min(PI.mul(lipRamp).mul(pow(profY, lipExp)).mul(float(0.5)).mul(uThrowAmount), PI);

  // Curl-norm
  const rawLipRamp = rawBt.mul(sqrt(max(rawBt, float(0.0))));
  const profY2 = profY.mul(profY);
  const profY4 = profY2.mul(profY2);
  const phiRaw     = min(PI.mul(rawLipRamp).mul(profY4).mul(float(0.5)), PI);
  const curlNorm   = min(phiRaw.div(PI.mul(float(0.5))), float(1.0));

  // Rotate + taper
  const taper  = mix(float(1.0), uLipTaper, curlNorm.mul(frontMask));
  const radius = interiorRadius.mul(taper);
  const px     = profX.sub(float(0.5));
  const cPhi   = cos(phi);
  const sPhi   = sin(phi);
  const xDisp  = px.mul(cPhi).add(radius.mul(sPhi));
  const yDisp  = px.negate().mul(sPhi).add(radius.mul(cPhi));

  // Inner squash on the curling front face — opens the barrel.
  const scaleMult  = uInnerShrinkBase.add(fftScale.mul(uInnerShrinkFft));
  const innerScale = max(
    float(1.0).sub(frontMask.mul(frontMask).mul(curlNorm).mul(scaleMult)),
    float(0.0),
  );

  return vec3(
    xDisp.mul(innerScale).add(float(0.5)),
    yDisp.mul(innerScale).mul(float(4.0).add(bt).mul(float(0.2))),
    profY,
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// sampleBreakingWaves(xz, fftScale) — single entry point. Returns
// vec4(dx, dy, dz, foamMask).
// ═══════════════════════════════════════════════════════════════════════════
export const sampleBreakingWaves: any = Fn(([xzIn, fftScaleArg]: any) => {
  const xz = vec2(xzIn);
  const fftScale = float(fftScaleArg);

  const wave = composeWaves(xz);
  const rawAmp      = float(wave.rawAmp);
  const rawBT       = float(wave.rawBT);
  const barrelCl    = float(wave.barrelCl);
  const ampFade     = float(wave.ampFade);
  const onsetPhase  = float(wave.onsetPhase);
  const s           = float(wave.s);
  const waveWl      = float(wave.wavelength);
  const waveDx      = float(wave.dirX);
  const waveDz      = float(wave.dirZ);
  const dom         = float(wave.dominance);
  const foamMask    = float(wave.foamMask);
  const foamGeoMask = float(wave.foamGeoMask);

  const closeFade = float(1.0).sub(barrelCl);

  const gravityProgress = min(
    onsetPhase.mul(sqrt(max(onsetPhase, float(0.0)))).mul(float(3.0)).mul(uLipSpeed),
    float(1.0),
  );
  const curlBT = uCurlAmount.mul(gravityProgress).mul(ampFade);

  const prof  = waveProfile(s, rawBT, curlBT, rawBT, fftScale);
  const profX = float(prof.x);
  const profY = float(prof.y);
  const profYNorm = float(prof.z);

  // ── Three foam tracks merged via max() into the .w channel ────────────
  const frontMaskFoam = smoothstep(float(FRONT_MIN), float(FRONT_MAX), s);
  const lipBand = pow(max(profYNorm, float(0.0)), uFoamLipExp);
  const lipActive = smoothstep(float(0.0), float(0.5), rawBT);
  const lipFoam = frontMaskFoam
    .mul(lipBand)
    .mul(lipActive)
    .mul(foamGeoMask)
    .mul(uFoamLipStrength);

  const backMaskFoam = float(1.0).sub(frontMaskFoam);
  const upperProfileGate = smoothstep(float(0.85), float(0.97), profYNorm);
  const bodyMask = backMaskFoam.add(frontMaskFoam.mul(upperProfileGate));
  const lifeFade = smoothstep(float(0.0), float(RESIDUAL_FRAC), ampFade);
  const bodyFoam = bodyMask
    .mul(onsetPhase)
    .mul(lifeFade)
    .mul(foamGeoMask)
    .mul(uFoamBodyStrength);

  const totalFoam: any = clamp(
    max(foamMask, max(lipFoam, bodyFoam)),
    float(0.0),
    float(1.0),
  );

  // Crush — vertical squash that rolls in across the closeout transition.
  const crushExp = float(1.0).add(sin(PI.mul(s)).mul(float(5.0)));
  const crushDuringTransition = pow(max(closeFade, float(0.001)), crushExp);
  const crush = mix(crushDuringTransition, float(1.0), barrelCl);

  const fwdDisp    = profX.sub(s).mul(waveWl).mul(ampFade).mul(dom);
  const heightDisp = profY.mul(rawAmp).mul(float(4.0)).mul(crush).mul(dom);

  const dx = waveDx.mul(fwdDisp);
  const dz = waveDz.mul(fwdDisp);

  return vec4(dx, heightDisp, dz, totalFoam);
});
