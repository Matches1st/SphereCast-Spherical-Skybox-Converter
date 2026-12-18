'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Download,
  Eye,
  Grid,
  Layers,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  equirectAnglesToPixel,
  faceUVToRay,
  rayToEquirectAngles,
} from '@/lib/skybox/projection';
import {
  SPHERE_BELT_SECTOR_BOUNDARIES_DEG,
  SPHERE_CAP_LAT_RAD,
  mappingRotationToQuaternion,
  prepareSphereSourceFaces,
  renderSphereModeEquirectangular,
  rotateVectorByQuaternion,
} from '@/lib/skybox/sphereMode';
import {
  CrossPresetOrder,
  formatOutputFilename,
  getCrossSlots,
} from '@/lib/skybox/io';
import {
  buildAndDownloadSkyboxZip,
  renderCrossPreviewBlob,
  rgbaToPngBlob,
  triggerBlobDownload,
} from '@/lib/skybox/browserExport';
import {
  AlphaMode,
  ConventionId,
  ConversionMode,
  CrossLayoutId,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  MappingRotation,
  ROBLOX_PROPERTY_MAP,
  RgbaImage,
  SeamReport,
} from '@/lib/skybox/types';

interface Maps2DViewProps {
  master: RgbaImage | null;
  outputFaces: CubemapFaces | null;
  targetConvention: ConventionId;
  filenamePrefix: string;
  seamReport: SeamReport | null;
  onJumpToDirection: (yawDeg: number, pitchDeg: number) => void;
  conversionMode?: ConversionMode;
  mappingRotation?: MappingRotation;
  sourceFaces?: CubemapFaces | null;
  sourceTransforms?: Record<FaceName, FaceTransform>;
  alphaMode?: AlphaMode;
  flattenColor?: string;
  isStale?: boolean;
  onApplyReproject?: () => void;
}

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
  RIGHT: { yawDeg: -90, pitchDeg: 0 },
  UP: { yawDeg: 0, pitchDeg: 89.5 },
  DOWN: { yawDeg: 0, pitchDeg: -89.5 },
};

