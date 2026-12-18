import {
  ConventionId,
  CrossLayoutId,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  PreflightWarning,
  ROBLOX_PROPERTY_MAP,
  RgbaImage,
  SeamReport,
} from './types';

export interface FaceDetectionResult {
  face: FaceName | null;
  confidence: 'high' | 'ambiguous' | 'none';
  matchedToken?: string;
}

const TOKEN_FACE_RULES: { face: FaceName; exact: string[]; suffixes: string[] }[] = [
  {
    face: 'FRONT',
    exact: ['front', 'ft', 'skyboxft', 'posz', 'pz', '+z'],
    suffixes: ['ft', 'front', 'posz', 'pz'],
  },
  {
    face: 'BACK',
    exact: ['back', 'bk', 'skyboxbk', 'negz', 'nz', '-z'],
    suffixes: ['bk', 'back', 'negz', 'nz'],
  },
  {
    face: 'LEFT',
    exact: ['left', 'lf', 'skyboxlf', 'posx', 'px', '+x'],
    suffixes: ['lf', 'left', 'posx', 'px'],
  },
  {
    face: 'RIGHT',
    exact: ['right', 'rt', 'skyboxrt', 'negx', 'nx', '-x'],
    suffixes: ['rt', 'right', 'negx', 'nx'],
  },
  {
    face: 'UP',
    exact: ['up', 'top', 'skyboxup', 'posy', 'py', '+y'],
    suffixes: ['up', 'top', 'posy', 'py'],
  },
  {
    face: 'DOWN',
    exact: ['down', 'dn', 'bottom', 'bot', 'skyboxdn', 'negy', 'ny', '-y'],
    suffixes: ['dn', 'down', 'bottom', 'negy', 'ny'],
  },
];

/**
 * Detect a cubemap face role from a filename without guessing silently on ambiguous names.
 */
export function detectFaceFromFilename(filename: string): FaceDetectionResult {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const stem = base.replace(/\.[^.]+$/, '');

  // Split camelCase and common delimiters into lowercase tokens
  const spaced = stem
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([+-][xyz])/gi, ' $1 ');
  const rawTokens = spaced
    .toLowerCase()
    .split(/[^a-z0-9+-]+/)
    .filter(Boolean);

  // Strip version tokens like v4, v7, 1024, 2k when looking at trailing tokens
  const meaningfulTokens = rawTokens.filter(
    (t) => !/^v\d+$/.test(t) && !/^\d+(x\d+)?$/.test(t)
  );

  const matchedFaces = new Set<FaceName>();
  let matchedToken: string | undefined;

  for (const token of meaningfulTokens) {
    for (const rule of TOKEN_FACE_RULES) {
      if (rule.exact.includes(token)) {
        matchedFaces.add(rule.face);
        matchedToken = token;
      }
    }
  }

  // Fallback: check suffix of the last meaningful token (e.g. "SkyboxFt" -> "skyboxft")
  if (matchedFaces.size === 0 && meaningfulTokens.length > 0) {
    const compact = meaningfulTokens.join('');
    for (const rule of TOKEN_FACE_RULES) {
      for (const suf of rule.suffixes) {
        if (suf.length >= 2 && compact.endsWith(suf)) {
          matchedFaces.add(rule.face);
          matchedToken = suf;
        }
      }
    }
  }

  if (matchedFaces.size === 1) {
    return {
      face: Array.from(matchedFaces)[0],
      confidence: 'high',
      matchedToken,
    };
  }
  if (matchedFaces.size > 1) {
    return { face: null, confidence: 'ambiguous' };
  }
  return { face: null, confidence: 'none' };
}

export interface CrossTileSlot {
  id: string;
  col: number;
  row: number;
  defaultFace: FaceName;
}

