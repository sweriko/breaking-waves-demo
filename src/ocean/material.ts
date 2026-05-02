/**
 * Ocean surface material.
 *
 * Vertex stage: displaces a flat XZ plane via totalDisplacement(). Returns
 * world-space position; the geometry's bounding info is overridden in
 * mesh.ts so frustum culling doesn't hide displaced verts.
 *
 * Fragment stage: composites
 *   1. depth-blended water tint (shallow → deep)
 *   2. SSS scatter (sun-direction driven, sun-elevation gated)
 *   3. Fresnel-gated sky reflection (sampled from scene.environment — the
 *      EXR loaded by main.ts and PMREM-prefiltered)
 *   4. multi-octave foam.png composited via per-vertex foamMask coverage
 */

import {
  Color, DoubleSide,
  TextureLoader, RepeatWrapping, LinearMipmapLinearFilter, LinearFilter, NoColorSpace,
} from 'three';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import {
  Fn, vec2, vec3, float,
  varyingProperty,
  dot, mix, clamp, normalize, pow, max, smoothstep,
  positionLocal, positionWorld, cameraPosition, normalWorld,
  texture, transformNormalToView,
  uniform, faceDirection,
} from 'three/tsl';

import { totalDisplacement } from './displacement';
import { sampleAllSlopes } from './fft-compute';
import {
  uScatterColor, uBubbleColor, uSssStrength, uRoughnessWater,
  uBubbleDensity, uWavePeakScatter, uScatterStrength, uScatterShadow,
  uHeightModifier, uFFTNormalStrength,
  uWaterShallowColor, uWaterDeepColor,
  uFoamColor, uFoamIntensity, uFoamScale, uFoamDetailMul, uFoamDensity,
} from './uniforms';

import foamUrl from '../../assets/foam.png?url';

// ─── Sun direction (fed from main.ts each frame) ────────────────────────────
import { Vector3 } from 'three';
export const uSunDir = uniform(new Vector3(0.4, 0.85, 0.3).normalize());

// ─── Foam texture ──────────────────────────────────────────────────────────
const _foamTex = new TextureLoader().load(foamUrl, (t) => {
  t.needsUpdate = true;
});
_foamTex.wrapS = RepeatWrapping;
_foamTex.wrapT = RepeatWrapping;
_foamTex.minFilter = LinearMipmapLinearFilter;
_foamTex.magFilter = LinearFilter;
_foamTex.colorSpace = NoColorSpace;
_foamTex.anisotropy = 4;
_foamTex.generateMipmaps = true;

// ─── Material ──────────────────────────────────────────────────────────────
export const oceanMaterial = new MeshPhysicalNodeMaterial();
oceanMaterial.side = DoubleSide;
oceanMaterial.transparent = false;

// ─── Varyings ──────────────────────────────────────────────────────────────
const vHeight   = varyingProperty('float', 'vHeight');
const vOrigX    = varyingProperty('float', 'vOrigX');
const vOrigZ    = varyingProperty('float', 'vOrigZ');
const vFoamMask = varyingProperty('float', 'vFoamMask');

// ─── Vertex: displace flat plane ───────────────────────────────────────────
//
// Geometry is constructed in the XZ plane (mesh.ts) — vertex positions are
// (X, 0, Z) directly. We read the undisplaced X/Z and add (dx, dy, dz).
oceanMaterial.positionNode = Fn(() => {
  const pos = positionLocal as any;
  const worldX = float(pos.x);
  const worldZ = float(pos.z);

  const disp = totalDisplacement(worldX, worldZ);
  const dispX = float((disp as any).x);
  const dispY = float((disp as any).y);
  const dispZ = float((disp as any).z);
  const foam  = float((disp as any).w);

  vHeight.assign(dispY);
  vOrigX.assign(worldX);
  vOrigZ.assign(worldZ);
  vFoamMask.assign(foam);

  return vec3(
    worldX.add(dispX),
    dispY,
    worldZ.add(dispZ),
  );
})();

// ─── Per-pixel: FFT slopes → world-space normal ────────────────────────────
const _origXZ = vec2(float(vOrigX), float(vOrigZ));
const _slopes = sampleAllSlopes(_origXZ);
const _fftNormal = normalize(vec3(
  float((_slopes as any).x).negate().mul(uFFTNormalStrength),
  float(1.0),
  float((_slopes as any).y).negate().mul(uFFTNormalStrength),
));

oceanMaterial.normalNode = transformNormalToView(_fftNormal) as any;

