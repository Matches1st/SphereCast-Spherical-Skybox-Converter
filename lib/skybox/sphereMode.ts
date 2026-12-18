import {
  analyzeCubemapSeams,
  computeEdgeTopologies,
  CONVENTIONS,
  faceUVToRay,
  transformFaceImage,
} from './projection';
import {
  AlphaMode,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  MappingRotation,
  PatchBoundaryJoinReport,
  RgbaImage,
  SeamReport,
  SphereModeSettings,
  SpherePatchBoundaryReport,
} from './types';

// Exact sphere geometry constants from sphere(4).html & Sphere Mode specification
export const SPHERE_RADIUS = 1;
export const SPHERE_CAP_COS = 0.75;
export const SPHERE_CAP_LAT_RAD = Math.acos(SPHERE_CAP_COS); // 0.7227342478134157 rad
export const SPHERE_CAP_LAT_DEG = (SPHERE_CAP_LAT_RAD * 180) / Math.PI; // 41.40962210927086 deg
export const SPHERE_CAP_SIN = Math.sin(SPHERE_CAP_LAT_RAD); // sqrt(7) / 4
export const SPHERE_CAP_TAN = Math.tan(SPHERE_CAP_LAT_RAD); // sqrt(7) / 3
export const SPHERE_CAP_COLAT_RAD = Math.PI / 2 - SPHERE_CAP_LAT_RAD;
export const SPHERE_BELT_SECTOR_BOUNDARIES_DEG = [45, 135, 225, 315] as const;

export const SPHERE_HTML_CAMERA_CONSTANTS = {
  sphereRadius: 1,
  outsideDistance: 5,
  insideDistance: 0.01,
  orthoBaseHeight: 3.2,
  insideFovDeg: 104,
  cubeHalfEdge: 1 / Math.sqrt(3),
  defaultOutlineWidthPx: 3,
} as const;

export interface SphereBeltSectorInfo {
  face: 'FRONT' | 'LEFT' | 'BACK' | 'RIGHT';
  worldLabel: 'SOUTH' | 'EAST' | 'NORTH' | 'WEST';
  axisLabel: '+Z' | '+X' | '-Z' | '-X';
  centerDeg: 0 | 90 | 180 | 270;
  centerRad: number;
}

export const SPHERE_BELT_SECTORS: readonly SphereBeltSectorInfo[] = [
  { face: 'FRONT', worldLabel: 'SOUTH', axisLabel: '+Z', centerDeg: 0, centerRad: 0 },
  { face: 'LEFT', worldLabel: 'EAST', axisLabel: '+X', centerDeg: 90, centerRad: Math.PI / 2 },
  { face: 'BACK', worldLabel: 'NORTH', axisLabel: '-Z', centerDeg: 180, centerRad: Math.PI },
  { face: 'RIGHT', worldLabel: 'WEST', axisLabel: '-X', centerDeg: 270, centerRad: -Math.PI / 2 },
] as const;

export interface SphereViewPreset {
  id: 'top' | 'bottom' | 'north' | 'south' | 'east' | 'west';
  label: string;
  azimuthDeg: number;
  elevationDeg: number;
  face: FaceName;
}

export const SPHERE_VIEW_PRESETS: readonly SphereViewPreset[] = [
  { id: 'top', label: 'Top', azimuthDeg: 0, elevationDeg: 90, face: 'UP' },
  { id: 'bottom', label: 'Bottom', azimuthDeg: 0, elevationDeg: -90, face: 'DOWN' },
  { id: 'north', label: 'North', azimuthDeg: 180, elevationDeg: 0, face: 'BACK' },
  { id: 'south', label: 'South', azimuthDeg: 0, elevationDeg: 0, face: 'FRONT' },
  { id: 'east', label: 'East', azimuthDeg: 90, elevationDeg: 0, face: 'LEFT' },
  { id: 'west', label: 'West', azimuthDeg: 270, elevationDeg: 0, face: 'RIGHT' },
] as const;

export type QuaternionTuple = [number, number, number, number]; // [x, y, z, w]

const DEG_TO_RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [11, 14, 20];
}

