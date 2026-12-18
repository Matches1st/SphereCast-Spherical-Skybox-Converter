import {
  AlphaMode,
  ConventionId,
  ConversionSettings,
  CubemapFaces,
  EdgeJoinReport,
  EdgeSide,
  EdgeTopology,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  ResamplingQuality,
  RgbaImage,
  SeamReport,
} from './types';

export interface FaceBasis {
  fx: number; fy: number; fz: number; // forward (normal to face)
  rx: number; ry: number; rz: number; // right (+u)
  ux: number; uy: number; uz: number; // up (+v)
}

export const CONVENTIONS: Record<ConventionId, Record<FaceName, FaceBasis>> = {
  roblox: {
    FRONT: { fx: 0, fy: 0, fz: 1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 },
    BACK:  { fx: 0, fy: 0, fz: -1, rx: -1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 },
    LEFT:  { fx: 1, fy: 0, fz: 0, rx: 0, ry: 0, rz: -1, ux: 0, uy: 1, uz: 0 },
    RIGHT: { fx: -1, fy: 0, fz: 0, rx: 0, ry: 0, rz: 1, ux: 0, uy: 1, uz: 0 },
    UP:    { fx: 0, fy: 1, fz: 0, rx: 0, ry: 0, rz: 1, ux: 1, ry_unused: 0, uy: 0, uz: 0 } as FaceBasis,
    DOWN:  { fx: 0, fy: -1, fz: 0, rx: 0, ry: 0, rz: 1, ux: -1, uy: 0, uz: 0 },
  },
  opengl: {
    FRONT: { fx: 0, fy: 0, fz: 1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 },
    BACK:  { fx: 0, fy: 0, fz: -1, rx: -1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 },
    LEFT:  { fx: 1, fy: 0, fz: 0, rx: 0, ry: 0, rz: -1, ux: 0, uy: 1, uz: 0 },
    RIGHT: { fx: -1, fy: 0, fz: 0, rx: 0, ry: 0, rz: 1, ux: 0, uy: 1, uz: 0 },
    UP:    { fx: 0, fy: 1, fz: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 0, uz: -1 },
    DOWN:  { fx: 0, fy: -1, fz: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 0, uz: 1 },
  },
  unity: {
    FRONT: { fx: 0, fy: 0, fz: 1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 },
    BACK:  { fx: 0, fy: 0, fz: -1, rx: -1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 },
    LEFT:  { fx: 1, fy: 0, fz: 0, rx: 0, ry: 0, rz: -1, ux: 0, uy: 1, uz: 0 },
    RIGHT: { fx: -1, fy: 0, fz: 0, rx: 0, ry: 0, rz: 1, ux: 0, uy: 1, uz: 0 },
    UP:    { fx: 0, fy: 1, fz: 0, rx: -1, ry: 0, rz: 0, ux: 0, uy: 0, uz: 1 },
    DOWN:  { fx: 0, fy: -1, fz: 0, rx: -1, ry: 0, rz: 0, ux: 0, uy: 0, uz: -1 },
  },
};

// Clean up any extra property on UP above
CONVENTIONS.roblox.UP = { fx: 0, fy: 1, fz: 0, rx: 0, ry: 0, rz: 1, ux: 1, uy: 0, uz: 0 };

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) || 0;
    const g = parseInt(clean[1] + clean[1], 16) || 0;
    const b = parseInt(clean[2] + clean[2], 16) || 0;
    return [r, g, b];
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return [11, 14, 20];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/**
 * Pixel center coordinates (u, v) on a square face of size N x N.
 * u: -1 (left) to +1 (right)
 * v: +1 (top) to -1 (bottom)
 */
export function pixelToFaceUV(i: number, j: number, size: number): { u: number; v: number } {
  return {
    u: (2 * (i + 0.5)) / size - 1,
    v: 1 - (2 * (j + 0.5)) / size,
  };
}

/**
 * Unnormalized ray -> normalized unit vector (x, y, z) for a face and (u, v).
 */
export function faceUVToRay(
  face: FaceName,
  u: number,
  v: number,
  convention: ConventionId = 'roblox'
): [number, number, number] {
  const b = CONVENTIONS[convention][face];
  const x = b.fx + u * b.rx + v * b.ux;
  const y = b.fy + u * b.ry + v * b.uy;
  const z = b.fz + u * b.rz + v * b.uz;
  const invR = 1 / Math.hypot(x, y, z);
  return [x * invR, y * invR, z * invR];
}

/**
 * Normalized direction (x, y, z) -> equirectangular longitude lambda [-pi, +pi] and latitude phi [-pi/2, +pi/2].
 */
