import { Pane } from 'tweakpane';
type ChangeEv<T> = { value: T };
import {
  params as oceanParams,
  uSteepness, uFFTSpeed, uFFTScale, uFFTNormalStrength,
  uFoamIntensity, uFoamScale, uFoamDetailMul, uFoamDensity,
  uFoamLipStrength, uFoamLipExp, uFoamBodyStrength, uFoamOnsetDelay, uFoamColor,
  uScatterColor, uBubbleColor, uScatterStrength, uScatterShadow, uBubbleDensity,
  uWavePeakScatter, uHeightModifier, uSssStrength, uRoughnessWater, uEnvIntensity,
  uWaterShallowColor, uWaterDeepColor,
} from './ocean/uniforms';
import {
  breakingParams, uCurlAmount, uLipSpeed, uCloseout, uBarrelRadius,
  uLipThickness, uLipWidth, uLipTaper, uThrowAmount, uFaceSteepness,
  uBreakNoise, uInnerShrinkBase, uInnerShrinkFft,
} from './ocean/breaking/uniforms';
import { managerParams, waveManager } from './ocean/breaking/wave-manager';
import { Color } from 'three';

// Tweakpane needs hex strings for colour bindings; the uniforms hold THREE.Color
// objects. Track-and-sync via a small adapter so Tweakpane sees a flat string
// and we apply it back into the uniform on change.
type Hex = { value: string };
function bindColorString(initial: Color | string): Hex {
  const c = initial instanceof Color ? initial : new Color(initial);
  return { value: '#' + c.getHexString() };
}

function applyColor(target: { value: Color }, hex: string): void {
  target.value.set(hex);
}

