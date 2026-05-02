/**
 * FFT Ocean — GPU compute passes
 *
 * 1. horizontalFFT — evolves spectrum inline, row FFT (shared-memory butterfly)
 * 2. verticalFFT   — column FFT
 * 3. assembleMaps  — displacement/slopes → StorageTextures
 *
 * Output textures are sampled with hardware bilinear in the fragment shader.
 */

import {
  Fn, float, uint, vec2, vec4,
  instanceIndex, storage,
  workgroupId, invocationLocalIndex,
  workgroupArray, workgroupBarrier,
  sin, cos, sqrt, floor, max, abs,
  texture, textureStore, storageTexture,
} from 'three/tsl';

import {
  FFT_N, FFT_LOG_N, FFT_SIZE, NUM_CASCADES, NUM_SLICES,
  CASCADE_LENGTHS, DISP_LAYER_BASE, SLOPE_LAYER_BASE,
  initialSpectrumBuf, spectrumBuf,
  oceanArrayTex,
} from './fft-spectrum';

import {
  uTime, uFFTSpeed, uFFTGravity, uFFTRepeatTime, uFFTLambda,
} from './uniforms';

const initSpecSt = storage(initialSpectrumBuf, 'vec4', FFT_SIZE * NUM_CASCADES);
const specSt     = storage(spectrumBuf,        'vec4', FFT_SIZE * NUM_SLICES);

const oceanStNode = storageTexture(oceanArrayTex);

// ─── Inline spectrum evolution ──────────────────────────────────────────────
function evolveAndPack(
  px: any, py: any, cascade: number, subSlice: number,
  frameTime: any, halfN: any,
) {
  const ls = CASCADE_LENGTHS[cascade];
  const pixIdx = py.mul(uint(FFT_N)).add(px);
  const init = (initSpecSt.element(uint(cascade * FFT_SIZE).add(pixIdx)) as any);
  const h0r = float(init.x), h0i = float(init.y), h0cr = float(init.z), h0ci = float(init.w);

  const dk = float(2.0 * Math.PI / ls);
  const kx = float(px).sub(halfN).mul(dk);
  const ky = float(py).sub(halfN).mul(dk);
  const kMag = sqrt(kx.mul(kx).add(ky.mul(ky)));
  const kMagRcp = float(1.0).div(max(kMag, float(0.0001)));

  const w0 = float(2.0 * Math.PI).div(uFFTRepeatTime);
  const disp = floor(sqrt((uFFTGravity as any).mul(kMag)).div(w0)).mul(w0).mul(frameTime);
  const exR = cos(disp as any), exI = sin(disp as any);

  const htR = h0r.mul(exR).sub(h0i.mul(exI)).add(h0cr.mul(exR).add(h0ci.mul(exI)));
  const htI = h0r.mul(exI).add(h0i.mul(exR)).add(h0ci.mul(exR).sub(h0cr.mul(exI)));
  const ihR = htI.negate(), ihI = htR;

  if (subSlice === 0) {
    const dXr = ihR.mul(kx).mul(kMagRcp), dXi = ihI.mul(kx).mul(kMagRcp);
    const dYr = htR, dYi = htI;
    const dZr = ihR.mul(ky).mul(kMagRcp), dZi = ihI.mul(ky).mul(kMagRcp);
    const dZdxR = htR.negate().mul(kx).mul(ky).mul(kMagRcp);
    const dZdxI = htI.negate().mul(kx).mul(ky).mul(kMagRcp);
    return vec4(dXr.sub(dZi), dXi.add(dZr), dYr.sub(dZdxI), dYi.add(dZdxR));
  } else {
    const dYdxR = ihR.mul(kx), dYdxI = ihI.mul(kx);
    const dYdzR = ihR.mul(ky), dYdzI = ihI.mul(ky);
    const dXdxR = htR.negate().mul(kx).mul(kx).mul(kMagRcp);
    const dXdxI = htI.negate().mul(kx).mul(kx).mul(kMagRcp);
    const dZdzR = htR.negate().mul(ky).mul(ky).mul(kMagRcp);
    const dZdzI = htI.negate().mul(ky).mul(ky).mul(kMagRcp);
    return vec4(dYdxR.sub(dYdzI), dYdxI.add(dYdzR), dXdxR.sub(dZdzI), dXdxI.add(dZdzR));
  }
}

// ─── Butterfly FFT ──────────────────────────────────────────────────────────
function emitButterfly(buf0: any, buf1: any, tid: any) {
  let src = buf0, dst = buf1;
  for (let step = 0; step < FFT_LOG_N; step++) {
    const b = FFT_N >> (step + 1);
    const bN = uint(b);
    const w = bN.mul(tid.div(bN));
    const i = w.add(tid).bitAnd(uint(FFT_N - 1));
    const iPb = i.add(bN);
    const angle = float(2.0 * Math.PI / FFT_N).mul(float(w));
    const twR = cos(angle), twI = sin(angle);
    const u = src.element(i) as any, v = src.element(iPb) as any;
    (dst.element(tid) as any).assign(vec4(
      u.x.add(twR.mul(v.x).sub(twI.mul(v.y))),
      u.y.add(twR.mul(v.y).add(twI.mul(v.x))),
      u.z.add(twR.mul(v.z).sub(twI.mul(v.w))),
      u.w.add(twR.mul(v.w).add(twI.mul(v.z))),
    ));
    workgroupBarrier();
    [src, dst] = [dst, src];
  }
  return src;
}