export function rayToEquirectAngles(x: number, y: number, z: number): { lambda: number; phi: number } {
  return {
    lambda: Math.atan2(x, z),
    phi: Math.asin(clamp(y, -1, 1)),
  };
}

/**
 * Equirectangular angles (lambda, phi) -> continuous pixel coordinates (px, py) on W x H panorama.
 */
export function equirectAnglesToPixel(
  lambda: number,
  phi: number,
  width: number,
  height: number
): { px: number; py: number } {
  return {
    px: (lambda / (2 * Math.PI) + 0.5) * width - 0.5,
    py: (0.5 - phi / Math.PI) * height - 0.5,
  };
}

/**
 * Panorama pixel center (p, q) -> longitude lambda and latitude phi.
 */
export function pixelToEquirectAngles(
  p: number,
  q: number,
  width: number,
  height: number
): { lambda: number; phi: number } {
  return {
    lambda: 2 * Math.PI * ((p + 0.5) / width - 0.5),
    phi: Math.PI * (0.5 - (q + 0.5) / height),
  };
}

/**
 * Spherical angles (lambda, phi) -> unit direction vector (x, y, z).
 */
export function equirectAnglesToRay(lambda: number, phi: number): [number, number, number] {
  const cosPhi = Math.cos(phi);
  return [
    Math.sin(lambda) * cosPhi,
    Math.sin(phi),
    Math.cos(lambda) * cosPhi,
  ];
}

/**
 * Validated monotonic angular latitude warp:
 * g(phi; k) = phi + (k / 2) * sin(2 * phi)
 * - g(0; k) = 0 (horizon anchored)
 * - g(±pi/2; k) = ±pi/2 (poles anchored)
 * - g(phi; 0) = phi (identity)
 * - g'(phi; k) = 1 + k * cos(2 * phi) > 0 for all k in [-0.7, +0.7]
 */
export const ANGULAR_WARP_MIN = -0.7;
export const ANGULAR_WARP_MAX = 0.7;

export function applyAngularWarp(phiOutput: number, k: number): number {
  const clampedK = clamp(k, ANGULAR_WARP_MIN, ANGULAR_WARP_MAX);
  if (clampedK === 0) return phiOutput;
  const warped = phiOutput + 0.5 * clampedK * Math.sin(2 * phiOutput);
  return clamp(warped, -Math.PI / 2, Math.PI / 2);
}

/**
 * Inverse map a unit direction (x, y, z) to the dominant cubemap face and local (u, v) coordinates.
 */
export function rayToCubemapFace(
  x: number,
  y: number,
  z: number,
  convention: ConventionId = 'roblox'
): { face: FaceName; u: number; v: number } {
  const bases = CONVENTIONS[convention];
  let bestFace: FaceName = 'FRONT';
  let bestDot = -Infinity;

  for (let idx = 0; idx < FACE_ORDER.length; idx++) {
    const f = FACE_ORDER[idx];
    const b = bases[f];
    const d = x * b.fx + y * b.fy + z * b.fz;
    if (d > bestDot) {
      bestDot = d;
      bestFace = f;
    }
  }

  const b = bases[bestFace];
  const invD = bestDot > 1e-9 ? 1 / bestDot : 1;
  return {
    face: bestFace,
    u: (x * b.rx + y * b.ry + z * b.rz) * invD,
    v: (x * b.ux + y * b.uy + z * b.uz) * invD,
  };
}

/**
 * Transform normalized texture coordinates (s, t) in [0, 1]^2 according to user orientation edits.
 */
export function applyFaceTransformST(
  s: number,
  t: number,
  transform?: FaceTransform
): { s: number; t: number } {
  if (!transform) return { s, t };
  let sx = transform.flipH ? 1 - s : s;
  let sy = transform.flipV ? 1 - t : t;
  switch (transform.rotateDeg) {
    case 90:
      return { s: sy, t: 1 - sx };
    case 180:
      return { s: 1 - sx, t: 1 - sy };
    case 270:
      return { s: 1 - sy, t: sx };
    default:
      return { s: sx, t: sy };
  }
}

/**
 * Materialize an RgbaImage with a FaceTransform applied (used for UI previews & orientation editor).
 */