export default function Maps2DView({
  master,
  outputFaces,
  targetConvention,
  filenamePrefix,
  seamReport,
  onJumpToDirection,
  conversionMode = 'classic',
  mappingRotation,
  sourceFaces = null,
  sourceTransforms,
  alphaMode = 'preserve',
  flattenColor = '#0B0E14',
  isStale = false,
  onApplyReproject,
}: Maps2DViewProps) {
  const panoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inspectorCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [showGrid, setShowGrid] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [showCaptureRegions, setShowCaptureRegions] = useState(true);
  const [showPatchBoundaries, setShowPatchBoundaries] = useState(true);
  const [crossPreset, setCrossPreset] = useState<CrossPresetOrder>('roblox_v7');
  const [crossLayout, setCrossLayout] = useState<CrossLayoutId>('4x3_horizontal');
  const [selectedFace, setSelectedFace] = useState<FaceName>('FRONT');
  const [inspectorZoom, setInspectorZoom] = useState<1 | 2 | 4>(1);

  const livePanoImage = useMemo(() => {
    if (
      conversionMode !== 'sphere' ||
      !isStale ||
      !sourceFaces ||
      !mappingRotation ||
      !sourceTransforms
    ) {
      return master;
    }
    const prepared = prepareSphereSourceFaces(sourceFaces, sourceTransforms);
    return renderSphereModeEquirectangular(prepared, 512, 256, {
      alphaMode,
      flattenColor,
      mappingRotation,
    });
  }, [
    conversionMode,
    isStale,
    sourceFaces,
    mappingRotation,
    sourceTransforms,
    alphaMode,
    flattenColor,
    master,
  ]);

  // Draw 2:1 Equirectangular Panorama Map with overlays
  useEffect(() => {
    const canvas = panoCanvasRef.current;
    const activePano = livePanoImage ?? master;
    if (!canvas || !activePano) return;

    const displayW = 1024;
    const displayH = 512;
    canvas.width = displayW;
    canvas.height = displayH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const off = document.createElement('canvas');
    off.width = activePano.width;
    off.height = activePano.height;
    const oCtx = off.getContext('2d');
    if (oCtx) {
      oCtx.putImageData(
        new ImageData(
          new Uint8ClampedArray(activePano.data),
          activePano.width,
          activePano.height
        ),
        0,
        0
      );
      ctx.drawImage(off, 0, 0, displayW, displayH);
    }

    if (showGrid) {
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

    if (showGuides) {
      // Horizon / equator
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, displayH / 2);
      ctx.lineTo(displayW, displayH / 2);
      ctx.stroke();

      // Wrap seam borders
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(1, 0);
      ctx.lineTo(1, displayH);
      ctx.moveTo(displayW - 1, 0);
      ctx.lineTo(displayW - 1, displayH);
      ctx.stroke();
      ctx.setLineDash([]);

      const drawBadge = (text: string, x: number, y: number, color: string) => {
        ctx.font = '600 11px sans-serif';
        const w = ctx.measureText(text).width + 12;
        ctx.fillStyle = 'rgba(11, 14, 20, 0.8)';
        ctx.fillRect(x - 6, y - 12, w, 16);
        ctx.fillStyle = color;
        ctx.fillText(text, x, y);
      };

      drawBadge('EQUATOR (0°)', 14, displayH / 2 - 6, 'rgba(251, 191, 36, 0.95)');
      drawBadge('NORTH POLE (+90° ZENITH)', 14, 20, 'rgba(196, 181, 253, 0.98)');
      drawBadge('SOUTH POLE (-90° NADIR)', 14, displayH - 10, 'rgba(196, 181, 253, 0.98)');
    }

    if (showCaptureRegions) {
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

        // Label center of face on panorama, inset away from borders & wrap seam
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

    if (conversionMode === 'sphere' && showPatchBoundaries) {
      const qFwd = mappingRotation
        ? mappingRotationToQuaternion(mappingRotation)
        : ([0, 0, 0, 1] as [number, number, number, number]);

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
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([5, 4]);

      // +/- 41.4096° Polar Cap Circles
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

      // 45°, 135°, 225°, 315° Sector Meridians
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
    livePanoImage,
    master,
    showGrid,
    showGuides,
    showCaptureRegions,
    showPatchBoundaries,
    conversionMode,
    mappingRotation,
    targetConvention,
  ]);

  // Draw 2D Cubemap Cross Atlas
  const crossSpec = useMemo(
    () => getCrossSlots(crossLayout, crossPreset),
    [crossLayout, crossPreset]
  );

  useEffect(() => {
    const canvas = crossCanvasRef.current;
    if (!canvas || !outputFaces) return;

    const tileSize = 180;
    const pad = 10;
    const labelH = 22;
    const cellW = tileSize;
    const cellH = tileSize + labelH;
    canvas.width = crossSpec.cols * cellW + (crossSpec.cols + 1) * pad;
    canvas.height = crossSpec.rows * cellH + (crossSpec.rows + 1) * pad;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#F1F5FB';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const tmp = document.createElement('canvas');
    const tCtx = tmp.getContext('2d');

    for (const slot of crossSpec.slots) {
      const face = slot.defaultFace;
      const img = outputFaces[face];
      const x = pad + slot.col * (cellW + pad);
      const y = pad + slot.row * (cellH + pad);

      ctx.fillStyle = selectedFace === face ? '#4F6EF7' : '#475569';
      ctx.font = '600 12px monospace';
      ctx.fillText(`${face} · ${ROBLOX_PROPERTY_MAP[face]}`, x, y + 15);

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

      ctx.strokeStyle =
        selectedFace === face ? '#4F6EF7' : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = selectedFace === face ? 2.5 : 1;
      ctx.strokeRect(x + 0.5, y + labelH + 0.5, tileSize - 1, tileSize - 1);
    }
  }, [outputFaces, crossSpec, selectedFace]);

  // Draw Face Detail Inspector
  useEffect(() => {
    const canvas = inspectorCanvasRef.current;
    if (!canvas || !outputFaces) return;
    const img = outputFaces[selectedFace];
    if (!img) return;
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  }, [outputFaces, selectedFace]);

  const handlePanoClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = panoCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const yawDeg = (nx - 0.5) * 360;
    const pitchDeg = Math.max(-89.5, Math.min(89.5, (0.5 - ny) * 180));
    onJumpToDirection(yawDeg, pitchDeg);
  };

  const handleCrossClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = crossCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const tileSize = 180;
    const pad = 10;
    const labelH = 22;
    const cellW = tileSize;
    const cellH = tileSize + labelH;

    for (const slot of crossSpec.slots) {
      const x = pad + slot.col * (cellW + pad);
      const y = pad + slot.row * (cellH + pad) + labelH;
      if (cx >= x && cx <= x + tileSize && cy >= y && cy <= y + tileSize) {
        setSelectedFace(slot.defaultFace);
        return;
      }
    }
  };

  const selectedJoins = useMemo(() => {
    if (!seamReport) return [];
    return seamReport.joins.filter(
      (j) => j.faceA === selectedFace || j.faceB === selectedFace
    );
  }, [seamReport, selectedFace]);

  const handleDownloadPanorama = async () => {
    if (!master) return;
    const blob = await rgbaToPngBlob(master);
    const clean = filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
    triggerBlobDownload(blob, `${clean}_Spherical_Master_${master.width}x${master.height}.png`);
  };

  const handleDownloadCross = async () => {
    if (!outputFaces) return;
    const blob = await renderCrossPreviewBlob(outputFaces, crossLayout, crossPreset, 384);
    const clean = filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
    triggerBlobDownload(blob, `${clean}_Cubemap_Cross.png`);
  };

  const handleDownloadSingleFace = async (face: FaceName) => {
    if (!outputFaces) return;
    const blob = await rgbaToPngBlob(outputFaces[face]);
    triggerBlobDownload(blob, formatOutputFilename(filenamePrefix, face));
  };

  if (!master || !outputFaces) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
        Convert or load a skybox to inspect the 2D panorama, cubemap cross atlas, and individual faces.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 2D Equirectangular Master */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              2D Equirectangular Spherical Master
            </h3>
            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
              {master.width} × {master.height} · 2:1 Projection · Click anywhere on the map to look in 3D
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              aria-pressed={showGrid}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                showGrid
                  ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-200'
                  : 'text-slate-600 bg-white border-slate-200 hover:text-slate-900'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              30° Grid
            </button>
            <button
              type="button"
              onClick={() => setShowGuides((v) => !v)}
              aria-pressed={showGuides}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                showGuides
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'text-slate-600 bg-white border-slate-200 hover:text-slate-900'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              Equator &amp; Seam
            </button>
            <button
              type="button"
              onClick={() => setShowCaptureRegions((v) => !v)}
              aria-pressed={showCaptureRegions}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                showCaptureRegions
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'text-slate-600 bg-white border-slate-200 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              90° Cube Captures
            </button>
            {conversionMode === 'sphere' && (
              <button
                type="button"
                onClick={() => setShowPatchBoundaries((v) => !v)}
                aria-pressed={showPatchBoundaries}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  showPatchBoundaries
                    ? 'bg-indigo-50 text-[#4F6EF7] border-indigo-200'
                    : 'text-slate-600 bg-white border-slate-200 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Sphere Patch Boundaries
              </button>
            )}
            <button
              type="button"
              disabled={isStale}
              onClick={handleDownloadPanorama}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:text-slate-900 hover:border-slate-300 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Panorama PNG
            </button>
          </div>
        </div>
        {isStale && conversionMode === 'sphere' && (
          <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              2D panorama shows live Mapping Rotation preview. Click Apply &amp; Reproject to update the full-resolution master, cross atlas, and downloads.
            </span>
            {onApplyReproject && (
              <button
                type="button"
                onClick={onApplyReproject}
                className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold hover:bg-amber-600"
              >
                Apply &amp; Reproject
              </button>
            )}
          </div>
        )}
        <div className="p-4 bg-[#F1F5FB]">
          <canvas
            ref={panoCanvasRef}
            onClick={handlePanoClick}
            className="w-full h-auto rounded-xl border border-slate-200 cursor-crosshair block shadow-xs"
            aria-label="Equirectangular 2:1 panorama map. Click to jump 3D preview direction."
          />
        </div>
      </section>

      {/* 2D Cubemap Cross + Face Detail Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Cubemap Cross Atlas */}
        <section className="xl:col-span-7 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">2D Cubemap Cross Atlas</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Click any tile to inspect its pixels, orientation, and four joining edges
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Cross atlas layout"
                value={`${crossLayout}:${crossPreset}`}
                onChange={(e) => {
                  const [lay, pre] = e.target.value.split(':') as [
                    CrossLayoutId,
                    CrossPresetOrder,
                  ];
                  setCrossLayout(lay);
                  setCrossPreset(pre);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-[#4F6EF7]"
              >
                <option value="4x3_horizontal:roblox_v7">4×3 Roblox Cross (F-L-B-R)</option>
                <option value="4x3_horizontal:opengl_standard">4×3 Standard Cross (R-F-L-B)</option>
                <option value="3x4_vertical:opengl_standard">3×4 Vertical Cross</option>
                <option value="6x1_strip:opengl_standard">6×1 Horizontal Strip</option>
              </select>
              <button
                type="button"
                disabled={isStale}
                onClick={handleDownloadCross}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:text-slate-900 hover:border-slate-300 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download Cross PNG
              </button>
            </div>
          </div>
          <div className="p-4 bg-[#F1F5FB] flex justify-center overflow-x-auto">
            <canvas
              ref={crossCanvasRef}
              onClick={handleCrossClick}
              className="max-w-full h-auto cursor-pointer block rounded-lg"
              aria-label="2D cubemap cross layout. Click a face tile to inspect it."
            />
          </div>
        </section>

        {/* Right: Face Detail Inspector */}
        <section className="xl:col-span-5 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Face Inspector · {selectedFace}
              </h3>
              <p className="text-xs text-slate-500 font-mono mt-0.5">
                {ROBLOX_PROPERTY_MAP[selectedFace]} = {formatOutputFilename(filenamePrefix, selectedFace)} · {outputFaces[selectedFace].width}×{outputFaces[selectedFace].height}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {([1, 2, 4] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setInspectorZoom(z)}
                  className={`px-2 py-1 rounded-lg text-xs font-mono transition-colors ${
                    inspectorZoom === z
                      ? 'bg-[#4F6EF7] text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
                  }`}
                >
                  {z}×
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {FACE_ORDER.map((face) => (
                <button
                  key={face}
                  type="button"
                  onClick={() => setSelectedFace(face)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                    selectedFace === face
                      ? 'bg-[#4F6EF7] text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {face}
                </button>
              ))}
            </div>

            <div className="w-full h-[270px] overflow-auto rounded-xl border border-slate-200 bg-[#F1F5FB] flex items-center justify-center p-2">
              <canvas
                ref={inspectorCanvasRef}
                style={{
                  width: `${inspectorZoom * 240}px`,
                  height: `${inspectorZoom * 240}px`,
                  imageRendering: inspectorZoom >= 2 ? 'pixelated' : 'auto',
                }}
                className="rounded-lg border border-slate-200 shrink-0"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">Adjoining Edge Status</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selectedJoins.map((join) => (
                  <div
                    key={join.id}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                  >
                    <span className="font-mono text-slate-700 truncate">{join.id}</span>
                    <span
                      className={`font-mono tabular-nums ml-2 shrink-0 ${
                        join.maxChannelDiff === 0
                          ? 'text-emerald-600 font-semibold'
                          : join.maxChannelDiff <= 4
                          ? 'text-amber-600 font-semibold'
                          : 'text-rose-600 font-semibold'
                      }`}
                    >
                      Δ {join.maxChannelDiff}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isStale}
                onClick={() => handleDownloadSingleFace(selectedFace)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download {selectedFace} PNG
              </button>
              <button
                type="button"
                onClick={() => {
                  const dir = FACE_DIRECTION_ANGLES[selectedFace];
                  onJumpToDirection(dir.yawDeg, dir.pitchDeg);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                Focus {selectedFace} in 3D
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
