'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Globe,
  Grid2X2,
  Image as ImageIcon,
  Info,
  Plus,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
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
  onClearSingleFace: (face: FaceName) => void;
  onAssignAllFaces: (slots: Partial<Record<FaceName, UploadedFaceSlot>>, label: string) => void;
  onSwapFaces: (faceA: FaceName, faceB: FaceName) => void;
  onUpdateFaceTransform: (face: FaceName, next: FaceTransform) => void;
  onResetTransforms: () => void;
  onLoadEquirectangular: (master: RgbaImage, label: string, warnings: PreflightWarning[]) => void;
  onLoadSample: (sampleId: 'sphere_reference' | 'calibration') => void;
  onResetWorkspace: () => void;
}

interface UnassignedItem {
  id: string;
  filename: string;
  image: RgbaImage;
  previewUrl: string;
  reason: 'ambiguous' | 'unknown' | 'duplicate';
}

const FACE_FRIENDLY_META: Record<
  FaceName,
  { friendly: string; hint: string; gridClass: string }
> = {
  UP: {
    friendly: 'Up · Sky / Top',
    hint: 'Looks straight up overhead',
    gridClass: 'col-start-2 row-start-1',
  },
  LEFT: {
    friendly: 'Left Side',
    hint: 'To your left when facing Front',
    gridClass: 'col-start-1 row-start-2',
  },
  FRONT: {
    friendly: 'Front · Center',
    hint: 'Straight ahead Horizon',
    gridClass: 'col-start-2 row-start-2',
  },
  RIGHT: {
    friendly: 'Right Side',
    hint: 'To your right when facing Front',
    gridClass: 'col-start-3 row-start-2',
  },
  BACK: {
    friendly: 'Back · Behind',
    hint: 'Directly behind you',
    gridClass: 'col-start-4 row-start-2',
  },
  DOWN: {
    friendly: 'Down · Ground',
    hint: 'Looks straight down below',
    gridClass: 'col-start-2 row-start-3',
  },
};

const CROSS_LAYOUT_FACES: readonly FaceName[] = ['UP', 'LEFT', 'FRONT', 'RIGHT', 'BACK', 'DOWN'];