export function detectCrossLayout(width: number, height: number): CrossLayoutId | null {
  if (width <= 0 || height <= 0) return null;
  const ratio = width / height;
  if (Math.abs(ratio - 4 / 3) < 0.04) return '4x3_horizontal';
  if (Math.abs(ratio - 3 / 4) < 0.04) return '3x4_vertical';
  if (Math.abs(ratio - 6) < 0.08) return '6x1_strip';
  if (Math.abs(ratio - 1 / 6) < 0.02) return '1x6_strip';
  return null;
}

export type CrossPresetOrder = 'opengl_standard' | 'roblox_v7';

export function getCrossSlots(
  layout: CrossLayoutId,
  preset: CrossPresetOrder = 'opengl_standard'
): { cols: number; rows: number; slots: CrossTileSlot[] } {
  if (layout === '4x3_horizontal') {
    if (preset === 'roblox_v7') {
      return {
        cols: 4,
        rows: 3,
        slots: [
          { id: '1,0', col: 1, row: 0, defaultFace: 'UP' },
          { id: '0,1', col: 0, row: 1, defaultFace: 'FRONT' },
          { id: '1,1', col: 1, row: 1, defaultFace: 'LEFT' },
          { id: '2,1', col: 2, row: 1, defaultFace: 'BACK' },
          { id: '3,1', col: 3, row: 1, defaultFace: 'RIGHT' },
          { id: '1,2', col: 1, row: 2, defaultFace: 'DOWN' },
        ],
      };
    }
    return {
      cols: 4,
      rows: 3,
      slots: [
        { id: '1,0', col: 1, row: 0, defaultFace: 'UP' },
        { id: '0,1', col: 0, row: 1, defaultFace: 'RIGHT' },
        { id: '1,1', col: 1, row: 1, defaultFace: 'FRONT' },
        { id: '2,1', col: 2, row: 1, defaultFace: 'LEFT' },
        { id: '3,1', col: 3, row: 1, defaultFace: 'BACK' },
        { id: '1,2', col: 1, row: 2, defaultFace: 'DOWN' },
      ],
    };
  }
  if (layout === '3x4_vertical') {
    return {
      cols: 3,
      rows: 4,
      slots: [
        { id: '1,0', col: 1, row: 0, defaultFace: 'UP' },
        { id: '0,1', col: 0, row: 1, defaultFace: 'RIGHT' },
        { id: '1,1', col: 1, row: 1, defaultFace: 'FRONT' },
        { id: '2,1', col: 2, row: 1, defaultFace: 'LEFT' },
        { id: '1,2', col: 1, row: 2, defaultFace: 'DOWN' },
        { id: '1,3', col: 1, row: 3, defaultFace: 'BACK' },
      ],
    };
  }
  if (layout === '6x1_strip') {
    return {
      cols: 6,
      rows: 1,
      slots: [
        { id: '0,0', col: 0, row: 0, defaultFace: 'LEFT' },
        { id: '1,0', col: 1, row: 0, defaultFace: 'RIGHT' },
        { id: '2,0', col: 2, row: 0, defaultFace: 'UP' },
        { id: '3,0', col: 3, row: 0, defaultFace: 'DOWN' },
        { id: '4,0', col: 4, row: 0, defaultFace: 'FRONT' },
        { id: '5,0', col: 5, row: 0, defaultFace: 'BACK' },
      ],
    };
  }
  return {
    cols: 1,
    rows: 6,
    slots: [
      { id: '0,0', col: 0, row: 0, defaultFace: 'LEFT' },
      { id: '0,1', col: 0, row: 1, defaultFace: 'RIGHT' },
      { id: '0,2', col: 0, row: 2, defaultFace: 'UP' },
      { id: '0,3', col: 0, row: 3, defaultFace: 'DOWN' },
      { id: '0,4', col: 0, row: 4, defaultFace: 'FRONT' },
      { id: '0,5', col: 0, row: 5, defaultFace: 'BACK' },
    ],
  };
}

/**
 * Extract 6 square tile images from a cubemap cross / strip image.
 */
