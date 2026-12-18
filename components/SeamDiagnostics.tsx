'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Eye, Info } from 'lucide-react';
import { formatSeamReportJson, formatSphereSeamReportJson } from '@/lib/skybox/io';
import { triggerTextDownload } from '@/lib/skybox/browserExport';
import {
  ConversionMode,
  EdgeJoinReport,
  FaceName,
  SeamReport,
  SphereModeSettings,
  SpherePatchBoundaryReport,
} from '@/lib/skybox/types';

interface SeamDiagnosticsProps {
  seamReport: SeamReport | null;
  filenamePrefix: string;
  selectedJoinId: string | null;
  onSelectJoin: (joinId: string | null) => void;
  onJumpToEdge: (yawDeg: number, pitchDeg: number) => void;
  conversionMode?: ConversionMode;
  patchBoundaryReport?: SpherePatchBoundaryReport | null;
  sphereSettings?: SphereModeSettings;
  sourceFilenames?: Partial<Record<FaceName, string>>;
}

const FACE_DIRS: Record<FaceName, [number, number, number]> = {
  FRONT: [0, 0, 1],
  BACK: [0, 0, -1],
  LEFT: [1, 0, 0],
  RIGHT: [-1, 0, 0],
  UP: [0, 1, 0],
  DOWN: [0, -1, 0],
};

