import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCrossLayout,
  detectFaceFromFilename,
  formatOutputFilename,
  formatRobloxPropertyMap,
  getCrossSlots,
  sliceCrossImage,
  validateSourceFaces,
} from './io';
import { FACE_ORDER, FaceName, RgbaImage } from './types';

test('detectFaceFromFilename matches Roblox and standard cubemap naming conventions', () => {
  assert.equal(detectFaceFromFilename('Skybox_FRONT_V4.png').face, 'FRONT');
  assert.equal(detectFaceFromFilename('SkyboxFt.png').face, 'FRONT');
  assert.equal(detectFaceFromFilename('sky_bk.jpg').face, 'BACK');
  assert.equal(detectFaceFromFilename('night_Lf.webp').face, 'LEFT');
  assert.equal(detectFaceFromFilename('folder/SkyboxRt.png').face, 'RIGHT');
  assert.equal(detectFaceFromFilename('sky_posx.png').face, 'LEFT');
  assert.equal(detectFaceFromFilename('sky_negz.png').face, 'BACK');
  assert.equal(detectFaceFromFilename('zenith_up.png').face, 'UP');
  assert.equal(detectFaceFromFilename('nadir_dn.png').face, 'DOWN');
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

test('sliceCrossImage extracts 6 distinct tiles according to user assignments', () => {
  const tileSize = 16;
  const W = tileSize * 4;
  const H = tileSize * 3;
  const data = new Uint8ClampedArray(W * H * 4);
  const { slots } = getCrossSlots('4x3_horizontal', 'opengl_standard');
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
  const sliced = sliceCrossImage(sheet, '4x3_horizontal', assignments, 'opengl_standard');

  for (const face of FACE_ORDER) {
    assert.equal(sliced[face].width, tileSize);
    assert.equal(sliced[face].height, tileSize);
    assert.equal(sliced[face].data[2], 200);
  }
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

test('formatOutputFilename and formatRobloxPropertyMap emit clean Roblox mappings', () => {
  assert.equal(formatOutputFilename('PurpleNight', 'FRONT'), 'PurpleNight_FRONT.png');
  const map = formatRobloxPropertyMap('Skybox');
  assert.ok(map.includes('SkyboxFt = Skybox_FRONT.png'));
  assert.ok(map.includes('SkyboxDn = Skybox_DOWN.png'));
});
