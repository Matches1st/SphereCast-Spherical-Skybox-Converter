import JSZip from 'jszip';
import {
  CrossLayoutId,
  CubemapFaces,
  ConversionSettings,
  FACE_ORDER,
  FaceName,
  RgbaImage,
  SeamReport,
  SphereModeSettings,
  SpherePatchBoundaryReport,
} from './types';
import {
  CrossPresetOrder,
  detectFaceFromFilename,
  FaceDetectionResult,
  formatOutputFilename,
  formatSeamReportJson,
  formatSphereMappingJson,
  formatSphereSeamReportJson,
  generateExportReadme,
  generateSphereExportReadme,
  getCrossSlots,
  MAX_IMAGE_DIM,
  MAX_SINGLE_DECOMPRESSED_BYTES,
  MAX_SINGLE_IMAGE_PIXELS,
  MAX_TOTAL_DECOMPRESSED_ZIP_BYTES,
  MAX_TOTAL_ZIP_PIXELS,
  MAX_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
  validateCumulativeZipPixels,
  validateImageBounds,
  validateZipArchiveSize,
  validateZipEntryBudget,
  validateZipEntryCount,
} from './io';

export {
  MAX_IMAGE_DIM,
  MAX_SINGLE_DECOMPRESSED_BYTES,
  MAX_SINGLE_IMAGE_PIXELS,
  MAX_TOTAL_DECOMPRESSED_ZIP_BYTES,
  MAX_TOTAL_ZIP_PIXELS,
  MAX_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
};

function toImageData(img: RgbaImage): ImageData {
  const arr =
    img.data.buffer instanceof ArrayBuffer
      ? (img.data as Uint8ClampedArray<ArrayBuffer>)
      : new Uint8ClampedArray(img.data);
  return new ImageData(arr, img.width, img.height);
}

export async function decodeBlobToRgba(blob: Blob, label = 'image'): Promise<RgbaImage> {
  if (blob.size > MAX_SINGLE_DECOMPRESSED_BYTES) {
    throw new Error(
      `${label} exceeds the ${Math.round(MAX_SINGLE_DECOMPRESSED_BYTES / (1024 * 1024))} MB extracted file size limit.`
    );
  }
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    try {
      validateImageBounds(bitmap.width, bitmap.height, label);
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable.');
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return {
        width: bitmap.width,
        height: bitmap.height,
        data: imgData.data,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      bitmap.close();
    }
  }

  // Fallback via HTMLImageElement
  const url = URL.createObjectURL(blob);
  const canvas = document.createElement('canvas');
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode ${label}.`));
      el.src = url;
    });
    validateImageBounds(img.naturalWidth, img.naturalHeight, label);
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable.');
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      width: canvas.width,
      height: canvas.height,
      data: imgData.data,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

export async function decodeUrlToRgba(url: string): Promise<RgbaImage> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch sample image (${res.status}): ${url}`);
  }
  const blob = await res.blob();
  return decodeBlobToRgba(blob, url);
}

