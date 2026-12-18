import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeCubemapSeams,
  applyAngularWarp,
  computeEdgeTopologies,
  conditionEquirectangularPoles,
  CONVENTIONS,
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
  transformFaceImage,
} from './projection';
import {
  createDefaultFaceTransforms,
  createDefaultSettings,
  FACE_ORDER,
  RgbaImage,
  SPHERICAL_WARP_PRESETS,
} from './types';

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

test('Roblox UP and DOWN face axis swaps and all 6 forward directions match exact specification', () => {
  assert.deepEqual(faceUVToRay('FRONT', 0, 0, 'roblox'), [0, 0, 1]);
  assert.deepEqual(faceUVToRay('BACK', 0, 0, 'roblox'), [0, 0, -1]);
  assert.deepEqual(faceUVToRay('LEFT', 0, 0, 'roblox'), [1, 0, 0]);
  assert.deepEqual(faceUVToRay('RIGHT', 0, 0, 'roblox'), [-1, 0, 0]);
  assert.deepEqual(faceUVToRay('UP', 0, 0, 'roblox'), [0, 1, 0]);
  assert.deepEqual(faceUVToRay('DOWN', 0, 0, 'roblox'), [0, -1, 0]);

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

test('computeEdgeTopologies finds all 12 unique edges across roblox, opengl, and unity conventions', () => {
  for (const conv of Object.keys(CONVENTIONS) as Array<keyof typeof CONVENTIONS>) {
    const joins = computeEdgeTopologies(conv);
    assert.equal(joins.length, 12, `Expected 12 unique joins for ${conv}`);
  }

  const joins = computeEdgeTopologies('roblox');
  const map = new Map(joins.map((j) => [j.id, j]));
  assert.equal(map.get('FRONT.top--UP.right')?.reversed, true);
  assert.equal(map.get('FRONT.bottom--DOWN.right')?.reversed, false);
  assert.equal(map.get('LEFT.top--UP.top')?.reversed, true);
  assert.equal(map.get('LEFT.bottom--DOWN.bottom')?.reversed, true);
  assert.equal(map.get('RIGHT.top--UP.bottom')?.reversed, false);
  assert.equal(map.get('RIGHT.bottom--DOWN.top')?.reversed, false);
  assert.equal(map.get('BACK.top--UP.left')?.reversed, false);
});

test('applyAngularWarp anchors horizon/poles, is identity at k=0, and strictly monotonic for all presets', () => {
  const presetKs = SPHERICAL_WARP_PRESETS.map((p) => p.k);
  for (const k of [-0.7, ...presetKs, 0.7]) {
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

  // Verify preset directional behavior at 45 deg north latitude
  const phi45 = Math.PI / 4;
  assert.equal(applyAngularWarp(phi45, 0), phi45);
  assert.ok(applyAngularWarp(phi45, -0.2) < phi45, 'Recommended (-0.20) expands overhead dome');
  assert.ok(
    applyAngularWarp(phi45, -0.45) < applyAngularWarp(phi45, -0.2),
    'Round Sky (-0.45) curves stronger than Recommended (-0.20)'
  );
  assert.ok(applyAngularWarp(phi45, 0.25) > phi45, 'Wide (+0.25) compresses toward horizon');
});

test('Full spherical pipeline produces 6 full square faces with 0 edge diff across all presets and reduces seams on tinted faces', () => {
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

  for (const preset of SPHERICAL_WARP_PRESETS) {
    const settings = createDefaultSettings();
    settings.seamBlendPreset = 'off';
    settings.seamBlendBand = 0;
    settings.angularWarpK = preset.k;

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
      assert.ok(tl > 30 && br > 30, `Corner of ${face} (${preset.label}) should have valid sky color`);
    }

    assert.equal(
      seamReport.maxChannelDifference,
      0,
      `Expected exact 0 max edge diff on ${preset.label}, got ${seamReport.maxChannelDifference}`
    );
    assert.equal(
      seamReport.mismatchedPixelsTotal,
      0,
      `Expected exact 0 mismatched edge pixels on ${preset.label}, got ${seamReport.mismatchedPixelsTotal}`
    );
  }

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

test('Horizontal panorama wrap seam and equirectangular-to-cubemap across +/-pi boundary are continuous', () => {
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

  // Check BACK face center (which straddles the lambda = +/-pi seam) stays smooth across center columns
  const outFaces = equirectangularToCubemap(master, 64, {
    convention: 'roblox',
    angularWarpK: 0,
  });
  const back = outFaces.BACK;
  const midRow = 32;
  const leftColIdx = (midRow * 64 + 31) * 4;
  const rightColIdx = (midRow * 64 + 32) * 4;
  for (let c = 0; c < 3; c++) {
    assert.ok(
      Math.abs(back.data[leftColIdx + c] - back.data[rightColIdx + c]) <= 12,
      'BACK face center across panorama wrap boundary should be continuous'
    );
  }
});

test('conditionEquirectangularPoles averages extreme polar rows and flattens alpha cleanly', () => {
  const W = 16;
  const H = 8;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < H; q++) {
    for (let p = 0; p < W; p++) {
      const idx = (q * W + p) * 4;
      data[idx] = p % 2 === 0 ? 100 : 200; // alternating noisy longitudes at poles
      data[idx + 1] = 120;
      data[idx + 2] = 180;
      data[idx + 3] = 255;
    }
  }
  const conditioned = conditionEquirectangularPoles({ width: W, height: H, data }, 'flatten', '#000000');
  // Row 0 and Row H-1 should be uniform across all longitudes (no pinwheel discontinuity)
  for (const row of [0, H - 1]) {
    const r0 = conditioned.data[row * W * 4];
    for (let p = 1; p < W; p++) {
      assert.equal(conditioned.data[(row * W + p) * 4], r0);
    }
  }
});

test('transformFaceImage rotates and flips pixels accurately', () => {
  const img: RgbaImage = {
    width: 2,
    height: 2,
    data: new Uint8ClampedArray([
      10, 0, 0, 255, // TL
      20, 0, 0, 255, // TR
      30, 0, 0, 255, // BL
      40, 0, 0, 255, // BR
    ]),
  };
  const flipH = transformFaceImage(img, { rotateDeg: 0, flipH: true, flipV: false });
  assert.deepEqual([flipH.data[0], flipH.data[4], flipH.data[8], flipH.data[12]], [20, 10, 40, 30]);

  const flipV = transformFaceImage(img, { rotateDeg: 0, flipH: false, flipV: true });
  assert.deepEqual([flipV.data[0], flipV.data[4], flipV.data[8], flipV.data[12]], [30, 40, 10, 20]);

  const rot90 = transformFaceImage(img, { rotateDeg: 90, flipH: false, flipV: false });
  assert.deepEqual([rot90.data[0], rot90.data[4], rot90.data[8], rot90.data[12]], [30, 10, 40, 20]);

  const rot180 = transformFaceImage(img, { rotateDeg: 180, flipH: false, flipV: false });
  assert.deepEqual([rot180.data[0], rot180.data[4], rot180.data[8], rot180.data[12]], [40, 30, 20, 10]);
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