export function buildPane(container: HTMLElement | null): Pane {
  const pane = new Pane({ container: container ?? undefined, title: 'Breaking Waves Demo' });

  // ── Wave scheduler ───────────────────────────────────────────────────────
  const fSched = pane.addFolder({ title: 'Wave Scheduler', expanded: true });
  fSched.addBinding(managerParams, 'enabled');
  fSched.addBinding(managerParams, 'spacing', { min: 2, max: 30, step: 0.5, label: 'spacing (s)' });
  fSched.addBinding(managerParams, 'breakDistMin', { min: 50, max: 400, step: 5 });
  fSched.addBinding(managerParams, 'breakDistMax', { min: 50, max: 400, step: 5 });
  fSched.addBinding(managerParams, 'wavelengthMin', { min: 20, max: 200, step: 1 });
  fSched.addBinding(managerParams, 'wavelengthMax', { min: 20, max: 200, step: 1 });
  fSched.addBinding(managerParams, 'ampMin', { min: 1, max: 30, step: 0.5 });
  fSched.addBinding(managerParams, 'ampMax', { min: 1, max: 30, step: 0.5 });
  fSched.addBinding(managerParams, 'width', { min: 50, max: 1500, step: 25 });
  fSched.addBinding(managerParams, 'peelStrengthMin', { min: 0, max: 4, step: 0.05 });
  fSched.addBinding(managerParams, 'peelStrengthMax', { min: 0, max: 4, step: 0.05 });

  const fArch = fSched.addFolder({ title: 'Archetypes', expanded: false });
  fArch.addBinding(managerParams, 'weightRight',    { min: 0, max: 1, step: 0.05 });
  fArch.addBinding(managerParams, 'weightLeft',     { min: 0, max: 1, step: 0.05 });
  fArch.addBinding(managerParams, 'weightAFrame',   { min: 0, max: 1, step: 0.05 });
  fArch.addBinding(managerParams, 'weightCloseout', { min: 0, max: 1, step: 0.05 });

  fSched.addButton({ title: 'Reset Waves' }).on('click', () => {
    waveManager.clear(performance.now() / 1000);
  });

  // ── Breaking-wave look ───────────────────────────────────────────────────
  const fLook = pane.addFolder({ title: 'Wave Look (lip / barrel / curl)', expanded: true });
  fLook.addBinding(breakingParams, 'curlAmount',   { min: 0, max: 3, step: 0.01 })
    .on('change', e => uCurlAmount.value = e.value);
  fLook.addBinding(breakingParams, 'lipSpeed',     { min: 0.5, max: 5, step: 0.05 })
    .on('change', e => uLipSpeed.value = e.value);
  fLook.addBinding(breakingParams, 'closeout',     { min: -0.3, max: 0.4, step: 0.01 })
    .on('change', e => uCloseout.value = e.value);
  fLook.addBinding(breakingParams, 'barrelRadius', { min: 0, max: 1, step: 0.01 })
    .on('change', e => uBarrelRadius.value = e.value);
  fLook.addBinding(breakingParams, 'lipThickness', { min: 0, max: 0.5, step: 0.005 })
    .on('change', e => uLipThickness.value = e.value);
  fLook.addBinding(breakingParams, 'lipWidth',     { min: 0, max: 0.5, step: 0.005 })
    .on('change', e => uLipWidth.value = e.value);
  fLook.addBinding(breakingParams, 'lipTaper',     { min: 0.5, max: 2.5, step: 0.01 })
    .on('change', e => uLipTaper.value = e.value);
  fLook.addBinding(breakingParams, 'throwAmount',  { min: 0, max: 1.5, step: 0.01 })
    .on('change', e => uThrowAmount.value = e.value);
  fLook.addBinding(breakingParams, 'faceSteepness',{ min: 0, max: 2, step: 0.01 })
    .on('change', e => uFaceSteepness.value = e.value);
  fLook.addBinding(breakingParams, 'breakNoise',   { min: 0, max: 0.5, step: 0.005 })
    .on('change', e => uBreakNoise.value = e.value);
  fLook.addBinding(breakingParams, 'innerShrinkBase', { min: 0, max: 1, step: 0.01 })
    .on('change', e => uInnerShrinkBase.value = e.value);
  fLook.addBinding(breakingParams, 'innerShrinkFft',  { min: 0, max: 1, step: 0.01 })
    .on('change', e => uInnerShrinkFft.value = e.value);
  fLook.addBinding(oceanParams, 'steepness', { min: 0, max: 1, step: 0.01, label: 'swell steepness' })
    .on('change', e => uSteepness.value = e.value);

  // ── FFT chop ─────────────────────────────────────────────────────────────
  const fFFT = pane.addFolder({ title: 'FFT Chop', expanded: false });
  fFFT.addBinding(oceanParams, 'fftScale', { min: 0, max: 0.6, step: 0.005 })
    .on('change', e => uFFTScale.value = e.value);
  fFFT.addBinding(oceanParams, 'fftSpeed', { min: 0.1, max: 3, step: 0.05 })
    .on('change', e => uFFTSpeed.value = e.value);
  fFFT.addBinding(oceanParams, 'fftNormalStrength', { min: 0, max: 0.4, step: 0.005 })
    .on('change', e => uFFTNormalStrength.value = e.value);

  // ── Surface look ─────────────────────────────────────────────────────────
  const fSurf = pane.addFolder({ title: 'Surface Material', expanded: false });
  const cShallow = bindColorString(oceanParams.waterShallowColor);
  const cDeep    = bindColorString(oceanParams.waterDeepColor);
  fSurf.addBinding(cShallow, 'value', { view: 'color', label: 'shallow' })
    .on('change', e => applyColor(uWaterShallowColor as any, e.value));
  fSurf.addBinding(cDeep, 'value', { view: 'color', label: 'deep' })
    .on('change', e => applyColor(uWaterDeepColor as any, e.value));
  fSurf.addBinding(oceanParams, 'roughnessWater', { min: 0, max: 1, step: 0.005 })
    .on('change', e => uRoughnessWater.value = e.value);
  fSurf.addBinding(oceanParams, 'envIntensity', { min: 0, max: 3, step: 0.05 })
    .on('change', e => uEnvIntensity.value = e.value);
  fSurf.addBinding(oceanParams, 'sssStrength', { min: 0, max: 2, step: 0.01 })
    .on('change', e => uSssStrength.value = e.value);
  fSurf.addBinding(oceanParams, 'scatterStrength', { min: 0, max: 8, step: 0.05 })
    .on('change', e => uScatterStrength.value = e.value);
  fSurf.addBinding(oceanParams, 'scatterShadow', { min: 0, max: 3, step: 0.05 })
    .on('change', e => uScatterShadow.value = e.value);
  fSurf.addBinding(oceanParams, 'bubbleDensity', { min: 0, max: 2, step: 0.01 })
    .on('change', e => uBubbleDensity.value = e.value);
  fSurf.addBinding(oceanParams, 'wavePeakScatter', { min: 0, max: 5, step: 0.05 })
    .on('change', e => uWavePeakScatter.value = e.value);
  fSurf.addBinding(oceanParams, 'heightModifier', { min: 0, max: 5, step: 0.05 })
    .on('change', e => uHeightModifier.value = e.value);
  const cScatter = bindColorString(oceanParams.scatterColor);
  const cBubble  = bindColorString(oceanParams.bubbleColor);
  fSurf.addBinding(cScatter, 'value', { view: 'color', label: 'scatter' })
    .on('change', e => applyColor(uScatterColor as any, e.value));
  fSurf.addBinding(cBubble, 'value', { view: 'color', label: 'bubble' })
    .on('change', e => applyColor(uBubbleColor as any, e.value));

  // ── Foam ─────────────────────────────────────────────────────────────────
  const fFoam = pane.addFolder({ title: 'Foam', expanded: false });
  const cFoam = bindColorString(oceanParams.foamColor);
  fFoam.addBinding(cFoam, 'value', { view: 'color', label: 'colour' })
    .on('change', e => applyColor(uFoamColor as any, e.value));
  fFoam.addBinding(oceanParams, 'foamIntensity', { min: 0, max: 2, step: 0.01 })
    .on('change', e => uFoamIntensity.value = e.value);
  fFoam.addBinding(oceanParams, 'foamScale', { min: 0.001, max: 0.2, step: 0.001 })
    .on('change', e => uFoamScale.value = e.value);
  fFoam.addBinding(oceanParams, 'foamDetailMul', { min: 1, max: 12, step: 0.1 })
    .on('change', e => uFoamDetailMul.value = e.value);
  fFoam.addBinding(oceanParams, 'foamDensity', { min: 0, max: 1, step: 0.01 })
    .on('change', e => uFoamDensity.value = e.value);
  fFoam.addBinding(oceanParams, 'foamOnsetDelay', { min: 0, max: 1, step: 0.01 })
    .on('change', e => uFoamOnsetDelay.value = e.value);
  fFoam.addBinding(oceanParams, 'foamLipStrength', { min: 0, max: 3, step: 0.01 })
    .on('change', e => uFoamLipStrength.value = e.value);
  fFoam.addBinding(oceanParams, 'foamLipExp', { min: 0.1, max: 8, step: 0.1 })
    .on('change', e => uFoamLipExp.value = e.value);
  fFoam.addBinding(oceanParams, 'foamBodyStrength', { min: 0, max: 3, step: 0.01 })
    .on('change', e => uFoamBodyStrength.value = e.value);

  return pane;
}
