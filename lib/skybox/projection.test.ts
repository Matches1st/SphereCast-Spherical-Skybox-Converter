import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeCubemapSeams,
  applyAngularWarp,
  computeEdgeTopologies,
  convertCubemapPipeline,
  cubemapToEquirectangular,
  equirectAnglesToPixel,
  equirectAnglesToRay,
  equirectangularToCubemap,
  faceUVToRay,
  generateCalibrationCubemap,
  pixelToEquirectAngles,
  pixelToFaceUV,
  rayToCubemapFace,
  rayToEquirectAngles,
} from './projection';
import { createDefaultFaceTransforms, createDefaultSettings, FACE_ORDER } from './types';

test('pixelToFaceUV and faceUVToRay produce normalized unit vectors for all Roblox faces', () => {
  const N = 64;
  for (const face of FACE_ORDER) {
    for (const [i, j] of [[0, 0], [N - 1, 0], [0, N - 1], [N - 1, N - 1], [31, 32]]) {
      const { u, v } = pixelToFaceUV(i, j, N);
      const [x, y, z] = faceUVToRay(face, u, v, 'roblox');
      const len = Math.hypot(x, y, z);
      assert.ok(Math.abs(len - 1) < 1e-6, `Expected unit vector for ${face}, got length ${len}`);
    }
  }
});

test('Roblox UP and DOWN face axis swaps match exact specification', () => {
  // UP: (v, +1, u)
  const up = faceUVToRay('UP', 0.5, -0.25, 'roblox');
  const invLenUp = 1 / Math.hypot(-0.25, 1, 0.5);
  assert.ok(Math.abs(up[0] - -0.25 * invLenUp) < 1e-6);
  assert.ok(Math.abs(up[1] - 1 * invLenUp) < 1e-6);
  assert.ok(Math.abs(up[2] - 0.5 * invLenUp) < 1e-6);

  // DOWN: (-v, -1, u)
  const dn = faceUVToRay('DOWN', 0.5, -0.25, 'roblox');
  const invLenDn = 1 / Math.hypot(0.25, -1, 0.5);
  assert.ok(Math.abs(dn[0] - 0.25 * invLenDn) < 1e-6);
  assert.ok(Math.abs(dn[1] - -1 * invLenDn) < 1e-6);
  assert.ok(Math.abs(dn[2] - 0.5 * invLenDn) < 1e-6);
});

test('Equirectangular ray <-> angle <-> pixel coordinate round-trip is exact', () => {
  const W = 512;
  const H = 256;
  for (const [p, q] of [[0, 0], [255, 128], [511, 255], [100, 42]]) {
    const { lambda, phi } = pixelToEquirectAngles(p, q, W, H);
    const [x, y, z] = equirectAnglesToRay(lambda, phi);
    const back = rayToEquirectAngles(x, y, z);
    const px = equirectAnglesToPixel(back.lambda, back.phi, W, H);
    assert.ok(Math.abs(px.px - p) < 1e-5, `px mismatch: ${px.px} vs ${p}`);
    assert.ok(Math.abs(px.py - q) < 1e-5, `py mismatch: ${px.py} vs ${q}`);
  }
});

test('rayToCubemapFace inverts faceUVToRay for interior rays on all 6 faces', () => {
  for (const face of FACE_ORDER) {
    for (const u of [-0.8, 0, 0.65]) {
      for (const v of [-0.75, 0.1, 0.85]) {
        const [x, y, z] = faceUVToRay(face, u, v, 'roblox');
        const res = rayToCubemapFace(x, y, z, 'roblox');
        assert.equal(res.face, face);
        assert.ok(Math.abs(res.u - u) < 1e-6);
        assert.ok(Math.abs(res.v - v) < 1e-6);
      }
    }
  }
});

test('computeEdgeTopologies finds all 12 unique edges with accurate reversal flags', () => {
  const joins = computeEdgeTopologies('roblox');
  assert.equal(joins.length, 12);

  // Verify every join has matching 3D ray endpoints
  const map = new Map(joins.map((j) => [j.id, j]));
  assert.equal(map.get('FRONT.top--UP.right')?.reversed, true);
  assert.equal(map.get('FRONT.bottom--DOWN.right')?.reversed, false);
  assert.equal(map.get('LEFT.top--UP.top')?.reversed, true);
  assert.equal(map.get('LEFT.bottom--DOWN.bottom')?.reversed, true);
  assert.equal(map.get('RIGHT.top--UP.bottom')?.reversed, false);
  assert.equal(map.get('RIGHT.bottom--DOWN.top')?.reversed, false);
  assert.equal(map.get('BACK.top--UP.left')?.reversed, false);
});

test('applyAngularWarp anchors horizon/poles, is identity at k=0, and strictly monotonic', () => {
  for (const k of [-0.7, -0.35, 0, 0.35, 0.7]) {
    assert.ok(Math.abs(applyAngularWarp(0, k)) < 1e-12);
    assert.ok(Math.abs(applyAngularWarp(Math.PI / 2, k) - Math.PI / 2) < 1e-12);
    assert.ok(Math.abs(applyAngularWarp(-Math.PI / 2, k) + Math.PI / 2) < 1e-12);

    let prev = -Infinity;
    for (let deg = -90; deg <= 90; deg += 2) {
      const phi = (deg * Math.PI) / 180;
      const val = applyAngularWarp(phi, k);
      if (k === 0) {
        assert.ok(Math.abs(val - phi) < 1e-12);
      }
      assert.ok(val > prev, `Non-monotonic at k=${k}, deg=${deg}: ${val} <= ${prev}`);
      prev = val;
    }
  }
});