export function transformFaceImage(img: RgbaImage, transform: FaceTransform): RgbaImage {
  if (transform.rotateDeg === 0 && !transform.flipH && !transform.flipV) {
    return img;
  }
  const { width: W, height: H, data } = img;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) {
    const tOut = (j + 0.5) / H;
    for (let i = 0; i < W; i++) {
      const sOut = (i + 0.5) / W;
      const { s, t } = applyFaceTransformST(sOut, tOut, transform);
      const sx = clamp(Math.floor(s * W), 0, W - 1);
      const sy = clamp(Math.floor(t * H), 0, H - 1);
      const srcIdx = (sy * W + sx) * 4;
      const dstIdx = (j * W + i) * 4;
      out[dstIdx] = data[srcIdx];
      out[dstIdx + 1] = data[srcIdx + 1];
      out[dstIdx + 2] = data[srcIdx + 2];
      out[dstIdx + 3] = data[srcIdx + 3];
    }
  }
  return { width: W, height: H, data: out };
}

function sampleClampedBilinear(
  data: Uint8ClampedArray,
  W: number,
  H: number,
  px: number,
  py: number,
  out: [number, number, number, number]
): void {
  const x0 = clamp(Math.floor(px), 0, W - 1);
  const y0 = clamp(Math.floor(py), 0, H - 1);
  const x1 = clamp(x0 + 1, 0, W - 1);
  const y1 = clamp(y0 + 1, 0, H - 1);
  const fx = clamp(px - x0, 0, 1);
  const fy = clamp(py - y0, 0, 1);

  const i00 = (y0 * W + x0) * 4;
  const i10 = (y0 * W + x1) * 4;
  const i01 = (y1 * W + x0) * 4;
  const i11 = (y1 * W + x1) * 4;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  out[0] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
  out[1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
  out[2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
  out[3] = data[i00 + 3] * w00 + data[i10 + 3] * w10 + data[i01 + 3] * w01 + data[i11 + 3] * w11;
}

function sampleEquirectBilinear(
  data: Uint8ClampedArray,
  W: number,
  H: number,
  px: number,
  py: number,
  out: [number, number, number, number]
): void {
  const x0f = Math.floor(px);
  const y0f = Math.floor(py);
  const fx = px - x0f;
  const fy = clamp(py - y0f, 0, 1);

  const x0 = ((x0f % W) + W) % W;
  const x1 = (x0 + 1) % W;
  const y0 = clamp(y0f, 0, H - 1);
  const y1 = clamp(y0f + 1, 0, H - 1);

  const i00 = (y0 * W + x0) * 4;
  const i10 = (y0 * W + x1) * 4;
  const i01 = (y1 * W + x0) * 4;
  const i11 = (y1 * W + x1) * 4;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  out[0] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
  out[1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
  out[2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
  out[3] = data[i00 + 3] * w00 + data[i10 + 3] * w10 + data[i01 + 3] * w01 + data[i11 + 3] * w11;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Sample a direction (x, y, z) from 6 cubemap faces, with optional narrow seam blending
 * across neighboring faces near cube boundaries.
 */
function sampleCubemapDirection(
  faces: CubemapFaces,
  x: number,
  y: number,
  z: number,
  convention: ConventionId,
  transforms: Record<FaceName, FaceTransform>,
  seamBand: number,
  outRgba: [number, number, number, number],
  scratchRgba: [number, number, number, number]
): void {
  const bases = CONVENTIONS[convention];

  if (seamBand <= 1e-6) {
    // Fast deterministic single-face lookup
    const { face, u, v } = rayToCubemapFace(x, y, z, convention);
    const img = faces[face];
    const s0 = clamp((u + 1) * 0.5, 0, 1);
    const t0 = clamp((1 - v) * 0.5, 0, 1);
    const { s, t } = applyFaceTransformST(s0, t0, transforms[face]);
    const px = s * Math.max(0, img.width - 1);
    const py = t * Math.max(0, img.height - 1);
    sampleClampedBilinear(img.data, img.width, img.height, px, py, outRgba);
    return;
  }

  let accR = 0;
  let accG = 0;
  let accB = 0;
  let accA = 0;
  let weightSum = 0;

  for (let fIdx = 0; fIdx < 6; fIdx++) {
    const face = FACE_ORDER[fIdx];
    const b = bases[face];
    const denom = x * b.fx + y * b.fy + z * b.fz;
    if (denom <= 0.1) continue;

    const u = (x * b.rx + y * b.ry + z * b.rz) / denom;
    const v = (x * b.ux + y * b.uy + z * b.uz) / denom;
    const maxAbs = Math.max(Math.abs(u), Math.abs(v));
    const margin = 1 - maxAbs; // >0 inside face, 0 on edge, <0 outside face

    if (margin <= -seamBand) continue;

    const w = margin >= seamBand ? 1 : smoothstep(-seamBand, seamBand, margin);
    if (w <= 0) continue;

    const img = faces[face];
    const s0 = clamp((clamp(u, -1, 1) + 1) * 0.5, 0, 1);
    const t0 = clamp((1 - clamp(v, -1, 1)) * 0.5, 0, 1);
    const { s, t } = applyFaceTransformST(s0, t0, transforms[face]);
    const px = s * Math.max(0, img.width - 1);
    const py = t * Math.max(0, img.height - 1);
    sampleClampedBilinear(img.data, img.width, img.height, px, py, scratchRgba);

    accR += scratchRgba[0] * w;
    accG += scratchRgba[1] * w;
    accB += scratchRgba[2] * w;
    accA += scratchRgba[3] * w;
    weightSum += w;
  }

  if (weightSum > 0) {
    const inv = 1 / weightSum;
    outRgba[0] = accR * inv;
    outRgba[1] = accG * inv;
    outRgba[2] = accB * inv;
    outRgba[3] = accA * inv;
  } else {
    // Fallback to deterministic dominant face
    const { face, u, v } = rayToCubemapFace(x, y, z, convention);
    const img = faces[face];
    const s0 = clamp((u + 1) * 0.5, 0, 1);
    const t0 = clamp((1 - v) * 0.5, 0, 1);
    const { s, t } = applyFaceTransformST(s0, t0, transforms[face]);
    sampleClampedBilinear(
      img.data,
      img.width,
      img.height,
      s * Math.max(0, img.width - 1),
      t * Math.max(0, img.height - 1),
      outRgba
    );
  }
}

/**
 * Reconstruct a 2:1 equirectangular spherical master panorama from 6 cubemap faces.
 */
export function cubemapToEquirectangular(
  faces: CubemapFaces,
  masterWidth: number,
  masterHeight: number,
  options: {
    convention: ConventionId;
    transforms: Record<FaceName, FaceTransform>;
    seamBlendBand: number;
    quality?: ResamplingQuality;
    alphaMode?: AlphaMode;
    flattenColor?: string;
    onProgress?: (fraction: number) => void;
    shouldCancel?: () => boolean;
  }
): RgbaImage {
  const {
    convention,
    transforms,
    seamBlendBand,
    quality = 'bilinear',
    alphaMode = 'preserve',
    flattenColor = '#0B0E14',
    onProgress,
    shouldCancel,
  } = options;

  const data = new Uint8ClampedArray(masterWidth * masterHeight * 4);
  const [bgR, bgG, bgB] = parseHexColor(flattenColor);
  const rgba: [number, number, number, number] = [0, 0, 0, 255];
  const scratch: [number, number, number, number] = [0, 0, 0, 255];

  const subOffsets = quality === 'supersampled' ? [-0.25, 0.25] : [0];
  const subCount = subOffsets.length * subOffsets.length;
  const invSub = 1 / subCount;

  for (let q = 0; q < masterHeight; q++) {
    if (shouldCancel && q % 32 === 0 && shouldCancel()) {
      throw new Error('CANCELLED');
    }
    if (onProgress && q % 64 === 0) {
      onProgress(q / masterHeight);
    }

    for (let p = 0; p < masterWidth; p++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < subOffsets.length; sy++) {
        const phi = Math.PI * (0.5 - (q + 0.5 + subOffsets[sy]) / masterHeight);
        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);

        for (let sx = 0; sx < subOffsets.length; sx++) {
          const lambda = 2 * Math.PI * ((p + 0.5 + subOffsets[sx]) / masterWidth - 0.5);
          const x = Math.sin(lambda) * cosPhi;
          const y = sinPhi;
          const z = Math.cos(lambda) * cosPhi;

          sampleCubemapDirection(
            faces,
            x,
            y,
            z,
            convention,
            transforms,
            seamBlendBand,
            rgba,
            scratch
          );
          rSum += rgba[0];
          gSum += rgba[1];
          bSum += rgba[2];
          aSum += rgba[3];
        }
      }

      const idx = (q * masterWidth + p) * 4;
      let r = rSum * invSub;
      let g = gSum * invSub;
      let b = bSum * invSub;
      let a = aSum * invSub;

      if (alphaMode === 'flatten') {
        const alpha = a / 255;
        r = r * alpha + bgR * (1 - alpha);
        g = g * alpha + bgG * (1 - alpha);
        b = b * alpha + bgB * (1 - alpha);
        a = 255;
      }

      data[idx] = Math.round(r);
      data[idx + 1] = Math.round(g);
      data[idx + 2] = Math.round(b);
      data[idx + 3] = Math.round(a);
    }
  }

  onProgress?.(1);
  return { width: masterWidth, height: masterHeight, data };
}

/**
 * Smooth polar cap rows on an uploaded raw 2:1 equirectangular panorama so that
 * converging longitudes at the north/south poles never create a pinwheel artifact.
 */
export function conditionEquirectangularPoles(
  pano: RgbaImage,
  alphaMode: AlphaMode = 'preserve',
  flattenColor = '#0B0E14'
): RgbaImage {
  const { width: W, height: H, data } = pano;
  const out = new Uint8ClampedArray(data);
  const [bgR, bgG, bgB] = parseHexColor(flattenColor);

  if (alphaMode === 'flatten') {
    for (let i = 0; i < out.length; i += 4) {
      const a = out[i + 3] / 255;
      out[i] = Math.round(out[i] * a + bgR * (1 - a));
      out[i + 1] = Math.round(out[i + 1] * a + bgG * (1 - a));
      out[i + 2] = Math.round(out[i + 2] * a + bgB * (1 - a));
      out[i + 3] = 255;
    }
  }

  // Average the extreme polar rows (row 0 and row H-1) across longitude,
  // and gently blend rows 1 and H-2 toward the polar mean to eliminate pinwheel discontinuities.
  const poleRows = [0, H - 1];
  for (const row of poleRows) {
    let r = 0, g = 0, b = 0, a = 0;
    const base = row * W * 4;
    for (let p = 0; p < W; p++) {
      const idx = base + p * 4;
      r += out[idx];
      g += out[idx + 1];
      b += out[idx + 2];
      a += out[idx + 3];
    }
    const meanR = r / W;
    const meanG = g / W;
    const meanB = b / W;
    const meanA = a / W;
    for (let p = 0; p < W; p++) {
      const idx = base + p * 4;
      out[idx] = Math.round(meanR);
      out[idx + 1] = Math.round(meanG);
      out[idx + 2] = Math.round(meanB);
      out[idx + 3] = Math.round(meanA);
    }
    const adjRow = row === 0 ? 1 : H - 2;
    if (adjRow > 0 && adjRow < H - 1) {
      const adjBase = adjRow * W * 4;
      for (let p = 0; p < W; p++) {
        const idx = adjBase + p * 4;
        out[idx] = Math.round(out[idx] * 0.5 + meanR * 0.5);
        out[idx + 1] = Math.round(out[idx + 1] * 0.5 + meanG * 0.5);
        out[idx + 2] = Math.round(out[idx + 2] * 0.5 + meanB * 0.5);
        out[idx + 3] = Math.round(out[idx + 3] * 0.5 + meanA * 0.5);
      }
    }
  }

  return { width: W, height: H, data: out };
}

/**
 * Project a 2:1 equirectangular spherical master into 6 square cubemap faces.
 */
export function equirectangularToCubemap(
  master: RgbaImage,
  faceSize: number,
  options: {
    convention: ConventionId;
    angularWarpK: number;
    quality?: ResamplingQuality;
    alphaMode?: AlphaMode;
    flattenColor?: string;
    onProgress?: (fraction: number) => void;
    shouldCancel?: () => boolean;
  }
): CubemapFaces {
  const {
    convention,
    angularWarpK,
    quality = 'bilinear',
    alphaMode = 'preserve',
    flattenColor = '#0B0E14',
    onProgress,
    shouldCancel,
  } = options;

  const { width: W, height: H, data: mData } = master;
  const bases = CONVENTIONS[convention];
  const [bgR, bgG, bgB] = parseHexColor(flattenColor);
  const rgba: [number, number, number, number] = [0, 0, 0, 255];

  const denomSize = Math.max(1, faceSize - 1);
  const subOffsetsBase = quality === 'supersampled' ? [-0.25, 0.25] : [0];
  const singleOffset = [0];

  const result = {} as CubemapFaces;

  for (let fIdx = 0; fIdx < FACE_ORDER.length; fIdx++) {
    const face = FACE_ORDER[fIdx];
    const b = bases[face];
    const outData = new Uint8ClampedArray(faceSize * faceSize * 4);

    for (let j = 0; j < faceSize; j++) {
      if (shouldCancel && j % 32 === 0 && shouldCancel()) {
        throw new Error('CANCELLED');
      }
      if (onProgress && j % 64 === 0) {
        onProgress((fIdx + j / faceSize) / 6);
      }

      const isBorderY = j === 0 || j === faceSize - 1;

      for (let i = 0; i < faceSize; i++) {
        const isBorder = isBorderY || i === 0 || i === faceSize - 1;
        // Border pixels evaluate exact endpoint rays (u/v = ±1) so adjoining cube edges match bit-for-bit
        const subOffsets = isBorder ? singleOffset : subOffsetsBase;
        const invSub = 1 / (subOffsets.length * subOffsets.length);

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let aSum = 0;

        for (let sy = 0; sy < subOffsets.length; sy++) {
          const v = faceSize > 1 ? 1 - (2 * (j + subOffsets[sy])) / denomSize : 0;
          for (let sx = 0; sx < subOffsets.length; sx++) {
            const u = faceSize > 1 ? (2 * (i + subOffsets[sx])) / denomSize - 1 : 0;

            const rx = b.fx + u * b.rx + v * b.ux;
            const ry = b.fy + u * b.ry + v * b.uy;
            const rz = b.fz + u * b.rz + v * b.uz;
            const invR = 1 / Math.hypot(rx, ry, rz);
            const x = rx * invR;
            const y = ry * invR;
            const z = rz * invR;

            const lambda = Math.atan2(x, z);
            const phiOut = Math.asin(clamp(y, -1, 1));
            const phiSrc = applyAngularWarp(phiOut, angularWarpK);

            const px = (lambda / (2 * Math.PI) + 0.5) * W - 0.5;
            const py = (0.5 - phiSrc / Math.PI) * H - 0.5;

            sampleEquirectBilinear(mData, W, H, px, py, rgba);
            rSum += rgba[0];
            gSum += rgba[1];
            bSum += rgba[2];
            aSum += rgba[3];
          }
        }

        const idx = (j * faceSize + i) * 4;
        let r = rSum * invSub;
        let g = gSum * invSub;
        let bCol = bSum * invSub;
        let a = aSum * invSub;

        if (alphaMode === 'flatten') {
          const alpha = a / 255;
          r = r * alpha + bgR * (1 - alpha);
          g = g * alpha + bgG * (1 - alpha);
          bCol = bCol * alpha + bgB * (1 - alpha);
          a = 255;
        }

        outData[idx] = Math.round(r);
        outData[idx + 1] = Math.round(g);
        outData[idx + 2] = Math.round(bCol);
        outData[idx + 3] = Math.round(a);
      }
    }

    result[face] = { width: faceSize, height: faceSize, data: outData };
  }

  onProgress?.(1);
  return result;
}

/**
 * Compute all 12 unique cube edge-join topologies directly from the convention's 3D ray definitions.
 */
export function computeEdgeTopologies(convention: ConventionId = 'roblox'): EdgeTopology[] {
  const edgeSides: EdgeSide[] = ['top', 'bottom', 'left', 'right'];

  function edgeEndpoints(face: FaceName, side: EdgeSide): [[number, number, number], [number, number, number]] {
    switch (side) {
      case 'top':
        return [faceUVToRay(face, -1, 1, convention), faceUVToRay(face, 1, 1, convention)];
      case 'bottom':
        return [faceUVToRay(face, -1, -1, convention), faceUVToRay(face, 1, -1, convention)];
      case 'left':
        return [faceUVToRay(face, -1, 1, convention), faceUVToRay(face, -1, -1, convention)];
      case 'right':
        return [faceUVToRay(face, 1, 1, convention), faceUVToRay(face, 1, -1, convention)];
    }
  }

  function closeVec(a: [number, number, number], b: [number, number, number]): boolean {
    return (
      Math.abs(a[0] - b[0]) < 1e-4 &&
      Math.abs(a[1] - b[1]) < 1e-4 &&
      Math.abs(a[2] - b[2]) < 1e-4
    );
  }

  const allEdges: {
    face: FaceName;
    side: EdgeSide;
    p0: [number, number, number];
    p1: [number, number, number];
  }[] = [];

  for (const face of FACE_ORDER) {
    for (const side of edgeSides) {
      const [p0, p1] = edgeEndpoints(face, side);
      allEdges.push({ face, side, p0, p1 });
    }
  }

  const used = new Set<number>();
  const joins: EdgeTopology[] = [];

  for (let a = 0; a < allEdges.length; a++) {
    if (used.has(a)) continue;
    for (let b = a + 1; b < allEdges.length; b++) {
      if (used.has(b)) continue;
      if (allEdges[a].face === allEdges[b].face) continue;

      const ea = allEdges[a];
      const eb = allEdges[b];
      if (closeVec(ea.p0, eb.p0) && closeVec(ea.p1, eb.p1)) {
        used.add(a);
        used.add(b);
        joins.push({
          id: `${ea.face}.${ea.side}--${eb.face}.${eb.side}`,
          faceA: ea.face,
          edgeA: ea.side,
          faceB: eb.face,
          edgeB: eb.side,
          reversed: false,
        });
        break;
      } else if (closeVec(ea.p0, eb.p1) && closeVec(ea.p1, eb.p0)) {
        used.add(a);
        used.add(b);
        joins.push({
          id: `${ea.face}.${ea.side}--${eb.face}.${eb.side}`,
          faceA: ea.face,
          edgeA: ea.side,
          faceB: eb.face,
          edgeB: eb.side,
          reversed: true,
        });
        break;
      }
    }
  }

  return joins;
}

function extractEdgeStrip(img: RgbaImage, side: EdgeSide): Uint8ClampedArray {
  const N = img.width;
  const strip = new Uint8ClampedArray(N * 4);
  for (let k = 0; k < N; k++) {
    let i = 0;
    let j = 0;
    if (side === 'top') {
      i = k;
      j = 0;
    } else if (side === 'bottom') {
      i = k;
      j = N - 1;
    } else if (side === 'left') {
      i = 0;
      j = k;
    } else {
      i = N - 1;
      j = k;
    }
    const srcIdx = (j * N + i) * 4;
    const dstIdx = k * 4;
    strip[dstIdx] = img.data[srcIdx];
    strip[dstIdx + 1] = img.data[srcIdx + 1];
    strip[dstIdx + 2] = img.data[srcIdx + 2];
    strip[dstIdx + 3] = img.data[srcIdx + 3];
  }
  return strip;
}

/**
 * Analyze all 12 unique edge joins of a 6-face cubemap under the selected convention.
 */
export function analyzeCubemapSeams(
  faces: CubemapFaces,
  convention: ConventionId = 'roblox'
): SeamReport {
  const topologies = computeEdgeTopologies(convention);
  const N = faces.FRONT.width;

  let globalMaxDiff = 0;
  let globalDiffSum = 0;
  let globalChannelCount = 0;
  let mismatchedPixelsTotal = 0;

  const joins: EdgeJoinReport[] = topologies.map((topo) => {
    const stripA = extractEdgeStrip(faces[topo.faceA], topo.edgeA);
    const rawStripB = extractEdgeStrip(faces[topo.faceB], topo.edgeB);
    const stripB = new Uint8ClampedArray(N * 4);
    const diffStrip = new Uint8Array(N * 3);

    let maxDiff = 0;
    let diffSum = 0;
    let mismatched = 0;

    for (let k = 0; k < N; k++) {
      const bk = topo.reversed ? N - 1 - k : k;
      const idxA = k * 4;
      const idxB = bk * 4;
      stripB[idxA] = rawStripB[idxB];
      stripB[idxA + 1] = rawStripB[idxB + 1];
      stripB[idxA + 2] = rawStripB[idxB + 2];
      stripB[idxA + 3] = rawStripB[idxB + 3];

      const dR = Math.abs(stripA[idxA] - stripB[idxA]);
      const dG = Math.abs(stripA[idxA + 1] - stripB[idxA + 1]);
      const dB = Math.abs(stripA[idxA + 2] - stripB[idxA + 2]);
      diffStrip[k * 3] = dR;
      diffStrip[k * 3 + 1] = dG;
      diffStrip[k * 3 + 2] = dB;

      const pxMax = Math.max(dR, dG, dB);
      if (pxMax > 0) mismatched++;
      if (pxMax > maxDiff) maxDiff = pxMax;
      diffSum += dR + dG + dB;
    }

    if (maxDiff > globalMaxDiff) globalMaxDiff = maxDiff;
    globalDiffSum += diffSum;
    globalChannelCount += N * 3;
    mismatchedPixelsTotal += mismatched;

    return {
      ...topo,
      maxChannelDiff: maxDiff,
      meanChannelDiff: diffSum / (N * 3),
      mismatchedPixels: mismatched,
      stripA,
      stripB,
      diffStrip,
    };
  });

  return {
    faceSize: N,
    convention,
    edgePairsChecked: joins.length,
    maxChannelDifference: globalMaxDiff,
    meanChannelDifference: globalChannelCount > 0 ? globalDiffSum / globalChannelCount : 0,
    mismatchedPixelsTotal,
    joins,
  };
}

/**
 * Full deterministic conversion pipeline from 6 cubemap faces -> spherical master -> 6 output faces + seam report.
 */
export function convertCubemapPipeline(
  sourceFaces: CubemapFaces,
  settings: ConversionSettings,
  options?: {
    onStage?: (stage: 'master' | 'faces' | 'seams', progress: number) => void;
    shouldCancel?: () => boolean;
  }
): {
  master: RgbaImage;
  outputFaces: CubemapFaces;
  seamReport: SeamReport;
} {
  const maxSourceH = Math.max(
    settings.faceSize,
    ...FACE_ORDER.map((f) => sourceFaces[f].height)
  );
  const masterHeight =
    settings.quality === 'supersampled'
      ? clamp(maxSourceH * 2, 1024, 4096)
      : clamp(maxSourceH, 512, 2048);
  const masterWidth = masterHeight * 2;

  const master = cubemapToEquirectangular(sourceFaces, masterWidth, masterHeight, {
    convention: settings.sourceConvention,
    transforms: settings.faceTransforms,
    seamBlendBand: settings.seamBlendBand,
    quality: settings.quality,
    alphaMode: settings.alphaMode,
    flattenColor: settings.flattenColor,
    onProgress: (p) => options?.onStage?.('master', p),
    shouldCancel: options?.shouldCancel,
  });

  const outputFaces = equirectangularToCubemap(master, settings.faceSize, {
    convention: settings.targetConvention,
    angularWarpK: settings.angularWarpK,
    quality: settings.quality,
    alphaMode: settings.alphaMode,
    flattenColor: settings.flattenColor,
    onProgress: (p) => options?.onStage?.('faces', p),
    shouldCancel: options?.shouldCancel,
  });

  options?.onStage?.('seams', 0);
  const seamReport = analyzeCubemapSeams(outputFaces, settings.targetConvention);
  options?.onStage?.('seams', 1);

  return { master, outputFaces, seamReport };
}

/**
 * Generate a crisp synthetic directional calibration skybox with color-coded faces,
 * spherical latitude/longitude grids, horizon band, and zenith/nadir compass markers.
 * front=coral/red, back=cyan, left=emerald, right=amber, up=cobalt, down=plum/gold.
 */
export function generateCalibrationCubemap(
  size = 256,
  convention: ConventionId = 'roblox'
): CubemapFaces {
  const faceColors: Record<FaceName, [number, number, number]> = {
    FRONT: [215, 74, 86],
    BACK: [34, 178, 198],
    LEFT: [46, 178, 112],
    RIGHT: [224, 146, 48],
    UP: [54, 92, 208],
    DOWN: [142, 86, 194],
  };

  const result = {} as CubemapFaces;

  for (const face of FACE_ORDER) {
    const data = new Uint8ClampedArray(size * size * 4);
    const [baseR, baseG, baseB] = faceColors[face];

    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const { u, v } = pixelToFaceUV(i, j, size);
        const [x, y, z] = faceUVToRay(face, u, v, convention);
        const { lambda, phi } = rayToEquirectAngles(x, y, z);

        // Smooth directional gradient + crisp spherical lat/lon grid
        const latDeg = (phi * 180) / Math.PI;
        const lonDeg = (lambda * 180) / Math.PI;

        const isHorizon = Math.abs(latDeg) < 1.2;
        const isLatLine = Math.abs(((latDeg + 90) % 30) - 15) > 14.3;
        const isLonLine = Math.abs(((lonDeg + 180) % 30) - 15) > 14.3;
        const isCubeBorder = Math.abs(u) > 0.96 || Math.abs(v) > 0.96;

        // Directional compass gradient across world space so edges match continuously!
        const dirGlowR = 120 + 60 * x + 40 * y;
        const dirGlowG = 120 + 60 * y + 30 * z;
        const dirGlowB = 135 + 60 * z - 30 * x;

        let r = baseR * 0.62 + dirGlowR * 0.38;
        let g = baseG * 0.62 + dirGlowG * 0.38;
        let b = baseB * 0.62 + dirGlowB * 0.38;

        // Subtle spherical grid lines
        if (isLatLine || isLonLine) {
          r = r * 0.65 + 245 * 0.35;
          g = g * 0.65 + 248 * 0.35;
          b = b * 0.65 + 255 * 0.35;
        }

        // Bright horizon equator ring
        if (isHorizon) {
          r = 250;
          g = 248;
          b = 225;
        }

        // North/South pole bullseye
        if (Math.abs(latDeg) > 85) {
          r = 240;
          g = 245;
          b = 255;
        }

        // Subtle border frame marker
        if (isCubeBorder) {
          r = r * 0.8 + 255 * 0.2;
          g = g * 0.8 + 255 * 0.2;
          b = b * 0.8 + 255 * 0.2;
        }

        const idx = (j * size + i) * 4;
        data[idx] = clamp(Math.round(r), 0, 255);
        data[idx + 1] = clamp(Math.round(g), 0, 255);
        data[idx + 2] = clamp(Math.round(b), 0, 255);
        data[idx + 3] = 255;
      }
    }

    result[face] = { width: size, height: size, data };
  }

  return result;
}
