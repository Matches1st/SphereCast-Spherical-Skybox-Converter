import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessOutputMemoryRisk,
  detectCrossLayout,
  detectFaceFromFilename,
  formatOutputFilename,
  formatRobloxPropertyMap,
  generateExportReadme,
  getCrossSlots,
  MAX_IMAGE_DIM,
  MAX_SINGLE_DECOMPRESSED_BYTES,
  MAX_SINGLE_IMAGE_PIXELS,
  MAX_TOTAL_DECOMPRESSED_ZIP_BYTES,
  MAX_TOTAL_ZIP_PIXELS,
  MAX_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
  sliceCrossImage,
  validateCumulativeZipPixels,
  validateImageBounds,
  validateSourceFaces,
  validateZipArchiveSize,
  validateZipEntryBudget,
  validateZipEntryCount,
} from './io';
import {
  createDefaultSettings,
  FACE_ORDER,
  FaceName,
  RECOMMENDED_SPHERICAL_WARP_K,
  RgbaImage,
  SPHERICAL_WARP_PRESETS,
} from './types';

test('detectFaceFromFilename matches Roblox and standard cubemap naming conventions', () => {
  assert.equal(detectFaceFromFilename('Skybox_FRONT_V4.png').face, 'FRONT');
  assert.equal(detectFaceFromFilename('Skybox_UP_V7.png').face, 'UP');
  assert.equal(detectFaceFromFilename('SkyboxFt.png').face, 'FRONT');
  assert.equal(detectFaceFromFilename('sky_bk.jpg').face, 'BACK');
  assert.equal(detectFaceFromFilename('night_Lf.webp').face, 'LEFT');
  assert.equal(detectFaceFromFilename('folder/SkyboxRt.png').face, 'RIGHT');
  assert.equal(detectFaceFromFilename('sky_posx.png').face, 'LEFT');
  assert.equal(detectFaceFromFilename('sky_negz.png').face, 'BACK');
  assert.equal(detectFaceFromFilename('sky_+y.png').face, 'UP');
  assert.equal(detectFaceFromFilename('sky_-y.png').face, 'DOWN');
  assert.equal(detectFaceFromFilename('zenith_top.png').face, 'UP');
  assert.equal(detectFaceFromFilename('nadir_bottom.png').face, 'DOWN');
});

test('detectFaceFromFilename flags ambiguous or unknown filenames instead of guessing', () => {
  const ambiguous = detectFaceFromFilename('front_left_corner.png');
  assert.equal(ambiguous.face, null);
  assert.equal(ambiguous.confidence, 'ambiguous');

  const unknown = detectFaceFromFilename('skybox_tile_01.png');
  assert.equal(unknown.face, null);
  assert.equal(unknown.confidence, 'none');
});

test('detectCrossLayout identifies 4x3, 3x4, 6x1, and 1x6 layouts', () => {
  assert.equal(detectCrossLayout(4096, 3072), '4x3_horizontal');
  assert.equal(detectCrossLayout(3072, 4096), '3x4_vertical');
  assert.equal(detectCrossLayout(3072, 512), '6x1_strip');
  assert.equal(detectCrossLayout(512, 3072), '1x6_strip');
  assert.equal(detectCrossLayout(2048, 1024), null);
});

test('sliceCrossImage extracts 6 distinct tiles and rejects duplicate/missing face mappings', () => {
  const tileSize = 16;
  const W = tileSize * 4;
  const H = tileSize * 3;
  const data = new Uint8ClampedArray(W * H * 4);
  const { slots } = getCrossSlots('4x3_horizontal', 'roblox_v7');
  const assignments: Record<string, FaceName> = {};

  slots.forEach((slot, idx) => {
    assignments[slot.id] = slot.defaultFace;
    const marker = (idx + 1) * 30;
    for (let j = 0; j < tileSize; j++) {
      for (let i = 0; i < tileSize; i++) {
        const px = slot.col * tileSize + i;
        const py = slot.row * tileSize + j;
        const pIdx = (py * W + px) * 4;
        data[pIdx] = marker;
        data[pIdx + 1] = idx;
        data[pIdx + 2] = 200;
        data[pIdx + 3] = 255;
      }
    }
  });

  const sheet: RgbaImage = { width: W, height: H, data };
  const sliced = sliceCrossImage(sheet, '4x3_horizontal', assignments, 'roblox_v7');

  for (const face of FACE_ORDER) {
    assert.equal(sliced[face].width, tileSize);
    assert.equal(sliced[face].height, tileSize);
    assert.equal(sliced[face].data[2], 200);
  }

  // Duplicate face assignment leaves another face missing and must throw
  assert.throws(
    () => sliceCrossImage(sheet, '4x3_horizontal', { ...assignments, '1,0': 'FRONT' }, 'roblox_v7'),
    /Missing face assignment/
  );
});

test('validateSourceFaces reports non-square, size mismatch, alpha, and upscale notices', () => {
  const makeImg = (w: number, h: number, a = 255): RgbaImage => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = a;
    return { width: w, height: h, data };
  };

  const warnings = validateSourceFaces(
    {
      FRONT: makeImg(512, 512, 128),
      BACK: makeImg(512, 256),
      LEFT: makeImg(1024, 1024),
    },
    2048
  );

  const codes = new Set(warnings.map((w) => w.code));
  assert.ok(codes.has('non_square'));
  assert.ok(codes.has('size_mismatch'));
  assert.ok(codes.has('alpha_present'));
  assert.ok(codes.has('upscale_notice'));
});