test('Full spherical pipeline produces 6 full square faces with <=2 edge diff on continuous sky and reduces seams on tinted faces', () => {
  const continuousSrc = {} as ReturnType<typeof generateCalibrationCubemap>;
  for (const face of FACE_ORDER) {
    const N = 128;
    const data = new Uint8ClampedArray(N * N * 4);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const { u, v } = pixelToFaceUV(i, j, N);
        const [x, y, z] = faceUVToRay(face, u, v, 'roblox');
        const idx = (j * N + i) * 4;
        data[idx] = Math.round(128 + 100 * x);
        data[idx + 1] = Math.round(128 + 100 * y);
        data[idx + 2] = Math.round(128 + 100 * z);
        data[idx + 3] = 255;
      }
    }
    continuousSrc[face] = { width: N, height: N, data };
  }

  const settings = createDefaultSettings();
  settings.seamBlendPreset = 'off';
  settings.seamBlendBand = 0;

  const { master, outputFaces, seamReport } = convertCubemapPipeline(continuousSrc, {
    ...settings,
    faceSize: 128 as unknown as 512,
  });

  assert.equal(master.width, 1024);
  assert.equal(master.height, 512);
  assert.equal(seamReport.edgePairsChecked, 12);

  for (const face of FACE_ORDER) {
    const out = outputFaces[face];
    assert.equal(out.width, 128);
    assert.equal(out.height, 128);
    for (let i = 3; i < out.data.length; i += 4) {
      assert.equal(out.data[i], 255);
    }
    const tl = out.data[0] + out.data[1] + out.data[2];
    const brIdx = (128 * 128 - 1) * 4;
    const br = out.data[brIdx] + out.data[brIdx + 1] + out.data[brIdx + 2];
    assert.ok(tl > 30 && br > 30, `Corner of ${face} should have valid sky color`);
  }

  assert.equal(
    seamReport.maxChannelDifference,
    0,
    `Expected exact 0 max edge diff on continuous sky, got ${seamReport.maxChannelDifference}`
  );
  assert.equal(
    seamReport.mismatchedPixelsTotal,
    0,
    `Expected exact 0 mismatched edge pixels, got ${seamReport.mismatchedPixelsTotal}`
  );

  const tinted = generateCalibrationCubemap(128, 'roblox');
  const rawReport = analyzeCubemapSeams(tinted, 'roblox');
  const blended = convertCubemapPipeline(tinted, {
    ...createDefaultSettings(),
    faceSize: 128 as unknown as 512,
    seamBlendPreset: 'medium',
    seamBlendBand: 0.06,
  });
  assert.ok(
    blended.seamReport.meanChannelDifference < rawReport.meanChannelDifference * 0.5,
    `Expected seam blending to cut mean edge difference by >50% (${blended.seamReport.meanChannelDifference} vs ${rawReport.meanChannelDifference})`
  );
});

test('Horizontal panorama wrap seam matches across left and right borders', () => {
  const src = generateCalibrationCubemap(64, 'roblox');
  const master = cubemapToEquirectangular(src, 256, 128, {
    convention: 'roblox',
    transforms: createDefaultFaceTransforms(),
    seamBlendBand: 0.025,
  });

  // Leftmost column p=0 and rightmost column p=255 represent adjacent longitudes near +/-pi
  let maxDiff = 0;
  for (let q = 8; q < 120; q++) {
    const leftIdx = (q * 256 + 0) * 4;
    const rightIdx = (q * 256 + 255) * 4;
    for (let c = 0; c < 3; c++) {
      maxDiff = Math.max(maxDiff, Math.abs(master.data[leftIdx + c] - master.data[rightIdx + c]));
    }
  }
  assert.ok(maxDiff <= 12, `Panorama wrap seam jump too large: ${maxDiff}`);
});

test('Round-trip cubemap -> panorama -> cubemap preserves face center colors accurately', () => {
  const src = generateCalibrationCubemap(64, 'roblox');
  const master = cubemapToEquirectangular(src, 512, 256, {
    convention: 'roblox',
    transforms: createDefaultFaceTransforms(),
    seamBlendBand: 0,
  });
  const back = equirectangularToCubemap(master, 64, {
    convention: 'roblox',
    angularWarpK: 0,
  });

  // Compare center 32x32 region of each face to verify identity & orientation
  for (const face of FACE_ORDER) {
    let sumDiff = 0;
    let count = 0;
    for (let j = 16; j < 48; j++) {
      for (let i = 16; i < 48; i++) {
        const idx = (j * 64 + i) * 4;
        for (let c = 0; c < 3; c++) {
          sumDiff += Math.abs(src[face].data[idx + c] - back[face].data[idx + c]);
          count++;
        }
      }
    }
    const meanDiff = sumDiff / count;
    assert.ok(meanDiff < 4.5, `Round-trip error too large on ${face}: ${meanDiff}`);
  }
});

test('Seam analyzer detects injected mismatch on a single edge', () => {
  const src = generateCalibrationCubemap(64, 'roblox');
  // Corrupt FRONT top edge
  for (let i = 0; i < 64; i++) {
    src.FRONT.data[i * 4] = 255;
    src.FRONT.data[i * 4 + 1] = 0;
    src.FRONT.data[i * 4 + 2] = 0;
  }
  const report = analyzeCubemapSeams(src, 'roblox');
  const frontTop = report.joins.find((j) => j.id === 'FRONT.top--UP.right');
  assert.ok(frontTop && frontTop.maxChannelDiff > 50);
  assert.ok(frontTop && frontTop.mismatchedPixels > 0);
});
