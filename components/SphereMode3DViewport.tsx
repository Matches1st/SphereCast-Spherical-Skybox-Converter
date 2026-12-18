'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import {
  AlertTriangle,
  Box,
  Compass,
  Eye,
  EyeOff,
  Globe,
  Grid,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Pause,
  Play,
  RotateCcw,
  Scan,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Tag,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CONVENTIONS,
  equirectAnglesToPixel,
  faceUVToRay,
  rayToEquirectAngles,
  transformFaceImage,
} from '@/lib/skybox/projection';
import { CrossPresetOrder, getCrossSlots } from '@/lib/skybox/io';
import {
  SPHERE_BELT_SECTOR_BOUNDARIES_DEG,
  SPHERE_CAP_LAT_DEG,
  SPHERE_CAP_LAT_RAD,
  SPHERE_HTML_CAMERA_CONSTANTS,
  SPHERE_VIEW_PRESETS,
  invertUnitQuaternion,
  mappingRotationToQuaternion,
  prepareSphereSourceFaces,
  renderSphereModeEquirectangular,
  rotateVectorByQuaternion,
} from '@/lib/skybox/sphereMode';
import {
  AlphaMode,
  ConventionId,
  CrossLayoutId,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  MappingRotation,
  ROBLOX_PROPERTY_MAP,
  RgbaImage,
} from '@/lib/skybox/types';

export type SphereViewportMode =
  | 'outside_sphere'
  | 'inside_sphere'
  | 'outside_cube'
  | 'inside_cube'
  | 'before_after'
  | 'panorama'
  | 'cube_net';

export type SphereBeforeAfterLayout = 'side_by_side' | 'wipe';

/**
 * Typed extension hook for optional future 4-stage pipeline visualization.
 */
export type SpherePipelineStage =
  | 'source_faces'
  | 'sphere_shell'
  | 'capture_rays'
  | 'output_cube';

interface SphereMode3DViewportProps {
  sourceFaces: CubemapFaces | null;
  sourceTransforms: Record<FaceName, FaceTransform>;
  outputFaces: CubemapFaces | null;
  master?: RgbaImage | null;
  targetConvention: ConventionId;
  mappingRotation: MappingRotation;
  alphaMode?: AlphaMode;
  flattenColor?: string;
  filenamePrefix?: string;
  isStale: boolean;
  onApplyReproject?: () => void;
  viewTargetRequest: { yawDeg: number; pitchDeg: number; nonce: number } | null;
  highlightedJoinId: string | null;
}

interface StickerFaceSpec {
  id: 'top' | 'bottom' | 'north' | 'south' | 'east' | 'west';
  faceName: FaceName;
  label: string;
  normal: { x: number; y: number; z: number };
  right: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
}