test('ZIP and image safety limits accept valid 4K/8K assets and reject oversized inputs', () => {
  assert.doesNotThrow(() => validateZipArchiveSize(MAX_ZIP_BYTES));
  assert.throws(() => validateZipArchiveSize(MAX_ZIP_BYTES + 1), /safety limit/);

  assert.doesNotThrow(() => validateZipEntryCount(6));
  assert.throws(() => validateZipEntryCount(0), /no files/);
  assert.throws(() => validateZipEntryCount(MAX_ZIP_ENTRIES + 1), /too many files/);

  assert.doesNotThrow(() => validateZipEntryBudget('sky.png', MAX_SINGLE_DECOMPRESSED_BYTES, 0));
  assert.throws(
    () => validateZipEntryBudget('bomb.png', MAX_SINGLE_DECOMPRESSED_BYTES + 1, 0),
    /blocked for browser memory safety/
  );
  assert.throws(
    () => validateZipEntryBudget('sixth.png', 1024 * 1024, MAX_TOTAL_DECOMPRESSED_ZIP_BYTES),
    /total decompressed data limit/
  );

  // 8192x4096 2:1 panorama and 4096x4096 cubemap face are permitted
  assert.doesNotThrow(() => validateImageBounds(8192, 4096, 'pano.png'));
  assert.doesNotThrow(() => validateImageBounds(4096, 4096, 'face.png'));

  // >8192 dimension or >33.5MP single image (e.g. 8192x8192) is safely rejected
  assert.throws(() => validateImageBounds(MAX_IMAGE_DIM + 1, 1024, 'wide.png'), /maximum supported dimension/);
  assert.throws(() => validateImageBounds(8192, 8192, 'huge.png'), /pixel safety limit/);
  assert.ok(8192 * 4096 <= MAX_SINGLE_IMAGE_PIXELS);

  assert.doesNotThrow(() => validateCumulativeZipPixels(6 * 4096 * 4096));
  assert.throws(() => validateCumulativeZipPixels(MAX_TOTAL_ZIP_PIXELS + 1), /pixel budget/);
});

test('formatOutputFilename and formatRobloxPropertyMap emit clean sanitized Roblox mappings', () => {
  assert.equal(formatOutputFilename('PurpleNight', 'FRONT'), 'PurpleNight_FRONT.png');
  assert.equal(formatOutputFilename('My Sky/Pack!', 'UP'), 'My_Sky_Pack__UP.png');
  assert.equal(formatOutputFilename('   ', 'DOWN'), 'Skybox_DOWN.png');

  const lines = formatRobloxPropertyMap('Skybox').split('\n');
  assert.deepEqual(lines, [
    'SkyboxFt = Skybox_FRONT.png',
    'SkyboxBk = Skybox_BACK.png',
    'SkyboxLf = Skybox_LEFT.png',
    'SkyboxRt = Skybox_RIGHT.png',
    'SkyboxUp = Skybox_UP.png',
    'SkyboxDn = Skybox_DOWN.png',
  ]);
});

test('createDefaultSettings, spherical presets, and assessOutputMemoryRisk match expected specifications', () => {
  const defaults = createDefaultSettings();
  assert.equal(defaults.angularWarpK, RECOMMENDED_SPHERICAL_WARP_K);
  assert.equal(defaults.angularWarpK, -0.2);

  const presetMap = new Map(SPHERICAL_WARP_PRESETS.map((p) => [p.label, p.k]));
  assert.equal(presetMap.get('Recommended'), -0.2);
  assert.equal(presetMap.get('Neutral (V7)'), 0);
  assert.equal(presetMap.get('Round Sky'), -0.45);
  assert.equal(presetMap.get('Wide'), 0.25);

  const normal = assessOutputMemoryRisk(1024, 'bilinear', 1024);
  assert.equal(normal.level, 'normal');
  assert.equal(normal.warning, null);

  const elevated = assessOutputMemoryRisk(4096, 'bilinear', 1024);
  assert.equal(elevated.level, 'elevated');
  assert.ok(elevated.warning);

  const high = assessOutputMemoryRisk(4096, 'supersampled', 1024);
  assert.equal(high.level, 'high');
  assert.ok(high.estimatedMb > 400);
  assert.ok(high.warning?.includes('4× supersampled'));
});

test('generateExportReadme accurately frames 0-delta boundary match vs in-engine continuity', () => {
  const readme = generateExportReadme(
    'NightSky',
    {
      faceSize: 1024,
      convention: 'roblox',
      edgePairsChecked: 12,
      maxChannelDifference: 0,
      meanChannelDifference: 0,
      mismatchedPixelsTotal: 0,
      joins: [],
    },
    {
      seamBlendPreset: 'subtle',
      angularWarpK: -0.2,
      targetConvention: 'roblox',
    }
  );
  assert.ok(readme.includes('not a guarantee of invisible seams'));
  assert.ok(readme.includes('Angular latitude warp k: -0.20'));
});