export function sliceCrossImage(
  sheet: RgbaImage,
  layout: CrossLayoutId,
  slotAssignments: Record<string, FaceName>,
  preset: CrossPresetOrder = 'opengl_standard'
): CubemapFaces {
  const { cols, rows, slots } = getCrossSlots(layout, preset);
  const tileW = Math.floor(sheet.width / cols);
  const tileH = Math.floor(sheet.height / rows);
  const tileSize = Math.min(tileW, tileH);
  if (tileSize <= 0) {
    throw new Error('Cross image is too small to extract cubemap tiles.');
  }

  const result = {} as Partial<CubemapFaces>;

  for (const slot of slots) {
    const face = slotAssignments[slot.id] ?? slot.defaultFace;
    const startX = slot.col * tileW;
    const startY = slot.row * tileH;
    const tileData = new Uint8ClampedArray(tileSize * tileSize * 4);

    for (let j = 0; j < tileSize; j++) {
      const srcRow = (startY + j) * sheet.width;
      const dstRow = j * tileSize;
      for (let i = 0; i < tileSize; i++) {
        const srcIdx = (srcRow + startX + i) * 4;
        const dstIdx = (dstRow + i) * 4;
        tileData[dstIdx] = sheet.data[srcIdx];
        tileData[dstIdx + 1] = sheet.data[srcIdx + 1];
        tileData[dstIdx + 2] = sheet.data[srcIdx + 2];
        tileData[dstIdx + 3] = sheet.data[srcIdx + 3];
      }
    }

    result[face] = { width: tileSize, height: tileSize, data: tileData };
  }

  for (const face of FACE_ORDER) {
    if (!result[face]) {
      throw new Error(`Missing face assignment for ${face} in cross layout.`);
    }
  }

  return result as CubemapFaces;
}

/**
 * Validate 6 source faces for squareness, size mismatch, and alpha channel presence.
 */
export function validateSourceFaces(
  faces: Partial<Record<FaceName, RgbaImage>>,
  targetSize?: number
): PreflightWarning[] {
  const warnings: PreflightWarning[] = [];
  const sizes = new Set<string>();
  let hasAlpha = false;
  let maxSourceDim = 0;

  for (const face of FACE_ORDER) {
    const img = faces[face];
    if (!img) continue;
    sizes.add(`${img.width}x${img.height}`);
    maxSourceDim = Math.max(maxSourceDim, img.width, img.height);
    if (img.width !== img.height) {
      warnings.push({
        code: 'non_square',
        severity: 'warning',
        face,
        message: `${face} is non-square (${img.width}x${img.height}). Output will resample to a square.`,
      });
    }
    // Quick alpha scan (stride 16 for speed on large images)
    if (!hasAlpha) {
      for (let i = 3; i < img.data.length; i += 64) {
        if (img.data[i] < 255) {
          hasAlpha = true;
          break;
        }
      }
    }
  }

  if (sizes.size > 1) {
    warnings.push({
      code: 'size_mismatch',
      severity: 'warning',
      message: `Input faces have mixed dimensions (${Array.from(sizes).join(', ')}). All outputs will resample to a uniform square size.`,
    });
  }

  if (hasAlpha) {
    warnings.push({
      code: 'alpha_present',
      severity: 'info',
      message: 'Source images contain transparency. Choose Preserve Alpha or Flatten Background in settings.',
    });
  }

  if (targetSize && maxSourceDim > 0 && targetSize > maxSourceDim) {
    warnings.push({
      code: 'upscale_notice',
      severity: 'info',
      message: `Output size (${targetSize}px) exceeds source resolution (${maxSourceDim}px). Upscaling smooths edges without adding original detail.`,
    });
  }

  return warnings;
}

export interface OutputMemoryAssessment {
  level: 'normal' | 'elevated' | 'high';
  masterWidth: number;
  masterHeight: number;
  estimatedMb: number;
  warning: string | null;
}