function getJoinLookAngles(join: EdgeJoinReport): { yawDeg: number; pitchDeg: number } {
  const a = FACE_DIRS[join.faceA];
  const b = FACE_DIRS[join.faceB];
  const vx = a[0] + b[0];
  const vy = a[1] + b[1];
  const vz = a[2] + b[2];
  const len = Math.hypot(vx, vy, vz) || 1;
  const x = vx / len;
  const y = vy / len;
  const z = vz / len;
  const yawDeg = (Math.atan2(x, z) * 180) / Math.PI;
  const pitchDeg = Math.max(-89.5, Math.min(89.5, (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI));
  return { yawDeg, pitchDeg };
}

export default function SeamDiagnostics({
  seamReport,
  filenamePrefix,
  selectedJoinId,
  onSelectJoin,
  onJumpToEdge,
  conversionMode = 'classic',
  patchBoundaryReport = null,
  sphereSettings,
  sourceFilenames = {},
}: SeamDiagnosticsProps) {
  const stripCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [amplification, setAmplification] = useState(8);

  const activeJoin = useMemo(() => {
    if (!seamReport || seamReport.joins.length === 0) return null;
    return seamReport.joins.find((j) => j.id === selectedJoinId) ?? seamReport.joins[0];
  }, [seamReport, selectedJoinId]);

  useEffect(() => {
    const canvas = stripCanvasRef.current;
    if (!canvas || !activeJoin) return;

    const N = activeJoin.stripA.length / 4;
    const displayW = Math.min(1024, Math.max(512, N));
    const bandH = 36;
    const gap = 8;
    const totalH = bandH * 3 + gap * 2;
    canvas.width = displayW;
    canvas.height = totalH;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#F1F5FB';
    ctx.fillRect(0, 0, displayW, totalH);

    // Paint 1px-tall strips and stretch vertically cleanly
    const drawBand = (pixels: Uint8ClampedArray, yOffset: number) => {
      const rowImg = new ImageData(N, 1);
      rowImg.data.set(pixels);
      const tmp = document.createElement('canvas');
      tmp.width = N;
      tmp.height = 1;
      const tCtx = tmp.getContext('2d');
      if (tCtx) {
        tCtx.putImageData(rowImg, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, yOffset, displayW, bandH);
      }
    };

    drawBand(activeJoin.stripA, 0);

    // Heatmap band
    const heatPixels = new Uint8ClampedArray(N * 4);
    for (let k = 0; k < N; k++) {
      const d = Math.max(
        activeJoin.diffStrip[k * 3],
        activeJoin.diffStrip[k * 3 + 1],
        activeJoin.diffStrip[k * 3 + 2]
      );
      const intensity = Math.min(255, d * amplification);
      const idx = k * 4;
      if (d === 0) {
        heatPixels[idx] = 209;
        heatPixels[idx + 1] = 250;
        heatPixels[idx + 2] = 229;
      } else if (intensity < 128) {
        heatPixels[idx] = Math.round(intensity * 1.9);
        heatPixels[idx + 1] = 180;
        heatPixels[idx + 2] = 60;
      } else {
        heatPixels[idx] = 244;
        heatPixels[idx + 1] = Math.max(30, 255 - intensity);
        heatPixels[idx + 2] = 63;
      }
      heatPixels[idx + 3] = 255;
    }
    drawBand(heatPixels, bandH + gap);
    drawBand(activeJoin.stripB, (bandH + gap) * 2);
  }, [activeJoin, amplification]);

  if (!seamReport) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
        Convert or load a skybox to run the 12-edge seam smoothness check.
      </div>
    );
  }

  const handleDownloadReport = () => {
    const clean = filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
    if (conversionMode === 'sphere' && patchBoundaryReport && sphereSettings) {
      triggerTextDownload(
        formatSphereSeamReportJson(seamReport, patchBoundaryReport, sourceFilenames, sphereSettings),
        `${clean}_SphereMode_Seam_Report.json`,
        'application/json'
      );
      return;
    }
    triggerTextDownload(formatSeamReportJson(seamReport), `${clean}_SEAM_CHECK.txt`, 'application/json');
  };

  const overallPass = seamReport.maxChannelDifference <= 2;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Header + Summary Metrics */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900">
            Edge Smoothness Check (12 Boundary Joins)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Measures RGB pixel agreement along the 12 touching face borders under the {seamReport.convention.toUpperCase()} layout (boundary parity only — in-engine continuity also depends on Roblox filtering and lighting).
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadReport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Download Seam Report
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/40">
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">Edges Checked</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
            {seamReport.edgePairsChecked} / 12
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">Max RGB Difference</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-lg font-semibold font-mono tabular-nums text-slate-900">
              {seamReport.maxChannelDifference}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold ${
                overallPass ? 'text-emerald-600' : 'text-amber-600'
              }`}
            >
              {overallPass ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Boundary Match
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" /> Delta Detected
                </>
              )}
            </span>
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">Mean Channel Difference</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
            {seamReport.meanChannelDifference.toFixed(4)}
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">Mismatched Boundary Pixels</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
            {seamReport.mismatchedPixelsTotal.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Interactive Join List + Enlarged Edge Strip Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left: 12 Join Rows */}
        <div className="lg:col-span-5 max-h-[380px] overflow-y-auto divide-y divide-slate-100">
          {seamReport.joins.map((join) => {
            const isSelected = activeJoin?.id === join.id;
            const isClean = join.maxChannelDiff === 0;
            return (
              <button
                key={join.id}
                type="button"
                onClick={() => {
                  onSelectJoin(join.id);
                  const dir = getJoinLookAngles(join);
                  onJumpToEdge(dir.yawDeg, dir.pitchDeg);
                }}
                className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                  isSelected ? 'bg-indigo-50/90' : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono font-medium text-slate-900 truncate">{join.id}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Order: {join.reversed ? 'Reversed' : 'Same'} · Mean Δ {join.meanChannelDiff.toFixed(2)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-xs font-mono tabular-nums">
                  <span className="text-slate-500">{join.mismatchedPixels} px</span>
                  <span
                    className={
                      isClean
                        ? 'text-emerald-600 font-semibold'
                        : join.maxChannelDiff <= 4
                        ? 'text-amber-600 font-semibold'
                        : 'text-rose-600 font-semibold'
                    }
                  >
                    Max {join.maxChannelDiff}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right: Enlarged Strip & Heatmap */}
        <div className="lg:col-span-7 p-5 space-y-4">
          {activeJoin && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 font-mono">
                    {activeJoin.id}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {activeJoin.faceA}.{activeJoin.edgeA} vs {activeJoin.faceB}.{activeJoin.edgeB}{' '}
                    ({activeJoin.reversed ? 'Reversed pixel index order' : 'Same pixel index order'})
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 flex items-center gap-2">
                    Heatmap gain
                    <select
                      value={amplification}
                      onChange={(e) => setAmplification(Number(e.target.value))}
                      className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800"
                    >
                      <option value={1}>1× Raw</option>
                      <option value={8}>8× Enhanced</option>
                      <option value={24}>24× Micro-Diff</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const dir = getJoinLookAngles(activeJoin);
                      onJumpToEdge(dir.yawDeg, dir.pitchDeg);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:text-slate-900 hover:border-slate-300"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Look at Edge in 3D
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-[11px] font-mono text-slate-500">
                  <span>Top strip: {activeJoin.faceA}.{activeJoin.edgeA}</span>
                  <span>Middle: Δ Heatmap</span>
                  <span>Bottom: {activeJoin.faceB}.{activeJoin.edgeB}{activeJoin.reversed ? ' (rev)' : ''}</span>
                </div>
                <canvas
                  ref={stripCanvasRef}
                  className="w-full h-auto rounded-xl border border-slate-200 block"
                />
              </div>

              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#F8FAFF] border border-indigo-100 text-xs text-slate-600">
                <Info className="w-4 h-4 text-[#4F6EF7] shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  {seamReport.maxChannelDifference === 0
                    ? `Max Δ = 0 confirms exact boundary-pixel parity along all 12 touching cube edges under the ${seamReport.convention.toUpperCase()} layout.`
                    : seamReport.maxChannelDifference <= 3
                    ? `Max Δ = ${seamReport.maxChannelDifference} across shared boundary pixels reflects tiny 8-bit quantization rounding between perspective captures.`
                    : `Selected join shows Max Δ = ${activeJoin.maxChannelDiff} along touching edge pixels (overall Max Δ = ${seamReport.maxChannelDifference}). Increasing Edge Seam Smoothing helps blend border disagreements.`}{' '}
                  Note: boundary-pixel agreement eliminates 1-pixel edge steps, but is not a guarantee of invisible seams in Roblox Studio—interior sky gradients, texture filtering across cube corners, and lighting/Atmosphere settings can still affect final appearance.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </section>

      {conversionMode === 'sphere' && patchBoundaryReport && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">
                Source Spherical Patch Boundaries (12 Unblended Joins)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Measured along the 12 touching borders of the original source patches before projection. Sphere Mode intentionally avoids auto-blending these edges to keep original artwork untouched.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/40">
            <div className="px-5 py-3">
              <div className="text-xs text-slate-500">Patch Borders Checked</div>
              <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {patchBoundaryReport.boundaryPairsChecked} / 12
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-xs text-slate-500">Max Source RGB Δ</div>
              <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {patchBoundaryReport.maxChannelDifference}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-xs text-slate-500">Mean Source RGB Δ</div>
              <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {patchBoundaryReport.meanChannelDifference.toFixed(4)}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-xs text-slate-500">Source Edge Pixels with Δ</div>
              <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {patchBoundaryReport.totalPixelsWithDiff.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white">
            {patchBoundaryReport.joins.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/60 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium text-slate-800 truncate">{p.id}</div>
                  <div className="text-[11px] text-slate-500">
                    Mean Δ {p.meanChannelDiff.toFixed(3)} · {p.pixelsWithDiff} px
                  </div>
                </div>
                <span className="font-mono font-semibold tabular-nums text-slate-700 shrink-0">
                  Max {p.maxChannelDiff}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
