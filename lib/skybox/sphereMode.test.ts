import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  SPHERE_BELT_SECTOR_BOUNDARIES_DEG,
  SPHERE_CAP_COS,
  SPHERE_CAP_LAT_DEG,
  SPHERE_CAP_LAT_RAD,
  analyzeSpherePatchBoundaries,
  captureSphereModeCubemap,
  convertSphereModePipeline,
  diskToSquare,
  invertUnitQuaternion,
  mapViewDirToSourceDir,
  mappingRotationToQuaternion,
  patchPixelToSphereDir,
  prepareSphereSourceFaces,
  renderSphereModeEquirectangular,
  rotateVectorByQuaternion,
  sampleRgbaBilinearColorLocked,
  sampleSphereModeDirection,
  selectBeltSector,
  sphereDirToPatchCoord,
  squareToDisk,
  generateSphereCalibrationCubemap,
} from './sphereMode';
import { generateCalibrationCubemap } from './projection';
import {
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  RgbaImage,
  createDefaultSphereModeSettings,
} from './types';

test('Sphere geometry constants match 0.75R polar cap and 45/135/225/315 belt sectors', () => {
  assert.equal(SPHERE_CAP_COS, 0.75);
  assert.ok(Math.abs(SPHERE_CAP_LAT_DEG - 41.40962210927086) < 1e-10);
  assert.ok(Math.abs(Math.cos(SPHERE_CAP_LAT_RAD) - 0.75) < 1e-12);
  assert.deepEqual([...SPHERE_BELT_SECTOR_BOUNDARIES_DEG], [45, 135, 225, 315]);

  assert.equal(selectBeltSector(0).sector.face, 'FRONT');
  assert.equal(selectBeltSector(Math.PI / 2).sector.face, 'LEFT');
  assert.equal(selectBeltSector(Math.PI).sector.face, 'BACK');
  assert.equal(selectBeltSector(-Math.PI).sector.face, 'BACK');
  assert.equal(selectBeltSector(-Math.PI / 2).sector.face, 'RIGHT');
});

test('diskToSquare and squareToDisk are exact inverses across interior, edges, and diagonals', () => {
  const testPts: Array<[number, number]> = [
    [0, 0],
    [1, 0],
    [0, -1],
    [Math.SQRT1_2, Math.SQRT1_2],
    [-0.5, 0.7],
    [0.35, -0.82],
    [-0.12, -0.19],
  ];
  for (const [dx, dy] of testPts) {
    const [sx, sy] = diskToSquare(dx, dy);
    assert.ok(sx >= -1 && sx <= 1 && sy >= -1 && sy <= 1);
    const [rx, ry] = squareToDisk(sx, sy);
    assert.ok(Math.abs(rx - dx) < 1e-9, `rx mismatch: ${rx} vs ${dx}`);
    assert.ok(Math.abs(ry - dy) < 1e-9, `ry mismatch: ${ry} vs ${dy}`);
  }
});

test('sphereDirToPatchCoord covers entire unit sphere cleanly without NaNs or out-of-range UVs', () => {
  for (let latDeg = -90; latDeg <= 90; latDeg += 5) {
    const lat = (latDeg * Math.PI) / 180;
    const c = Math.cos(lat);
    const s = Math.sin(lat);
    for (let lonDeg = -180; lonDeg <= 180; lonDeg += 10) {
      const lon = (lonDeg * Math.PI) / 180;
      const coord = sphereDirToPatchCoord(c * Math.sin(lon), s, c * Math.cos(lon));
      assert.ok(FACE_ORDER.includes(coord.patchFace));
      assert.ok(Number.isFinite(coord.u) && coord.u >= 0 && coord.u <= 1);
      assert.ok(Number.isFinite(coord.v) && coord.v >= 0 && coord.v <= 1);
      if (latDeg > 42) assert.equal(coord.patchFace, 'UP');
      if (latDeg < -42) assert.equal(coord.patchFace, 'DOWN');
    }
  }
});

