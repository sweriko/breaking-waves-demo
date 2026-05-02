/**
 * Breaking-waves demo entrypoint.
 *
 * - WebGPU renderer
 * - Orbit camera + scene
 * - EXR skybox loader: looks for /assets/skybox.exr (drop in your own).
 *   If missing, falls back to a procedurally-shaded gradient sky.
 * - Tweakpane controls (top-right) + stats-gl panel (top-left)
 * - 2D real-time profile visualization of the leading wave (bottom-left)
 */

import {
  Scene, PerspectiveCamera,
  EquirectangularReflectionMapping, ACESFilmicToneMapping,
  AmbientLight, DirectionalLight,
  Color, Fog, TimestampQuery,
} from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import StatsGL from 'stats-gl';

import {
  uTime,
} from './ocean/uniforms';
import {
  horizontalFFTPass, verticalFFTPass, assembleMapsPass,
} from './ocean/fft-compute';
import { uSunDir } from './ocean/material';
import { createOceanMesh } from './ocean/mesh';
import { waveManager } from './ocean/breaking/wave-manager';
import { buildPane } from './gui';

const SKYBOX_URL = '/assets/skybox.exr';
const OCEAN_SIZE = 600;       // metres
const OCEAN_RES  = 480;       // verts per side → ~1.25 m spacing

// ─── Renderer ──────────────────────────────────────────────────────────────
const canvas = document.createElement('canvas');
const app = document.getElementById('app')!;
app.appendChild(canvas);

const renderer = new WebGPURenderer({
  canvas,
  antialias: true,
  // Storage texture write needs at least 8 simultaneous storage textures
  // (4 cascades × 2 layers — disp + slope) — request the limit explicitly
  // so adapters that default lower don't fail to compile assembleMaps.
  requiredLimits: { maxStorageTexturesPerShaderStage: 8 } as any,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

await renderer.init();

// ─── Scene + camera ────────────────────────────────────────────────────────
const scene = new Scene();
scene.background = new Color('#5b89b8');
scene.fog = new Fog('#9bb6cd', 400, 1500);

const camera = new PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 5000);
camera.position.set(220, 60, 220);
camera.lookAt(0, 0, 0);

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.49;     // keep camera above water
controls.minDistance = 20;
controls.maxDistance = 1200;

// ─── Lights ────────────────────────────────────────────────────────────────
const sun = new DirectionalLight('#ffe6c2', 1.2);
sun.position.set(120, 220, 80);
scene.add(sun);
scene.add(new AmbientLight('#b6cfe6', 0.25));

uSunDir.value.copy(sun.position).normalize();

// ─── Ocean ─────────────────────────────────────────────────────────────────
const oceanMesh = createOceanMesh({ size: OCEAN_SIZE, resolution: OCEAN_RES });
scene.add(oceanMesh);

// ─── Sky / IBL ─────────────────────────────────────────────────────────────
//
// Tries /assets/skybox.exr first. If absent, falls back to a procedural
// gradient that still gives the water an environment to reflect.
async function loadSkybox(): Promise<void> {
  try {
    const exr = await new EXRLoader().loadAsync(SKYBOX_URL);
    exr.mapping = EquirectangularReflectionMapping;
    scene.background = exr;
    scene.environment = exr;
    scene.fog = null;            // EXR skybox already grounds the horizon
    console.info('[demo] skybox loaded:', SKYBOX_URL);
  } catch (err) {
    console.warn('[demo] no skybox.exr at', SKYBOX_URL, '— using procedural fallback.', err);
  }
}

// ─── Stats ────────────────────────────────────────────────────────────────
const stats = new StatsGL({ trackGPU: true, logsPerSecond: 4, samplesLog: 60, samplesGraph: 10 });
document.body.appendChild(stats.dom);
stats.dom.id = 'stats-panel';
await stats.init(renderer as any);

// ─── Tweakpane ────────────────────────────────────────────────────────────
const tweakHolder = document.createElement('div');
tweakHolder.id = 'tweak-panel';
document.body.appendChild(tweakHolder);
buildPane(tweakHolder);

// ─── Main loop ────────────────────────────────────────────────────────────
const startMs = performance.now();

function onResize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', onResize);

function tick(): void {
  stats.begin();

  const nowMs = performance.now();
  const t = (nowMs - startMs) / 1000;

  // Ocean / wave state
  uTime.value = t;
  waveManager.tick(t);

  // FFT GPU passes — must run BEFORE rendering so the slope/displacement
  // textures are populated for this frame's surface sample.
  renderer.compute(horizontalFFTPass);
  renderer.compute(verticalFFTPass);
  renderer.compute(assembleMapsPass);

  // Sun direction (currently static; uniform exposed so a future GUI can
  // animate it).
  uSunDir.value.copy(sun.position).normalize();

  controls.update();
  renderer.render(scene, camera);

  // Drain three.js's internal timestamp pools fire-and-forget. The pool
  // resets currentQueryIndex synchronously inside _resolveQueries() before
  // the GPU readback (WebGPUTimestampQueryPool.js), so the slot is freed
  // the instant we call this — no need to await. (stats-gl uses its own
  // separate timestamp pipeline, so we never read back three's numbers.
  // We're only calling this to keep three's pool from filling up and
  // logging "Maximum number of queries exceeded".)
  void renderer.resolveTimestampsAsync(TimestampQuery.COMPUTE);
  void renderer.resolveTimestampsAsync(TimestampQuery.RENDER);

  stats.end();
  stats.update();
  requestAnimationFrame(tick);
}

await loadSkybox();
document.getElementById('loading')?.remove();
requestAnimationFrame(tick);