// ─── Horizontal FFT (with inline spectrum evolution) ────────────────────────
const hFFTFn = Fn(() => {
  const row = (workgroupId as any).x;
  const tid = invocationLocalIndex;
  const buf0 = workgroupArray('vec4', FFT_N);
  const buf1 = workgroupArray('vec4', FFT_N);
  const halfN = float(FFT_N / 2);
  const frameTime = uTime.mul(uFFTSpeed);

  for (let slice = 0; slice < NUM_SLICES; slice++) {
    buf0.element(tid).assign(evolveAndPack(tid, row, Math.floor(slice / 2), slice % 2, frameTime, halfN));
    workgroupBarrier();
    const result = emitButterfly(buf0, buf1, tid);
    const globalIdx = uint(slice * FFT_SIZE).add(row.mul(uint(FFT_N))).add(tid);
    specSt.element(globalIdx).assign(result.element(tid));
    workgroupBarrier();
  }
});
export const horizontalFFTPass = (hFFTFn() as any).compute(FFT_N * FFT_N, [FFT_N]);

// ─── Vertical FFT ──────────────────────────────────────────────────────────
const vFFTFn = Fn(() => {
  const col = (workgroupId as any).x;
  const tid = invocationLocalIndex;
  const buf0 = workgroupArray('vec4', FFT_N);
  const buf1 = workgroupArray('vec4', FFT_N);

  for (let slice = 0; slice < NUM_SLICES; slice++) {
    const globalIdx = uint(slice * FFT_SIZE).add(tid.mul(uint(FFT_N))).add(col);
    buf0.element(tid).assign(specSt.element(globalIdx));
    workgroupBarrier();
    const result = emitButterfly(buf0, buf1, tid);
    specSt.element(globalIdx).assign(result.element(tid));
    workgroupBarrier();
  }
});
export const verticalFFTPass = (vFFTFn() as any).compute(FFT_N * FFT_N, [FFT_N]);

// ─── Assemble: spectrum → StorageTextures (4 cascades, 8 layers) ────────────
const assembleMapsFn = Fn(() => {
  const idx = instanceIndex;
  const px = idx.bitAnd(uint(FFT_N - 1));
  const py = idx.shiftRight(uint(FFT_LOG_N));
  const sign = float(1.0).sub(float(2.0).mul(float(px.add(py).bitAnd(uint(1)))));
  const texCoord = (vec2(px, py) as any);

  for (let i = 0; i < NUM_CASCADES; i++) {
    const raw0 = (specSt.element(uint(i * 2 * FFT_SIZE).add(idx)) as any);
    const raw1 = (specSt.element(uint((i * 2 + 1) * FFT_SIZE).add(idx)) as any);

    const hd = vec4(raw0.x.mul(sign), raw0.y.mul(sign), raw0.z.mul(sign), raw0.w.mul(sign));
    const hs = vec4(raw1.x.mul(sign), raw1.y.mul(sign), raw1.z.mul(sign), raw1.w.mul(sign));

    const dxdz  = vec2(hd.x, hd.y);
    const dydxz = vec2(hd.z, hd.w);
    const dyxyz = vec2(hs.x, hs.y);
    const dxxzz = vec2(hs.z, hs.w);

    const lam = uFFTLambda;

    const slopeX = dyxyz.x.div(float(1.0).add(abs(dxxzz.x.mul((lam as any).x))));
    const slopeY = dyxyz.y.div(float(1.0).add(abs(dxxzz.y.mul((lam as any).y))));

    textureStore(oceanStNode.depth(uint(DISP_LAYER_BASE + i)) as any, texCoord,
      vec4((lam as any).x.mul(dxdz.x), dydxz.x, (lam as any).y.mul(dxdz.y), float(0.0)),
    ).toWriteOnly();

    textureStore(oceanStNode.depth(uint(SLOPE_LAYER_BASE + i)) as any, texCoord,
      vec4(slopeX as any, slopeY as any, float(0.0), float(0.0)),
    ).toWriteOnly();
  }
});

export const assembleMapsPass = (assembleMapsFn() as any).compute(FFT_SIZE);

// ─── Sampling helpers (hardware bilinear via texture()) ─────────────────────
export function sampleDisplacement(origXZ: any) {
  let acc: any = vec4(0.0);
  for (let c = 0; c < NUM_CASCADES; c++) {
    const uv = vec2(float(origXZ.x).div(CASCADE_LENGTHS[c]), float(origXZ.y).div(CASCADE_LENGTHS[c]));
    acc = acc.add(texture(oceanArrayTex, uv).depth(uint(DISP_LAYER_BASE + c)));
  }
  return acc;
}

export function sampleAllSlopes(origXZ: any) {
  let acc: any = vec2(0.0);
  for (let c = 0; c < NUM_CASCADES; c++) {
    const uv = vec2(float(origXZ.x).div(CASCADE_LENGTHS[c]), float(origXZ.y).div(CASCADE_LENGTHS[c]));
    const s = texture(oceanArrayTex, uv).depth(uint(SLOPE_LAYER_BASE + c));
    acc = acc.add(vec2(s.x, s.y));
  }
  return acc;
}