export const MAX_ZIP_BYTES = 150 * 1024 * 1024; // 150 MB compressed archive guard
export const MAX_ZIP_ENTRIES = 64;
export const MAX_SINGLE_DECOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MB per decompressed ZIP entry / file
export const MAX_TOTAL_DECOMPRESSED_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB cumulative extracted file guard
export const MAX_IMAGE_DIM = 8192;
export const MAX_SINGLE_IMAGE_PIXELS = 4096 * 4096 * 2; // 33.5M px (~134 MB RGBA) supports 8192x4096 panoramas & 4096 faces
export const MAX_TOTAL_ZIP_PIXELS = 6 * 4096 * 4096 + 4096 * 2048; // ~109M px (~436 MB RGBA)

export function validateZipArchiveSize(byteLength: number): void {
  if (byteLength > MAX_ZIP_BYTES) {
    throw new Error(
      `ZIP archive exceeds ${Math.round(MAX_ZIP_BYTES / (1024 * 1024))} MB safety limit.`
    );
  }
}

export function validateZipEntryCount(count: number): void {
  if (count === 0) {
    throw new Error('ZIP archive contains no files.');
  }
  if (count > MAX_ZIP_ENTRIES) {
    throw new Error(
      `ZIP archive contains too many files (max ${MAX_ZIP_ENTRIES} entries supported).`
    );
  }
}

export function validateZipEntryBudget(
  entryName: string,
  entryBytes: number,
  cumulativeBytesBefore: number
): void {
  if (entryBytes > MAX_SINGLE_DECOMPRESSED_BYTES) {
    throw new Error(
      `Entry "${entryName}" decompresses to more than ${Math.round(MAX_SINGLE_DECOMPRESSED_BYTES / (1024 * 1024))} MB and was blocked for browser memory safety.`
    );
  }
  if (cumulativeBytesBefore + entryBytes > MAX_TOTAL_DECOMPRESSED_ZIP_BYTES) {
    throw new Error(
      `ZIP archive exceeds ${Math.round(MAX_TOTAL_DECOMPRESSED_ZIP_BYTES / (1024 * 1024))} MB total decompressed data limit.`
    );
  }
}

export function validateImageBounds(
  width: number,
  height: number,
  label = 'image'
): void {
  if (width <= 0 || height <= 0) {
    throw new Error(`${label} has invalid dimensions (${width}×${height}).`);
  }
  if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
    throw new Error(`${label} exceeds maximum supported dimension (${MAX_IMAGE_DIM}px).`);
  }
  if (width * height > MAX_SINGLE_IMAGE_PIXELS) {
    throw new Error(
      `${label} (${width}×${height}) exceeds the ${(MAX_SINGLE_IMAGE_PIXELS / 1_000_000).toFixed(1)} MP pixel safety limit.`
    );
  }
}

export function validateCumulativeZipPixels(totalPixels: number): void {
  if (totalPixels > MAX_TOTAL_ZIP_PIXELS) {
    throw new Error(
      `ZIP archive exceeds the total decoded pixel budget (${Math.round(MAX_TOTAL_ZIP_PIXELS / 1_000_000)} MP / ~${Math.round((MAX_TOTAL_ZIP_PIXELS * 4) / (1024 * 1024))} MB RGBA).`
    );
  }
}

/**
 * Estimate client-side RGBA buffer working memory for the selected output resolution and quality.
 */
