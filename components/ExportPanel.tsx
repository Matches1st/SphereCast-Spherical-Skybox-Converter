'use client';

import React, { useMemo, useState } from 'react';
import { Archive, Check, Copy, Download, FileText, Globe, Grid2X2, Info } from 'lucide-react';
import {
  buildAndDownloadSkyboxZip,
  renderCrossPreviewBlob,
  rgbaToPngBlob,
  rgbaToPreviewDataUrl,
  triggerBlobDownload,
  triggerTextDownload,
} from '@/lib/skybox/browserExport';
import {
  formatOutputFilename,
  formatRobloxPropertyMap,
  formatSeamReportJson,
} from '@/lib/skybox/io';
import {
  ConversionSettings,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  ROBLOX_PROPERTY_MAP,
  RgbaImage,
  SeamReport,
} from '@/lib/skybox/types';

interface ExportPanelProps {
  outputFaces: CubemapFaces | null;
  master: RgbaImage | null;
  seamReport: SeamReport | null;
  settings: ConversionSettings;
}

export default function ExportPanel({
  outputFaces,
  master,
  seamReport,
  settings,
}: ExportPanelProps) {
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [copiedMap, setCopiedMap] = useState(false);

  const previews = useMemo(() => {
    if (!outputFaces) return null;
    const out = {} as Record<FaceName, string>;
    for (const face of FACE_ORDER) {
      out[face] = rgbaToPreviewDataUrl(outputFaces[face], 220);
    }
    return out;
  }, [outputFaces]);

  const robloxPropertyText = useMemo(
    () => formatRobloxPropertyMap(settings.filenamePrefix),
    [settings.filenamePrefix]
  );

  const handleDownloadZip = async () => {
    if (!outputFaces || !seamReport) return;
    setDownloadingZip(true);
    try {
      await buildAndDownloadSkyboxZip(outputFaces, seamReport, settings);
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleDownloadFace = async (face: FaceName) => {
    if (!outputFaces) return;
    const blob = await rgbaToPngBlob(outputFaces[face]);
    triggerBlobDownload(blob, formatOutputFilename(settings.filenamePrefix, face));
  };

  const handleCopyMap = async () => {
    try {
      await navigator.clipboard.writeText(robloxPropertyText);
      setCopiedMap(true);
      window.setTimeout(() => setCopiedMap(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  if (!outputFaces || !previews) {
    return (
      <section
        id="export"
        className="rounded-xl border border-white/10 bg-[#121722] p-8 text-center text-sm text-slate-400"
      >
        Convert or load a skybox to export the six standalone Roblox PNGs and ZIP archive.
      </section>
    );
  }

  return (
    <section
      id="export"
      aria-label="Roblox Skybox Export"
      className="rounded-xl border border-white/10 bg-[#121722] overflow-hidden"
    >
      {/* Header + Primary ZIP Download */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-white/10">
        <div>
          <h2 className="text-base font-semibold text-white">
            4. Export Six Standard Roblox PNGs
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Complete {settings.faceSize}×{settings.faceSize} square perspective captures — no scripts, MeshParts, or plugins required in Roblox Studio.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={downloadingZip || !seamReport}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Archive className="w-4 h-4" />
          {downloadingZip ? 'Packaging ZIP...' : 'Download All as ZIP'}
        </button>
      </div>

      <div className="p-5 space-y-6">
        {/* 6 Individual Face Cards (Mandatory individual PNG download buttons) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {FACE_ORDER.map((face) => {
            const filename = formatOutputFilename(settings.filenamePrefix, face);
            const img = outputFaces[face];
            return (
              <div
                key={face}
                className="rounded-lg bg-[#0B0E14] border border-white/10 p-3 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{face}</span>
                  <span className="font-mono text-[11px] text-indigo-300">
                    {ROBLOX_PROPERTY_MAP[face]}
                  </span>
                </div>

                <div className="aspect-square rounded overflow-hidden border border-white/10 bg-[#121722]">
                  <img
                    src={previews[face]}
                    alt={`Converted ${face} output`}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="text-[11px] font-mono text-slate-400 truncate" title={filename}>
                  {filename}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {img.width} × {img.height} PNG
                </div>

                <button
                  type="button"
                  onClick={() => handleDownloadFace(face)}
                  className="mt-auto w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md text-xs font-medium bg-[#181E2C] text-white border border-white/10 hover:border-indigo-400/60 hover:bg-indigo-500/20 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PNG
                </button>
              </div>
            );
          })}
        </div>

        {/* Bottom Split: Roblox Property Map + Optional Outputs */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-7 rounded-lg bg-[#0B0E14] border border-white/10 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white">
                Roblox Sky Property Mapping
              </div>
              <button
                type="button"
                onClick={handleCopyMap}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-[#121722] text-slate-200 border border-white/15 hover:border-white/30 transition-colors"
              >
                {copiedMap ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Mapping
                  </>
                )}
              </button>
            </div>
            <pre className="text-xs font-mono text-slate-300 leading-relaxed overflow-x-auto">
              {robloxPropertyText}
            </pre>
            <div className="flex items-start gap-2 text-[11px] text-slate-400">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
              <span>
                Import the six PNGs into Roblox Studio Asset Manager and paste their asset IDs into the matching Sky object properties. This app only generates local PNG files and never uploads to Roblox.
              </span>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-lg bg-[#0B0E14] border border-white/10 p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-white">
                Optional Master & Diagnostic Downloads
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Also included in the ZIP archive alongside README.txt and SEAM_CHECK.txt.
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={!master}
                onClick={async () => {
                  if (!master) return;
                  const blob = await rgbaToPngBlob(master);
                  const clean =
                    settings.filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
                  triggerBlobDownload(
                    blob,
                    `${clean}_Spherical_Master_${master.width}x${master.height}.png`
                  );
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md bg-[#121722] border border-white/10 hover:border-white/25 text-xs text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-indigo-400" />
                  Equirectangular Spherical Master
                </span>
                <span className="font-mono text-slate-400">
                  {master ? `${master.width}×${master.height}` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const blob = await renderCrossPreviewBlob(
                    outputFaces,
                    '4x3_horizontal',
                    'roblox_v7',
                    384
                  );
                  const clean =
                    settings.filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
                  triggerBlobDownload(blob, `${clean}_Cubemap_Cross.png`);
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md bg-[#121722] border border-white/10 hover:border-white/25 text-xs text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Grid2X2 className="w-3.5 h-3.5 text-emerald-400" />
                  2D Cubemap Cross Preview
                </span>
                <span className="font-mono text-slate-400">4×3 PNG</span>
              </button>

              <button
                type="button"
                disabled={!seamReport}
                onClick={() => {
                  if (!seamReport) return;
                  const clean =
                    settings.filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
                  triggerTextDownload(
                    formatSeamReportJson(seamReport),
                    `${clean}_SEAM_CHECK.txt`,
                    'application/json'
                  );
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md bg-[#121722] border border-white/10 hover:border-white/25 text-xs text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-amber-400" />
                  12-Edge Seam Verification Report
                </span>
                <span className="font-mono text-slate-400">JSON / TXT</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
