'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Globe,
  Grid2X2,
  Image as ImageIcon,
  Info,
  RotateCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  CrossPresetOrder,
  detectCrossLayout,
  detectFaceFromFilename,
  getCrossSlots,
  sliceCrossImage,
} from '@/lib/skybox/io';
import {
  decodeBlobToRgba,
  readSkyboxZip,
  rgbaToPreviewDataUrl,
} from '@/lib/skybox/browserExport';
import { transformFaceImage } from '@/lib/skybox/projection';
import {
  CrossLayoutId,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  PreflightWarning,
  ROBLOX_PROPERTY_MAP,
  RgbaImage,
} from '@/lib/skybox/types';

export type InputTabId = 'six_faces' | 'zip' | 'cross' | 'equirect' | 'samples';

export interface UploadedFaceSlot {
  filename: string;
  image: RgbaImage;
  previewUrl: string;
  autoDetected: boolean;
}

interface ImportWorkbenchProps {
  activeSourceLabel: string;
  sourceMode: 'cubemap' | 'equirect';
  faceSlots: Partial<Record<FaceName, UploadedFaceSlot>>;
  faceTransforms: Record<FaceName, FaceTransform>;
  warnings: PreflightWarning[];
  onSetSingleFace: (face: FaceName, slot: UploadedFaceSlot) => void;
  onAssignAllFaces: (slots: Partial<Record<FaceName, UploadedFaceSlot>>, label: string) => void;
  onSwapFaces: (faceA: FaceName, faceB: FaceName) => void;
  onUpdateFaceTransform: (face: FaceName, next: FaceTransform) => void;
  onResetTransforms: () => void;
  onLoadEquirectangular: (master: RgbaImage, label: string, warnings: PreflightWarning[]) => void;
  onLoadSample: (sampleId: 'purple_night' | 'calibration') => void;
  onResetWorkspace: () => void;
}

interface UnassignedItem {
  id: string;
  filename: string;
  image: RgbaImage;
  previewUrl: string;
  reason: 'ambiguous' | 'unknown' | 'duplicate';
}

