export type FaceName = 'FRONT' | 'BACK' | 'LEFT' | 'RIGHT' | 'UP' | 'DOWN';

export const FACE_ORDER: readonly FaceName[] = [
  'FRONT',
  'BACK',
  'LEFT',
  'RIGHT',
  'UP',
  'DOWN',
] as const;

export const ROBLOX_PROPERTY_MAP: Record<FaceName, string> = {
  FRONT: 'SkyboxFt',
  BACK: 'SkyboxBk',
  LEFT: 'SkyboxLf',
  RIGHT: 'SkyboxRt',
  UP: 'SkyboxUp',
  DOWN: 'SkyboxDn',
};

export const FACE_SHORT_LABELS: Record<FaceName, string> = {
  FRONT: 'Ft',
  BACK: 'Bk',
  LEFT: 'Lf',
  RIGHT: 'Rt',
  UP: 'Up',
  DOWN: 'Dn',
};

export type EdgeSide = 'top' | 'bottom' | 'left' | 'right';

export type ConventionId = 'roblox' | 'opengl' | 'unity';

export interface FaceTransform {
  rotateDeg: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
}

export type SeamBlendPreset = 'off' | 'subtle' | 'medium' | 'custom';
export type ResamplingQuality = 'bilinear' | 'supersampled';
export type AlphaMode = 'preserve' | 'flatten';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type CubemapFaces = Record<FaceName, RgbaImage>;

export interface ConversionSettings {
  faceSize: 512 | 1024 | 2048 | 4096;
  seamBlendPreset: SeamBlendPreset;
  seamBlendBand: number; // 0.0 to 0.15
  angularWarpK: number; // -0.70 to +0.70, 0 = neutral identity
  quality: ResamplingQuality;
  sourceConvention: ConventionId;
  targetConvention: ConventionId;
  alphaMode: AlphaMode;
  flattenColor: string;
  filenamePrefix: string;
  faceTransforms: Record<FaceName, FaceTransform>;
}

export function createDefaultFaceTransforms(): Record<FaceName, FaceTransform> {
  return {
    FRONT: { rotateDeg: 0, flipH: false, flipV: false },
    BACK: { rotateDeg: 0, flipH: false, flipV: false },
    LEFT: { rotateDeg: 0, flipH: false, flipV: false },
    RIGHT: { rotateDeg: 0, flipH: false, flipV: false },
    UP: { rotateDeg: 0, flipH: false, flipV: false },
    DOWN: { rotateDeg: 0, flipH: false, flipV: false },
  };
}

export const SEAM_BLEND_PRESET_VALUES: Record<Exclude<SeamBlendPreset, 'custom'>, number> = {
  off: 0,
  subtle: 0.03,
  medium: 0.08,
};

export const RECOMMENDED_SPHERICAL_WARP_K = -0.2;

export const SPHERICAL_WARP_PRESETS: ReadonlyArray<{ label: string; k: number }> = [
  { label: 'Recommended', k: RECOMMENDED_SPHERICAL_WARP_K },
  { label: 'Neutral (V7)', k: 0 },
  { label: 'Round Sky', k: -0.45 },
  { label: 'Wide', k: 0.25 },
];

export function createDefaultSettings(): ConversionSettings {
  return {
    faceSize: 1024,
    seamBlendPreset: 'subtle',
    seamBlendBand: SEAM_BLEND_PRESET_VALUES.subtle,
    angularWarpK: RECOMMENDED_SPHERICAL_WARP_K,
    quality: 'bilinear',
    sourceConvention: 'roblox',
    targetConvention: 'roblox',
    alphaMode: 'flatten',
    flattenColor: '#0B0E14',
    filenamePrefix: 'Skybox',
    faceTransforms: createDefaultFaceTransforms(),
  };
}

export interface EdgeTopology {
  id: string;
  faceA: FaceName;
  edgeA: EdgeSide;
  faceB: FaceName;
  edgeB: EdgeSide;
  reversed: boolean;
}

export interface EdgeJoinReport extends EdgeTopology {
  maxChannelDiff: number;
  meanChannelDiff: number;
  mismatchedPixels: number;
  stripA: Uint8ClampedArray;
  stripB: Uint8ClampedArray;
  diffStrip: Uint8Array;
}

export interface SeamReport {
  faceSize: number;
  convention: ConventionId;
  edgePairsChecked: number;
  maxChannelDifference: number;
  meanChannelDifference: number;
  mismatchedPixelsTotal: number;
  joins: EdgeJoinReport[];
}

export type CrossLayoutId = '4x3_horizontal' | '3x4_vertical' | '6x1_strip' | '1x6_strip';

export interface PreflightWarning {
  code: 'non_square' | 'size_mismatch' | 'aspect_ratio' | 'ambiguous_mapping' | 'alpha_present' | 'upscale_notice';
  severity: 'info' | 'warning' | 'error';
  message: string;
  face?: FaceName;
}

export type ConversionMode = 'classic' | 'sphere';

export interface MappingRotation {
  yawDeg: number;   // -180 to +180 around +Y
  pitchDeg: number; // -90 to +90 around +X
  rollDeg: number;  // -180 to +180 around +Z
}

export function createDefaultMappingRotation(): MappingRotation {
  return { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
}

export interface SphereModeSettings {
  faceSize: 512 | 1024 | 2048 | 4096;
  quality: ResamplingQuality;
  targetConvention: ConventionId;
  alphaMode: AlphaMode;
  flattenColor: string;
  filenamePrefix: string;
  faceTransforms: Record<FaceName, FaceTransform>;
  mappingRotation: MappingRotation;
}

export function createDefaultSphereModeSettings(): SphereModeSettings {
  return {
    faceSize: 1024,
    quality: 'bilinear',
    targetConvention: 'roblox',
    alphaMode: 'preserve',
    flattenColor: '#0B0E14',
    filenamePrefix: 'SphereMode',
    faceTransforms: createDefaultFaceTransforms(),
    mappingRotation: createDefaultMappingRotation(),
  };
}

export interface PatchBoundaryJoinReport {
  id: string;
  patchA: FaceName;
  edgeA: EdgeSide;
  patchB: FaceName;
  edgeB: EdgeSide;
  reversed: boolean;
  maxChannelDiff: number;
  meanChannelDiff: number;
  pixelsWithDiff: number;
}

export interface SpherePatchBoundaryReport {
  boundaryPairsChecked: number;
  maxChannelDifference: number;
  meanChannelDifference: number;
  totalPixelsWithDiff: number;
  joins: PatchBoundaryJoinReport[];
}

