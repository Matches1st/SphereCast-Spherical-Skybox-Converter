'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle, Archive, Check, Copy, Download, FileText, Globe, Grid2X2, Info } from 'lucide-react';
import {
  buildAndDownloadSkyboxZip,
  buildAndDownloadSphereZip,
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
  formatSphereMappingJson,
  formatSphereSeamReportJson,
} from '@/lib/skybox/io';
import {
  ConversionMode,
  ConversionSettings,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  ROBLOX_PROPERTY_MAP,
  RgbaImage,
  SeamReport,
  SphereModeSettings,
  SpherePatchBoundaryReport,
} from '@/lib/skybox/types';

interface ExportPanelProps {
  outputFaces: CubemapFaces | null;
  master: RgbaImage | null;
  seamReport: SeamReport | null;
  settings: ConversionSettings;
  conversionMode?: ConversionMode;
  sphereSettings?: SphereModeSettings;
  patchBoundaryReport?: SpherePatchBoundaryReport | null;
  sourceFilenames?: Partial<Record<FaceName, string>>;
  hasPendingChanges?: boolean;
  onApplyAndConvert?: () => void;
}

export default function ExportPanel({
  outputFaces,
  master,
  seamReport,
  settings,
  conversionMode = 'classic',
  sphereSettings,
  patchBoundaryReport = null,
  sourceFilenames = {},
  hasPendingChanges = false,
  onApplyAndConvert,
}: ExportPanelProps) {
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [copiedMap, setCopiedMap] = useState(false);

  const isSphere = conversionMode === 'sphere' && Boolean(sphereSettings);
  const activePrefix = isSphere && sphereSettings ? sphereSettings.filenamePrefix : settings.filenamePrefix;
  const activeFaceSize = isSphere && sphereSettings ? sphereSettings.faceSize : settings.faceSize;
  const blockStaleDownloads = isSphere && hasPendingChanges;

  const previews = useMemo(() => {
    if (!outputFaces) return null;
    const out = {} as Record<FaceName, string>;
    for (const face of FACE_ORDER) {
      out[face] = rgbaToPreviewDataUrl(outputFaces[face], 220);
    }
    return out;
  }, [outputFaces]);

  const robloxPropertyText = useMemo(
    () => formatRobloxPropertyMap(activePrefix),
    [activePrefix]
  );

  const handleDownloadZip = async () => {
    if (!outputFaces || !seamReport || blockStaleDownloads) return;
    setDownloadingZip(true);
    try {
      if (isSphere && sphereSettings && patchBoundaryReport) {
        await buildAndDownloadSphereZip(
          outputFaces,
          seamReport,
          patchBoundaryReport,
          sourceFilenames,
          sphereSettings
        );
      } else {
        await buildAndDownloadSkyboxZip(outputFaces, seamReport, settings);
      }
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleDownloadFace = async (face: FaceName) => {
    if (!outputFaces || blockStaleDownloads) return;
    const blob = await rgbaToPngBlob(outputFaces[face]);
    triggerBlobDownload(blob, formatOutputFilename(activePrefix, face));
  };

  const handleCopyMap = async () => {
    try {
      await navigator.clipboard.writeText(robloxPropertyText);
      setCopiedMap(true);
      window.setTimeout(() => setCopiedMap(false), 2000);
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = robloxPropertyText;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        const ok = document.execCommand('copy');
        el.remove();
        if (ok) {
          setCopiedMap(true);
          window.setTimeout(() => setCopiedMap(false), 2000);
        }
      } catch {
        // Clipboard unavailable
      }
    }
  };

  if (!outputFaces || !previews) {
    return (
      <section
        id="export"
        className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm"
      >
        Convert or load a skybox to export the six standalone Roblox PNGs and ZIP archive.
      </section>
    );
  }

  return (
    <section
      id="export"
      aria-label="Roblox Skybox Export"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
    >
      {/* Header + Primary ZIP Download */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            4. Download Your 6 Roblox PNGs
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ready-to-upload {activeFaceSize}×{activeFaceSize} square textures — no scripts, meshes, or plugins needed in Roblox Studio.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={downloadingZip || !seamReport || blockStaleDownloads}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 shadow-xs"
        >
          <Archive className="w-4 h-4" />
          {downloadingZip ? 'Packaging ZIP...' : 'Download All as ZIP'}
        </button>
      </div>

      <div className="p-5 space-y-6">
        {hasPendingChanges && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {isSphere
                  ? 'You changed Sphere Mode settings or Mapping Rotation since the last reprojection. Stale downloads are paused until you Apply & Reproject.'
                  : `You changed conversion settings since the last run. Exports below currently reflect your previous conversion (${settings.faceSize}×${settings.faceSize}, k = ${settings.angularWarpK.toFixed(2)}).`}
              </span>
            </div>
            {onApplyAndConvert && (
              <button
                type="button"
                onClick={onApplyAndConvert}
                className="px-3 py-1.5 rounded-lg bg-amber-500 text-white font-semibold hover:bg-amber-600 transition-colors whitespace-nowrap shrink-0"
              >
                {isSphere ? 'Apply & Reproject' : 'Apply Changes & Update Exports'}
              </button>
            )}
          </div>
        )}

        {/* 6 Individual Face Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {FACE_ORDER.map((face) => {
            const filename = formatOutputFilename(activePrefix, face);
            const img = outputFaces[face];
            return (
              <div
                key={face}
                className="rounded-2xl bg-slate-50/70 border border-slate-200 p-3 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">{face}</span>
                  <span className="font-mono text-[11px] text-[#4F6EF7]">
                    {ROBLOX_PROPERTY_MAP[face]}
                  </span>
                </div>

                <div className="aspect-square rounded-xl overflow-hidden border border-slate-200 bg-white">
                  <img
                    src={previews[face]}
                    alt={`Converted ${face} output`}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="text-[11px] font-mono text-slate-700 truncate" title={filename}>
                  {filename}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {img.width} × {img.height} PNG
                </div>

                <button
                  type="button"
                  disabled={blockStaleDownloads}
                  onClick={() => handleDownloadFace(face)}
                  className="mt-auto w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-white text-slate-800 border border-slate-200 hover:border-[#4F6EF7] hover:text-[#4F6EF7] disabled:opacity-45 transition-colors whitespace-nowrap"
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
          <div className="lg:col-span-7 rounded-2xl bg-slate-50/70 border border-slate-200 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900">
                Roblox Sky Property Mapping
              </div>
              <button
                type="button"
                onClick={handleCopyMap}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:text-slate-900 transition-colors"
              >
                {copiedMap ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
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
            <pre className="text-xs font-mono text-slate-700 leading-relaxed overflow-x-auto bg-white p-3 rounded-xl border border-slate-200">
              {robloxPropertyText}
            </pre>
            <div className="flex items-start gap-2 text-[11px] text-slate-500">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
              <span>
                Import these six PNG files into Roblox Studio Asset Manager and paste their asset IDs into the matching Sky properties. Files are generated locally on your computer.
              </span>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl bg-slate-50/70 border border-slate-200 p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Optional Master &amp; Report Downloads
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {isSphere
                  ? 'Also included inside the ZIP archive alongside README_SphereMode.txt, Source_Face_Mapping.json, and SphereMode_Seam_Report.json.'
                  : 'Also included inside the ZIP archive alongside README.txt and SEAM_CHECK.txt.'}
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={!master || blockStaleDownloads}
                onClick={async () => {
                  if (!master || blockStaleDownloads) return;
                  const blob = await rgbaToPngBlob(master);
                  const clean =
                    activePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
                  triggerBlobDownload(
                    blob,
                    `${clean}_Spherical_Master_${master.width}x${master.height}.png`
                  );
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 disabled:opacity-45 text-xs text-slate-800 transition-colors"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Globe className="w-3.5 h-3.5 text-[#4F6EF7]" />
                  2:1 Spherical Panorama Master
                </span>
                <span className="font-mono text-slate-500">
                  {master ? `${master.width}×${master.height}` : ''}
                </span>
              </button>

              <button
                type="button"
                disabled={blockStaleDownloads}
                onClick={async () => {
                  if (blockStaleDownloads) return;
                  const blob = await renderCrossPreviewBlob(
                    outputFaces,
                    '4x3_horizontal',
                    'roblox_v7',
                    384
                  );
                  const clean =
                    activePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
                  triggerBlobDownload(blob, `${clean}_Cubemap_Cross.png`);
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 disabled:opacity-45 text-xs text-slate-800 transition-colors"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Grid2X2 className="w-3.5 h-3.5 text-emerald-600" />
                  2D Cubemap Cross Preview
                </span>
                <span className="font-mono text-slate-500">4×3 PNG</span>
              </button>

              <button
                type="button"
                disabled={!seamReport || blockStaleDownloads}
                onClick={() => {
                  if (!seamReport || blockStaleDownloads) return;
                  const clean =
                    activePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'Skybox';
                  if (isSphere && sphereSettings && patchBoundaryReport) {
                    triggerTextDownload(
                      formatSphereSeamReportJson(
                        seamReport,
                        patchBoundaryReport,
                        sourceFilenames,
                        sphereSettings
                      ),
                      `${clean}_SphereMode_Seam_Report.json`,
                      'application/json'
                    );
                  } else {
                    triggerTextDownload(
                      formatSeamReportJson(seamReport),
                      `${clean}_SEAM_CHECK.txt`,
                      'application/json'
                    );
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 disabled:opacity-45 text-xs text-slate-800 transition-colors"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <FileText className="w-3.5 h-3.5 text-amber-600" />
                  {isSphere
                    ? 'SphereMode_Seam_Report.json'
                    : '12-Edge Seam Verification Report'}
                </span>
                <span className="font-mono text-slate-500">
                  {isSphere ? 'JSON' : 'JSON / TXT'}
                </span>
              </button>

              {isSphere && sphereSettings && (
                <button
                  type="button"
                  disabled={blockStaleDownloads}
                  onClick={() => {
                    if (blockStaleDownloads) return;
                    const clean =
                      activePrefix.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'SphereMode';
                    triggerTextDownload(
                      formatSphereMappingJson(sourceFilenames, sphereSettings),
                      `${clean}_Source_Face_Mapping.json`,
                      'application/json'
                    );
                  }}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 disabled:opacity-45 text-xs text-slate-800 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <FileText className="w-3.5 h-3.5 text-indigo-600" />
                    Source_Face_Mapping.json
                  </span>
                  <span className="font-mono text-slate-500">JSON</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