// ─── Color: depth-blended water tint + foam ────────────────────────────────
//
// Without a depth-buffer refraction sample we fake a depth fade using the
// per-vertex height (high crests read shallow, troughs read deep). Cheap
// and good-looking for a small mesh.
const _depthFade = clamp(float(vHeight).mul(float(0.04)).add(float(0.5)), float(0.0), float(1.0));
const _waterTint = mix(uWaterDeepColor, uWaterShallowColor, _depthFade);

// Back-face tint (camera underwater). One-sided look — simple value.
const _isBack = clamp(float(faceDirection as any).negate(), float(0.0), float(1.0));
const _backColor = vec3(0.0, 0.16, 0.13);
const _frontColor = _waterTint;
const _oceanColor = mix(_frontColor, _backColor, _isBack);

// ─── Foam (broken/closeout sections + residual swell) ──────────────────────
const _foamWorldXZ = vec2(float(vOrigX), float(vOrigZ));
const _foamUvCoarse = _foamWorldXZ.mul(uFoamScale);
const _foamUvFine   = _foamWorldXZ.mul(uFoamScale.mul(uFoamDetailMul));
const _foamCoarse = float(texture(_foamTex, _foamUvCoarse).r);
const _foamFine   = float(texture(_foamTex, _foamUvFine).r);
const _foamLuma = _foamCoarse.add(_foamFine).mul(float(0.5));

const _foamGate = clamp(
  float(vFoamMask).mul(uFoamIntensity),
  float(0.0),
  float(1.0),
);
const _foamSoftness = mix(float(0.05), float(0.5), uFoamDensity);
const _foamThreshold = float(1.0).sub(_foamGate.mul(mix(float(1.0), float(1.5), uFoamDensity)));
const _foamPresence = smoothstep(
  _foamThreshold,
  _foamThreshold.add(_foamSoftness),
  _foamLuma,
);
const _foamShade = float(0.3).add(pow(_foamLuma, float(2.0)).mul(float(0.7)));
const _foamPixel = (uFoamColor as any).mul(_foamShade);

const _waveFoamCoverage = clamp(_foamPresence, float(0.0), float(1.0));
const _baseColor = mix(_oceanColor, _foamPixel as any, _waveFoamCoverage);

oceanMaterial.colorNode = _baseColor;

oceanMaterial.roughnessNode = Fn(() => {
  // Foam reads matte: ramp roughness toward 1 by foam coverage.
  return mix(uRoughnessWater as any, float(1.0), _waveFoamCoverage);
})() as any;

oceanMaterial.metalnessNode = float(0.0) as any;

// ─── Emissive: SSS scatter (sun-elevation gated) ───────────────────────────
//
// The PBR pipeline already gives us direct sun + IBL via scene.environment.
// We additively layer SSS scatter through emissive — a transmission of
// direct sun through the water column, tinted toward scatterColor with
// bubble flecks from bubbleColor.
oceanMaterial.emissiveNode = Fn(() => {
  const height = float(vHeight);
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const N = normalWorld;
  const lightDir = uSunDir;

  const NdotL = clamp(dot(N, lightDir), float(0.0), float(1.0));
  const NdotV = clamp(dot(N, viewDir), float(0.0), float(1.0));

  // SSS components — see surfing-game adaptive/mesh.ts for a longer
  // explanation. Gated so they fade out at sunset / night.
  const sunGate = smoothstep(float(-0.05), float(0.08), float(lightDir.y));
  const H = max(float(0.0), height).mul(uHeightModifier);
  const LdotNegV = clamp(dot(lightDir, viewDir.negate()), float(0.0), float(1.0));
  const halfLN = float(0.5).sub(float(0.5).mul(dot(lightDir, N)));

  const k1 = uWavePeakScatter.mul(H)
    .mul(pow(LdotNegV, float(4.0)))
    .mul(pow(clamp(halfLN, float(0.0), float(1.0)), float(3.0)));
  const k2 = uScatterStrength.mul(pow(NdotV, float(2.0)));
  const k3 = uScatterShadow.mul(NdotL);
  const k4 = uBubbleDensity;

  const scatter = (uScatterColor as any).mul(k1.add(k2))
    .add((uScatterColor as any).mul(k3))
    .add((uBubbleColor as any).mul(k4));

  return scatter.mul(uSssStrength).mul(sunGate);
})();

// IBL handles sky reflection automatically via scene.environment + PMREM.
// envMapIntensity is exposed via uEnvIntensity for the GUI.
oceanMaterial.envMapIntensity = 1.0;
// Keep specular F0 aligned with water IOR (≈ 0.02 → specularIntensity = 0.5).
oceanMaterial.ior = 1.33;
oceanMaterial.specularIntensity = 0.5;
oceanMaterial.specularColor = new Color(0xffffff);
