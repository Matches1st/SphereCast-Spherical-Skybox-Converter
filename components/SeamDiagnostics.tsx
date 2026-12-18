'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Eye, Info } from 'lucide-react';
import { formatSeamReportJson } from '@/lib/skybox/io';
import { triggerTextDownload } from '@/lib/skybox/browserExport';
import { EdgeJoinReport, FaceName, SeamReport } from '@/lib/skybox/types';

interface SeamDiagnosticsProps {
  seamReport: SeamReport | null;
  filenamePrefix: string;
  selectedJoinId: string | null;
  onSelectJoin: (joinId: string | null) => void;
  onJumpToEdge: (yawDeg: number, pitchDeg: number) => void;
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
    ctx.fillStyle = '#0B0E14';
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
        heatPixels[idx] = 16;
        heatPixels[idx + 1] = 44;
        heatPixels[idx + 2] = 36;
      } else if (intensity < 128) {
        heatPixels[idx] = Math.round(intensity * 1.9);
        heatPixels[idx + 1] = 180;
        heatPixels[idx + 2] = 40;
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
      <div className="rounded-xl border border-white/10 bg-[#121722] p-8 text-center text-sm text-slate-400">
        Convert or load a skybox to run the 12-edge Roblox cubemap seam verification.
      </div>
    );
  }

  const handleDownloadReport = () => {
    const clean = filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
    triggerTextDownload(formatSeamReportJson(seamReport), `${clean}_SEAM_CHECK.txt`, 'application/json');
  };

  const overallPass = seamReport.maxChannelDifference <= 2;

  return (
    <section className="rounded-xl border border-white/10 bg-[#121722] overflow-hidden">
      {/* Header + Summary Metrics */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-white/10">
        <div>
          <h3 className="text-base font-semibold text-white">
            12-Edge Cube Seam Diagnostics
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Verifies boundary pixel parity across all 12 unique face joins under the {seamReport.convention.toUpperCase()} convention, including reversed edge orders.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadReport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#0B0E14] text-slate-200 border border-white/15 hover:border-white/30 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Download Seam Report
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-white/10 border-b border-white/10 bg-[#0E131D]">
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-400">Edges Checked</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-white mt-0.5">
            {seamReport.edgePairsChecked} / 12
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-400">Max RGB Difference</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-lg font-semibold font-mono tabular-nums text-white">
              {seamReport.maxChannelDifference}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-medium ${
                overallPass ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {overallPass ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Exact / Clean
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
          <div className="text-xs text-slate-400">Mean Channel Difference</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-white mt-0.5">
            {seamReport.meanChannelDifference.toFixed(4)}
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-400">Mismatched Edge Pixels</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-white mt-0.5">
            {seamReport.mismatchedPixelsTotal.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Interactive Join List + Enlarged Edge Strip Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
        {/* Left: 12 Join Rows */}
        <div className="lg:col-span-5 max-h-[380px] overflow-y-auto divide-y divide-white/5">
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
                  isSelected ? 'bg-indigo-500/15' : 'hover:bg-white/5'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono text-white truncate">{join.id}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Order: {join.reversed ? 'Reversed' : 'Same'} · Mean Δ {join.meanChannelDiff.toFixed(2)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-xs font-mono tabular-nums">
                  <span className="text-slate-400">{join.mismatchedPixels} px</span>
                  <span
                    className={
                      isClean
                        ? 'text-emerald-400 font-semibold'
                        : join.maxChannelDiff <= 4
                        ? 'text-amber-300 font-semibold'
                        : 'text-rose-400 font-semibold'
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
                  <div className="text-sm font-semibold text-white font-mono">
                    {activeJoin.id}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {activeJoin.faceA}.{activeJoin.edgeA} vs {activeJoin.faceB}.{activeJoin.edgeB}{' '}
                    ({activeJoin.reversed ? 'Reversed pixel index order' : 'Same pixel index order'})
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-400 flex items-center gap-2">
                    Heatmap gain
                    <select
                      value={amplification}
                      onChange={(e) => setAmplification(Number(e.target.value))}
                      className="px-2 py-1 rounded bg-[#0B0E14] border border-white/15 text-xs text-slate-200"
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
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-[#0B0E14] text-slate-200 border border-white/15 hover:border-white/30"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Look at Edge in 3D
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-[11px] font-mono text-slate-400">
                  <span>Top strip: {activeJoin.faceA}.{activeJoin.edgeA}</span>
                  <span>Middle: Δ Heatmap</span>
                  <span>Bottom: {activeJoin.faceB}.{activeJoin.edgeB}{activeJoin.reversed ? ' (rev)' : ''}</span>
                </div>
                <canvas
                  ref={stripCanvasRef}
                  className="w-full h-auto rounded-lg border border-white/10 block"
                />
              </div>

              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0E14] border border-white/10 text-xs text-slate-300">
                <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  {seamReport.maxChannelDifference === 0
                    ? `Max Δ = 0 confirms bit-exact parity across all 12 shared boundary arrays under the ${seamReport.convention.toUpperCase()} topology.`
                    : seamReport.maxChannelDifference <= 3
                    ? `Max Δ = ${seamReport.maxChannelDifference} across shared edges reflects tiny 8-bit quantization rounding between perspective captures (visually seamless in-engine).`
                    : `Selected join shows Max Δ = ${activeJoin.maxChannelDiff} (overall Max Δ = ${seamReport.maxChannelDifference}), typically from sharp source lines or border disagreements. Increasing Seam Blending Band or using Supersampled 4× resampling helps smooth edges.`}{' '}
                  Perceived smoothness in Roblox Studio also depends on interior gradients and engine tone mapping.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
