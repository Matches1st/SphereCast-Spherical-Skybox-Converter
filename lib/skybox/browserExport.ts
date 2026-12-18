import JSZip from 'jszip';
import {
  CrossLayoutId,
  CubemapFaces,
  ConversionSettings,
  FACE_ORDER,
  FaceName,
  RgbaImage,
  SeamReport,
} from './types';
import {
  CrossPresetOrder,
  detectFaceFromFilename,
  FaceDetectionResult,
  formatOutputFilename,
  formatSeamReportJson,
  generateExportReadme,
  getCrossSlots,
} from './io';

export const MAX_ZIP_BYTES = 150 * 1024 * 1024; // 150 MB compressed archive guard
export const MAX_SINGLE_DECOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MB per decompressed ZIP entry
export const MAX_TOTAL_DECOMPRESSED_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB cumulative extracted file guard
export const MAX_IMAGE_DIM = 8192;
export const MAX_SINGLE_IMAGE_PIXELS = 4096 * 4096 * 2; // 33.5M px (~134 MB RGBA) supports 8192x4096 panoramas & 4096 faces
export const MAX_TOTAL_ZIP_PIXELS = 6 * 4096 * 4096 + 4096 * 2048; // ~109M px (~436 MB RGBA)

export async function decodeBlobToRgba(blob: Blob, label = 'image'): Promise<RgbaImage> {
  if (blob.size > MAX_SINGLE_DECOMPRESSED_BYTES) {
    throw new Error(
      `${label} exceeds the ${Math.round(MAX_SINGLE_DECOMPRESSED_BYTES / (1024 * 1024))} MB extracted file size limit.`
    );
  }
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      if (bitmap.width > MAX_IMAGE_DIM || bitmap.height > MAX_IMAGE_DIM) {
        throw new Error(`${label} exceeds maximum supported dimension (${MAX_IMAGE_DIM}px).`);
      }
      if (bitmap.width * bitmap.height > MAX_SINGLE_IMAGE_PIXELS) {
        throw new Error(
          `${label} (${bitmap.width}×${bitmap.height}) exceeds the ${(MAX_SINGLE_IMAGE_PIXELS / 1_000_000).toFixed(1)} MP pixel safety limit.`
        );
      }
      const canvas = document.createElement('canvas');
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
      bitmap.close();
    }
  }

  // Fallback via HTMLImageElement
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode ${label}.`));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    if (img.naturalWidth > MAX_IMAGE_DIM || img.naturalHeight > MAX_IMAGE_DIM) {
      throw new Error(`${label} exceeds maximum supported dimension (${MAX_IMAGE_DIM}px).`);
    }
    if (img.naturalWidth * img.naturalHeight > MAX_SINGLE_IMAGE_PIXELS) {
      throw new Error(`${label} exceeds the pixel safety limit.`);
    }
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
  const imageData = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  ctx.putImageData(imageData, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('Failed to encode PNG blob.'));
      else resolve(blob);
    }, 'image/png');
  });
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
  sCtx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);

  if (w === img.width && h === img.height) {
    return srcCanvas.toDataURL('image/png');
  }

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const dCtx = dstCanvas.getContext('2d');
  if (!dCtx) return '';
  dCtx.imageSmoothingEnabled = true;
  dCtx.imageSmoothingQuality = 'high';
  dCtx.drawImage(srcCanvas, 0, 0, w, h);
  return dstCanvas.toDataURL('image/png');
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
  if (file.size > MAX_ZIP_BYTES) {
    throw new Error(`ZIP archive exceeds ${Math.round(MAX_ZIP_BYTES / (1024 * 1024))} MB safety limit.`);
  }
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((entry) => {
    if (entry.dir) return false;
    if (entry.name.includes('__MACOSX') || entry.name.split('/').pop()?.startsWith('.')) return false;
    return true;
  });

  if (entries.length === 0) {
    throw new Error('ZIP archive contains no files.');
  }
  if (entries.length > 64) {
    throw new Error('ZIP archive contains too many files (max 64 entries supported).');
  }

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
    if (declaredSize > MAX_SINGLE_DECOMPRESSED_BYTES) {
      throw new Error(
        `Entry "${entry.name}" decompresses to more than ${Math.round(MAX_SINGLE_DECOMPRESSED_BYTES / (1024 * 1024))} MB and was blocked for browser memory safety.`
      );
    }
    if (cumulativeDecompressedBytes + declaredSize > MAX_TOTAL_DECOMPRESSED_ZIP_BYTES) {
      throw new Error(
        `ZIP archive exceeds ${Math.round(MAX_TOTAL_DECOMPRESSED_ZIP_BYTES / (1024 * 1024))} MB total decompressed data limit.`
      );
    }

    try {
      const blob = await entry.async('blob');
      cumulativeDecompressedBytes += blob.size;
      if (cumulativeDecompressedBytes > MAX_TOTAL_DECOMPRESSED_ZIP_BYTES) {
        throw new Error(
          `ZIP archive exceeds ${Math.round(MAX_TOTAL_DECOMPRESSED_ZIP_BYTES / (1024 * 1024))} MB total extracted size limit.`
        );
      }

      const rgba = await decodeBlobToRgba(blob, entry.name);
      cumulativePixels += rgba.width * rgba.height;
      if (cumulativePixels > MAX_TOTAL_ZIP_PIXELS) {
        throw new Error(
          `ZIP archive exceeds the total decoded pixel budget (${Math.round(MAX_TOTAL_ZIP_PIXELS / 1_000_000)} MP / ~${Math.round((MAX_TOTAL_ZIP_PIXELS * 4) / (1024 * 1024))} MB RGBA).`
        );
      }

      const detection = detectFaceFromFilename(entry.name);
      images.push({
        filename: entry.name.split('/').pop() ?? entry.name,
        image: rgba,
        detection,
      });
    } catch (err) {
      if (
        err instanceof Error &&
        /(limit|budget|blocked|exceeds)/i.test(err.message)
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