/**
 * Wrap any angle in radians into [-PI, PI).
 */
export function wrapLongitudeRad(lonRad: number): number {
  const twoPi = 2 * Math.PI;
  let wrapped = ((lonRad + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (wrapped >= Math.PI) wrapped -= twoPi;
  return wrapped;
}

/**
 * Select the 90-degree spherical belt sector for an azimuth lon = atan2(x, z) in [-PI, PI).
 * FRONT = SOUTH (+Z, 0°), LEFT = EAST (+X, 90°), BACK = NORTH (-Z, 180°), RIGHT = WEST (-X, 270°/-90°).
 */
export function selectBeltSector(lonRad: number): {
  sector: SphereBeltSectorInfo;
  localLonRad: number;
} {
  const lon = wrapLongitudeRad(lonRad);
  const qtr = Math.PI / 4;
  if (lon >= -qtr && lon < qtr) {
    return { sector: SPHERE_BELT_SECTORS[0], localLonRad: lon };
  }
  if (lon >= qtr && lon < 3 * qtr) {
    return { sector: SPHERE_BELT_SECTORS[1], localLonRad: lon - Math.PI / 2 };
  }
  if (lon >= -3 * qtr && lon < -qtr) {
    return { sector: SPHERE_BELT_SECTORS[3], localLonRad: lon + Math.PI / 2 };
  }
  return {
    sector: SPHERE_BELT_SECTORS[2],
    localLonRad: lon >= 0 ? lon - Math.PI : lon + Math.PI,
  };
}

/**
 * Radial disk-to-square map: maps unit disk (dx, dy) with dx^2 + dy^2 <= 1 onto square [-1, 1]^2.
 * Preserves square perimeter at rho = 1 and maps diagonals cleanly.
 */
export function diskToSquare(dx: number, dy: number): [number, number] {
  const r = Math.hypot(dx, dy);
  if (r < 1e-12) return [0, 0];
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  if (m < 1e-12) return [0, 0];
  const scale = r / m;
  return [clamp(dx * scale, -1, 1), clamp(dy * scale, -1, 1)];
}

/**
 * Exact algebraic inverse of diskToSquare: maps square (sx, sy) in [-1, 1]^2 onto unit disk.
 */
export function squareToDisk(sx: number, sy: number): [number, number] {
  const r = Math.hypot(sx, sy);
  if (r < 1e-12) return [0, 0];
  const m = Math.max(Math.abs(sx), Math.abs(sy));
  const scale = m / r;
  return [sx * scale, sy * scale];
}

function axisAngleQuat(ax: number, ay: number, az: number, angleRad: number): QuaternionTuple {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

export function multiplyQuaternions(a: QuaternionTuple, b: QuaternionTuple): QuaternionTuple {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function invertUnitQuaternion(q: QuaternionTuple): QuaternionTuple {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [-q[0] / len, -q[1] / len, -q[2] / len, q[3] / len];
}

export function rotateVectorByQuaternion(
  v: [number, number, number],
  q: QuaternionTuple
): [number, number, number] {
  const [vx, vy, vz] = v;
  const [qx, qy, qz, qw] = q;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

/**
 * Canonical rigid 3D environment mapping quaternion: qMapping = qYaw(Y) * qPitch(X) * qRoll(Z).
 * When (yaw, pitch, roll) = (0, 0, 0), returns identity [0, 0, 0, 1].
 */
export function mappingRotationToQuaternion(rot: MappingRotation): QuaternionTuple {
  const qYaw = axisAngleQuat(0, 1, 0, rot.yawDeg * DEG_TO_RAD);
  const qPitch = axisAngleQuat(1, 0, 0, rot.pitchDeg * DEG_TO_RAD);
  const qRoll = axisAngleQuat(0, 0, 1, rot.rollDeg * DEG_TO_RAD);
  const q = multiplyQuaternions(multiplyQuaternions(qYaw, qPitch), qRoll);
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/**
 * Convert a view-space unit ray into unrotated source-shell space using dSource = inv(qMapping) * dView.
 */
export function mapViewDirToSourceDir(
  viewDir: [number, number, number],
  qMappingInv: QuaternionTuple
): [number, number, number] {
  return rotateVectorByQuaternion(viewDir, qMappingInv);
}

export interface SpherePatchSampleCoord {
  patchFace: FaceName;
  u: number; // [0, 1]
  v: number; // [0, 1]
  region: 'north_cap' | 'south_cap' | 'belt';
}

/**
 * Map a unit 3D direction in source-shell coordinates onto the 2-cap / 4-belt spherical shell UV.
 * - Polar caps: |lat| >= acos(0.75) (41.409622°), equidistant in colatitude with radial square-to-disk mapping.
 * - Belt: 4 x 90° azimuth sectors with gnomonic tangent u,v scaled to the cap boundary latitude.
 */
export function sphereDirToPatchCoord(
  dxIn: number,
  dyIn: number,
  dzIn: number
): SpherePatchSampleCoord {
  const len = Math.hypot(dxIn, dyIn, dzIn) || 1;
  const nx = dxIn / len;
  const ny = clamp(dyIn / len, -1, 1);
  const nz = dzIn / len;

  const lat = Math.asin(ny);
  const lon = Math.atan2(nx, nz); // +Z = 0, +X = +pi/2

  if (lat >= SPHERE_CAP_LAT_RAD) {
    const rho = clamp((Math.PI / 2 - lat) / SPHERE_CAP_COLAT_RAD, 0, 1);
    const px = rho * Math.sin(lon);
    const pz = rho * Math.cos(lon);
    // UP cap orientation matching Roblox UP (+u toward +Z FRONT, +v toward -X RIGHT)
    const [sx, sy] = diskToSquare(pz, -px);
    return {
      patchFace: 'UP',
      u: (sx + 1) * 0.5,
      v: (sy + 1) * 0.5,
      region: 'north_cap',
    };
  }

  if (lat <= -SPHERE_CAP_LAT_RAD) {
    const rho = clamp((Math.PI / 2 + lat) / SPHERE_CAP_COLAT_RAD, 0, 1);
    const px = rho * Math.sin(lon);
    const pz = rho * Math.cos(lon);
    // DOWN cap orientation matching Roblox DOWN (+u toward +Z FRONT, +v toward +X LEFT)
    const [sx, sy] = diskToSquare(pz, px);
    return {
      patchFace: 'DOWN',
      u: (sx + 1) * 0.5,
      v: (sy + 1) * 0.5,
      region: 'south_cap',
    };
  }

  const { sector, localLonRad } = selectBeltSector(lon);
  const tanLat = Math.tan(lat);
  const u = (Math.tan(localLonRad) + 1) * 0.5;
  const v = (SPHERE_CAP_TAN - tanLat) / (2 * SPHERE_CAP_TAN);
  return {
    patchFace: sector.face,
    u: clamp(u, 0, 1),
    v: clamp(v, 0, 1),
    region: 'belt',
  };
}

/**
 * Pure color-locked bilinear RGBA sampler (zero brightness/contrast/gamma/tone-mapping changes).
 * Uses exact corner-to-corner indexing (u * (width - 1), v * (height - 1)) matching golden output.
 */
export function sampleRgbaBilinearColorLocked(
  img: RgbaImage,
  u: number,
  v: number,
  alphaMode: AlphaMode = 'preserve',
  flattenBg: [number, number, number] = [11, 14, 20]
): [number, number, number, number] {
  const w = img.width;
  const h = img.height;
  const x = clamp(u, 0, 1) * Math.max(0, w - 1);
  const y = clamp(v, 0, 1) * Math.max(0, h - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;

  const d = img.data;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const r = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
  const g = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
  const b = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
  const a = d[i00 + 3] * w00 + d[i10 + 3] * w10 + d[i01 + 3] * w01 + d[i11 + 3] * w11;

  if (alphaMode === 'flatten') {
    const af = a / 255;
    return [
      r * af + flattenBg[0] * (1 - af),
      g * af + flattenBg[1] * (1 - af),
      b * af + flattenBg[2] * (1 - af),
      255,
    ];
  }

  return [r, g, b, a];
}

export function prepareSphereSourceFaces(
  sourceFaces: CubemapFaces,
  faceTransforms: SphereModeSettings['faceTransforms']
): CubemapFaces {
  const out = {} as CubemapFaces;
  for (const face of FACE_ORDER) {
    out[face] = transformFaceImage(sourceFaces[face], faceTransforms[face]);
  }
  return out;
}

/**
 * Sample the Sphere Mode 6-patch spherical shell along any view-space direction (x, y, z).
 */
export function sampleSphereModeDirection(
  preparedFaces: CubemapFaces,
  dir: [number, number, number],
  qMappingInv: QuaternionTuple,
  alphaMode: AlphaMode = 'preserve',
  flattenBg: [number, number, number] = [11, 14, 20]
): [number, number, number, number] {
  const srcDir = mapViewDirToSourceDir(dir, qMappingInv);
  const { patchFace, u, v } = sphereDirToPatchCoord(srcDir[0], srcDir[1], srcDir[2]);
  return sampleRgbaBilinearColorLocked(preparedFaces[patchFace], u, v, alphaMode, flattenBg);
}

/**
 * Render the 2:1 equirectangular spherical master directly from the 6-patch spherical shell.
 */
export function renderSphereModeEquirectangular(
  preparedFaces: CubemapFaces,
  width: number,
  height: number,
  settings: Pick<SphereModeSettings, 'alphaMode' | 'flattenColor' | 'mappingRotation'>,
  onProgress?: (p: number) => void
): RgbaImage {
  const out = new Uint8ClampedArray(width * height * 4);
  const flattenBg = parseHexRgb(settings.flattenColor);
  const qMappingInv = invertUnitQuaternion(
    mappingRotationToQuaternion(settings.mappingRotation)
  );
  const isIdentityQuat =
    Math.abs(qMappingInv[0]) < 1e-12 &&
    Math.abs(qMappingInv[1]) < 1e-12 &&
    Math.abs(qMappingInv[2]) < 1e-12;

  for (let py = 0; py < height; py++) {
    const phi = (0.5 - (py + 0.5) / height) * Math.PI;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const rowOff = py * width;

    for (let px = 0; px < width; px++) {
      const lambda = ((px + 0.5) / width - 0.5) * 2 * Math.PI;
      const vx = cosPhi * Math.sin(lambda);
      const vy = sinPhi;
      const vz = cosPhi * Math.cos(lambda);

      const srcDir: [number, number, number] = isIdentityQuat
        ? [vx, vy, vz]
        : mapViewDirToSourceDir([vx, vy, vz], qMappingInv);

      const { patchFace, u, v } = sphereDirToPatchCoord(srcDir[0], srcDir[1], srcDir[2]);
      const [r, g, b, a] = sampleRgbaBilinearColorLocked(
        preparedFaces[patchFace],
        u,
        v,
        settings.alphaMode,
        flattenBg
      );
      const idx = (rowOff + px) * 4;
      out[idx] = Math.round(r);
      out[idx + 1] = Math.round(g);
      out[idx + 2] = Math.round(b);
      out[idx + 3] = Math.round(a);
    }

    if (onProgress && (py & 31) === 0) {
      onProgress((py + 1) / height);
    }
  }
  onProgress?.(1);
  return { width, height, data: out };
}

const RGSS_OFFSETS: ReadonlyArray<[number, number]> = [
  [-0.375, -0.125],
  [0.125, -0.375],
  [0.375, 0.125],
  [-0.125, 0.375],
];

/**
 * Capture 6 standard 90-degree rectilinear perspective cubemap faces from exact sphere center.
 * Uses endpoint rays u = 2*i/(N-1) - 1, v = 1 - 2*j/(N-1) so adjacent output face borders
 * sample identical 3D rays and achieve exact 0-diff border parity.
 */
export function captureSphereModeCubemap(
  preparedFaces: CubemapFaces,
  settings: SphereModeSettings,
  onProgress?: (p: number) => void
): CubemapFaces {
  const N = settings.faceSize;
  const flattenBg = parseHexRgb(settings.flattenColor);
  const qMappingInv = invertUnitQuaternion(
    mappingRotationToQuaternion(settings.mappingRotation)
  );
  const isIdentityQuat =
    Math.abs(qMappingInv[0]) < 1e-12 &&
    Math.abs(qMappingInv[1]) < 1e-12 &&
    Math.abs(qMappingInv[2]) < 1e-12;
  const denom = Math.max(1, N - 1);
  const du = 2 / denom;
  const dv = -2 / denom;

  const out = {} as CubemapFaces;

  for (let fIdx = 0; fIdx < FACE_ORDER.length; fIdx++) {
    const face = FACE_ORDER[fIdx];
    const data = new Uint8ClampedArray(N * N * 4);
    const basis = CONVENTIONS[settings.targetConvention][face];

    for (let j = 0; j < N; j++) {
      const vCenter = 1 - (2 * j) / denom;
      const rowOff = j * N;

      for (let i = 0; i < N; i++) {
        const uCenter = (2 * i) / denom - 1;
        const idx = (rowOff + i) * 4;

        if (settings.quality === 'supersampled') {
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let sa = 0;
          for (let s = 0; s < 4; s++) {
            const u = clamp(uCenter + RGSS_OFFSETS[s][0] * du, -1, 1);
            const v = clamp(vCenter + RGSS_OFFSETS[s][1] * dv, -1, 1);
            const rx = basis.fx + u * basis.rx + v * basis.ux;
            const ry = basis.fy + u * basis.ry + v * basis.uy;
            const rz = basis.fz + u * basis.rz + v * basis.uz;
            const srcDir: [number, number, number] = isIdentityQuat
              ? [rx, ry, rz]
              : mapViewDirToSourceDir([rx, ry, rz], qMappingInv);
            const { patchFace, u: pu, v: pv } = sphereDirToPatchCoord(
              srcDir[0],
              srcDir[1],
              srcDir[2]
            );
            const rgba = sampleRgbaBilinearColorLocked(
              preparedFaces[patchFace],
              pu,
              pv,
              settings.alphaMode,
              flattenBg
            );
            sr += rgba[0];
            sg += rgba[1];
            sb += rgba[2];
            sa += rgba[3];
          }
          data[idx] = Math.round(sr * 0.25);
          data[idx + 1] = Math.round(sg * 0.25);
          data[idx + 2] = Math.round(sb * 0.25);
          data[idx + 3] = Math.round(sa * 0.25);
        } else {
          const rx = basis.fx + uCenter * basis.rx + vCenter * basis.ux;
          const ry = basis.fy + uCenter * basis.ry + vCenter * basis.uy;
          const rz = basis.fz + uCenter * basis.rz + vCenter * basis.uz;
          const srcDir: [number, number, number] = isIdentityQuat
            ? [rx, ry, rz]
            : mapViewDirToSourceDir([rx, ry, rz], qMappingInv);
          const { patchFace, u: pu, v: pv } = sphereDirToPatchCoord(
            srcDir[0],
            srcDir[1],
            srcDir[2]
          );
          const rgba = sampleRgbaBilinearColorLocked(
            preparedFaces[patchFace],
            pu,
            pv,
            settings.alphaMode,
            flattenBg
          );
          data[idx] = Math.round(rgba[0]);
          data[idx + 1] = Math.round(rgba[1]);
          data[idx + 2] = Math.round(rgba[2]);
          data[idx + 3] = Math.round(rgba[3]);
        }
      }
    }

    out[face] = { width: N, height: N, data };
    onProgress?.((fIdx + 1) / FACE_ORDER.length);
  }

  return out;
}

function sampleEdgePixelAlong(
  img: RgbaImage,
  edge: 'top' | 'bottom' | 'left' | 'right',
  t: number
): [number, number, number] {
  const x =
    edge === 'left'
      ? 0
      : edge === 'right'
      ? img.width - 1
      : Math.round(clamp(t, 0, 1) * (img.width - 1));
  const y =
    edge === 'top'
      ? 0
      : edge === 'bottom'
      ? img.height - 1
      : Math.round(clamp(t, 0, 1) * (img.height - 1));
  const idx = (y * img.width + x) * 4;
  return [img.data[idx], img.data[idx + 1], img.data[idx + 2]];
}

const ROBLOX_PATCH_JOINS = computeEdgeTopologies('roblox');

/**
 * Inspect the 12 touching patch boundaries where the 6 spherical source patches meet
 * (separate from output cubemap outer border validation).
 */
export function analyzeSpherePatchBoundaries(
  preparedFaces: CubemapFaces
): SpherePatchBoundaryReport {
  const joins: PatchBoundaryJoinReport[] = [];
  let maxChannelDifference = 0;
  let totalDiffSum = 0;
  let totalChannelCount = 0;
  let totalPixelsWithDiff = 0;

  for (const spec of ROBLOX_PATCH_JOINS) {
    const imgA = preparedFaces[spec.faceA];
    const imgB = preparedFaces[spec.faceB];
    const samples = Math.min(imgA.width, imgA.height, imgB.width, imgB.height);
    let edgeMax = 0;
    let edgeSum = 0;
    let pixelsWithDiff = 0;

    for (let k = 0; k < samples; k++) {
      const tA = samples > 1 ? k / (samples - 1) : 0;
      const tB = spec.reversed ? 1 - tA : tA;
      const [rA, gA, bA] = sampleEdgePixelAlong(imgA, spec.edgeA, tA);
      const [rB, gB, bB] = sampleEdgePixelAlong(imgB, spec.edgeB, tB);
      const dr = Math.abs(rA - rB);
      const dg = Math.abs(gA - gB);
      const db = Math.abs(bA - bB);
      const pxMax = Math.max(dr, dg, db);
      if (pxMax > 0) pixelsWithDiff++;
      if (pxMax > edgeMax) edgeMax = pxMax;
      edgeSum += dr + dg + db;
    }

    if (edgeMax > maxChannelDifference) maxChannelDifference = edgeMax;
    totalDiffSum += edgeSum;
    totalChannelCount += samples * 3;
    totalPixelsWithDiff += pixelsWithDiff;

    joins.push({
      id: `${spec.faceA}.${spec.edgeA}--${spec.faceB}.${spec.edgeB}`,
      patchA: spec.faceA,
      edgeA: spec.edgeA,
      patchB: spec.faceB,
      edgeB: spec.edgeB,
      reversed: spec.reversed,
      maxChannelDiff: edgeMax,
      meanChannelDiff: samples > 0 ? edgeSum / (samples * 3) : 0,
      pixelsWithDiff,
    });
  }

  return {
    boundaryPairsChecked: joins.length,
    maxChannelDifference,
    meanChannelDifference: totalChannelCount > 0 ? totalDiffSum / totalChannelCount : 0,
    totalPixelsWithDiff,
    joins,
  };
}

export interface SphereModePipelineResult {
  master: RgbaImage;
  outputFaces: CubemapFaces;
  seamReport: SeamReport;
  patchBoundaryReport: SpherePatchBoundaryReport;
}

export function convertSphereModePipeline(
  sourceFaces: CubemapFaces,
  settings: SphereModeSettings,
  hooks?: {
    onStage?: (stage: 'master' | 'faces' | 'seams', progress: number) => void;
    shouldCancel?: () => boolean;
  }
): SphereModePipelineResult {
  const prepared = prepareSphereSourceFaces(sourceFaces, settings.faceTransforms);

  const masterHeight =
    settings.quality === 'supersampled'
      ? Math.min(4096, Math.max(2048, settings.faceSize * 2))
      : Math.min(2048, Math.max(1024, settings.faceSize));
  const masterWidth = masterHeight * 2;

  if (hooks?.shouldCancel?.()) throw new Error('CANCELLED');
  const master = renderSphereModeEquirectangular(
    prepared,
    masterWidth,
    masterHeight,
    settings,
    (p) => hooks?.onStage?.('master', p)
  );

  if (hooks?.shouldCancel?.()) throw new Error('CANCELLED');
  const outputFaces = captureSphereModeCubemap(prepared, settings, (p) =>
    hooks?.onStage?.('faces', p)
  );

  if (hooks?.shouldCancel?.()) throw new Error('CANCELLED');
  hooks?.onStage?.('seams', 0.5);
  const seamReport = analyzeCubemapSeams(outputFaces, settings.targetConvention);
  const patchBoundaryReport = analyzeSpherePatchBoundaries(prepared);
  hooks?.onStage?.('seams', 1);

  return { master, outputFaces, seamReport, patchBoundaryReport };
}

export function buildPatchOutlineSegmentsWorld(): Array<Array<[number, number, number]>> {
  const segments: Array<Array<[number, number, number]>> = [];
  const capRadius = SPHERE_CAP_COS; // 0.75
  const capY = SPHERE_CAP_SIN; // sqrt(1 - 0.75^2)
  const capSteps = 96;

  // North & South cap latitude rings
  for (const sign of [1, -1]) {
    const ring: Array<[number, number, number]> = [];
    for (let i = 0; i <= capSteps; i++) {
      const a = (i / capSteps) * Math.PI * 2;
      ring.push([capRadius * Math.sin(a), sign * capY, capRadius * Math.cos(a)]);
    }
    segments.push(ring);
  }

  // Four meridian sector lines at 45, 135, 225, 315 deg spanning -alpha to +alpha
  const latSteps = 32;
  for (const deg of SPHERE_BELT_SECTOR_BOUNDARIES_DEG) {
    const lon = deg * DEG_TO_RAD;
    const sinLon = Math.sin(lon);
    const cosLon = Math.cos(lon);
    const arc: Array<[number, number, number]> = [];
    for (let i = 0; i <= latSteps; i++) {
      const lat = -SPHERE_CAP_LAT_RAD + (i / latSteps) * (2 * SPHERE_CAP_LAT_RAD);
      const c = Math.cos(lat);
      arc.push([c * sinLon, Math.sin(lat), c * cosLon]);
    }
    segments.push(arc);
  }

  return segments;
}

/**
 * Helper to verify that faceUVToRay and CONVENTIONS are linked for any preset lookup.
 */
export function getSpherePresetRay(
  face: FaceName,
  convention: SphereModeSettings['targetConvention'] = 'roblox'
): [number, number, number] {
  return faceUVToRay(face, 0, 0, convention);
}

/**
 * Exact algebraic inverse of sphereDirToPatchCoord:
 * maps (face, u, v) in [0, 1]^2 on a Sphere Mode source patch to its unit 3D sphere direction [x, y, z].
 */
export function patchPixelToSphereDir(
  face: FaceName,
  u: number,
  v: number
): [number, number, number] {
  if (face === 'UP') {
    const sx = u * 2 - 1;
    const sy = v * 2 - 1;
    const [pz, negPx] = squareToDisk(sx, sy);
    const px = -negPx;
    const rho = clamp(Math.hypot(px, pz), 0, 1);
    const lat = Math.PI / 2 - rho * SPHERE_CAP_COLAT_RAD;
    const cosLat = Math.cos(lat);
    if (rho < 1e-12) {
      return [0, 1, 0];
    }
    return [cosLat * (px / rho), Math.sin(lat), cosLat * (pz / rho)];
  }

  if (face === 'DOWN') {
    const sx = u * 2 - 1;
    const sy = v * 2 - 1;
    const [pz, px] = squareToDisk(sx, sy);
    const rho = clamp(Math.hypot(px, pz), 0, 1);
    const lat = -Math.PI / 2 + rho * SPHERE_CAP_COLAT_RAD;
    const cosLat = Math.cos(lat);
    if (rho < 1e-12) {
      return [0, -1, 0];
    }
    return [cosLat * (px / rho), Math.sin(lat), cosLat * (pz / rho)];
  }

  const centerRad =
    face === 'FRONT'
      ? 0
      : face === 'LEFT'
      ? Math.PI / 2
      : face === 'BACK'
      ? Math.PI
      : -Math.PI / 2;
  const localLon = Math.atan(u * 2 - 1);
  const lon = centerRad + localLon;
  const tanLat = SPHERE_CAP_TAN * (1 - 2 * v);
  const lat = Math.atan(tanLat);
  const cosLat = Math.cos(lat);
  return [cosLat * Math.sin(lon), Math.sin(lat), cosLat * Math.cos(lon)];
}

/**
 * Generate a 6-patch Sphere Mode directional calibration grid whose 30° latitude rings,
 * constant-width longitude meridians, horizon equator, and polar bullseyes align seamlessly
 * across the ±41.41° caps and 45°/135°/225°/315° belt seams on the 3D sphere.
 */
export function generateSphereCalibrationCubemap(size = 512): CubemapFaces {
  const faceColors: Record<FaceName, [number, number, number]> = {
    FRONT: [215, 74, 86],
    BACK: [34, 178, 198],
    LEFT: [46, 178, 112],
    RIGHT: [224, 146, 48],
    UP: [54, 92, 208],
    DOWN: [142, 86, 194],
  };

  const smoothAlpha = (dist: number, halfWidth: number, feather: number) => {
    if (dist >= halfWidth + feather) return 0;
    if (dist <= halfWidth) return 1;
    const t = (dist - halfWidth) / Math.max(1e-6, feather);
    return 1 - t * t * (3 - 2 * t);
  };

  const denom = Math.max(1, size - 1);
  const result = {} as CubemapFaces;

  for (const face of FACE_ORDER) {
    const data = new Uint8ClampedArray(size * size * 4);
    const [baseR, baseG, baseB] = faceColors[face];

    for (let j = 0; j < size; j++) {
      const v = size > 1 ? j / denom : 0.5;
      for (let i = 0; i < size; i++) {
        const u = size > 1 ? i / denom : 0.5;
        const [x, y, z] = patchPixelToSphereDir(face, u, v);

        const latRad = Math.asin(clamp(y, -1, 1));
        const lonRad = Math.atan2(x, z);
        const latDeg = (latRad * 180) / Math.PI;
        const lonDeg = (lonRad * 180) / Math.PI;

        // Smooth world-space directional lighting gradient
        const dirGlowR = 120 + 60 * x + 40 * y;
        const dirGlowG = 120 + 60 * y + 30 * z;
        const dirGlowB = 135 + 60 * z - 30 * x;

        let r = baseR * 0.62 + dirGlowR * 0.38;
        let g = baseG * 0.62 + dirGlowG * 0.38;
        let b = baseB * 0.62 + dirGlowB * 0.38;

        // Spherical 30° latitude circles and constant angular-width 30° meridians
        const latDist30 = Math.abs((((latDeg + 90) % 30) + 30) % 30 - 15);
        const distToLatLine = 15 - latDist30;
        const lonDist30 = Math.abs((((lonDeg + 180) % 30) + 30) % 30 - 15);
        const distToLonLine = (15 - lonDist30) * Math.max(0.18, Math.cos(latRad));

        const gridAlpha = Math.max(
          smoothAlpha(distToLatLine, 0.38, 0.45),
          smoothAlpha(distToLonLine, 0.38, 0.45)
        );
        if (gridAlpha > 0) {
          const blend = gridAlpha * 0.42;
          r = r * (1 - blend) + 245 * blend;
          g = g * (1 - blend) + 248 * blend;
          b = b * (1 - blend) + 255 * blend;
        }

        // Crisp golden-white Horizon Equator (lat = 0°)
        const eqAlpha = smoothAlpha(Math.abs(latDeg), 0.75, 0.65);
        if (eqAlpha > 0) {
          r = r * (1 - eqAlpha) + 250 * eqAlpha;
          g = g * (1 - eqAlpha) + 248 * eqAlpha;
          b = b * (1 - eqAlpha) + 225 * eqAlpha;
        }

        // Polar Zenith / Nadir bullseye marker
        const poleColatDeg = 90 - Math.abs(latDeg);
        const poleAlpha = smoothAlpha(poleColatDeg, 4.2, 1.0);
        if (poleAlpha > 0) {
          r = r * (1 - poleAlpha) + 240 * poleAlpha;
          g = g * (1 - poleAlpha) + 245 * poleAlpha;
          b = b * (1 - poleAlpha) + 255 * poleAlpha;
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