export function assessOutputMemoryRisk(
  faceSize: number,
  quality: 'bilinear' | 'supersampled',
  maxSourceDim = faceSize
): OutputMemoryAssessment {
  const baseH = Math.max(maxSourceDim, faceSize);
  const masterHeight =
    quality === 'supersampled'
      ? Math.min(4096, Math.max(1024, baseH * 2))
      : Math.min(2048, Math.max(512, baseH));
  const masterWidth = masterHeight * 2;

  const masterBytes = masterWidth * masterHeight * 4;
  const facesBytes = 6 * faceSize * faceSize * 4;
  const estimatedMb = Math.round((masterBytes + facesBytes) / (1024 * 1024));

  if (faceSize >= 4096 && quality === 'supersampled') {
    return {
      level: 'high',
      masterWidth,
      masterHeight,
      estimatedMb,
      warning: `High memory workload (~${estimatedMb} MB RGBA buffers: ${masterWidth}×${masterHeight} master + six ${faceSize}×${faceSize} 4× supersampled faces). This may run slowly or exhaust browser memory on phones or low-RAM tabs.`,
    };
  }
  if (faceSize >= 4096 || (faceSize >= 2048 && quality === 'supersampled')) {
    return {
      level: 'elevated',
      masterWidth,
      masterHeight,
      estimatedMb,
      warning: `Elevated memory preset (~${estimatedMb} MB RGBA working set). Keep other heavy browser tabs closed during export.`,
    };
  }
  return {
    level: 'normal',
    masterWidth,
    masterHeight,
    estimatedMb,
    warning: null,
  };
}

export function formatOutputFilename(prefix: string, face: FaceName): string {
  const clean = prefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
  return `${clean}_${face}.png`;
}

export function formatRobloxPropertyMap(prefix: string): string {
  return FACE_ORDER.map(
    (face) => `${ROBLOX_PROPERTY_MAP[face]} = ${formatOutputFilename(prefix, face)}`
  ).join('\n');
}

export function formatSeamReportJson(report: SeamReport): string {
  const serializable = {
    face_size: report.faceSize,
    convention: report.convention,
    edge_pairs_checked: report.edgePairsChecked,
    max_channel_difference: report.maxChannelDifference,
    mean_channel_difference: Number(report.meanChannelDifference.toFixed(4)),
    mismatched_pixels_total: report.mismatchedPixelsTotal,
    joins: report.joins.map((j) => ({
      join: j.id,
      compare_order: j.reversed ? 'reversed' : 'same',
      max_channel_difference: j.maxChannelDiff,
      mean_channel_difference: Number(j.meanChannelDiff.toFixed(4)),
      mismatched_pixels: j.mismatchedPixels,
    })),
  };
  return JSON.stringify(serializable, null, 2);
}

export function generateExportReadme(
  prefix: string,
  report: SeamReport,
  settings: {
    seamBlendPreset: string;
    angularWarpK: number;
    targetConvention: ConventionId;
  }
): string {
  return `${prefix.toUpperCase()} — SPHERICAL SKYBOX CONVERSION
Standalone Roblox six-PNG skybox

CONTENTS
Six ${report.faceSize} x ${report.faceSize} PNG files, one for each Roblox Skybox face.
No MeshPart, model, script, plugin, or runtime setup is required.

ROBLOX SKY PROPERTIES
${formatRobloxPropertyMap(prefix)}

Do not rotate the images after extracting them. The UP and DOWN faces are
already oriented for Roblox (${settings.targetConvention} convention).

CONVERSION DETAILS
- Intermediate representation: 2:1 equirectangular spherical direction map.
- Seam blend mode: ${settings.seamBlendPreset}
- Angular latitude warp k: ${settings.angularWarpK.toFixed(2)}
- All 6 faces are full square perspective captures (no circular masking or empty corners).

BOUNDARY PIXEL CHECK (12 FACE JOINS)
- Edge pairs checked: ${report.edgePairsChecked}
- Maximum RGB channel difference: ${report.maxChannelDifference}
- Mismatched boundary pixels total: ${report.mismatchedPixelsTotal}

NOTE
A 0-delta boundary result verifies exact RGB agreement along touching image borders, not a guarantee of invisible seams in every engine context. Texture filtering, interior sky gradients, and lighting/Atmosphere settings in Roblox Studio can still affect perceived continuity. Always inspect in Roblox Studio for final verification.
`;
}