export default function ImportWorkbench({
  activeSourceLabel,
  sourceMode,
  faceSlots,
  faceTransforms,
  warnings,
  onSetSingleFace,
  onAssignAllFaces,
  onSwapFaces,
  onUpdateFaceTransform,
  onResetTransforms,
  onLoadEquirectangular,
  onLoadSample,
  onResetWorkspace,
}: ImportWorkbenchProps) {
  const [tab, setTab] = useState<InputTabId>('samples');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [unassigned, setUnassigned] = useState<UnassignedItem[]>([]);
  const [zipSkipped, setZipSkipped] = useState<string[]>([]);
  const [showOrientationEditor, setShowOrientationEditor] = useState(false);

  // Cross sheet staging state
  const [crossSheet, setCrossSheet] = useState<{
    filename: string;
    image: RgbaImage;
    layout: CrossLayoutId;
    preset: CrossPresetOrder;
    assignments: Record<string, FaceName>;
    tilePreviews: Record<string, string>;
  } | null>(null);

  const sixFileInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const crossInputRef = useRef<HTMLInputElement | null>(null);
  const equirectInputRef = useRef<HTMLInputElement | null>(null);

  const buildCrossPreviewTiles = (
    image: RgbaImage,
    layout: CrossLayoutId,
    preset: CrossPresetOrder
  ): { assignments: Record<string, FaceName>; tilePreviews: Record<string, string> } => {
    const { cols, rows, slots } = getCrossSlots(layout, preset);
    const tileW = Math.floor(image.width / cols);
    const tileH = Math.floor(image.height / rows);
    const tileSize = Math.min(tileW, tileH);
    const assignments: Record<string, FaceName> = {};
    const tilePreviews: Record<string, string> = {};

    for (const slot of slots) {
      assignments[slot.id] = slot.defaultFace;
      const startX = slot.col * tileW;
      const startY = slot.row * tileH;
      const data = new Uint8ClampedArray(tileSize * tileSize * 4);
      for (let j = 0; j < tileSize; j++) {
        const srcRow = (startY + j) * image.width;
        const dstRow = j * tileSize;
        for (let i = 0; i < tileSize; i++) {
          const s = (srcRow + startX + i) * 4;
          const d = (dstRow + i) * 4;
          data[d] = image.data[s];
          data[d + 1] = image.data[s + 1];
          data[d + 2] = image.data[s + 2];
          data[d + 3] = image.data[s + 3];
        }
      }
      tilePreviews[slot.id] = rgbaToPreviewDataUrl({ width: tileSize, height: tileSize, data }, 160);
    }
    return { assignments, tilePreviews };
  };

  const handleMultipleFiles = async (files: FileList | File[]) => {
    setErrorMessage(null);
    setZipSkipped([]);
    const list = Array.from(files);
    if (list.length === 0) return;

    // If a single ZIP was dropped
    if (list.length === 1 && list[0].name.toLowerCase().endsWith('.zip')) {
      await handleZipFile(list[0]);
      return;
    }

    setBusyLabel('Reading image files...');
    try {
      const nextSlots: Partial<Record<FaceName, UploadedFaceSlot>> = { ...faceSlots };
      const pending: UnassignedItem[] = [];

      for (const file of list) {
        if (!/\.(png|jpg|jpeg|webp)$/i.test(file.name)) {
          setErrorMessage(`Unsupported file "${file.name}". Please upload PNG, JPG, WebP, or ZIP files.`);
          continue;
        }
        try {
          const rgba = await decodeBlobToRgba(file, file.name);
          const previewUrl = rgbaToPreviewDataUrl(rgba, 200);
          const det = detectFaceFromFilename(file.name);

          if (det.face && det.confidence === 'high' && !nextSlots[det.face]) {
            nextSlots[det.face] = {
              filename: file.name,
              image: rgba,
              previewUrl,
              autoDetected: true,
            };
          } else {
            pending.push({
              id: `${file.name}-${Math.random().toString(36).slice(2, 7)}`,
              filename: file.name,
              image: rgba,
              previewUrl,
              reason: det.confidence === 'ambiguous' ? 'ambiguous' : det.face ? 'duplicate' : 'unknown',
            });
          }
        } catch {
          setErrorMessage(`Failed to decode "${file.name}". Ensure it is a valid PNG, JPG, or WebP image.`);
        }
      }

      setUnassigned(pending);
      onAssignAllFaces(nextSlots, 'Custom 6-Face Upload');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleZipFile = async (file: File) => {
    setErrorMessage(null);
    setZipSkipped([]);
    setBusyLabel(`Extracting ${file.name}...`);
    try {
      const { images, skippedFiles } = await readSkyboxZip(file);
      setZipSkipped(skippedFiles);
      const nextSlots: Partial<Record<FaceName, UploadedFaceSlot>> = {};
      const pending: UnassignedItem[] = [];

      for (const item of images) {
        const previewUrl = rgbaToPreviewDataUrl(item.image, 200);
        if (item.detection.face && item.detection.confidence === 'high' && !nextSlots[item.detection.face]) {
          nextSlots[item.detection.face] = {
            filename: item.filename,
            image: item.image,
            previewUrl,
            autoDetected: true,
          };
        } else {
          pending.push({
            id: `${item.filename}-${Math.random().toString(36).slice(2, 7)}`,
            filename: item.filename,
            image: item.image,
            previewUrl,
            reason:
              item.detection.confidence === 'ambiguous'
                ? 'ambiguous'
                : item.detection.face
                ? 'duplicate'
                : 'unknown',
          });
        }
      }

      setUnassigned(pending);
      onAssignAllFaces(nextSlots, file.name);
      setTab('six_faces');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not read ZIP archive.');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleCrossFile = async (file: File) => {
    setErrorMessage(null);
    setBusyLabel(`Inspecting cross layout (${file.name})...`);
    try {
      const rgba = await decodeBlobToRgba(file, file.name);
      const detected = detectCrossLayout(rgba.width, rgba.height) ?? '4x3_horizontal';
      const preset: CrossPresetOrder = 'roblox_v7';
      const { assignments, tilePreviews } = buildCrossPreviewTiles(rgba, detected, preset);
      setCrossSheet({
        filename: file.name,
        image: rgba,
        layout: detected,
        preset,
        assignments,
        tilePreviews,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not decode cubemap cross image.');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleEquirectFile = async (file: File) => {
    setErrorMessage(null);
    setBusyLabel(`Loading panorama (${file.name})...`);
    try {
      const rgba = await decodeBlobToRgba(file, file.name);
      const localWarnings: PreflightWarning[] = [];
      const ratio = rgba.width / rgba.height;
      if (Math.abs(ratio - 2) > 0.05) {
        localWarnings.push({
          code: 'aspect_ratio',
          severity: 'warning',
          message: `Uploaded panorama is ${rgba.width}×${rgba.height} (aspect ${ratio.toFixed(2)}:1 instead of 2:1). Results may appear vertically stretched.`,
        });
      }
      onLoadEquirectangular(rgba, file.name, localWarnings);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not decode panorama image.');
    } finally {
      setBusyLabel(null);
    }
  };

  const assignPendingToFace = (itemId: string, face: FaceName) => {
    const item = unassigned.find((u) => u.id === itemId);
    if (!item) return;
    onSetSingleFace(face, {
      filename: item.filename,
      image: item.image,
      previewUrl: item.previewUrl,
      autoDetected: false,
    });
    setUnassigned((prev) => prev.filter((u) => u.id !== itemId));
  };

  const facePreviewUrls = useMemo(() => {
    const out = {} as Partial<Record<FaceName, string>>;
    for (const face of FACE_ORDER) {
      const slot = faceSlots[face];
      if (!slot) continue;
      const tf = faceTransforms[face];
      if (tf.rotateDeg === 0 && !tf.flipH && !tf.flipV) {
        out[face] = slot.previewUrl;
      } else {
        // Compute small transformed preview cleanly
        const smallCanvas = document.createElement('canvas');
        const img = slot.image;
        const transformed = transformFaceImage(img, tf);
        out[face] = rgbaToPreviewDataUrl(transformed, 180);
        smallCanvas.remove();
      }
    }
    return out;
  }, [faceSlots, faceTransforms]);

  const assignedCount = FACE_ORDER.filter((f) => Boolean(faceSlots[f])).length;

  return (
    <section
      id="import"
      aria-label="Skybox Input and Mapping Workbench"
      className="rounded-xl border border-white/10 bg-[#121722] overflow-hidden"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-semibold text-white">1. Input & Face Mapping</h2>
          <span className="text-xs text-slate-400">
            Active: <span className="text-slate-200 font-medium">{activeSourceLabel}</span>{' '}
            ·{' '}
            {sourceMode === 'equirect'
              ? '2:1 Spherical Master'
              : `${assignedCount}/6 faces mapped`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10 max-w-full">
            {(
              [
                ['samples', 'Samples'],
                ['six_faces', '6 Faces'],
                ['zip', 'ZIP Pack'],
                ['cross', 'Cross Sheet'],
                ['equirect', '2:1 Panorama'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === id
                    ? 'bg-indigo-500 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onResetWorkspace}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 bg-[#0B0E14] border border-white/10 hover:text-white hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="p-5 space-y-4">
        {/* Sample Packs Tab */}
        {tab === 'samples' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg bg-[#0B0E14] border border-white/10 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
                  Purple Night Skybox (V4 Source Pack)
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Real 6-face 1024×1024 Roblox skybox with subtle edge disagreements. Converts into a 2048×1024 spherical master and 6 seam-matched PNGs matching the V7 pipeline.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-400">6 × 1024px PNG · Roblox</span>
                <button
                  type="button"
                  onClick={() => onLoadSample('purple_night')}
                  className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-indigo-500 text-white hover:bg-indigo-400 transition-colors whitespace-nowrap shrink-0"
                >
                  Load Purple Night
                </button>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-[#0B0E14] border border-white/10 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Grid2X2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  Directional Calibration Grid
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Synthetic color-coded environment (Front=Coral, Back=Cyan, Left=Green, Right=Amber, Up=Blue, Down=Violet) with 30° spherical rings to verify orientation and edge seams.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-400">6 × 512px Procedural</span>
                <button
                  type="button"
                  onClick={() => onLoadSample('calibration')}
                  className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-[#181E2C] text-white border border-white/15 hover:border-white/30 transition-colors whitespace-nowrap shrink-0"
                >
                  Load Calibration Grid
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 6 Faces Tab */}
        {tab === 'six_faces' && (
          <div className="space-y-4">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files.length > 0) handleMultipleFiles(e.dataTransfer.files);
              }}
              className="rounded-lg border border-dashed border-white/20 bg-[#0B0E14] p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3">
                <Upload className="w-5 h-5 text-indigo-400 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-white">
                    Drop six face images (PNG, JPG, WebP) or a ZIP archive
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Auto-matches FRONT/Ft, BACK/Bk, LEFT/Lf, RIGHT/Rt, UP, DOWN — ambiguous names ask for manual assignment.
                  </div>
                </div>
              </div>
              <input
                ref={sixFileInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.zip,image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handleMultipleFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => sixFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-indigo-500 text-white hover:bg-indigo-400 transition-colors whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Browse 6 Files
              </button>
            </div>
          </div>
        )}

        {/* ZIP Tab */}
        {tab === 'zip' && (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) handleZipFile(f);
            }}
            className="rounded-lg border border-dashed border-white/20 bg-[#0B0E14] p-6 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3">
              <Archive className="w-5 h-5 text-indigo-400 shrink-0" />
              <div>
                <div className="text-sm font-medium text-white">
                  Upload a skybox .ZIP archive
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Reads PNG/JPG/WebP textures locally in browser memory, detects face roles, and lets you review or reassign faces before exporting.
                </div>
              </div>
            </div>
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleZipFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => zipInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-indigo-500 text-white hover:bg-indigo-400 transition-colors whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5" />
              Select ZIP Archive
            </button>
          </div>
        )}

        {/* Cross Sheet Tab */}
        {tab === 'cross' && (
          <div className="space-y-4">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files[0];
                if (f) handleCrossFile(f);
              }}
              className="rounded-lg border border-dashed border-white/20 bg-[#0B0E14] p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3">
                <Grid2X2 className="w-5 h-5 text-indigo-400 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-white">
                    Upload a Cubemap Cross or Strip Image (4×3, 3×4, 6×1, 1×6)
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Preview the six sliced tiles and verify each face assignment before running spherical conversion.
                  </div>
                </div>
              </div>
              <input
                ref={crossInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleCrossFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => crossInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-indigo-500 text-white hover:bg-indigo-400 transition-colors whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Select Cross Sheet
              </button>
            </div>

            {crossSheet && (
              <div className="p-4 rounded-lg bg-[#0B0E14] border border-white/10 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Cross Tile Verification · {crossSheet.filename}
                    </div>
                    <div className="text-xs text-slate-400 font-mono mt-0.5">
                      Sheet {crossSheet.image.width}×{crossSheet.image.height} — verify every tile&apos;s target face
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Cross layout format"
                      value={crossSheet.layout}
                      onChange={(e) => {
                        const layout = e.target.value as CrossLayoutId;
                        const { assignments, tilePreviews } = buildCrossPreviewTiles(
                          crossSheet.image,
                          layout,
                          crossSheet.preset
                        );
                        setCrossSheet({ ...crossSheet, layout, assignments, tilePreviews });
                      }}
                      className="px-2.5 py-1.5 rounded bg-[#121722] border border-white/15 text-xs text-slate-200"
                    >
                      <option value="4x3_horizontal">4×3 Horizontal Cross</option>
                      <option value="3x4_vertical">3×4 Vertical Cross</option>
                      <option value="6x1_strip">6×1 Horizontal Strip</option>
                      <option value="1x6_strip">1×6 Vertical Strip</option>
                    </select>
                    <select
                      aria-label="Cross face order preset"
                      value={crossSheet.preset}
                      onChange={(e) => {
                        const preset = e.target.value as CrossPresetOrder;
                        const { assignments, tilePreviews } = buildCrossPreviewTiles(
                          crossSheet.image,
                          crossSheet.layout,
                          preset
                        );
                        setCrossSheet({ ...crossSheet, preset, assignments, tilePreviews });
                      }}
                      className="px-2.5 py-1.5 rounded bg-[#121722] border border-white/15 text-xs text-slate-200"
                    >
                      <option value="roblox_v7">Roblox Cross (F-L-B-R)</option>
                      <option value="opengl_standard">Standard Cross (R-F-L-B)</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          const faces: CubemapFaces = sliceCrossImage(
                            crossSheet.image,
                            crossSheet.layout,
                            crossSheet.assignments,
                            crossSheet.preset
                          );
                          const mapped: Partial<Record<FaceName, UploadedFaceSlot>> = {};
                          for (const f of FACE_ORDER) {
                            mapped[f] = {
                              filename: `${crossSheet.filename} [${f}]`,
                              image: faces[f],
                              previewUrl: rgbaToPreviewDataUrl(faces[f], 200),
                              autoDetected: false,
                            };
                          }
                          onAssignAllFaces(mapped, crossSheet.filename);
                          setCrossSheet(null);
                          setTab('six_faces');
                        } catch (err) {
                          setErrorMessage(err instanceof Error ? err.message : 'Invalid tile assignment.');
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0"
                    >
                      Apply 6 Sliced Tiles
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                  {getCrossSlots(crossSheet.layout, crossSheet.preset).slots.map((slot) => (
                    <div
                      key={slot.id}
                      className="p-2 rounded bg-[#121722] border border-white/10 space-y-2"
                    >
                      <img
                        src={crossSheet.tilePreviews[slot.id]}
                        alt={`Tile at column ${slot.col + 1}, row ${slot.row + 1}`}
                        className="w-full aspect-square object-cover rounded border border-white/10"
                      />
                      <select
                        aria-label={`Assign tile ${slot.id}`}
                        value={crossSheet.assignments[slot.id] ?? slot.defaultFace}
                        onChange={(e) =>
                          setCrossSheet({
                            ...crossSheet,
                            assignments: {
                              ...crossSheet.assignments,
                              [slot.id]: e.target.value as FaceName,
                            },
                          })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0B0E14] border border-white/15 text-xs text-white"
                      >
                        {FACE_ORDER.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2:1 Equirectangular Panorama Tab */}
        {tab === 'equirect' && (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) handleEquirectFile(f);
            }}
            className="rounded-lg border border-dashed border-white/20 bg-[#0B0E14] p-6 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3">
              <Globe className="w-5 h-5 text-indigo-400 shrink-0" />
              <div>
                <div className="text-sm font-medium text-white">
                  Upload a 2:1 Equirectangular Panorama
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Uses your panorama directly as the spherical master and renders 6 full perspective Roblox PNG faces from its center.
                </div>
              </div>
            </div>
            <input
              ref={equirectInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleEquirectFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => equirectInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-indigo-500 text-white hover:bg-indigo-400 transition-colors whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              Select Panorama Image
            </button>
          </div>
        )}

        {/* Unassigned / Ambiguous Files Prompt */}
        {unassigned.length > 0 && (
          <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-400/30 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {unassigned.length} image{unassigned.length > 1 ? 's' : ''} had ambiguous or unrecognized face names — assign manually:
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {unassigned.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 p-2.5 rounded bg-[#0B0E14] border border-white/10"
                >
                  <img
                    src={item.previewUrl}
                    alt={item.filename}
                    className="w-12 h-12 rounded object-cover border border-white/10 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-white truncate">{item.filename}</div>
                    <select
                      aria-label={`Assign ${item.filename} to face`}
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) assignPendingToFace(item.id, e.target.value as FaceName);
                      }}
                      className="mt-1.5 w-full px-2 py-1 rounded bg-[#121722] border border-white/15 text-xs text-slate-200"
                    >
                      <option value="">Assign to face...</option>
                      {FACE_ORDER.map((f) => (
                        <option key={f} value={f}>
                          {f} ({ROBLOX_PROPERTY_MAP[f]})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Active 6-Face Mapping & Orientation Grid */}
        {sourceMode === 'cubemap' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-slate-300">
                Mapped Source Faces (Originals preserved untouched)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOrientationEditor((v) => !v)}
                  aria-expanded={showOrientationEditor}
                  className="px-2.5 py-1 rounded text-xs font-medium bg-[#0B0E14] text-slate-300 border border-white/10 hover:text-white hover:border-white/25 transition-colors"
                >
                  {showOrientationEditor ? 'Hide Orientation Editor' : 'Orientation & Swap Editor'}
                </button>
                {showOrientationEditor && (
                  <button
                    type="button"
                    onClick={onResetTransforms}
                    className="px-2.5 py-1 rounded text-xs font-medium text-slate-400 hover:text-white"
                  >
                    Reset Rotations
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {FACE_ORDER.map((face) => {
                const slot = faceSlots[face];
                const tf = faceTransforms[face];
                const hasEdit = tf.rotateDeg !== 0 || tf.flipH || tf.flipV;

                return (
                  <div
                    key={face}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={async (e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files[0];
                      if (!file) return;
                      try {
                        const img = await decodeBlobToRgba(file, file.name);
                        onSetSingleFace(face, {
                          filename: file.name,
                          image: img,
                          previewUrl: rgbaToPreviewDataUrl(img, 200),
                          autoDetected: false,
                        });
                      } catch {
                        setErrorMessage(`Could not decode ${file.name} for ${face}.`);
                      }
                    }}
                    className="rounded-lg bg-[#0B0E14] border border-white/10 p-2.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">{face}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {ROBLOX_PROPERTY_MAP[face]}
                      </span>
                    </div>

                    <div className="relative aspect-square rounded bg-[#121722] border border-white/10 overflow-hidden flex items-center justify-center">
                      {slot ? (
                        <img
                          src={facePreviewUrls[face]}
                          alt={`${face} source face`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-500">Drop {face}</span>
                      )}
                      {hasEdit && (
                        <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-indigo-500/90 text-[10px] font-mono text-white">
                          {tf.rotateDeg}°{tf.flipH ? 'H' : ''}{tf.flipV ? 'V' : ''}
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-400 truncate font-mono">
                      {slot ? `${slot.image.width}×${slot.image.height}` : 'Missing'}
                    </div>

                    {showOrientationEditor && (
                      <div className="space-y-1.5 pt-1 border-t border-white/10">
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            title="Rotate 90° clockwise"
                            aria-label={`Rotate ${face} 90 degrees`}
                            onClick={() =>
                              onUpdateFaceTransform(face, {
                                ...tf,
                                rotateDeg: ((tf.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270,
                              })
                            }
                            className="flex-1 inline-flex items-center justify-center py-1 rounded bg-[#121722] border border-white/10 text-slate-300 hover:text-white"
                          >
                            <RotateCw className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="Flip horizontally"
                            aria-label={`Flip ${face} horizontally`}
                            onClick={() =>
                              onUpdateFaceTransform(face, { ...tf, flipH: !tf.flipH })
                            }
                            className={`flex-1 inline-flex items-center justify-center py-1 rounded border ${
                              tf.flipH
                                ? 'bg-indigo-500/25 border-indigo-400/40 text-indigo-200'
                                : 'bg-[#121722] border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            <FlipHorizontal2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="Flip vertically"
                            aria-label={`Flip ${face} vertically`}
                            onClick={() =>
                              onUpdateFaceTransform(face, { ...tf, flipV: !tf.flipV })
                            }
                            className={`flex-1 inline-flex items-center justify-center py-1 rounded border ${
                              tf.flipV
                                ? 'bg-indigo-500/25 border-indigo-400/40 text-indigo-200'
                                : 'bg-[#121722] border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            <FlipVertical2 className="w-3 h-3" />
                          </button>
                        </div>
                        <select
                          aria-label={`Swap ${face} with another face`}
                          value={face}
                          onChange={(e) => {
                            const target = e.target.value as FaceName;
                            if (target !== face) onSwapFaces(face, target);
                          }}
                          className="w-full px-1.5 py-1 rounded bg-[#121722] border border-white/10 text-[11px] text-slate-300"
                        >
                          {FACE_ORDER.map((f) => (
                            <option key={f} value={f}>
                              {f === face ? `Slot: ${f}` : `Swap ↔ ${f}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Busy, Error, Warnings & Local Privacy Bar */}
        {busyLabel && (
          <div className="text-xs text-indigo-300 font-medium">{busyLabel}</div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-lg bg-rose-500/15 border border-rose-400/30 text-xs text-rose-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {zipSkipped.length > 0 && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-300">
            <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>Skipped non-image entries: {zipSkipped.join(', ')}</span>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="space-y-1.5">
            {warnings.map((w, idx) => (
              <div
                key={`${w.code}-${idx}`}
                className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs ${
                  w.severity === 'warning'
                    ? 'bg-amber-500/10 border-amber-400/30 text-amber-200'
                    : 'bg-white/5 border-white/10 text-slate-300'
                }`}
              >
                {w.severity === 'warning' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                )}
                <span>{w.message}</span>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-400 pt-1">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            Local browser processing — uploaded skybox artwork stays in your browser memory and is never uploaded to Cloudflare or any external server.
          </span>
        </div>
      </div>
    </section>
  );
}