export default function ImportWorkbench({
  activeSourceLabel,
  sourceMode,
  faceSlots,
  faceTransforms,
  warnings,
  onSetSingleFace,
  onClearSingleFace,
  onAssignAllFaces,
  onSwapFaces,
  onUpdateFaceTransform,
  onResetTransforms,
  onLoadEquirectangular,
  onLoadSample,
  onResetWorkspace,
}: ImportWorkbenchProps) {
  const [tab, setTab] = useState<InputTabId>('six_faces');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [unassigned, setUnassigned] = useState<UnassignedItem[]>([]);
  const [zipSkipped, setZipSkipped] = useState<string[]>([]);

  // Drag-to-swap state between squares/cards
  const [draggedFace, setDraggedFace] = useState<FaceName | null>(null);
  const [dragOverFace, setDragOverFace] = useState<FaceName | null>(null);

  // Interactive Face Slot Modal state (click any cross-map square or card)
  const [activeModalFace, setActiveModalFace] = useState<FaceName | null>(null);
  const [stagedSlot, setStagedSlot] = useState<UploadedFaceSlot | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const modalFileInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (!activeModalFace) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveModalFace(null);
        setStagedSlot(null);
        setModalError(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeModalFace]);

  const openFaceModal = (face: FaceName) => {
    setActiveModalFace(face);
    setStagedSlot(null);
    setModalError(null);
  };

  const handleStageModalFile = async (file: File) => {
    setModalError(null);
    if (!/\.(png|jpg|jpeg|webp)$/i.test(file.name)) {
      setModalError(`"${file.name}" is not a PNG, JPG, or WebP image.`);
      return;
    }
    try {
      const rgba = await decodeBlobToRgba(file, file.name);
      const previewUrl = rgbaToPreviewDataUrl(rgba, 260);
      setStagedSlot({
        filename: file.name,
        image: rgba,
        previewUrl,
        autoDetected: false,
      });
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : `Could not read "${file.name}". Please choose a valid image file.`
      );
    }
  };

  const buildCrossPreviewTiles = (
    image: RgbaImage,
    layout: CrossLayoutId,
    preset: CrossPresetOrder
  ): { assignments: Record<string, FaceName>; tilePreviews: Record<string, string> } => {
    const { cols, rows, slots } = getCrossSlots(layout, preset);
    const tileW = Math.floor(image.width / cols);
    const tileH = Math.floor(image.height / rows);
    const tileSize = Math.min(tileW, tileH);
    if (tileSize <= 0) {
      throw new Error('Cross image is too small to extract cubemap tiles.');
    }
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

    if (list.length === 1 && list[0].name.toLowerCase().endsWith('.zip')) {
      await handleZipFile(list[0]);
      return;
    }

    setBusyLabel('Reading image files...');
    try {
      const nextSlots: Partial<Record<FaceName, UploadedFaceSlot>> = { ...faceSlots };
      const seenInBatch = new Set<FaceName>();
      const pending: UnassignedItem[] = [];
      let assignedAny = false;

      for (const file of list) {
        if (!/\.(png|jpg|jpeg|webp)$/i.test(file.name)) {
          setErrorMessage(`Unsupported file "${file.name}". Please upload PNG, JPG, WebP, or ZIP files.`);
          continue;
        }
        try {
          const rgba = await decodeBlobToRgba(file, file.name);
          const previewUrl = rgbaToPreviewDataUrl(rgba, 200);
          const det = detectFaceFromFilename(file.name);

          if (det.face && det.confidence === 'high' && !seenInBatch.has(det.face)) {
            seenInBatch.add(det.face);
            nextSlots[det.face] = {
              filename: file.name,
              image: rgba,
              previewUrl,
              autoDetected: true,
            };
            assignedAny = true;
          } else {
            pending.push({
              id: `${file.name}-${Math.random().toString(36).slice(2, 7)}`,
              filename: file.name,
              image: rgba,
              previewUrl,
              reason: det.confidence === 'ambiguous' ? 'ambiguous' : det.face ? 'duplicate' : 'unknown',
            });
          }
        } catch (err) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : `Failed to decode "${file.name}". Ensure it is a valid PNG, JPG, or WebP image.`
          );
        }
      }

      setUnassigned(pending);
      if (assignedAny) {
        onAssignAllFaces(nextSlots, 'Custom 6-Face Upload');
      }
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
        const transformed = transformFaceImage(slot.image, tf);
        out[face] = rgbaToPreviewDataUrl(transformed, 180);
      }
    }
    return out;
  }, [faceSlots, faceTransforms]);

  const handleFaceDrop = async (targetFace: FaceName, e: React.DragEvent) => {
    e.preventDefault();
    setDragOverFace(null);

    if (draggedFace && draggedFace !== targetFace) {
      onSwapFaces(draggedFace, targetFace);
      setDraggedFace(null);
      return;
    }
    setDraggedFace(null);

    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    try {
      const img = await decodeBlobToRgba(file, file.name);
      onSetSingleFace(targetFace, {
        filename: file.name,
        image: img,
        previewUrl: rgbaToPreviewDataUrl(img, 200),
        autoDetected: false,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : `Could not read "${file.name}" for ${targetFace}.`
      );
    }
  };

  const assignedCount = FACE_ORDER.filter((f) => Boolean(faceSlots[f])).length;

  return (
    <section
      id="import"
      aria-label="Skybox Input and Face Mapping Workbench"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            1. Add & Arrange Your Skybox Faces
          </h2>
          <span className="text-xs text-slate-500">
            Active: <span className="text-slate-800 font-medium">{activeSourceLabel}</span>
            {' · '}
            {sourceMode === 'equirect'
              ? '2:1 Spherical Master'
              : `${assignedCount} of 6 faces ready`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 max-w-full">
            {(
              [
                ['six_faces', '6 Faces Map'],
                ['samples', 'Samples'],
                ['zip', 'ZIP Pack'],
                ['cross', 'Cross Sheet'],
                ['equirect', '2:1 Panorama'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7] ${
                  tab === id
                    ? 'bg-[#4F6EF7] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setUnassigned([]);
              setZipSkipped([]);
              setCrossSheet(null);
              setErrorMessage(null);
              setModalError(null);
              setStagedSlot(null);
              setActiveModalFace(null);
              onResetWorkspace();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear All
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="p-5 space-y-5">
        {/* 6 Faces Interactive Cross Map Tab */}
        {tab === 'six_faces' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Interactive 4x3 Cross Map */}
              <div className="lg:col-span-8 rounded-2xl border border-indigo-100 bg-[#F7F9FF] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Interactive Cubemap Cross Map
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Click any square to choose &amp; import its image. Hover any filled square to see its filename, or drag one square onto another to swap them.
                    </p>
                  </div>
                </div>

                {/* 4x3 Unfolded Cross Layout */}
                <div className="overflow-x-auto pb-1">
                  <div
                    className="grid grid-cols-4 grid-rows-3 gap-2.5 min-w-[440px] max-w-[580px] mx-auto pt-1"
                    role="group"
                    aria-label="Cubemap 4 by 3 cross map"
                  >
                    {CROSS_LAYOUT_FACES.map((face) => {
                      const slot = faceSlots[face];
                      const meta = FACE_FRIENDLY_META[face];
                      const tf = faceTransforms[face];
                      const hasEdit = tf.rotateDeg !== 0 || tf.flipH || tf.flipV;
                      const isDragTarget = dragOverFace === face && draggedFace !== face;

                      return (
                        <button
                          key={face}
                          type="button"
                          draggable={Boolean(slot)}
                          onDragStart={() => setDraggedFace(face)}
                          onDragEnd={() => {
                            setDraggedFace(null);
                            setDragOverFace(null);
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragOverFace !== face) setDragOverFace(face);
                          }}
                          onDragLeave={() => {
                            if (dragOverFace === face) setDragOverFace(null);
                          }}
                          onDrop={(e) => void handleFaceDrop(face, e)}
                          onClick={() => openFaceModal(face)}
                          title={
                            slot
                              ? `${face} (${ROBLOX_PROPERTY_MAP[face]}): ${slot.filename} — Click to replace, or drag onto another square to swap`
                              : `${face} (${ROBLOX_PROPERTY_MAP[face]}): Empty — Click to choose & import an image`
                          }
                          aria-label={
                            slot
                              ? `${face} square (${meta.friendly}), file ${slot.filename}. Click to replace or edit.`
                              : `${face} square (${meta.friendly}), empty. Click to import an image.`
                          }
                          data-testid={`cross-map-slot-${face}`}
                          className={`${meta.gridClass} group relative aspect-square rounded-xl border-2 text-left transition-all overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7] ${
                            isDragTarget
                              ? 'border-[#4F6EF7] bg-indigo-50 scale-[1.03] shadow-md'
                              : slot
                              ? 'border-slate-200 bg-white hover:border-[#4F6EF7] hover:shadow-md'
                              : 'border-dashed border-indigo-300 bg-white/80 hover:border-[#4F6EF7] hover:bg-indigo-50/50'
                          }`}
                        >
                          {slot ? (
                            <>
                              <img
                                src={facePreviewUrls[face]}
                                alt={`${face} preview (${slot.filename})`}
                                className="w-full h-full object-cover"
                              />
                              {/* Top corner label */}
                              <div className="absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1 pointer-events-none">
                                <span className="px-1.5 py-0.5 rounded-md bg-white/95 border border-slate-200 text-[10px] font-bold text-slate-900 shadow-xs">
                                  {face}
                                </span>
                                {hasEdit && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-[#4F6EF7] text-[10px] font-mono text-white">
                                    {tf.rotateDeg}°
                                  </span>
                                )}
                              </div>
                              {/* Hover filename reveal */}
                              <div className="absolute inset-x-0 bottom-0 p-1.5 bg-slate-900/90 text-white transition-opacity opacity-90 group-hover:opacity-100">
                                <div className="text-[10px] font-mono truncate">
                                  {slot.filename}
                                </div>
                                <div className="hidden group-hover:block text-[9px] text-indigo-200 mt-0.5">
                                  Click to change · Drag to swap
                                </div>
                              </div>
                            </>
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center">
                              <div className="w-7 h-7 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-center text-[#4F6EF7] mb-1 group-hover:scale-110 transition-transform">
                                <Plus className="w-4 h-4" />
                              </div>
                              <div className="text-[11px] font-bold text-slate-800">{face}</div>
                              <div className="text-[10px] text-slate-500 leading-tight mt-0.5">
                                {meta.friendly.split('·')[1]?.trim() ?? ROBLOX_PROPERTY_MAP[face]}
                              </div>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right Quick Upload & Sample Shortcuts */}
              <div className="lg:col-span-4 space-y-3">
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files.length > 0) void handleMultipleFiles(e.dataTransfer.files);
                  }}
                  className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-5 space-y-3 hover:border-[#4F6EF7] transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-[#4F6EF7] shrink-0">
                      <Upload className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        Upload All 6 at Once
                      </div>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        Drop all 6 images (or a ZIP file) here and we&apos;ll match FRONT/Ft, BACK/Bk, LEFT/Lf, RIGHT/Rt, UP, and DOWN automatically.
                      </p>
                    </div>
                  </div>
                  <input
                    ref={sixFileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.zip,image/png,image/jpeg,image/webp"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) void handleMultipleFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => sixFileInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] transition-colors whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Browse 6 Files (or ZIP)
                  </button>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">
                    Try a Built-in Skybox Right Now
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => onLoadSample('sphere_reference')}
                      className="w-full inline-flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium bg-indigo-50 text-[#4F6EF7] border border-indigo-200 hover:bg-indigo-100 transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5" />
                        Built-in Skybox Pack
                      </span>
                      <span className="font-mono text-[11px]">1024px</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onLoadSample('calibration')}
                      className="w-full inline-flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Grid2X2 className="w-3.5 h-3.5 text-emerald-600" />
                        Calibration Sky Grid
                      </span>
                      <span className="font-mono text-[11px]">512px</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sample Packs Tab */}
        {tab === 'samples' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-[#F8FAFF] border border-indigo-200 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Globe className="w-4 h-4 text-[#4F6EF7] shrink-0" />
                  Built-in Skybox Pack
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Included 6-face PNG/WebP skybox (Images_FRONT, LEFT3, BACK, RIGHT, UP, DOWN) ready for Sphere Mode or Classic projection.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-500">6 × 1024px · Sphere Mode</span>
                <button
                  type="button"
                  onClick={() => {
                    onLoadSample('sphere_reference');
                    setTab('six_faces');
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] transition-colors whitespace-nowrap shrink-0"
                >
                  Load Built-in Skybox
                </button>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Grid2X2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  Directional Calibration Grid
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Color-coded spherical calibration shell (Front=Coral, Back=Cyan, Left=Green, Right=Amber, Up=Blue, Down=Violet) with continuous 30° rings and polar bullseyes matched to the active mode.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-500">6 × 512px Procedural</span>
                <button
                  type="button"
                  onClick={() => {
                    onLoadSample('calibration');
                    setTab('six_faces');
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-white text-slate-800 border border-slate-300 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Load Calibration Grid
                </button>
              </div>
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
              if (f) void handleZipFile(f);
            }}
            className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 flex flex-wrap items-center justify-between gap-4 hover:border-[#4F6EF7] transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-[#4F6EF7] shrink-0">
                <Archive className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Upload a skybox .ZIP archive
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Reads PNG/JPG/WebP textures in your browser, places them on the cross map, and lets you swap or adjust before exporting.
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
                if (f) void handleZipFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => zipInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] transition-colors whitespace-nowrap shrink-0"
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
                if (f) void handleCrossFile(f);
              }}
              className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-5 flex flex-wrap items-center justify-between gap-4 hover:border-[#4F6EF7] transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-[#4F6EF7] shrink-0">
                  <Grid2X2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    Upload a Cubemap Cross or Strip Image (4×3, 3×4, 6×1, 1×6)
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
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
                  if (f) void handleCrossFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => crossInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] transition-colors whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Select Cross Sheet
              </button>
            </div>

            {crossSheet && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Cross Tile Verification · {crossSheet.filename}
                    </div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5">
                      Sheet {crossSheet.image.width}×{crossSheet.image.height} — check each tile&apos;s face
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
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-800"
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
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-800"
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
                      className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0"
                    >
                      Apply 6 Sliced Tiles
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                  {getCrossSlots(crossSheet.layout, crossSheet.preset).slots.map((slot) => (
                    <div
                      key={slot.id}
                      className="p-2 rounded-xl bg-white border border-slate-200 space-y-2"
                    >
                      <img
                        src={crossSheet.tilePreviews[slot.id]}
                        alt={`Tile at column ${slot.col + 1}, row ${slot.row + 1}`}
                        className="w-full aspect-square object-cover rounded-lg border border-slate-200"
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
                        className="w-full px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800"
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
              if (f) void handleEquirectFile(f);
            }}
            className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 flex flex-wrap items-center justify-between gap-4 hover:border-[#4F6EF7] transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-[#4F6EF7] shrink-0">
                <Globe className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Upload a 2:1 Equirectangular Panorama
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Uses your panorama directly as the spherical master and renders 6 smooth perspective Roblox PNG faces.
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
                if (f) void handleEquirectFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => equirectInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] transition-colors whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              Select Panorama Image
            </button>
          </div>
        )}

        {/* Unassigned / Ambiguous Files Prompt */}
        {unassigned.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              {unassigned.length} image{unassigned.length > 1 ? 's' : ''} couldn&apos;t be matched by filename — pick which face each belongs to:
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {unassigned.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 p-2.5 rounded-xl bg-white border border-amber-200"
                >
                  <img
                    src={item.previewUrl}
                    alt={item.filename}
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-900 truncate" title={item.filename}>
                      {item.filename}
                    </div>
                    <select
                      aria-label={`Assign ${item.filename} to face`}
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) assignPendingToFace(item.id, e.target.value as FaceName);
                      }}
                      className="mt-1.5 w-full px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800"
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

        {/* Active 6-Face Mapped Source Grid — Always shows filenames & direct swap/rotate controls */}
        {sourceMode === 'cubemap' && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Mapped Source Faces (Originals preserved untouched)
                </div>
                <div className="text-[11px] text-slate-500">
                  See every assigned filename below, drag cards onto one another to swap, or click an image to replace it.
                </div>
              </div>
              <button
                type="button"
                onClick={onResetTransforms}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Rotations
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {FACE_ORDER.map((face) => {
                const slot = faceSlots[face];
                const tf = faceTransforms[face];
                const hasEdit = tf.rotateDeg !== 0 || tf.flipH || tf.flipV;
                const isDragTarget = dragOverFace === face && draggedFace !== face;

                return (
                  <div
                    key={face}
                    draggable={Boolean(slot)}
                    onDragStart={() => setDraggedFace(face)}
                    onDragEnd={() => {
                      setDraggedFace(null);
                      setDragOverFace(null);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverFace !== face) setDragOverFace(face);
                    }}
                    onDragLeave={() => {
                      if (dragOverFace === face) setDragOverFace(null);
                    }}
                    onDrop={(e) => void handleFaceDrop(face, e)}
                    data-testid={`mapped-face-card-${face}`}
                    className={`group rounded-2xl border p-2.5 flex flex-col gap-2 transition-all ${
                      isDragTarget
                        ? 'border-[#4F6EF7] bg-indigo-50/70 shadow-sm'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">{face}</span>
                      <span className="font-mono text-[11px] text-[#4F6EF7]">
                        {ROBLOX_PROPERTY_MAP[face]}
                      </span>
                    </div>

                    {/* Clickable preview thumbnail with hover filename tooltip */}
                    <button
                      type="button"
                      onClick={() => openFaceModal(face)}
                      title={
                        slot
                          ? `${slot.filename} (${slot.image.width}×${slot.image.height}) — Click to replace`
                          : `Click to import image for ${face}`
                      }
                      aria-label={
                        slot
                          ? `Edit or replace ${face} (${slot.filename})`
                          : `Import image for ${face}`
                      }
                      className="relative aspect-square rounded-xl bg-white border border-slate-200 overflow-hidden flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
                    >
                      {slot ? (
                        <>
                          <img
                            src={facePreviewUrls[face]}
                            alt={`${face} source face (${slot.filename})`}
                            className="w-full h-full object-cover"
                          />
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 px-2 py-1 bg-slate-900/90 text-[10px] font-mono text-white opacity-0 group-hover:opacity-100 transition-opacity truncate">
                            {slot.filename}
                          </div>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400 px-2 text-center">
                          Click to add {face}
                        </span>
                      )}
                      {hasEdit && (
                        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-[#4F6EF7] text-[10px] font-mono text-white shadow-xs">
                          {tf.rotateDeg}°{tf.flipH ? 'H' : ''}{tf.flipV ? 'V' : ''}
                        </span>
                      )}
                    </button>

                    {/* Always-visible filename + resolution */}
                    <div className="min-w-0 space-y-0.5">
                      <div
                        className="text-[11px] font-medium text-slate-800 truncate"
                        title={slot ? slot.filename : 'No file assigned'}
                        data-testid={`mapped-face-filename-${face}`}
                      >
                        {slot ? slot.filename : 'Empty slot'}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {slot ? `${slot.image.width}×${slot.image.height} px` : 'Click thumbnail to import'}
                      </div>
                    </div>

                    {/* Direct Rotate, Flip & Swap controls */}
                    <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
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
                          className="flex-1 inline-flex items-center justify-center py-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300 transition-colors"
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
                          className={`flex-1 inline-flex items-center justify-center py-1 rounded-lg border transition-colors ${
                            tf.flipH
                              ? 'bg-indigo-50 border-indigo-300 text-[#4F6EF7]'
                              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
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
                          className={`flex-1 inline-flex items-center justify-center py-1 rounded-lg border transition-colors ${
                            tf.flipV
                              ? 'bg-indigo-50 border-indigo-300 text-[#4F6EF7]'
                              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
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
                        className="w-full px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:border-slate-300"
                      >
                        {FACE_ORDER.map((f) => (
                          <option key={f} value={f}>
                            {f === face ? `Swap ↔` : `Swap with ${f}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Busy, Error, Warnings & Local Privacy Bar */}
        {busyLabel && (
          <div className="text-xs text-[#4F6EF7] font-medium">{busyLabel}</div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {zipSkipped.length > 0 && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
            <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>Skipped non-image entries: {zipSkipped.join(', ')}</span>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="space-y-1.5">
            {warnings.map((w, idx) => (
              <div
                key={`${w.code}-${idx}`}
                className={`flex items-start gap-2 p-2.5 rounded-xl border text-xs ${
                  w.severity === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                {w.severity === 'warning' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-500" />
                )}
                <span>{w.message}</span>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            100% private in your browser — your skybox images stay on your computer and are never uploaded anywhere.
          </span>
        </div>
      </div>

      {/* Interactive Face Slot Import & Swap Dialog */}
      {activeModalFace && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => {
            setActiveModalFace(null);
            setStagedSlot(null);
            setModalError(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="face-slot-modal-title"
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50/80">
              <div>
                <h3
                  id="face-slot-modal-title"
                  className="font-display text-base font-semibold text-slate-900"
                >
                  Choose Image for {activeModalFace}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {FACE_FRIENDLY_META[activeModalFace].friendly} · {ROBLOX_PROPERTY_MAP[activeModalFace]} ({FACE_FRIENDLY_META[activeModalFace].hint})
                </p>
              </div>
              <button
                type="button"
                aria-label="Close face slot dialog"
                onClick={() => {
                  setActiveModalFace(null);
                  setStagedSlot(null);
                  setModalError(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Preview of staged file OR currently assigned file */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleStageModalFile(f);
                }}
                className="rounded-2xl border-2 border-dashed border-indigo-200 bg-[#F8FAFF] p-4 flex flex-col items-center text-center gap-3"
              >
                <input
                  ref={modalFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleStageModalFile(f);
                    e.target.value = '';
                  }}
                />

                {stagedSlot ? (
                  <>
                    <img
                      src={stagedSlot.previewUrl}
                      alt={`Staged preview for ${activeModalFace}`}
                      className="w-32 h-32 rounded-xl object-cover border border-indigo-200 shadow-xs"
                    />
                    <div className="space-y-0.5 max-w-full">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        Ready to import: {stagedSlot.filename}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {stagedSlot.image.width}×{stagedSlot.image.height} px
                      </div>
                    </div>
                  </>
                ) : faceSlots[activeModalFace] ? (
                  <>
                    <img
                      src={facePreviewUrls[activeModalFace]}
                      alt={`Current ${activeModalFace} face`}
                      className="w-28 h-28 rounded-xl object-cover border border-slate-200 shadow-xs"
                    />
                    <div className="space-y-0.5 max-w-full">
                      <div className="text-xs font-medium text-slate-800 truncate">
                        Current file: {faceSlots[activeModalFace]!.filename}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {faceSlots[activeModalFace]!.image.width}×{faceSlots[activeModalFace]!.image.height} px
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-4 space-y-1">
                    <ImageIcon className="w-8 h-8 text-[#4F6EF7] mx-auto" />
                    <div className="text-xs font-semibold text-slate-800">
                      No image in {activeModalFace} yet
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Pick a PNG, JPG, or WebP file or drop it here
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => modalFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#4F6EF7]" />
                    {stagedSlot || faceSlots[activeModalFace] ? 'Choose Different File' : 'Choose Image File'}
                  </button>

                  {stagedSlot && (
                    <button
                      type="button"
                      onClick={() => {
                        onSetSingleFace(activeModalFace, stagedSlot);
                        setActiveModalFace(null);
                        setStagedSlot(null);
                        setModalError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Import Into {activeModalFace}
                    </button>
                  )}
                </div>
              </div>

              {modalError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {modalError}
                </div>
              )}

              {/* Quick Orientation & Swap actions for this square */}
              {faceSlots[activeModalFace] && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Adjust or Swap {activeModalFace}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClearSingleFace(activeModalFace);
                        setActiveModalFace(null);
                        setStagedSlot(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const tf = faceTransforms[activeModalFace];
                        onUpdateFaceTransform(activeModalFace, {
                          ...tf,
                          rotateDeg: ((tf.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270,
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 hover:bg-slate-100"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      Rotate 90°
                    </button>
                    <div className="flex-1 flex items-center gap-1.5">
                      <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <select
                        aria-label={`Swap ${activeModalFace} square with`}
                        value={activeModalFace}
                        onChange={(e) => {
                          const target = e.target.value as FaceName;
                          if (target !== activeModalFace) {
                            onSwapFaces(activeModalFace, target);
                            setActiveModalFace(null);
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700"
                      >
                        {FACE_ORDER.map((f) => (
                          <option key={f} value={f}>
                            {f === activeModalFace ? `Swap with another face...` : `Swap with ${f}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