const STICKER_FACES: readonly StickerFaceSpec[] = [
  {
    id: 'top',
    faceName: 'UP',
    label: 'TOP',
    normal: { x: 0, y: 1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: -1 },
  },
  {
    id: 'bottom',
    faceName: 'DOWN',
    label: 'BOTTOM',
    normal: { x: 0, y: -1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: 1 },
  },
  {
    id: 'north',
    faceName: 'BACK',
    label: 'NORTH',
    normal: { x: 0, y: 0, z: -1 },
    right: { x: -1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    id: 'south',
    faceName: 'FRONT',
    label: 'SOUTH',
    normal: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    id: 'east',
    faceName: 'LEFT',
    label: 'EAST',
    normal: { x: 1, y: 0, z: 0 },
    right: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    id: 'west',
    faceName: 'RIGHT',
    label: 'WEST',
    normal: { x: -1, y: 0, z: 0 },
    right: { x: 0, y: 0, z: 1 },
    up: { x: 0, y: 1, z: 0 },
  },
];

const CUBE_EDGE_SPECS: Array<[number, number, number, number, number, number, string[]]> = [
  [-1, 1, 1, 1, 1, 1, ['FRONT.top--UP.right']],
  [-1, -1, 1, 1, -1, 1, ['FRONT.bottom--DOWN.right']],
  [-1, -1, 1, -1, 1, 1, ['FRONT.left--RIGHT.right']],
  [1, -1, 1, 1, 1, 1, ['FRONT.right--LEFT.left']],
  [-1, 1, -1, 1, 1, -1, ['BACK.top--UP.left']],
  [-1, -1, -1, 1, -1, -1, ['BACK.bottom--DOWN.left']],
  [1, -1, -1, 1, 1, -1, ['BACK.left--LEFT.right']],
  [-1, -1, -1, -1, 1, -1, ['BACK.right--RIGHT.left']],
  [1, 1, -1, 1, 1, 1, ['LEFT.top--UP.top']],
  [1, -1, -1, 1, -1, 1, ['LEFT.bottom--DOWN.bottom']],
  [-1, 1, -1, -1, 1, 1, ['RIGHT.top--UP.bottom']],
  [-1, -1, -1, -1, -1, 1, ['RIGHT.bottom--DOWN.top']],
];

const FACE_BOUNDARY_COLORS: Record<FaceName, string> = {
  FRONT: '#818cf8',
  BACK: '#38bdf8',
  LEFT: '#34d399',
  RIGHT: '#fbbf24',
  UP: '#a78bfa',
  DOWN: '#f472b6',
};

const FACE_DIRECTION_ANGLES: Record<FaceName, { yawDeg: number; pitchDeg: number }> = {
  FRONT: { yawDeg: 0, pitchDeg: 0 },
  LEFT: { yawDeg: 90, pitchDeg: 0 },
  BACK: { yawDeg: 180, pitchDeg: 0 },
  RIGHT: { yawDeg: 270, pitchDeg: 0 },
  UP: { yawDeg: 0, pitchDeg: 89.5 },
  DOWN: { yawDeg: 0, pitchDeg: -89.5 },
};

const {
  sphereRadius: SPHERE_RADIUS,
  outsideDistance: OUTSIDE_DISTANCE,
  insideDistance: INSIDE_DISTANCE,
  orthoBaseHeight: ORTHO_BASE_HEIGHT,
  insideFovDeg: DEFAULT_INSIDE_FOV,
  cubeHalfEdge: CUBE_HALF_EDGE,
  defaultOutlineWidthPx: DEFAULT_OUTLINE_PX,
} = SPHERE_HTML_CAMERA_CONSTANTS;

const OUTPUT_CUBE_HALF = 0.82;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

function cartesianToOrbitalAngles(x: number, y: number, z: number) {
  const dist = Math.hypot(x, y, z);
  if (dist <= 1e-6) return { azimuthDeg: 0, elevationDeg: 0, distance: 0 };
  let azimuthDeg = (Math.atan2(x, z) * 180) / Math.PI;
  if (azimuthDeg < 0) azimuthDeg += 360;
  if (Math.abs(azimuthDeg - 360) < 1e-6 || Math.abs(azimuthDeg) < 1e-6) azimuthDeg = 0;
  let elevationDeg = (Math.asin(clamp(y / dist, -1, 1)) * 180) / Math.PI;
  if (Math.abs(elevationDeg) < 1e-6) elevationDeg = 0;
  return { azimuthDeg, elevationDeg, distance: dist };
}

function orbitalAnglesToCartesian(azimuthDeg: number, elevationDeg: number, radius: number) {
  const azRad = (azimuthDeg * Math.PI) / 180;
  const elRad = (clamp(elevationDeg, -89.98, 89.98) * Math.PI) / 180;
  const cosEl = Math.cos(elRad);
  return {
    x: radius * cosEl * Math.sin(azRad),
    y: radius * Math.sin(elRad),
    z: radius * cosEl * Math.cos(azRad),
  };
}

function getFacingLabel(az: number, el: number): string {
  if (el >= 67.5) return 'Top (+Y)';
  if (el <= -67.5) return 'Bottom (-Y)';
  const n = ((az % 360) + 360) % 360;
  if (n >= 45 && n < 135) return 'East (+X)';
  if (n >= 135 && n < 225) return 'North (-Z)';
  if (n >= 225 && n < 315) return 'West (-X)';
  return 'South (+Z)';
}

function computeOrthoFrustum(baseH: number, aspect: number) {
  const safeAspect = Math.max(aspect, 0.1);
  const effectiveHeight = safeAspect < 1 ? baseH / safeAspect : baseH;
  return {
    halfWidth: (effectiveHeight * safeAspect) / 2,
    halfHeight: effectiveHeight / 2,
  };
}

function createLinearDataTexture(img: RgbaImage): THREE.DataTexture {
  const tex = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createStickerTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const pad = 16;
    const w = canvas.width - pad * 2;
    const h = canvas.height - pad * 2;
    const r = 36;
    ctx.beginPath();
    ctx.moveTo(pad + r, pad);
    ctx.lineTo(pad + w - r, pad);
    ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + r);
    ctx.lineTo(pad + w, pad + h - r);
    ctx.quadraticCurveTo(pad + w, pad + h, pad + w - r, pad + h);
    ctx.lineTo(pad + r, pad + h);
    ctx.quadraticCurveTo(pad, pad + h, pad, pad + h - r);
    ctx.lineTo(pad, pad + r);
    ctx.quadraticCurveTo(pad, pad, pad + r, pad);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 88px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Curved spherical patch decal for Outside (+normal) and Inside (-normal) sphere views.
 * Note: THREE.CanvasTexture defaults to flipY=true, so v=0 is canvas bottom (-up) and v=1 is canvas top (+up).
 */
function createStickerPatchGeometry(
  face: StickerFaceSpec,
  patchRadius: number,
  inward: boolean
): THREE.BufferGeometry {
  const segU = 24;
  const segV = 12;
  const halfU = (14 * Math.PI) / 180;
  const halfV = (7 * Math.PI) / 180;
  const right = inward
    ? { x: -face.right.x, y: -face.right.y, z: -face.right.z }
    : face.right;
  const up = face.up;
  const normal = face.normal;
  const vertCount = (segU + 1) * (segV + 1);
  const pos = new Float32Array(vertCount * 3);
  const norm = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  let pIdx = 0;
  let uvIdx = 0;
  for (let iy = 0; iy <= segV; iy++) {
    const vNorm = iy / segV;
    const ty = Math.tan((vNorm * 2 - 1) * halfV);
    for (let ix = 0; ix <= segU; ix++) {
      const uNorm = ix / segU;
      const tx = Math.tan((uNorm * 2 - 1) * halfU);
      const px = normal.x + tx * right.x + ty * up.x;
      const py = normal.y + tx * right.y + ty * up.y;
      const pz = normal.z + tx * right.z + ty * up.z;
      const len = Math.hypot(px, py, pz) || 1;
      const nx = px / len;
      const ny = py / len;
      const nz = pz / len;
      pos[pIdx] = nx * patchRadius;
      pos[pIdx + 1] = ny * patchRadius;
      pos[pIdx + 2] = nz * patchRadius;
      const s = inward ? -1 : 1;
      norm[pIdx] = nx * s;
      norm[pIdx + 1] = ny * s;
      norm[pIdx + 2] = nz * s;
      pIdx += 3;
      uvs[uvIdx] = uNorm;
      uvs[uvIdx + 1] = vNorm;
      uvIdx += 2;
    }
  }
  const indices = new Uint16Array(segU * segV * 6);
  let ii = 0;
  const stride = segU + 1;
  for (let iy = 0; iy < segV; iy++) {
    for (let ix = 0; ix < segU; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[ii++] = a;
      indices[ii++] = b;
      indices[ii++] = d;
      indices[ii++] = a;
      indices[ii++] = d;
      indices[ii++] = c;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Flat planar decal quad for Outside and Inside Output Cube faces.
 */
function createCubeStickerGeometry(
  face: StickerFaceSpec,
  planeOffset: number,
  inward: boolean
): THREE.BufferGeometry {
  const halfW = OUTPUT_CUBE_HALF * 0.25;
  const halfH = OUTPUT_CUBE_HALF * 0.125;
  const right = inward
    ? { x: -face.right.x, y: -face.right.y, z: -face.right.z }
    : face.right;
  const up = face.up;
  const normal = face.normal;
  const nSign = inward ? -1 : 1;

  const corners: [number, number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ];
  const pos = new Float32Array(4 * 3);
  const norm = new Float32Array(4 * 3);
  const uvs = new Float32Array(4 * 2);

  corners.forEach(([uNorm, vNorm], idx) => {
    const sx = (uNorm * 2 - 1) * halfW;
    const sy = (vNorm * 2 - 1) * halfH;
    pos[idx * 3] = normal.x * planeOffset + right.x * sx + up.x * sy;
    pos[idx * 3 + 1] = normal.y * planeOffset + right.y * sx + up.y * sy;
    pos[idx * 3 + 2] = normal.z * planeOffset + right.z * sx + up.z * sy;
    norm[idx * 3] = normal.x * nSign;
    norm[idx * 3 + 1] = normal.y * nSign;
    norm[idx * 3 + 2] = normal.z * nSign;
    uvs[idx * 2] = uNorm;
    uvs[idx * 2 + 1] = vNorm;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 3, 0, 3, 2]);
  return geo;
}

function buildOutputCubeQuadGeometry(
  face: FaceName,
  convention: ConventionId,
  texW: number,
  texH: number,
  halfExtent: number
): THREE.BufferGeometry {
  const b = CONVENTIONS[convention][face];
  const corners: [number, number][] = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ];
  const positions = new Float32Array(4 * 3);
  const u0 = 0.5 / Math.max(1, texW);
  const u1 = (Math.max(1, texW) - 0.5) / Math.max(1, texW);
  const v0 = 0.5 / Math.max(1, texH);
  const v1 = (Math.max(1, texH) - 0.5) / Math.max(1, texH);
  const uvs = new Float32Array([u0, v0, u1, v0, u0, v1, u1, v1]);

  corners.forEach(([u, v], idx) => {
    const x = b.fx + u * b.rx + v * b.ux;
    const y = b.fy + u * b.ry + v * b.uy;
    const z = b.fz + u * b.rz + v * b.uz;
    positions[idx * 3] = x * halfExtent;
    positions[idx * 3 + 1] = y * halfExtent;
    positions[idx * 3 + 2] = z * halfExtent;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  return geo;
}

const SPHERE_PATCH_VERT = `
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Exact WebGL mirror of lib/skybox/sphereMode.ts sphereDirToPatchCoord + sampleRgbaBilinearColorLocked
const SPHERE_PATCH_FRAG = `
  precision highp float;
  uniform sampler2D uFaceFront;
  uniform sampler2D uFaceBack;
  uniform sampler2D uFaceLeft;
  uniform sampler2D uFaceRight;
  uniform sampler2D uFaceUp;
  uniform sampler2D uFaceDown;
  uniform vec2 uSizeFront;
  uniform vec2 uSizeBack;
  uniform vec2 uSizeLeft;
  uniform vec2 uSizeRight;
  uniform vec2 uSizeUp;
  uniform vec2 uSizeDown;
  uniform vec4 uInvQuat;
  uniform float uHasFaces;

  varying vec3 vLocalPos;

  const float PI = 3.141592653589793;
  const float HALF_PI = 1.5707963267948966;
  const float QTR_PI = 0.7853981633974483;
  const float CAP_LAT = 0.7227342478134157;
  const float CAP_COLAT = 0.8480620789814809;
  const float CAP_TAN = 0.8819171036881969;

  vec3 rotateByQuat(vec3 v, vec4 q) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
  }

  vec2 diskToSquare(float dx, float dy) {
    float r = length(vec2(dx, dy));
    float m = max(abs(dx), abs(dy));
    if (r < 1e-6 || m < 1e-6) return vec2(0.0);
    return clamp(vec2(dx, dy) * (r / m), -1.0, 1.0);
  }

  vec4 sampleLocked(sampler2D tex, vec2 texSize, vec2 uv) {
    vec2 clamped = clamp(uv, 0.0, 1.0);
    vec2 texUv = (0.5 + clamped * max(vec2(0.0), texSize - 1.0)) / max(vec2(1.0), texSize);
    return texture2D(tex, texUv);
  }

  void main() {
    if (uHasFaces < 0.5) {
      gl_FragColor = vec4(0.12, 0.15, 0.22, 1.0);
      return;
    }

    vec3 d = rotateByQuat(normalize(vLocalPos), uInvQuat);
    d = normalize(d);
    float lat = asin(clamp(d.y, -1.0, 1.0));
    float lon = (abs(d.x) < 1e-6 && abs(d.z) < 1e-6) ? 0.0 : atan(d.x, d.z);

    vec4 col;
    if (lat >= CAP_LAT) {
      float rho = clamp((HALF_PI - lat) / CAP_COLAT, 0.0, 1.0);
      float px = rho * sin(lon);
      float pz = rho * cos(lon);
      vec2 sq = diskToSquare(pz, -px);
      col = sampleLocked(uFaceUp, uSizeUp, (sq + 1.0) * 0.5);
    } else if (lat <= -CAP_LAT) {
      float rho = clamp((HALF_PI + lat) / CAP_COLAT, 0.0, 1.0);
      float px = rho * sin(lon);
      float pz = rho * cos(lon);
      vec2 sq = diskToSquare(pz, px);
      col = sampleLocked(uFaceDown, uSizeDown, (sq + 1.0) * 0.5);
    } else {
      float v = clamp((CAP_TAN - tan(lat)) / (2.0 * CAP_TAN), 0.0, 1.0);
      if (lon >= -QTR_PI && lon < QTR_PI) {
        float u = (tan(lon) + 1.0) * 0.5;
        col = sampleLocked(uFaceFront, uSizeFront, vec2(u, v));
      } else if (lon >= QTR_PI && lon < 3.0 * QTR_PI) {
        float u = (tan(lon - HALF_PI) + 1.0) * 0.5;
        col = sampleLocked(uFaceLeft, uSizeLeft, vec2(u, v));
      } else if (lon >= -3.0 * QTR_PI && lon < -QTR_PI) {
        float u = (tan(lon + HALF_PI) + 1.0) * 0.5;
        col = sampleLocked(uFaceRight, uSizeRight, vec2(u, v));
      } else {
        float localLon = lon >= 0.0 ? (lon - PI) : (lon + PI);
        float u = (tan(localLon) + 1.0) * 0.5;
        col = sampleLocked(uFaceBack, uSizeBack, vec2(u, v));
      }
    }

    gl_FragColor = vec4(col.rgb, 1.0);
  }
`;

export default function SphereMode3DViewport({
  sourceFaces,
  sourceTransforms,
  outputFaces,
  master = null,
  targetConvention,
  mappingRotation,
  alphaMode = 'preserve',
  flattenColor = '#0B0E14',
  isStale,
  onApplyReproject,
  viewTargetRequest,
  highlightedJoinId,
}: SphereMode3DViewportProps) {
  const viewportFrameRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const panoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const netCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [viewMode, setViewMode] = useState<SphereViewportMode>('outside_sphere');
  const [beforeAfterSide, setBeforeAfterSide] = useState<'outside' | 'inside'>('outside');
  const [beforeAfterLayout, setBeforeAfterLayout] =
    useState<SphereBeforeAfterLayout>('side_by_side');
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [outsideProjection, setOutsideProjection] = useState<'ortho' | 'persp'>('ortho');
  const [insideFovDeg, setInsideFovDeg] = useState<number>(DEFAULT_INSIDE_FOV);
  const [showPatchOutlines, setShowPatchOutlines] = useState(true);
  const [outlineWidthPx, setOutlineWidthPx] = useState<number>(DEFAULT_OUTLINE_PX);
  const [showStickers, setShowStickers] = useState(false);
  const [showInscribedCube, setShowInscribedCube] = useState(false);
  const [showOutputCubeEdges, setShowOutputCubeEdges] = useState(true);
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [contextLost, setContextLost] = useState(false);

  // 2D Panorama / Cube Net tab options
  const [panoShowGrid, setPanoShowGrid] = useState(true);
  const [panoShowGuides, setPanoShowGuides] = useState(true);
  const [panoShowCaptureRegions, setPanoShowCaptureRegions] = useState(true);
  const [panoShowPatchBoundaries, setPanoShowPatchBoundaries] = useState(true);
  const [netLayout, setNetLayout] = useState<CrossLayoutId>('4x3_horizontal');
  const [netPreset, setNetPreset] = useState<CrossPresetOrder>('roblox_v7');
  const [netShowLabels, setNetShowLabels] = useState(true);
  const [selectedNetFace, setSelectedNetFace] = useState<FaceName>('FRONT');

  const [hudState, setHudState] = useState({
    azDeg: 0,
    elDeg: 0,
    zoom: 1,
    facing: 'South (+Z)',
  });

  const isInsideView =
    viewMode === 'inside_sphere' ||
    viewMode === 'inside_cube' ||
    (viewMode === 'before_after' && beforeAfterSide === 'inside');

  const is2DView = viewMode === 'panorama' || viewMode === 'cube_net';

  // Mutable refs for Three.js loop
  const stateRef = useRef({
    viewMode,
    beforeAfterSide,
    beforeAfterLayout,
    splitRatio,
    outsideProjection,
    insideFovDeg,
    showPatchOutlines,
    outlineWidthPx,
    showStickers,
    showInscribedCube,
    showOutputCubeEdges,
    autoOrbit,
    highlightedJoinId,
    mappingRotation,
    targetConvention,
  });

  const dataRef = useRef({
    sourceFaces,
    sourceTransforms,
    outputFaces,
    targetConvention,
  });

  const requestRenderRef = useRef<() => void>(() => {});
  const syncTexturesRef = useRef<() => void>(() => {});
  const teleportRef = useRef<(azDeg: number, elDeg: number) => void>(() => {});
  const resetCameraRef = useRef<() => void>(() => {});
  const adjustZoomRef = useRef<(delta: number) => void>(() => {});

  const qInvTuple = useMemo(
    () => invertUnitQuaternion(mappingRotationToQuaternion(mappingRotation)),
    [mappingRotation]
  );
  const qTuple = useMemo(
    () => mappingRotationToQuaternion(mappingRotation),
    [mappingRotation]
  );

  useEffect(() => {
    stateRef.current = {
      viewMode,
      beforeAfterSide,
      beforeAfterLayout,
      splitRatio,
      outsideProjection,
      insideFovDeg,
      showPatchOutlines,
      outlineWidthPx,
      showStickers,
      showInscribedCube,
      showOutputCubeEdges,
      autoOrbit,
      highlightedJoinId,
      mappingRotation,
      targetConvention,
    };
    requestRenderRef.current();
  }, [
    viewMode,
    beforeAfterSide,
    beforeAfterLayout,
    splitRatio,
    outsideProjection,
    insideFovDeg,
    showPatchOutlines,
    outlineWidthPx,
    showStickers,
    showInscribedCube,
    showOutputCubeEdges,
    autoOrbit,
    highlightedJoinId,
    mappingRotation,
    targetConvention,
  ]);

  useEffect(() => {
    dataRef.current = {
      sourceFaces,
      sourceTransforms,
      outputFaces,
      targetConvention,
    };
    syncTexturesRef.current();
    requestRenderRef.current();
  }, [sourceFaces, sourceTransforms, outputFaces, targetConvention]);

  useEffect(() => {
    if (!viewTargetRequest) return;
    const normAz = ((viewTargetRequest.yawDeg % 360) + 360) % 360;
    teleportRef.current(normAz, viewTargetRequest.pitchDeg);
  }, [viewTargetRequest]);

  // Prevent browser page scroll when wheel zooming over 3D canvas
  useEffect(() => {
    const frame = viewportFrameRef.current;
    if (!frame) return;
    const onNativeWheel = (e: WheelEvent) => {
      if (stateRef.current.viewMode === 'panorama' || stateRef.current.viewMode === 'cube_net') {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    frame.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => frame.removeEventListener('wheel', onNativeWheel);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setScissorTest(true);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      syncTexturesRef.current();
      requestRenderRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const w0 = container.clientWidth || 800;
    const h0 = container.clientHeight || 500;
    const initFrustum = computeOrthoFrustum(ORTHO_BASE_HEIGHT, w0 / h0);

    const orthoCamera = new THREE.OrthographicCamera(
      -initFrustum.halfWidth,
      initFrustum.halfWidth,
      initFrustum.halfHeight,
      -initFrustum.halfHeight,
      0.1,
      100
    );
    orthoCamera.position.set(0, 0, OUTSIDE_DISTANCE);
    orthoCamera.lookAt(0, 0, 0);

    const perspOutsideCamera = new THREE.PerspectiveCamera(42, w0 / h0, 0.1, 100);
    perspOutsideCamera.position.set(0, 0, OUTSIDE_DISTANCE);
    perspOutsideCamera.lookAt(0, 0, 0);

    const insideCamera = new THREE.PerspectiveCamera(DEFAULT_INSIDE_FOV, w0 / h0, 0.01, 20);
    insideCamera.position.set(0, 0, -INSIDE_DISTANCE);
    insideCamera.lookAt(0, 0, 0);

    const orthoControls = new OrbitControls(orthoCamera, renderer.domElement);
    orthoControls.enablePan = false;
    orthoControls.enableZoom = true;
    orthoControls.enableRotate = true;
    orthoControls.minZoom = 0.5;
    orthoControls.maxZoom = 3.2;
    orthoControls.rotateSpeed = 0.85;
    orthoControls.zoomSpeed = 0.8;
    orthoControls.enableDamping = !isSoftwareGl;
    orthoControls.dampingFactor = 0.08;
    orthoControls.target.set(0, 0, 0);

    const perspOutsideControls = new OrbitControls(perspOutsideCamera, renderer.domElement);
    perspOutsideControls.enablePan = false;
    perspOutsideControls.enableZoom = true;
    perspOutsideControls.enableRotate = true;
    perspOutsideControls.minDistance = 2.0;
    perspOutsideControls.maxDistance = 10.0;
    perspOutsideControls.rotateSpeed = 0.85;
    perspOutsideControls.zoomSpeed = 0.8;
    perspOutsideControls.enableDamping = !isSoftwareGl;
    perspOutsideControls.dampingFactor = 0.08;
    perspOutsideControls.target.set(0, 0, 0);

    const insideControls = new OrbitControls(insideCamera, renderer.domElement);
    insideControls.enablePan = false;
    insideControls.enableZoom = false;
    insideControls.enableRotate = true;
    insideControls.minDistance = INSIDE_DISTANCE;
    insideControls.maxDistance = INSIDE_DISTANCE;
    insideControls.rotateSpeed = -0.6;
    insideControls.enableDamping = !isSoftwareGl;
    insideControls.dampingFactor = 0.08;
    insideControls.target.set(0, 0, 0);

    // Scene 1: Sphere Shell + Geometry Overlays
    const sphereScene = new THREE.Scene();
    sphereScene.background = new THREE.Color(0x161b26);

    const dummyTex = createLinearDataTexture({
      width: 1,
      height: 1,
      data: new Uint8ClampedArray([22, 27, 38, 255]),
    });

    const sphereUniformsOutside = {
      uFaceFront: { value: dummyTex as THREE.DataTexture },
      uFaceBack: { value: dummyTex as THREE.DataTexture },
      uFaceLeft: { value: dummyTex as THREE.DataTexture },
      uFaceRight: { value: dummyTex as THREE.DataTexture },
      uFaceUp: { value: dummyTex as THREE.DataTexture },
      uFaceDown: { value: dummyTex as THREE.DataTexture },
      uSizeFront: { value: new THREE.Vector2(1, 1) },
      uSizeBack: { value: new THREE.Vector2(1, 1) },
      uSizeLeft: { value: new THREE.Vector2(1, 1) },
      uSizeRight: { value: new THREE.Vector2(1, 1) },
      uSizeUp: { value: new THREE.Vector2(1, 1) },
      uSizeDown: { value: new THREE.Vector2(1, 1) },
      uInvQuat: { value: new THREE.Vector4(0, 0, 0, 1) },
      uHasFaces: { value: 0 },
    };

    const sphereUniformsInside = sphereUniformsOutside;

    const sphereGeo = new THREE.SphereGeometry(SPHERE_RADIUS, 128, 96);
    const sphereMatOutside = new THREE.ShaderMaterial({
      uniforms: sphereUniformsOutside,
      vertexShader: SPHERE_PATCH_VERT,
      fragmentShader: SPHERE_PATCH_FRAG,
      side: THREE.FrontSide,
      toneMapped: false,
      transparent: false,
      depthWrite: true,
    });
    const sphereMatInside = new THREE.ShaderMaterial({
      uniforms: sphereUniformsInside,
      vertexShader: SPHERE_PATCH_VERT,
      fragmentShader: SPHERE_PATCH_FRAG,
      side: THREE.BackSide,
      toneMapped: false,
    });

    const sphereOutsideMesh = new THREE.Mesh(sphereGeo, sphereMatOutside);
    sphereOutsideMesh.renderOrder = 2;
    sphereScene.add(sphereOutsideMesh);

    const sphereInsideMesh = new THREE.Mesh(sphereGeo, sphereMatInside);
    sphereInsideMesh.renderOrder = 1;
    sphereInsideMesh.visible = false;
    sphereScene.add(sphereInsideMesh);

    // Subtle silhouette rim outline for outside sphere
    const rimMat = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vWorldNormal;
        void main() {
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vWorldNormal;
        void main() {
          vec3 viewDir = normalize(cameraPosition);
          float ndotv = abs(dot(normalize(vWorldNormal), viewDir));
          float ndotv2 = ndotv * ndotv;
          float aa = max(fwidth(ndotv2) * 1.45, 0.0025);
          gl_FragColor = vec4(0.92, 0.95, 1.0, smoothstep(0.0, aa, ndotv2) * 0.7);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const rimMesh = new THREE.Mesh(sphereGeo, rimMat);
    rimMesh.scale.setScalar(1.004);
    rimMesh.renderOrder = 5;
    sphereScene.add(rimMesh);

    // Patch boundary outlines using Line2 + LineMaterial
    const patchLineMat = new LineMaterial({
      color: 0xffffff,
      linewidth: DEFAULT_OUTLINE_PX,
      worldUnits: false,
      resolution: new THREE.Vector2(w0, h0),
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    patchLineMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        'gl_Position = clip;',
        'gl_Position = clip;\n\tgl_Position.z -= 0.0012 * gl_Position.w;'
      );
    };

    const patchOverlayGroup = new THREE.Group();
    const lineRadius = SPHERE_RADIUS * 1.002;
    const capLatRad = (SPHERE_CAP_LAT_DEG * Math.PI) / 180;

    for (const sign of [1, -1]) {
      const rRing = Math.cos(capLatRad) * lineRadius;
      const y = sign * Math.sin(capLatRad) * lineRadius;
      const flat: number[] = [];
      for (let i = 0; i <= 128; i++) {
        const theta = (i / 128) * Math.PI * 2;
        flat.push(Math.cos(theta) * rRing, y, Math.sin(theta) * rRing);
      }
      const g = new LineGeometry();
      g.setPositions(flat);
      const l = new Line2(g, patchLineMat);
      l.computeLineDistances();
      l.renderOrder = 3;
      patchOverlayGroup.add(l);
    }

    for (const deg of SPHERE_BELT_SECTOR_BOUNDARIES_DEG) {
      const az = (deg * Math.PI) / 180;
      const sinAz = Math.sin(az);
      const cosAz = Math.cos(az);
      const flat: number[] = [];
      for (let i = 0; i <= 64; i++) {
        const lat = -capLatRad + (i / 64) * (2 * capLatRad);
        const c = Math.cos(lat);
        flat.push(c * sinAz * lineRadius, Math.sin(lat) * lineRadius, c * cosAz * lineRadius);
      }
      const g = new LineGeometry();
      g.setPositions(flat);
      const l = new Line2(g, patchLineMat);
      l.computeLineDistances();
      l.renderOrder = 3;
      patchOverlayGroup.add(l);
    }
    sphereScene.add(patchOverlayGroup);

    // Inscribed cube (1/sqrt(3)) always-on-top wireframe
    const inscribedCubeGroup = new THREE.Group();

    const inscribedLineMat = new LineMaterial({
      color: 0x7dd3fc,
      linewidth: DEFAULT_OUTLINE_PX,
      worldUnits: false,
      resolution: new THREE.Vector2(w0, h0),
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    const h = CUBE_HALF_EDGE;
    const inscribedPositions = [
      -h,-h,-h,  h,-h,-h,  -h,-h,h,  h,-h,h,  -h,h,-h,  h,h,-h,  -h,h,h,  h,h,h,
      -h,-h,-h, -h,h,-h,   -h,-h,h, -h,h,h,   h,-h,-h,  h,h,-h,  h,-h,h,  h,h,h,
      -h,-h,-h, -h,-h,h,   -h,h,-h, -h,h,h,   h,-h,-h,  h,-h,h,  h,h,-h,  h,h,h,
    ];
    const inscribedGeo = new LineSegmentsGeometry();
    inscribedGeo.setPositions(inscribedPositions);
    const inscribedEdges = new LineSegments2(inscribedGeo, inscribedLineMat);
    inscribedEdges.computeLineDistances();
    inscribedEdges.renderOrder = 10;
    inscribedCubeGroup.add(inscribedEdges);
    sphereScene.add(inscribedCubeGroup);

    // Face Stickers (Sphere outside + Sphere inside)
    const outsideStickers = new THREE.Group();
    const insideStickers = new THREE.Group();
    const stickerTextures: THREE.CanvasTexture[] = [];
    for (const face of STICKER_FACES) {
      const tex = createStickerTexture(face.label);
      stickerTextures.push(tex);
      const outMat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: tex } },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vWorldNormal;
          void main() {
            vUv = uv;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying vec3 vWorldNormal;
          void main() {
            vec4 t = texture2D(uMap, vUv);
            vec3 vd = normalize(cameraPosition);
            float ndotv = max(0.0, dot(normalize(vWorldNormal), vd));
            float rimFade = smoothstep(0.14, 0.24, ndotv);
            gl_FragColor = vec4(t.rgb, t.a * rimFade);
          }
        `,
        transparent: true,
        side: THREE.FrontSide,
        toneMapped: false,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const inMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        side: THREE.FrontSide,
        toneMapped: false,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const outMesh = new THREE.Mesh(
        createStickerPatchGeometry(face, SPHERE_RADIUS * 1.0015, false),
        outMat
      );
      outMesh.renderOrder = 4;
      outsideStickers.add(outMesh);

      const inMesh = new THREE.Mesh(
        createStickerPatchGeometry(face, SPHERE_RADIUS * 0.994, true),
        inMat
      );
      inMesh.renderOrder = 4;
      insideStickers.add(inMesh);
    }
    sphereScene.add(outsideStickers);
    sphereScene.add(insideStickers);

    // Scene 2: Output Cube (6 standalone perspective PNG faces) + Cube Stickers (Outside & Inside)
    const outputCubeScene = new THREE.Scene();
    outputCubeScene.background = new THREE.Color(0x161b26);
    const outputCubeGroup = new THREE.Group();
    outputCubeScene.add(outputCubeGroup);

    const outputCubeOutsideStickers = new THREE.Group();
    const outputCubeInsideStickers = new THREE.Group();
    STICKER_FACES.forEach((face, idx) => {
      const tex = stickerTextures[idx];
      const matOut = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        side: THREE.FrontSide,
        toneMapped: false,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const meshOut = new THREE.Mesh(
        createCubeStickerGeometry(face, OUTPUT_CUBE_HALF + 0.004, false),
        matOut
      );
      meshOut.renderOrder = 4;
      outputCubeOutsideStickers.add(meshOut);

      const matIn = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        side: THREE.FrontSide,
        toneMapped: false,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const meshIn = new THREE.Mesh(
        createCubeStickerGeometry(face, OUTPUT_CUBE_HALF - 0.004, true),
        matIn
      );
      meshIn.renderOrder = 4;
      outputCubeInsideStickers.add(meshIn);
    });
    outputCubeScene.add(outputCubeOutsideStickers);
    outputCubeScene.add(outputCubeInsideStickers);

    const outputEdgeLines: Array<{
      line: THREE.Line;
      joinIds: string[];
      mat: THREE.LineBasicMaterial;
    }> = [];
    const outputEdgeGroup = new THREE.Group();
    for (const [x0, y0, z0, x1, y1, z1, joinIds] of CUBE_EDGE_SPECS) {
      const s = OUTPUT_CUBE_HALF * 1.002;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x0 * s, y0 * s, z0 * s),
        new THREE.Vector3(x1 * s, y1 * s, z1 * s),
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: 0xa5b4fc,
        transparent: true,
        opacity: 0.75,
      });
      const line = new THREE.Line(g, mat);
      outputEdgeGroup.add(line);
      outputEdgeLines.push({ line, joinIds, mat });
    }
    outputCubeScene.add(outputEdgeGroup);

    // Texture caches
    const sourceTexCache: THREE.DataTexture[] = [];
    const outputTexCache: THREE.DataTexture[] = [];

    const clearGroup = (group: THREE.Group, cache?: THREE.DataTexture[]) => {
      while (group.children.length > 0) {
        const ch = group.children[0] as THREE.Mesh;
        group.remove(ch);
        ch.geometry?.dispose();
        if (ch.material && !Array.isArray(ch.material)) ch.material.dispose();
      }
      if (cache) {
        while (cache.length > 0) {
          cache.pop()?.dispose();
        }
      }
    };

    syncTexturesRef.current = () => {
      const { sourceFaces: sf, sourceTransforms: st, outputFaces: of, targetConvention: tc } =
        dataRef.current;

      while (sourceTexCache.length > 0) {
        sourceTexCache.pop()?.dispose();
      }
      if (sf) {
        const prepared: Record<FaceName, RgbaImage> = {
          FRONT: transformFaceImage(sf.FRONT, st.FRONT),
          BACK: transformFaceImage(sf.BACK, st.BACK),
          LEFT: transformFaceImage(sf.LEFT, st.LEFT),
          RIGHT: transformFaceImage(sf.RIGHT, st.RIGHT),
          UP: transformFaceImage(sf.UP, st.UP),
          DOWN: transformFaceImage(sf.DOWN, st.DOWN),
        };
        const tFront = createLinearDataTexture(prepared.FRONT);
        const tBack = createLinearDataTexture(prepared.BACK);
        const tLeft = createLinearDataTexture(prepared.LEFT);
        const tRight = createLinearDataTexture(prepared.RIGHT);
        const tUp = createLinearDataTexture(prepared.UP);
        const tDown = createLinearDataTexture(prepared.DOWN);
        sourceTexCache.push(tFront, tBack, tLeft, tRight, tUp, tDown);

        sphereUniformsOutside.uFaceFront.value = tFront;
        sphereUniformsOutside.uFaceBack.value = tBack;
        sphereUniformsOutside.uFaceLeft.value = tLeft;
        sphereUniformsOutside.uFaceRight.value = tRight;
        sphereUniformsOutside.uFaceUp.value = tUp;
        sphereUniformsOutside.uFaceDown.value = tDown;
        sphereUniformsOutside.uSizeFront.value.set(prepared.FRONT.width, prepared.FRONT.height);
        sphereUniformsOutside.uSizeBack.value.set(prepared.BACK.width, prepared.BACK.height);
        sphereUniformsOutside.uSizeLeft.value.set(prepared.LEFT.width, prepared.LEFT.height);
        sphereUniformsOutside.uSizeRight.value.set(prepared.RIGHT.width, prepared.RIGHT.height);
        sphereUniformsOutside.uSizeUp.value.set(prepared.UP.width, prepared.UP.height);
        sphereUniformsOutside.uSizeDown.value.set(prepared.DOWN.width, prepared.DOWN.height);
        sphereUniformsOutside.uHasFaces.value = 1;
      } else {
        sphereUniformsOutside.uHasFaces.value = 0;
      }

      clearGroup(outputCubeGroup, outputTexCache);
      if (of) {
        for (const face of FACE_ORDER) {
          const img = of[face];
          const tex = createLinearDataTexture(img);
          outputTexCache.push(tex);
          const geo = buildOutputCubeQuadGeometry(face, tc, img.width, img.height, OUTPUT_CUBE_HALF);
          const mat = new THREE.MeshBasicMaterial({
            map: tex,
            side: THREE.DoubleSide,
            toneMapped: false,
          });
          outputCubeGroup.add(new THREE.Mesh(geo, mat));
        }
      }
    };

    syncTexturesRef.current();

    const computeIsInside = () => {
      const s = stateRef.current;
      return (
        s.viewMode === 'inside_sphere' ||
        s.viewMode === 'inside_cube' ||
        (s.viewMode === 'before_after' && s.beforeAfterSide === 'inside')
      );
    };

    const getActiveCamera = (): THREE.OrthographicCamera | THREE.PerspectiveCamera => {
      const s = stateRef.current;
      if (computeIsInside()) return insideCamera;
      return s.outsideProjection === 'persp' ? perspOutsideCamera : orthoCamera;
    };

    const syncControlsEnable = () => {
      const s = stateRef.current;
      const is2d = s.viewMode === 'panorama' || s.viewMode === 'cube_net';
      const isInside = computeIsInside();
      orthoControls.enabled = !is2d && !isInside && s.outsideProjection === 'ortho';
      perspOutsideControls.enabled = !is2d && !isInside && s.outsideProjection === 'persp';
      insideControls.enabled = !is2d && isInside;
    };

    teleportRef.current = (azDeg: number, elDeg: number) => {
      const pos = orbitalAnglesToCartesian(azDeg, elDeg, OUTSIDE_DISTANCE);
      orthoCamera.position.set(pos.x, pos.y, pos.z);
      orthoControls.target.set(0, 0, 0);
      orthoControls.update();

      perspOutsideCamera.position.set(pos.x, pos.y, pos.z);
      perspOutsideControls.target.set(0, 0, 0);
      perspOutsideControls.update();

      const inDir = orbitalAnglesToCartesian(azDeg, elDeg, INSIDE_DISTANCE);
      insideCamera.position.set(-inDir.x, -inDir.y, -inDir.z);
      insideControls.target.set(0, 0, 0);
      insideControls.update();

      requestRenderRef.current();
    };

    resetCameraRef.current = () => {
      orthoCamera.position.set(0, 0, OUTSIDE_DISTANCE);
      orthoCamera.zoom = 1;
      orthoCamera.updateProjectionMatrix();
      orthoControls.target.set(0, 0, 0);
      orthoControls.update();

      perspOutsideCamera.position.set(0, 0, OUTSIDE_DISTANCE);
      perspOutsideControls.target.set(0, 0, 0);
      perspOutsideControls.update();

      insideCamera.position.set(0, 0, -INSIDE_DISTANCE);
      insideControls.target.set(0, 0, 0);
      insideControls.update();

      requestRenderRef.current();
    };

    adjustZoomRef.current = (delta: number) => {
      const s = stateRef.current;
      if (computeIsInside()) {
        const nextFov = clamp(s.insideFovDeg - delta * 18, 45, 120);
        setInsideFovDeg(Math.round(nextFov));
      } else if (s.outsideProjection === 'ortho') {
        orthoCamera.zoom = clamp(orthoCamera.zoom + delta, 0.5, 3.2);
        orthoCamera.updateProjectionMatrix();
      } else {
        const len = perspOutsideCamera.position.length() || OUTSIDE_DISTANCE;
        const nextLen = clamp(len - delta * 1.4, 2.0, 10.0);
        perspOutsideCamera.position.setLength(nextLen);
      }
      requestRenderRef.current();
    };

    const onControlChange = () => requestRenderRef.current();
    orthoControls.addEventListener('change', onControlChange);
    perspOutsideControls.addEventListener('change', onControlChange);
    insideControls.addEventListener('change', onControlChange);

    let disposed = false;
    let frameId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let lastHudSync = 0;
    const _v = new THREE.Vector3();

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            timerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timerId = window.setTimeout(cb, 80);
          }
        };
        timerId = window.setTimeout(poll, 5);
      } else {
        timerId = window.setTimeout(cb, 80);
      }
    }

    function drawFrame() {
      if (disposed) return false;
      const s = stateRef.current;
      if (s.viewMode === 'panorama' || s.viewMode === 'cube_net') {
        syncControlsEnable();
        return false;
      }

      const width = container?.clientWidth ?? 800;
      const height = container?.clientHeight ?? 500;
      if (width === 0 || height === 0) return false;

      const dpr = renderer.getPixelRatio();
      const targetBufW = Math.floor(width * dpr);
      const targetBufH = Math.floor(height * dpr);
      if (renderer.domElement.width !== targetBufW || renderer.domElement.height !== targetBufH) {
        renderer.setSize(width, height, false);
      }

      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      syncControlsEnable();

      const qFwd = mappingRotationToQuaternion(s.mappingRotation);
      const qInv = invertUnitQuaternion(qFwd);
      sphereUniformsOutside.uInvQuat.value.set(qInv[0], qInv[1], qInv[2], qInv[3]);
      patchOverlayGroup.quaternion.set(qFwd[0], qFwd[1], qFwd[2], qFwd[3]);

      const isInside = computeIsInside();

      sphereOutsideMesh.visible = !isInside;
      sphereInsideMesh.visible = isInside;
      rimMesh.visible = !isInside && s.showPatchOutlines;
      patchOverlayGroup.visible = s.showPatchOutlines;
      inscribedCubeGroup.visible = s.showInscribedCube;
      outsideStickers.visible = s.showStickers && !isInside;
      insideStickers.visible = s.showStickers && isInside;

      outputCubeOutsideStickers.visible = s.showStickers && !isInside;
      outputCubeInsideStickers.visible = s.showStickers && isInside;
      outputEdgeGroup.scale.setScalar(isInside ? 0.995 : 1.0);

      patchLineMat.linewidth = s.outlineWidthPx;
      patchLineMat.resolution.set(width, height);

      inscribedLineMat.linewidth = s.outlineWidthPx;
      inscribedLineMat.resolution.set(width, height);

      outputEdgeGroup.visible = s.showOutputCubeEdges || Boolean(s.highlightedJoinId);
      for (const item of outputEdgeLines) {
        const isHl = s.highlightedJoinId ? item.joinIds.includes(s.highlightedJoinId) : false;
        if (isHl) {
          item.mat.color.setHex(0xf59e0b);
          item.mat.opacity = 1.0;
        } else {
          item.mat.color.setHex(0x818cf8);
          item.mat.opacity = 0.72;
        }
      }

      if (s.autoOrbit) {
        const angleStep = dt * 0.45;
        const activeCam = getActiveCamera();
        const curPos = activeCam.position;
        const curR = Math.hypot(curPos.x, curPos.z);
        if (curR > 1e-5) {
          const sinA = Math.sin(angleStep);
          const cosA = Math.cos(angleStep);
          const nx = curPos.x * cosA + curPos.z * sinA;
          const nz = -curPos.x * sinA + curPos.z * cosA;
          curPos.set(nx, curPos.y, nz);
        }
      }

      if (orthoControls.enabled) orthoControls.update();
      if (perspOutsideControls.enabled) perspOutsideControls.update();
      if (insideControls.enabled) insideControls.update();

      const cam = getActiveCamera();
      if (cam instanceof THREE.PerspectiveCamera && isInside) {
        cam.fov = s.insideFovDeg;
      }

      if (!isInside) {
        if (cam === orthoCamera) {
          perspOutsideCamera.position.copy(orthoCamera.position).setLength(
            clamp(OUTSIDE_DISTANCE / Math.max(0.4, orthoCamera.zoom), 2, 10)
          );
          perspOutsideCamera.lookAt(0, 0, 0);
        } else {
          orthoCamera.position.copy(perspOutsideCamera.position).setLength(OUTSIDE_DISTANCE);
          orthoCamera.lookAt(0, 0, 0);
        }
      }

      const updateCamAspect = (aspectW: number, aspectH: number) => {
        const aspect = Math.max(0.1, aspectW / Math.max(1, aspectH));
        if (cam instanceof THREE.OrthographicCamera) {
          const f = computeOrthoFrustum(ORTHO_BASE_HEIGHT, aspect);
          cam.left = -f.halfWidth;
          cam.right = f.halfWidth;
          cam.top = f.halfHeight;
          cam.bottom = -f.halfHeight;
          cam.updateProjectionMatrix();
        } else {
          cam.aspect = aspect;
          cam.updateProjectionMatrix();
        }
      };

      if (s.viewMode === 'outside_sphere' || s.viewMode === 'inside_sphere') {
        updateCamAspect(width, height);
        renderer.setViewport(0, 0, width, height);
        renderer.setScissor(0, 0, width, height);
        renderer.render(sphereScene, cam);
      } else if (s.viewMode === 'outside_cube' || s.viewMode === 'inside_cube') {
        updateCamAspect(width, height);
        renderer.setViewport(0, 0, width, height);
        renderer.setScissor(0, 0, width, height);
        renderer.render(outputCubeScene, cam);
      } else if (s.viewMode === 'before_after') {
        if (s.beforeAfterLayout === 'side_by_side') {
          const halfW = Math.max(1, Math.floor(width / 2));
          updateCamAspect(halfW, height);
          renderer.setViewport(0, 0, halfW, height);
          renderer.setScissor(0, 0, halfW, height);
          renderer.render(sphereScene, cam);

          renderer.setViewport(halfW, 0, width - halfW, height);
          renderer.setScissor(halfW, 0, width - halfW, height);
          renderer.render(outputCubeScene, cam);
        } else {
          const splitX = Math.max(1, Math.min(width - 1, Math.round(width * s.splitRatio)));
          updateCamAspect(width, height);
          renderer.setViewport(0, 0, width, height);
          renderer.setScissor(0, 0, splitX, height);
          renderer.render(sphereScene, cam);

          renderer.setViewport(0, 0, width, height);
          renderer.setScissor(splitX, 0, width - splitX, height);
          renderer.render(outputCubeScene, cam);
        }
      }

      if (now - lastHudSync > 90 || !s.autoOrbit) {
        lastHudSync = now;
        let angles;
        if (isInside) {
          _v.copy(cam.position).negate().normalize();
          angles = cartesianToOrbitalAngles(_v.x, _v.y, _v.z);
        } else {
          angles = cartesianToOrbitalAngles(cam.position.x, cam.position.y, cam.position.z);
        }
        const zoomVal =
          cam instanceof THREE.OrthographicCamera
            ? cam.zoom
            : OUTSIDE_DISTANCE / Math.max(0.5, cam.position.length());
        setHudState({
          azDeg: Math.round(angles.azimuthDeg * 10) / 10,
          elDeg: Math.round(angles.elevationDeg * 10) / 10,
          zoom: Number(zoomVal.toFixed(2)),
          facing: getFacingLabel(angles.azimuthDeg, angles.elevationDeg),
        });
      }

      return s.autoOrbit;
    }

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const keepGoing = drawFrame();
        const done = () => {
          if (disposed) return;
          renderBusy = false;
          if (renderDirty || keepGoing) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;
    requestRender();

    const ro = new ResizeObserver(() => requestRender());
    ro.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      ro.disconnect();
      orthoControls.removeEventListener('change', onControlChange);
      perspOutsideControls.removeEventListener('change', onControlChange);
      insideControls.removeEventListener('change', onControlChange);
      orthoControls.dispose();
      perspOutsideControls.dispose();
      insideControls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      clearGroup(outputCubeGroup, outputTexCache);
      clearGroup(outsideStickers);
      clearGroup(insideStickers);
      clearGroup(outputCubeOutsideStickers);
      clearGroup(outputCubeInsideStickers);
      while (sourceTexCache.length > 0) sourceTexCache.pop()?.dispose();
      for (const tex of stickerTextures) tex.dispose();
      dummyTex.dispose();
      sphereGeo.dispose();
      sphereMatOutside.dispose();
      sphereMatInside.dispose();
      rimMat.dispose();
      patchLineMat.dispose();
      inscribedLineMat.dispose();
      inscribedGeo.dispose();
      renderer.dispose();
    };
  }, []);

  // Compute live 2D Panorama image whenever Panorama tab is active
  const livePanoramaImage = useMemo(() => {
    if (viewMode !== 'panorama') return null;
    if (!isStale && master) return master;
    if (!sourceFaces) return master ?? null;
    const prepared = prepareSphereSourceFaces(sourceFaces, sourceTransforms);
    return renderSphereModeEquirectangular(prepared, 768, 384, {
      alphaMode,
      flattenColor,
      mappingRotation,
    });
  }, [
    viewMode,
    isStale,
    master,
    sourceFaces,
    sourceTransforms,
    alphaMode,
    flattenColor,
    mappingRotation,
  ]);

  // Draw Panorama canvas
  useEffect(() => {
    if (viewMode !== 'panorama') return;
    const canvas = panoCanvasRef.current;
    if (!canvas || !livePanoramaImage) return;

    const displayW = 1024;
    const displayH = 512;
    canvas.width = displayW;
    canvas.height = displayH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const off = document.createElement('canvas');
    off.width = livePanoramaImage.width;
    off.height = livePanoramaImage.height;
    const oCtx = off.getContext('2d');
    if (oCtx) {
      oCtx.putImageData(
        new ImageData(
          new Uint8ClampedArray(livePanoramaImage.data),
          livePanoramaImage.width,
          livePanoramaImage.height
        ),
        0,
        0
      );
      ctx.drawImage(off, 0, 0, displayW, displayH);
    }

    if (panoShowGrid) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      for (let lon = -150; lon <= 150; lon += 30) {
        const x = ((lon + 180) / 360) * displayW;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, displayH);
        ctx.stroke();
      }
      for (let lat = -60; lat <= 60; lat += 30) {
        const y = ((90 - lat) / 180) * displayH;
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(displayW, y + 0.5);
        ctx.stroke();
      }
    }

    if (panoShowGuides) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.58)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, displayH / 2);
      ctx.lineTo(displayW, displayH / 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(1, 0);
      ctx.lineTo(1, displayH);
      ctx.moveTo(displayW - 1, 0);
      ctx.lineTo(displayW - 1, displayH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (panoShowCaptureRegions) {
      ctx.lineWidth = 1.5;
      const steps = 36;
      for (const face of FACE_ORDER) {
        ctx.strokeStyle = FACE_BOUNDARY_COLORS[face];
        const edges: Array<[number, number, number, number]> = [
          [-1, 1, 1, 1],
          [1, 1, 1, -1],
          [1, -1, -1, -1],
          [-1, -1, -1, 1],
        ];
        for (const [u0, v0, u1, v1] of edges) {
          ctx.beginPath();
          let prevPx = 0;
          let started = false;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const u = u0 + (u1 - u0) * t;
            const v = v0 + (v1 - v0) * t;
            const [x, y, z] = faceUVToRay(face, u, v, targetConvention);
            const { lambda, phi } = rayToEquirectAngles(x, y, z);
            const { px, py } = equirectAnglesToPixel(lambda, phi, displayW, displayH);
            if (!started || Math.abs(px - prevPx) > displayW * 0.45) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
            prevPx = px;
          }
          ctx.stroke();
        }

        const [cx, cy, cz] = faceUVToRay(face, 0, 0, targetConvention);
        const { lambda, phi } = rayToEquirectAngles(cx, cy, cz);
        const raw = equirectAnglesToPixel(lambda, phi, displayW, displayH);
        const labelX = Math.max(40, Math.min(displayW - 40, raw.px));
        const labelY = Math.max(24, Math.min(displayH - 24, raw.py));
        ctx.fillStyle = 'rgba(11, 14, 20, 0.88)';
        ctx.fillRect(labelX - 28, labelY - 10, 56, 18);
        ctx.fillStyle = FACE_BOUNDARY_COLORS[face];
        ctx.font = '600 11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(face, labelX, labelY + 3);
        ctx.textAlign = 'left';
      }
    }

    if (panoShowPatchBoundaries) {
      const qFwd = mappingRotationToQuaternion(mappingRotation);
      const drawRotatedCurve = (points: Array<[number, number, number]>) => {
        ctx.beginPath();
        let prevPx = 0;
        let started = false;
        for (const pt of points) {
          const r = rotateVectorByQuaternion(pt, qFwd);
          const { lambda, phi } = rayToEquirectAngles(r[0], r[1], r[2]);
          const { px, py } = equirectAnglesToPixel(lambda, phi, displayW, displayH);
          if (!started || Math.abs(px - prevPx) > displayW * 0.45) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
          prevPx = px;
        }
        ctx.stroke();
      };

      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([5, 4]);

      const cosCap = Math.cos(SPHERE_CAP_LAT_RAD);
      const sinCap = Math.sin(SPHERE_CAP_LAT_RAD);
      for (const sign of [1, -1]) {
        const ring: Array<[number, number, number]> = [];
        for (let i = 0; i <= 144; i++) {
          const lon = -Math.PI + (i / 144) * Math.PI * 2;
          ring.push([cosCap * Math.sin(lon), sign * sinCap, cosCap * Math.cos(lon)]);
        }
        drawRotatedCurve(ring);
      }

      for (const deg of SPHERE_BELT_SECTOR_BOUNDARIES_DEG) {
        const lon = (deg * Math.PI) / 180;
        const sinLon = Math.sin(lon);
        const cosLon = Math.cos(lon);
        const arc: Array<[number, number, number]> = [];
        for (let i = 0; i <= 48; i++) {
          const lat = -SPHERE_CAP_LAT_RAD + (i / 48) * (2 * SPHERE_CAP_LAT_RAD);
          const c = Math.cos(lat);
          arc.push([c * sinLon, Math.sin(lat), c * cosLon]);
        }
        drawRotatedCurve(arc);
      }
      ctx.restore();
    }
  }, [
    viewMode,
    livePanoramaImage,
    panoShowGrid,
    panoShowGuides,
    panoShowCaptureRegions,
    panoShowPatchBoundaries,
    mappingRotation,
    targetConvention,
  ]);

  // Draw Cube Net canvas
  const crossSpec = useMemo(() => getCrossSlots(netLayout, netPreset), [netLayout, netPreset]);

  useEffect(() => {
    if (viewMode !== 'cube_net') return;
    const canvas = netCanvasRef.current;
    if (!canvas || !outputFaces) return;

    const tileSize = 180;
    const pad = 12;
    const labelH = netShowLabels ? 22 : 0;
    const cellW = tileSize;
    const cellH = tileSize + labelH;
    canvas.width = crossSpec.cols * cellW + (crossSpec.cols + 1) * pad;
    canvas.height = crossSpec.rows * cellH + (crossSpec.rows + 1) * pad;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#161B26';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const tmp = document.createElement('canvas');
    const tCtx = tmp.getContext('2d');

    for (const slot of crossSpec.slots) {
      const face = slot.defaultFace;
      const img = outputFaces[face];
      const x = pad + slot.col * (cellW + pad);
      const y = pad + slot.row * (cellH + pad);
      const isSelected = selectedNetFace === face;

      if (netShowLabels) {
        ctx.fillStyle = isSelected ? '#93c5fd' : '#cbd5e1';
        ctx.font = '600 12px monospace';
        ctx.fillText(`${face} · ${ROBLOX_PROPERTY_MAP[face]}`, x, y + 15);
      }

      if (tCtx && img) {
        tmp.width = img.width;
        tmp.height = img.height;
        tCtx.putImageData(
          new ImageData(new Uint8ClampedArray(img.data), img.width, img.height),
          0,
          0
        );
        ctx.drawImage(tmp, x, y + labelH, tileSize, tileSize);
      }

      ctx.strokeStyle = isSelected ? '#60a5fa' : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = isSelected ? 2.5 : 1;
      ctx.strokeRect(x + 0.5, y + labelH + 0.5, tileSize - 1, tileSize - 1);
    }
  }, [viewMode, outputFaces, crossSpec, netShowLabels, selectedNetFace]);

  const handlePanoClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = panoCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const yawDeg = (((nx - 0.5) * 360) % 360 + 360) % 360;
    const pitchDeg = Math.max(-89.5, Math.min(89.5, (0.5 - ny) * 180));
    teleportRef.current(yawDeg, pitchDeg);
    setViewMode('inside_sphere');
  };

  const hitTestNetFace = (e: React.MouseEvent<HTMLCanvasElement>): FaceName | null => {
    const canvas = netCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const tileSize = 180;
    const pad = 12;
    const labelH = netShowLabels ? 22 : 0;
    const cellW = tileSize;
    const cellH = tileSize + labelH;
    for (const slot of crossSpec.slots) {
      const x = pad + slot.col * (cellW + pad);
      const y = pad + slot.row * (cellH + pad) + labelH;
      if (cx >= x && cx <= x + tileSize && cy >= y && cy <= y + tileSize) {
        return slot.defaultFace;
      }
    }
    return null;
  };

  const handleNetClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const face = hitTestNetFace(e);
    if (face) setSelectedNetFace(face);
  };

  const handleNetDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const face = hitTestNetFace(e);
    if (!face) return;
    setSelectedNetFace(face);
    const dir = FACE_DIRECTION_ANGLES[face];
    teleportRef.current(dir.yawDeg, dir.pitchDeg);
    setViewMode('outside_cube');
  };

  // Wipe slider pointer handling
  const splitDraggingRef = useRef(false);
  const updateSplit = (clientX: number) => {
    const frame = viewportFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0) return;
    const val = clamp((clientX - rect.left) / rect.width, 0.05, 0.95);
    setSplitRatio(val);
  };

  const hasSource = Boolean(sourceFaces);
  const hasOutput = Boolean(outputFaces);

  const hudModeLabel =
    viewMode === 'inside_sphere'
      ? 'Inside Sphere'
      : viewMode === 'outside_cube'
      ? outsideProjection === 'ortho'
        ? 'Outside Cube (Ortho)'
        : 'Outside Cube (Persp)'
      : viewMode === 'inside_cube'
      ? 'Inside Cube (Persp)'
      : viewMode === 'before_after'
      ? beforeAfterSide === 'inside'
        ? 'Compare Inside'
        : 'Compare Outside'
      : viewMode === 'panorama'
      ? '2:1 Panorama'
      : viewMode === 'cube_net'
      ? '2D Cube Net'
      : outsideProjection === 'ortho'
      ? 'Outside (Ortho)'
      : 'Outside (Persp)';

  return (
    <section
      aria-label="Sphere Mode 3D Workbench"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
    >
      {/* Top Toolbar: View Modes (Outside/Inside Sphere & Cube + Before/After + Panorama + Cube Net) + 6 Direction Presets */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
          {(
            [
              ['outside_sphere', 'Outside Sphere', Globe],
              ['inside_sphere', 'Inside Sphere', Eye],
              ['outside_cube', 'Outside Cube', Box],
              ['inside_cube', 'Inside Cube', Scan],
              ['before_after', 'Before / After', SplitSquareHorizontal],
              ['panorama', 'Panorama', ImageIcon],
              ['cube_net', 'Cube Net', LayoutGrid],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setViewMode(id);
                if (id === 'inside_sphere' || id === 'inside_cube') {
                  setBeforeAfterSide('inside');
                } else if (id === 'outside_sphere' || id === 'outside_cube') {
                  setBeforeAfterSide('outside');
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                viewMode === id
                  ? 'bg-[#4F6EF7] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* 6 Direction Presets + Controls Toggle */}
        <div className="flex flex-wrap items-center gap-1.5">
          {!is2DView &&
            SPHERE_VIEW_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => teleportRef.current(preset.azimuthDeg, preset.elevationDeg)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0"
              >
                {preset.label}
              </button>
            ))}
          <button
            type="button"
            onClick={() => setShowControls((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 whitespace-nowrap shrink-0"
          >
            {showControls ? (
              <EyeOff className="w-3.5 h-3.5" />
            ) : (
              <SlidersHorizontal className="w-3.5 h-3.5" />
            )}
            {showControls ? 'Hide Controls' : 'Show Controls'}
          </button>
        </div>
      </div>

      {/* Main Viewport Frame */}
      <div
        ref={viewportFrameRef}
        className="relative w-full h-[480px] sm:h-[540px] bg-[#161B26] select-none overscroll-contain"
        data-testid="sphere-3d-viewport"
        data-view-mode={viewMode}
        data-quat={qTuple.map((v) => v.toFixed(4)).join(',')}
        data-inv-quat={qInvTuple.map((v) => v.toFixed(4)).join(',')}
      >
        {/* Keep Three.js WebGL mount alive across 2D tab switches so context is preserved */}
        <div
          ref={mountRef}
          className={
            is2DView
              ? 'hidden'
              : 'w-full h-full cursor-grab active:cursor-grabbing touch-none'
          }
          data-testid="sphere-3d-canvas"
        />

        {/* Panorama 2D Interactive Canvas */}
        {viewMode === 'panorama' && (
          <div className="w-full h-full flex items-center justify-center p-4 pb-20">
            {livePanoramaImage ? (
              <canvas
                ref={panoCanvasRef}
                onClick={handlePanoClick}
                className="max-w-full max-h-full aspect-[2/1] w-auto h-auto rounded-xl border border-slate-700/80 shadow-lg cursor-crosshair block"
                aria-label="Sphere Mode 2:1 panorama texture. Click anywhere to inspect that direction in 3D."
              />
            ) : null}
          </div>
        )}

        {/* Cube Net 2D Unwrapped Cubemap Cross */}
        {viewMode === 'cube_net' && (
          <div className="w-full h-full flex items-center justify-center p-4 pb-20 overflow-auto">
            {outputFaces ? (
              <canvas
                ref={netCanvasRef}
                onClick={handleNetClick}
                onDoubleClick={handleNetDoubleClick}
                className="max-w-full max-h-full w-auto h-auto cursor-pointer block rounded-xl"
                aria-label="Sphere Mode 2D Cube Net. Click a face to select, double-click to view in Output Cube 3D."
              />
            ) : null}
          </div>
        )}

        {/* Compact Spec HUD (top-left, solid opaque bg — no backdrop-blur over WebGL) */}
        <div className="pointer-events-none absolute top-3 left-3 z-10 w-64 rounded-xl bg-white/95 border border-slate-200 p-3 shadow-md text-[11px] text-slate-700 space-y-1.5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-1">
            <span className="font-semibold text-slate-900 inline-flex items-center gap-1">
              <Compass className="w-3.5 h-3.5 text-[#4F6EF7]" />
              Sphere Mode Spec
            </span>
            <span className="font-mono text-[10px] text-slate-500">{hudModeLabel}</span>
          </div>

          {viewMode === 'panorama' ? (
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums">
              <span className="text-slate-400">Resolution</span>
              <span className="text-right text-slate-800">
                {livePanoramaImage
                  ? `${livePanoramaImage.width}×${livePanoramaImage.height}`
                  : '—'}
              </span>
              <span className="text-slate-400">Map Y/P/R</span>
              <span className="text-right text-slate-800">
                {mappingRotation.yawDeg}° / {mappingRotation.pitchDeg}° / {mappingRotation.rollDeg}°
              </span>
              <span className="text-slate-400">Source State</span>
              <span className="text-right text-slate-800">
                {isStale ? 'Live Preview' : 'Applied Master'}
              </span>
              <span className="text-slate-400">Click Action</span>
              <span className="text-right text-indigo-600">Jump to 3D</span>
            </div>
          ) : viewMode === 'cube_net' ? (
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums">
              <span className="text-slate-400">Selected Face</span>
              <span className="text-right text-slate-800">
                {selectedNetFace} ({ROBLOX_PROPERTY_MAP[selectedNetFace]})
              </span>
              <span className="text-slate-400">Face Size</span>
              <span className="text-right text-slate-800">
                {outputFaces
                  ? `${outputFaces[selectedNetFace].width}×${outputFaces[selectedNetFace].height}`
                  : '—'}
              </span>
              <span className="text-slate-400">Net Layout</span>
              <span className="text-right text-slate-800">{netLayout.replace('_', ' ')}</span>
              <span className="text-slate-400">Double-Click</span>
              <span className="text-right text-indigo-600">Open Cube 3D</span>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums">
              <span className="text-slate-400">Az / El</span>
              <span className="text-right text-slate-800">
                {hudState.azDeg.toFixed(1)}° / {hudState.elDeg >= 0 ? '+' : ''}
                {hudState.elDeg.toFixed(1)}°
              </span>
              <span className="text-slate-400">
                {isInsideView ? 'Inspect FOV' : 'Zoom'}
              </span>
              <span className="text-right text-slate-800">
                {isInsideView ? `${insideFovDeg}° (preview)` : `${hudState.zoom.toFixed(2)}×`}
              </span>
              <span className="text-slate-400">Facing</span>
              <span className="text-right text-slate-800">{hudState.facing}</span>
              <span className="text-slate-400">Map Y/P/R</span>
              <span className="text-right text-slate-800">
                {mappingRotation.yawDeg}° / {mappingRotation.pitchDeg}° / {mappingRotation.rollDeg}°
              </span>
              <span className="text-slate-400">Patch Caps</span>
              <span className="text-right text-slate-800">
                ±{SPHERE_CAP_LAT_DEG.toFixed(2)}° (0.75 R)
              </span>
            </div>
          )}
        </div>

        {/* Stale Output Banner over Outside/Inside Cube / Before-After / Panorama / Cube Net */}
        {isStale &&
          (viewMode === 'outside_cube' ||
            viewMode === 'inside_cube' ||
            viewMode === 'before_after' ||
            viewMode === 'panorama' ||
            viewMode === 'cube_net') && (
            <div className="absolute top-3 right-3 z-20 rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 shadow-md flex items-center gap-2 text-xs text-amber-950 max-w-sm">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {viewMode === 'panorama'
                  ? 'Panorama shows live Mapping Rotation preview. '
                  : 'Output faces show your last applied conversion. '}
                {onApplyReproject && (
                  <button
                    type="button"
                    onClick={onApplyReproject}
                    className="font-semibold underline hover:text-amber-800"
                  >
                    Apply &amp; Reproject
                  </button>
                )}
              </span>
            </div>
          )}

        {/* Before/After Labels + Layout Controls */}
        {viewMode === 'before_after' && hasSource && hasOutput && (
          <>
            <div className="pointer-events-none absolute bottom-20 left-3 z-10 px-2.5 py-1 rounded-lg bg-white/95 border border-indigo-200 text-xs font-semibold text-indigo-900 shadow-sm">
              Before: Source Sphere ({beforeAfterSide === 'inside' ? 'Inside' : 'Outside'} Live)
            </div>
            <div className="pointer-events-none absolute bottom-20 right-3 z-10 px-2.5 py-1 rounded-lg bg-white/95 border border-emerald-200 text-xs font-semibold text-emerald-900 shadow-sm">
              After: Output Cube ({beforeAfterSide === 'inside' ? 'Inside' : 'Outside'} Applied
              {isStale ? ' · Stale' : ''})
            </div>

            {beforeAfterLayout === 'side_by_side' && (
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/75 z-10" />
            )}

            {beforeAfterLayout === 'wipe' && (
              <div
                role="slider"
                tabIndex={0}
                aria-label="Before and after split wipe"
                aria-valuemin={5}
                aria-valuemax={95}
                aria-valuenow={Math.round(splitRatio * 100)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  splitDraggingRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  updateSplit(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (!splitDraggingRef.current) return;
                  e.stopPropagation();
                  updateSplit(e.clientX);
                }}
                onPointerUp={(e) => {
                  if (!splitDraggingRef.current) return;
                  splitDraggingRef.current = false;
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }}
                className="absolute inset-y-0 -translate-x-1/2 w-8 z-20 flex items-center justify-center cursor-ew-resize touch-none"
                style={{ left: `${splitRatio * 100}%` }}
              >
                <div className="w-0.5 h-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.45)] pointer-events-none" />
                <div className="absolute w-9 h-9 rounded-full bg-white border-2 border-[#4F6EF7] flex items-center justify-center text-[#4F6EF7] shadow-lg pointer-events-none">
                  <SplitSquareHorizontal className="w-4 h-4" />
                </div>
              </div>
            )}
          </>
        )}

        {/* Empty / WebGL Context Lost State */}
        {((!hasSource &&
          viewMode !== 'outside_cube' &&
          viewMode !== 'inside_cube' &&
          viewMode !== 'cube_net') ||
          (!hasOutput &&
            (viewMode === 'outside_cube' ||
              viewMode === 'inside_cube' ||
              viewMode === 'before_after' ||
              viewMode === 'cube_net')) ||
          (contextLost && !is2DView)) && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#F1F5FB] text-center px-6">
            <Compass className="w-9 h-9 text-[#4F6EF7] mb-3" />
            <p className="text-sm font-semibold text-slate-800">
              {contextLost && !is2DView
                ? 'WebGL preview paused — restoring graphics context...'
                : !hasSource
                ? 'Upload 6 cubemap faces or load the Sphere Mode Reference Pack above'
                : 'Click Apply & Reproject to generate the 6 Output Cube PNGs'}
            </p>
          </div>
        )}

        {/* Bottom Interactive Controls Dock (collapsible via Hide Controls) */}
        {showControls && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-3 right-3 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/95 border border-slate-200 shadow-md text-xs"
          >
            {/* Left Group */}
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Panorama 2D controls */}
              {viewMode === 'panorama' && (
                <>
                  <button
                    type="button"
                    onClick={() => setPanoShowPatchBoundaries((v) => !v)}
                    aria-pressed={panoShowPatchBoundaries}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                      panoShowPatchBoundaries
                        ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Patch Boundaries
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanoShowGrid((v) => !v)}
                    aria-pressed={panoShowGrid}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                      panoShowGrid
                        ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    <Grid className="w-3.5 h-3.5" />
                    30° Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanoShowGuides((v) => !v)}
                    aria-pressed={panoShowGuides}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                      panoShowGuides
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    <Compass className="w-3.5 h-3.5" />
                    Equator &amp; Seam
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanoShowCaptureRegions((v) => !v)}
                    aria-pressed={panoShowCaptureRegions}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                      panoShowCaptureRegions
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    <Box className="w-3.5 h-3.5" />
                    90° Cube Captures
                  </button>
                </>
              )}

              {/* Cube Net 2D controls */}
              {viewMode === 'cube_net' && (
                <>
                  <select
                    aria-label="Cube Net layout"
                    value={`${netLayout}:${netPreset}`}
                    onChange={(e) => {
                      const [lay, pre] = e.target.value.split(':') as [
                        CrossLayoutId,
                        CrossPresetOrder,
                      ];
                      setNetLayout(lay);
                      setNetPreset(pre);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-[#4F6EF7]"
                  >
                    <option value="4x3_horizontal:roblox_v7">4×3 Roblox Cross (F-L-B-R)</option>
                    <option value="4x3_horizontal:opengl_standard">4×3 Standard Cross (R-F-L-B)</option>
                    <option value="3x4_vertical:opengl_standard">3×4 Vertical Cross</option>
                    <option value="6x1_strip:opengl_standard">6×1 Horizontal Strip</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setNetShowLabels((v) => !v)}
                    aria-pressed={netShowLabels}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                      netShowLabels
                        ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Face Labels
                  </button>
                </>
              )}

              {/* 3D Patch Outlines + Thickness */}
              {(viewMode === 'outside_sphere' ||
                viewMode === 'inside_sphere' ||
                viewMode === 'before_after') && (
                <div className="inline-flex items-center gap-2 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowPatchOutlines((v) => !v)}
                    aria-pressed={showPatchOutlines}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium ${
                      showPatchOutlines ? 'bg-indigo-50 text-[#4F6EF7]' : 'text-slate-600'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Patch Outlines
                  </button>
                  {showPatchOutlines && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600">
                      <input
                        type="range"
                        aria-label="Patch outline thickness px"
                        min={1}
                        max={10}
                        step={1}
                        value={outlineWidthPx}
                        onChange={(e) => setOutlineWidthPx(Number(e.target.value))}
                        className="w-16 accent-[#4F6EF7]"
                      />
                      <span>{outlineWidthPx}px</span>
                    </label>
                  )}
                </div>
              )}

              {/* Stickers available across ALL 4 3D views (Outside Sphere, Inside Sphere, Output Cube, Before/After) */}
              {!is2DView && (
                <button
                  type="button"
                  onClick={() => setShowStickers((v) => !v)}
                  aria-pressed={showStickers}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                    showStickers
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" />
                  Stickers
                </button>
              )}

              {/* Inscribed Cube Wireframe (always on top through sphere) */}
              {(viewMode === 'outside_sphere' ||
                viewMode === 'inside_sphere' ||
                viewMode === 'before_after') && (
                <button
                  type="button"
                  onClick={() => setShowInscribedCube((v) => !v)}
                  aria-pressed={showInscribedCube}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                    showInscribedCube
                      ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-300'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  <Box className="w-3.5 h-3.5" />
                  Cube
                </button>
              )}

              {/* Output Cube Seams */}
              {(viewMode === 'outside_cube' ||
                viewMode === 'inside_cube' ||
                viewMode === 'before_after') && (
                <button
                  type="button"
                  onClick={() => setShowOutputCubeEdges((v) => !v)}
                  aria-pressed={showOutputCubeEdges}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                    showOutputCubeEdges
                      ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-300'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                  Cube Seams
                </button>
              )}

              {/* Before / After comparison controls (Outside/Inside + Side-by-Side/Wipe) */}
              {viewMode === 'before_after' && (
                <>
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setBeforeAfterSide('outside')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                        beforeAfterSide === 'outside'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Outside
                    </button>
                    <button
                      type="button"
                      onClick={() => setBeforeAfterSide('inside')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                        beforeAfterSide === 'inside'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Inside
                    </button>
                  </div>
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setBeforeAfterLayout('side_by_side')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                        beforeAfterLayout === 'side_by_side'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Side-by-Side
                    </button>
                    <button
                      type="button"
                      onClick={() => setBeforeAfterLayout('wipe')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                        beforeAfterLayout === 'wipe'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Wipe
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Right Group */}
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'panorama' ? (
                <span className="text-[11px] text-slate-500">
                  Click anywhere on the panorama to jump inside 3D view
                </span>
              ) : viewMode === 'cube_net' ? (
                <button
                  type="button"
                  onClick={() => {
                    const dir = FACE_DIRECTION_ANGLES[selectedNetFace];
                    teleportRef.current(dir.yawDeg, dir.pitchDeg);
                    setViewMode('outside_cube');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium bg-[#4F6EF7] text-white hover:bg-[#3F5DE6]"
                >
                  <Box className="w-3.5 h-3.5" />
                  Focus {selectedNetFace} in Outside Cube
                </button>
              ) : (
                <>
                  {isInsideView ? (
                    <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-950">
                      <span className="font-semibold">Inspect FOV {insideFovDeg}°</span>
                      <input
                        type="range"
                        aria-label="Inside inspection FOV degrees"
                        min={45}
                        max={120}
                        step={1}
                        value={insideFovDeg}
                        onChange={(e) => setInsideFovDeg(Number(e.target.value))}
                        className="w-20 accent-[#4F6EF7]"
                      />
                      <span className="hidden md:inline text-[10px] text-indigo-700">
                        (Exports always 90°)
                      </span>
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setOutsideProjection((p) => (p === 'ortho' ? 'persp' : 'ortho'))
                      }
                      className="px-2.5 py-1 rounded-lg font-mono text-[11px] bg-slate-50 border border-slate-200 text-slate-700 hover:border-slate-300"
                    >
                      {outsideProjection === 'ortho' ? 'Ortho Cam' : 'Persp Cam'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setAutoOrbit((v) => !v)}
                    aria-pressed={autoOrbit}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border ${
                      autoOrbit
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    {autoOrbit ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    Auto-Orbit
                  </button>

                  <div className="inline-flex items-center gap-0.5 bg-slate-50 border border-slate-200 rounded-lg px-1 py-0.5">
                    <button
                      type="button"
                      aria-label="Zoom in"
                      onClick={() => adjustZoomRef.current(0.25)}
                      className="p-1 rounded hover:bg-white text-slate-600 hover:text-slate-900"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Zoom out"
                      onClick={() => adjustZoomRef.current(-0.25)}
                      className="p-1 rounded hover:bg-white text-slate-600 hover:text-slate-900"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Reset sphere camera"
                      onClick={() => {
                        setAutoOrbit(false);
                        setInsideFovDeg(DEFAULT_INSIDE_FOV);
                        resetCameraRef.current();
                      }}
                      className="p-1 rounded hover:bg-white text-slate-600 hover:text-slate-900"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer note clarifying display-only overlays & color preservation */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          Sphere Mode color-locked preview · Patch outlines, stickers, cube outline, and FOV inspection slider are display-only and never baked into exported PNGs.
        </span>
      </div>
    </section>
  );
}