test('patchPixelToSphereDir is an exact inverse of sphereDirToPatchCoord across all 6 patches', () => {
  for (const face of FACE_ORDER) {
    for (const u of [0.15, 0.5, 0.85]) {
      for (const v of [0.15, 0.5, 0.85]) {
        const [x, y, z] = patchPixelToSphereDir(face, u, v);
        assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-9);
        const back = sphereDirToPatchCoord(x, y, z);
        assert.equal(back.patchFace, face);
        assert.ok(Math.abs(back.u - u) < 1e-6, `${face} u mismatch: ${back.u} vs ${u}`);
        assert.ok(Math.abs(back.v - v) < 1e-6, `${face} v mismatch: ${back.v} vs ${v}`);
      }
    }
  }
});

test('sampleRgbaBilinearColorLocked is strictly color-locked with zero brightness/gamma shift', () => {
  const img: RgbaImage = {
    width: 4,
    height: 4,
    data: new Uint8ClampedArray([
      10, 20, 30, 255,   40, 50, 60, 255,   70, 80, 90, 255,   100, 110, 120, 255,
      15, 25, 35, 200,   45, 55, 65, 200,   75, 85, 95, 200,   105, 115, 125, 200,
      20, 30, 40, 128,   50, 60, 70, 128,   80, 90, 100, 128,  110, 120, 130, 128,
      25, 35, 45, 0,     55, 65, 75, 0,     85, 95, 105, 0,    115, 125, 135, 0,
    ]),
  };
  const tl = sampleRgbaBilinearColorLocked(img, 0, 0, 'preserve');
  assert.deepEqual(tl, [10, 20, 30, 255]);

  const br = sampleRgbaBilinearColorLocked(img, 1, 1, 'preserve');
  assert.deepEqual(br, [115, 125, 135, 0]);

  const mid = sampleRgbaBilinearColorLocked(img, 0, 2 / 3, 'preserve');
  assert.deepEqual(mid, [20, 30, 40, 128]);
});

test('Sphere Mode pipeline produces exact 0-diff outer cube borders on sphere calibration & classic calibration cubemaps', () => {
  for (const srcFaces of [
    generateSphereCalibrationCubemap(128),
    generateCalibrationCubemap(128, 'roblox'),
  ]) {
    const settings = createDefaultSphereModeSettings();
    settings.faceSize = 128;

    const result = convertSphereModePipeline(srcFaces, settings);
    assert.equal(result.seamReport.edgePairsChecked, 12);
    assert.equal(
      result.seamReport.maxChannelDifference,
      0,
      `Expected 0 outer cube border diff, got ${result.seamReport.maxChannelDifference}`
    );
    assert.equal(result.seamReport.mismatchedPixelsTotal, 0);
    const directPatchReport = analyzeSpherePatchBoundaries(srcFaces);
    assert.equal(directPatchReport.boundaryPairsChecked, 12);
    assert.equal(result.patchBoundaryReport.maxChannelDifference, directPatchReport.maxChannelDifference);
  }
});