export async function rgbaToPngBlob(img: RgbaImage): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable.');
  ctx.putImageData(toImageData(img), 0, 0);

  try {
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) reject(new Error('Failed to encode PNG blob.'));
        else resolve(blob);
      }, 'image/png');
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function rgbaToPreviewDataUrl(img: RgbaImage, maxDim = 256): string {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.width;
  srcCanvas.height = img.height;
  const sCtx = srcCanvas.getContext('2d');
  if (!sCtx) return '';
  sCtx.putImageData(toImageData(img), 0, 0);

  if (w === img.width && h === img.height) {
    const url = srcCanvas.toDataURL('image/png');
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    return url;
  }

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const dCtx = dstCanvas.getContext('2d');
  if (!dCtx) {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    return '';
  }
  dCtx.imageSmoothingEnabled = true;
  dCtx.imageSmoothingQuality = 'high';
  dCtx.drawImage(srcCanvas, 0, 0, w, h);
  const url = dstCanvas.toDataURL('image/png');
  srcCanvas.width = 0;
  srcCanvas.height = 0;
  dstCanvas.width = 0;
  dstCanvas.height = 0;
  return url;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function triggerTextDownload(content: string, filename: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  triggerBlobDownload(blob, filename);
}

export interface ExtractedZipImage {
  filename: string;
  image: RgbaImage;
  detection: FaceDetectionResult;
}

export async function readSkyboxZip(file: File): Promise<{
  images: ExtractedZipImage[];
  skippedFiles: string[];
}> {
  validateZipArchiveSize(file.size);
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((entry) => {
    if (entry.dir) return false;
    if (entry.name.includes('__MACOSX') || entry.name.split('/').pop()?.startsWith('.')) return false;
    return true;
  });

  validateZipEntryCount(entries.length);

  const images: ExtractedZipImage[] = [];
  const skippedFiles: string[] = [];
  let cumulativeDecompressedBytes = 0;
  let cumulativePixels = 0;

  for (const entry of entries) {
    const lower = entry.name.toLowerCase();
    if (!/\.(png|jpg|jpeg|webp)$/.test(lower)) {
      skippedFiles.push(entry.name);
      continue;
    }

    // Check ZIP header uncompressed size before allocating memory
    const headerMeta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
    const declaredSize = typeof headerMeta?.uncompressedSize === 'number' ? headerMeta.uncompressedSize : 0;
    validateZipEntryBudget(entry.name, declaredSize, cumulativeDecompressedBytes);

    try {
      const blob = await entry.async('blob');
      validateZipEntryBudget(entry.name, blob.size, cumulativeDecompressedBytes);
      cumulativeDecompressedBytes += blob.size;

      const rgba = await decodeBlobToRgba(blob, entry.name);
      cumulativePixels += rgba.width * rgba.height;
      validateCumulativeZipPixels(cumulativePixels);

      const detection = detectFaceFromFilename(entry.name);
      images.push({
        filename: entry.name.split('/').pop() ?? entry.name,
        image: rgba,
        detection,
      });
    } catch (err) {
      if (
        err instanceof Error &&
        /(limit|budget|blocked|exceeds|dimension|invalid)/i.test(err.message)
      ) {
        throw err;
      }
      skippedFiles.push(`${entry.name} (corrupt or unsupported image)`);
    }
  }

  if (images.length === 0) {
    throw new Error('No readable PNG, JPG, or WebP images were found inside the ZIP archive.');
  }

  return { images, skippedFiles };
}

export async function buildAndDownloadSkyboxZip(
  outputFaces: CubemapFaces,
  seamReport: SeamReport,
  settings: ConversionSettings
): Promise<void> {
  const zip = new JSZip();

  for (const face of FACE_ORDER) {
    const blob = await rgbaToPngBlob(outputFaces[face]);
    zip.file(formatOutputFilename(settings.filenamePrefix, face), blob);
  }

  zip.file(
    'README.txt',
    generateExportReadme(settings.filenamePrefix, seamReport, {
      seamBlendPreset: settings.seamBlendPreset,
      angularWarpK: settings.angularWarpK,
      targetConvention: settings.targetConvention,
    })
  );
  zip.file('SEAM_CHECK.txt', formatSeamReportJson(seamReport));

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const cleanPrefix = settings.filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
  triggerBlobDownload(zipBlob, `${cleanPrefix}_Roblox_Spherical.zip`);
}

export async function buildAndDownloadSphereZip(
  outputFaces: CubemapFaces,
  seamReport: SeamReport,
  patchReport: SpherePatchBoundaryReport,
  sourceFilenames: Partial<Record<FaceName, string>>,
  settings: SphereModeSettings
): Promise<void> {
  const zip = new JSZip();

  for (const face of FACE_ORDER) {
    const blob = await rgbaToPngBlob(outputFaces[face]);
    zip.file(formatOutputFilename(settings.filenamePrefix, face), blob);
  }

  zip.file(
    'README_SphereMode.txt',
    generateSphereExportReadme(settings.filenamePrefix, seamReport, patchReport, settings)
  );
  zip.file('Source_Face_Mapping.json', formatSphereMappingJson(sourceFilenames, settings));
  zip.file(
    'SphereMode_Seam_Report.json',
    formatSphereSeamReportJson(seamReport, patchReport, sourceFilenames, settings)
  );

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const cleanPrefix = settings.filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'SphereMode';
  triggerBlobDownload(zipBlob, `${cleanPrefix}_SphereMode_Roblox.zip`);
}

export async function renderCrossPreviewBlob(
  faces: CubemapFaces,
  layout: CrossLayoutId,
  preset: CrossPresetOrder,
  tileDisplaySize = 384
): Promise<Blob> {
  const { cols, rows, slots } = getCrossSlots(layout, preset);
  const pad = 12;
  const labelH = 26;
  const cellW = tileDisplaySize;
  const cellH = tileDisplaySize + labelH;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW + (cols + 1) * pad;
  canvas.height = rows * cellH + (rows + 1) * pad;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable.');

  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (const slot of slots) {
    const face: FaceName = slot.defaultFace;
    const img = faces[face];
    const x = pad + slot.col * (cellW + pad);
    const y = pad + slot.row * (cellH + pad);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 13px sans-serif';
    ctx.fillText(face, x, y + 18);

    const tmp = document.createElement('canvas');
    tmp.width = img.width;
    tmp.height = img.height;
    const tCtx = tmp.getContext('2d');
    if (tCtx) {
      tCtx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
      ctx.drawImage(tmp, x, y + labelH, tileDisplaySize, tileDisplaySize);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + labelH + 0.5, tileDisplaySize - 1, tileDisplaySize - 1);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('Failed to encode cross preview PNG.'));
      else resolve(blob);
    }, 'image/png');
  });
}