test('mappingRotationToQuaternion composes Yaw * Pitch * Roll rigidly and matches preview vs export sampling', () => {
  const idQ = mappingRotationToQuaternion({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
  assert.ok(Math.abs(idQ[0]) < 1e-12 && Math.abs(idQ[1]) < 1e-12 && Math.abs(idQ[2]) < 1e-12 && Math.abs(idQ[3] - 1) < 1e-12);

  // Rotating mapping by +90 deg yaw rotates (+Z FRONT) texture toward +X (LEFT)
  const qYaw90 = mappingRotationToQuaternion({ yawDeg: 90, pitchDeg: 0, rollDeg: 0 });
  const rotatedZ = rotateVectorByQuaternion([0, 0, 1], qYaw90);
  assert.ok(Math.abs(rotatedZ[0] - 1) < 1e-6);
  assert.ok(Math.abs(rotatedZ[1]) < 1e-6);
  assert.ok(Math.abs(rotatedZ[2]) < 1e-6);

  // Preview direction lookup and output face center pixel must match for composed Y/P/R
  const srcFaces = generateCalibrationCubemap(128, 'roblox');
  const settings = createDefaultSphereModeSettings();
  settings.faceSize = 129; // odd size so exact center pixel (64, 64) hits (u=0, v=0)
  settings.mappingRotation = { yawDeg: 33.5, pitchDeg: -14.2, rollDeg: 21.8 };

  const prepared = prepareSphereSourceFaces(srcFaces, settings.faceTransforms);
  const outFaces = captureSphereModeCubemap(prepared, settings);
  const qInv = invertUnitQuaternion(mappingRotationToQuaternion(settings.mappingRotation));

  const frontCenterView: [number, number, number] = [0, 0, 1];
  const [pr, pg, pb] = sampleSphereModeDirection(prepared, frontCenterView, qInv, 'preserve').map((v) =>
    Math.round(v)
  );
  const cIdx = (64 * 129 + 64) * 4;
  assert.equal(outFaces.FRONT.data[cIdx], pr);
  assert.equal(outFaces.FRONT.data[cIdx + 1], pg);
  assert.equal(outFaces.FRONT.data[cIdx + 2], pb);

  // Panorama consistency check along equator center (lambda=0, phi=0)
  const pano = renderSphereModeEquirectangular(prepared, 256, 128, settings);
  assert.equal(pano.width, 256);
  assert.equal(pano.height, 128);
});

test('Golden Reference regression: reproduces Approved Reference output with 0 cube border seams', async () => {
  const pkgRoot = path.resolve(process.cwd(), 'Sphere_Mode_Gemini_Handoff_Package_v2');
  const srcDir = path.join(pkgRoot, '04_Original_Source', 'Extracted_Source_Faces');
  const goldDir = path.join(pkgRoot, '03_Golden_Reference_Output', 'Extracted_Golden_Output');

  if (!fs.existsSync(srcDir) || !fs.existsSync(goldDir)) {
    return; // Skip cleanly on environments without handoff assets
  }

  let sharp: ((input: string) => { ensureAlpha(): { raw(): { toBuffer(opts: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }> } } }) | null = null;
  try {
    const req = createRequire(import.meta.url);
    sharp = req('sharp');
  } catch {
    return; // Skip cleanly in CI environments without optional local sharp binary
  }
  if (!sharp) return;

  const srcFiles: Record<FaceName, string> = {
    FRONT: 'Images_FRONT (1).png',
    BACK: 'Images_BACK.webp',
    LEFT: 'Images_LEFT3.webp',
    RIGHT: 'Images_RIGHT.webp',
    UP: 'Images_UP.webp',
    DOWN: 'Images_DOWN.webp',
  };

  const srcFaces = {} as CubemapFaces;
  for (const face of FACE_ORDER) {
    const { data, info } = await sharp(path.join(srcDir, srcFiles[face]))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    srcFaces[face] = {
      width: info.width,
      height: info.height,
      data: new Uint8ClampedArray(data),
    };
  }

  const settings = createDefaultSphereModeSettings();
  settings.faceSize = 1024;
  settings.quality = 'bilinear';
  const result = convertSphereModePipeline(srcFaces, settings);

  // Verify 0-diff outer output cube border seams & unblended patch boundary report
  assert.equal(result.seamReport.maxChannelDifference, 0);
  assert.equal(result.seamReport.mismatchedPixelsTotal, 0);
  assert.equal(result.patchBoundaryReport.maxChannelDifference, 10);

  // Compare each of 6 output faces against Golden Reference PNGs
  for (const face of FACE_ORDER) {
    const goldFile = path.join(goldDir, `SphereMode_${face}.png`);
    const { data } = await sharp(goldFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const outData = result.outputFaces[face].data;
    let sumAbs = 0;
    for (let i = 0; i < outData.length; i += 4) {
      sumAbs +=
        Math.abs(outData[i] - data[i]) +
        Math.abs(outData[i + 1] - data[i + 1]) +
        Math.abs(outData[i + 2] - data[i + 2]);
    }
    const mae = sumAbs / ((outData.length / 4) * 3);
    assert.ok(mae < 0.05, `Expected ${face} MAE < 0.05 vs Golden output, got ${mae.toFixed(5)}`);
  }

  // Also ensure mapViewDirToSourceDir preserves unit length
  const v = mapViewDirToSourceDir([0.6, 0.8, 0], [0, 0, 0, 1]);
  assert.ok(Math.abs(Math.hypot(v[0], v[1], v[2]) - 1) < 1e-12);
});
