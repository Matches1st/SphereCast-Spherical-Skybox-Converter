'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { Archive, Compass, Layers, Sparkles } from 'lucide-react';
import ImportWorkbench, { UploadedFaceSlot } from './ImportWorkbench';
import ConversionControls from './ConversionControls';
import Skybox3DViewport from './Skybox3DViewport';
import Maps2DView from './Maps2DView';
import SeamDiagnostics from './SeamDiagnostics';
import ExportPanel from './ExportPanel';
import {
  buildAndDownloadSkyboxZip,
  decodeUrlToRgba,
  rgbaToPreviewDataUrl,
} from '@/lib/skybox/browserExport';
import { validateSourceFaces } from '@/lib/skybox/io';
import { generateCalibrationCubemap } from '@/lib/skybox/projection';
import {
  ConversionSettings,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  PreflightWarning,
  RgbaImage,
  SeamReport,
  createDefaultFaceTransforms,
  createDefaultSettings,
} from '@/lib/skybox/types';
import { SkyboxConversionRunner } from '@/lib/skybox/workerClient';

const PURPLE_NIGHT_URLS: Record<FaceName, string> = {
  FRONT: '/samples/purple-night/Skybox_FRONT_V4.png',
  BACK: '/samples/purple-night/Skybox_BACK_V4.png',
  LEFT: '/samples/purple-night/Skybox_LEFT_V4.png',
  RIGHT: '/samples/purple-night/Skybox_RIGHT_V4.png',
  UP: '/samples/purple-night/Skybox_UP_V4.png',
  DOWN: '/samples/purple-night/Skybox_DOWN_V4.png',
};

export default function SkyboxStudio() {
  const runnerRef = useRef<SkyboxConversionRunner | null>(null);

  const [sourceMode, setSourceMode] = useState<'cubemap' | 'equirect'>('cubemap');
  const [sourceLabel, setSourceLabel] = useState('Purple Night V4 Sample');
  const [faceSlots, setFaceSlots] = useState<Partial<Record<FaceName, UploadedFaceSlot>>>({});
  const [sourceEquirect, setSourceEquirect] = useState<RgbaImage | null>(null);
  const [equirectWarnings, setEquirectWarnings] = useState<PreflightWarning[]>([]);

  const [settings, setSettings] = useState<ConversionSettings>(() => createDefaultSettings());
  const [appliedConfigKey, setAppliedConfigKey] = useState<string | null>(null);
  const [appliedSettings, setAppliedSettings] = useState<ConversionSettings | null>(null);
  const [appliedWarpK, setAppliedWarpK] = useState<number>(() => createDefaultSettings().angularWarpK);

  const [master, setMaster] = useState<RgbaImage | null>(null);
  const [outputFaces, setOutputFaces] = useState<CubemapFaces | null>(null);
  const [seamReport, setSeamReport] = useState<SeamReport | null>(null);

  const [isConverting, setIsConverting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [conversionError, setConversionError] = useState<string | null>(null);

  const [studioTab, setStudioTab] = useState<'3d' | '2d'>('3d');
  const [viewTargetRequest, setViewTargetRequest] = useState<{
    yawDeg: number;
    pitchDeg: number;
    nonce: number;
  } | null>(null);
  const [selectedJoinId, setSelectedJoinId] = useState<string | null>(null);

  const sourceFacesComplete = useMemo<CubemapFaces | null>(() => {
    for (const face of FACE_ORDER) {
      if (!faceSlots[face]) return null;
    }
    const out = {} as CubemapFaces;
    for (const face of FACE_ORDER) {
      out[face] = faceSlots[face]!.image;
    }
    return out;
  }, [faceSlots]);

  const activeWarnings = useMemo(() => {
    if (sourceMode === 'equirect') return equirectWarnings;
    const partialFaces: Partial<Record<FaceName, RgbaImage>> = {};
    for (const face of FACE_ORDER) {
      if (faceSlots[face]) partialFaces[face] = faceSlots[face]!.image;
    }
    return validateSourceFaces(partialFaces, settings.faceSize);
  }, [sourceMode, equirectWarnings, faceSlots, settings.faceSize]);

  const runConversionWith = useCallback(
    async (
      mode: 'cubemap' | 'equirect',
      faces: CubemapFaces | null,
      pano: RgbaImage | null,
      cfg: ConversionSettings
    ) => {
      const runner = runnerRef.current ?? new SkyboxConversionRunner();
      runnerRef.current = runner;
      setConversionError(null);

      if (mode === 'cubemap' && !faces) return;
      if (mode === 'equirect' && !pano) return;

      setIsConverting(true);
      setProgressPct(0.05);
      setProgressText('Building 2:1 spherical master...');

      try {
        const result =
          mode === 'cubemap' && faces
            ? await runner.runFromCubemap(faces, cfg, (ev) => {
                if (ev.stage === 'master') {
                  setProgressText('Reconstructing 2:1 spherical master...');
                  setProgressPct(ev.progress * 0.45);
                } else if (ev.stage === 'faces') {
                  setProgressText('Rendering 6 perspective Roblox faces...');
                  setProgressPct(0.45 + ev.progress * 0.5);
                } else {
                  setProgressText('Validating 12 cube seam joins...');
                  setProgressPct(0.96);
                }
              })
            : await runner.runFromEquirectangular(pano!, cfg, (ev) => {
                if (ev.stage === 'master') {
                  setProgressText('Conditioning spherical poles...');
                  setProgressPct(0.15);
                } else if (ev.stage === 'faces') {
                  setProgressText('Rendering 6 perspective Roblox faces...');
                  setProgressPct(0.2 + ev.progress * 0.75);
                } else {
                  setProgressText('Validating 12 cube seam joins...');
                  setProgressPct(0.96);
                }
              });

        setMaster(result.master);
        setOutputFaces(result.outputFaces);
        setSeamReport(result.seamReport);
        setAppliedWarpK(cfg.angularWarpK);
        setAppliedSettings(cfg);
        setAppliedConfigKey(
          JSON.stringify({
            seamBlendBand: cfg.seamBlendBand,
            faceSize: cfg.faceSize,
            angularWarpK: cfg.angularWarpK,
            quality: cfg.quality,
            sourceConvention: cfg.sourceConvention,
            targetConvention: cfg.targetConvention,
            alphaMode: cfg.alphaMode,
            flattenColor: cfg.flattenColor,
            faceTransforms: cfg.faceTransforms,
          })
        );
        setProgressPct(1);
      } catch (err) {
        if (err instanceof Error && err.message === 'CANCELLED') return;
        setConversionError(err instanceof Error ? err.message : 'Conversion failed.');
      } finally {
        setIsConverting(false);
        setProgressText(null);
      }
    },
    []
  );

  const loadSample = useCallback(
    async (sampleId: 'purple_night' | 'calibration') => {
      setConversionError(null);
      setIsConverting(true);
      setProgressText(
        sampleId === 'purple_night'
          ? 'Loading Purple Night V4 sample pack...'
          : 'Generating Directional Calibration Grid...'
      );
      setProgressPct(0.05);

      try {
        let faces: CubemapFaces;
        const nextSlots: Partial<Record<FaceName, UploadedFaceSlot>> = {};

        if (sampleId === 'purple_night') {
          const decoded = await Promise.all(
            FACE_ORDER.map(async (face) => {
              const img = await decodeUrlToRgba(PURPLE_NIGHT_URLS[face]);
              return [face, img] as const;
            })
          );
          faces = {} as CubemapFaces;
          for (const [face, img] of decoded) {
            faces[face] = img;
            nextSlots[face] = {
              filename: `Skybox_${face}_V4.png`,
              image: img,
              previewUrl: rgbaToPreviewDataUrl(img, 200),
              autoDetected: true,
            };
          }
          setSourceLabel('Purple Night V4 Sample');
        } else {
          faces = generateCalibrationCubemap(512, 'roblox');
          for (const face of FACE_ORDER) {
            nextSlots[face] = {
              filename: `Calibration_${face}.png`,
              image: faces[face],
              previewUrl: rgbaToPreviewDataUrl(faces[face], 200),
              autoDetected: true,
            };
          }
          setSourceLabel('Directional Calibration Grid');
        }

        const nextSettings: ConversionSettings = {
          ...settings,
          sourceConvention: 'roblox',
          targetConvention: 'roblox',
          faceSize: sampleId === 'purple_night' ? 1024 : 512,
          filenamePrefix: sampleId === 'purple_night' ? 'PurpleNight' : 'Calibration',
          faceTransforms: createDefaultFaceTransforms(),
        };

        setSourceMode('cubemap');
        setSourceEquirect(null);
        setEquirectWarnings([]);
        setFaceSlots(nextSlots);
        setSettings(nextSettings);

        await runConversionWith('cubemap', faces, null, nextSettings);
      } catch (err) {
        setIsConverting(false);
        setProgressText(null);
        setConversionError(
          err instanceof Error ? err.message : 'Failed to load sample skybox.'
        );
      }
    },
    [runConversionWith, settings]
  );

  // Load Purple Night V4 sample automatically on first mount
  const didBootRef = useRef(false);
  useEffect(() => {
    if (didBootRef.current) return;
    didBootRef.current = true;
    void loadSample('purple_night');
    return () => {
      runnerRef.current?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTriggerRun = useCallback(() => {
    void runConversionWith(sourceMode, sourceFacesComplete, sourceEquirect, settings);
  }, [runConversionWith, sourceMode, sourceFacesComplete, sourceEquirect, settings]);

  const handleJumpDirection = useCallback((yawDeg: number, pitchDeg: number) => {
    setStudioTab('3d');
    setViewTargetRequest({ yawDeg, pitchDeg, nonce: Date.now() });
    document.getElementById('studio-preview')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  const handleResetWorkspace = () => {
    runnerRef.current?.cancel();
    setFaceSlots({});
    setSourceEquirect(null);
    setEquirectWarnings([]);
    setMaster(null);
    setOutputFaces(null);
    setSeamReport(null);
    setAppliedConfigKey(null);
    setAppliedSettings(null);
    setSourceLabel('Empty Workspace');
    setSelectedJoinId(null);
    setConversionError(null);
  };

  const hasPendingChanges = useMemo(() => {
    if (appliedConfigKey === null) return false;
    return (
      appliedConfigKey !==
      JSON.stringify({
        seamBlendBand: settings.seamBlendBand,
        faceSize: settings.faceSize,
        angularWarpK: settings.angularWarpK,
        quality: settings.quality,
        sourceConvention: settings.sourceConvention,
        targetConvention: settings.targetConvention,
        alphaMode: settings.alphaMode,
        flattenColor: settings.flattenColor,
        faceTransforms: settings.faceTransforms,
      })
    );
  }, [appliedConfigKey, settings]);

  const effectiveExportSettings = useMemo<ConversionSettings>(() => {
    if (!appliedSettings) return settings;
    return {
      ...appliedSettings,
      filenamePrefix: settings.filenamePrefix,
    };
  }, [appliedSettings, settings]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#F6F8FC] text-slate-800 flex flex-col">
        {/* Top Bar Contract: Brand wordmark — 4 nav links — 1 primary action */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 shadow-2xs">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <a
              href="#top"
              className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              SphereCast
            </a>

            <nav
              aria-label="Primary studio sections"
              className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
            >
              <a
                href="#import"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Import Map
              </a>
              <a
                href="#studio-preview"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                3D &amp; 2D Studio
              </a>
              <a
                href="#seam-diagnostics"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Seams
              </a>
              <a
                href="#export"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Export
              </a>
            </nav>

            <div className="flex items-center shrink-0">
              {outputFaces && seamReport ? (
                <button
                  type="button"
                  onClick={() => buildAndDownloadSkyboxZip(outputFaces, seamReport, effectiveExportSettings)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs transition-colors whitespace-nowrap shrink-0"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Export ZIP
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void loadSample('purple_night')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Load Sample
                </button>
              )}
            </div>
          </div>
        </header>

        <main id="top" className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
          {/* Friendly Airy Studio Hero */}
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="rounded-3xl border border-indigo-100 bg-gradient-to-br from-[#EEF3FF] via-white to-[#F2FBF7] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6 shadow-xs"
          >
            <div className="space-y-3 max-w-3xl">
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                Friendly Spherical Skybox Studio for Roblox
              </h1>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
                Place your six sky images onto the interactive cross map, check the sky dome from straight underneath, smooth out corner creases, and download six clean square PNGs ready for Roblox Studio.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => void loadSample('purple_night')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                Load Purple Night (V4)
              </button>
              <a
                href="#studio-preview"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white text-slate-700 border border-slate-200 hover:border-slate-300 hover:text-slate-900 shadow-2xs transition-colors whitespace-nowrap shrink-0"
              >
                <Compass className="w-4 h-4 text-[#4F6EF7]" />
                Open 3D Preview
              </a>
            </div>
          </motion.section>

          {/* Step 1: Import Workbench */}
          <ImportWorkbench
            activeSourceLabel={sourceLabel}
            sourceMode={sourceMode}
            faceSlots={faceSlots}
            faceTransforms={settings.faceTransforms}
            warnings={activeWarnings}
            onSetSingleFace={(face, slot) => {
              const nextSlots = { ...faceSlots, [face]: slot };
              setSourceMode('cubemap');
              setSourceEquirect(null);
              setFaceSlots(nextSlots);
              if (FACE_ORDER.every((f) => Boolean(nextSlots[f]))) {
                const full = {} as CubemapFaces;
                for (const f of FACE_ORDER) full[f] = nextSlots[f]!.image;
                void runConversionWith('cubemap', full, null, settings);
              }
            }}
            onClearSingleFace={(face) => {
              const nextSlots = { ...faceSlots };
              delete nextSlots[face];
              setFaceSlots(nextSlots);
              setMaster(null);
              setOutputFaces(null);
              setSeamReport(null);
              setAppliedConfigKey(null);
              setAppliedSettings(null);
              setConversionError(null);
            }}
            onAssignAllFaces={(slots, label) => {
              setSourceMode('cubemap');
              setSourceEquirect(null);
              setSourceLabel(label);
              setFaceSlots(slots);
              if (FACE_ORDER.every((f) => Boolean(slots[f]))) {
                const full = {} as CubemapFaces;
                for (const f of FACE_ORDER) full[f] = slots[f]!.image;
                void runConversionWith('cubemap', full, null, settings);
              }
            }}
            onSwapFaces={(faceA, faceB) => {
              const nextSlots = { ...faceSlots };
              const tmpA = nextSlots[faceA];
              const tmpB = nextSlots[faceB];
              if (tmpB) nextSlots[faceA] = tmpB;
              else delete nextSlots[faceA];
              if (tmpA) nextSlots[faceB] = tmpA;
              else delete nextSlots[faceB];
              setFaceSlots(nextSlots);
              if (FACE_ORDER.every((f) => Boolean(nextSlots[f]))) {
                const full = {} as CubemapFaces;
                for (const f of FACE_ORDER) full[f] = nextSlots[f]!.image;
                void runConversionWith('cubemap', full, null, settings);
              } else {
                setMaster(null);
                setOutputFaces(null);
                setSeamReport(null);
                setAppliedConfigKey(null);
                setAppliedSettings(null);
              }
            }}
            onUpdateFaceTransform={(face, nextTf: FaceTransform) => {
              const nextSettings: ConversionSettings = {
                ...settings,
                faceTransforms: {
                  ...settings.faceTransforms,
                  [face]: nextTf,
                },
              };
              setSettings(nextSettings);
              if (sourceFacesComplete) {
                void runConversionWith('cubemap', sourceFacesComplete, null, nextSettings);
              }
            }}
            onResetTransforms={() => {
              const nextSettings: ConversionSettings = {
                ...settings,
                faceTransforms: createDefaultFaceTransforms(),
              };
              setSettings(nextSettings);
              if (sourceFacesComplete) {
                void runConversionWith('cubemap', sourceFacesComplete, null, nextSettings);
              }
            }}
            onLoadEquirectangular={(pano, label, localWarnings) => {
              setSourceMode('equirect');
              setSourceEquirect(pano);
              setEquirectWarnings(localWarnings);
              setSourceLabel(label);
              setFaceSlots({});
              void runConversionWith('equirect', null, pano, settings);
            }}
            onLoadSample={(id) => void loadSample(id)}
            onResetWorkspace={handleResetWorkspace}
          />

          {/* Step 2: Conversion Controls */}
          <ConversionControls
            settings={settings}
            isConverting={isConverting}
            hasPendingChanges={hasPendingChanges}
            progressText={progressText}
            progressPct={progressPct}
            onChangeSettings={(updater) => setSettings((prev) => updater(prev))}
            onRunConversion={handleTriggerRun}
            onCancelConversion={() => {
              runnerRef.current?.cancel();
              setIsConverting(false);
              setProgressText(null);
            }}
            onResetDefaults={() => {
              const def = createDefaultSettings();
              setSettings(def);
              void runConversionWith(sourceMode, sourceFacesComplete, sourceEquirect, def);
            }}
          />

          {conversionError && (
            <div
              role="alert"
              className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-800"
            >
              {conversionError}
            </div>
          )}

          {/* Step 3: Interactive 3D & 2D Studio */}
          <section id="studio-preview" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  3. Interactive 3D &amp; 2D Sky Studio
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Look around your converted sky from the center, zoom gently with your mouse wheel, or compare the cube against the spherical dome.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-slate-200 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setStudioTab('3d')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    studioTab === '3d'
                      ? 'bg-[#4F6EF7] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5" />
                  3D Viewport
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('2d')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    studioTab === '2d'
                      ? 'bg-[#4F6EF7] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  2D Maps &amp; Face Inspector
                </button>
              </div>
            </div>

            {studioTab === '3d' ? (
              <Skybox3DViewport
                sourceFaces={sourceFacesComplete}
                sourceEquirect={sourceEquirect}
                sourceTransforms={settings.faceTransforms}
                sourceConvention={settings.sourceConvention}
                outputFaces={outputFaces}
                master={master}
                targetConvention={settings.targetConvention}
                angularWarpK={appliedWarpK}
                viewTargetRequest={viewTargetRequest}
                highlightedJoinId={selectedJoinId}
              />
            ) : (
              <Maps2DView
                master={master}
                outputFaces={outputFaces}
                targetConvention={effectiveExportSettings.targetConvention}
                filenamePrefix={effectiveExportSettings.filenamePrefix}
                seamReport={seamReport}
                onJumpToDirection={handleJumpDirection}
              />
            )}
          </section>

          {/* Step 3B: Seam Diagnostics */}
          <div id="seam-diagnostics">
            <SeamDiagnostics
              seamReport={seamReport}
              filenamePrefix={effectiveExportSettings.filenamePrefix}
              selectedJoinId={selectedJoinId}
              onSelectJoin={setSelectedJoinId}
              onJumpToEdge={handleJumpDirection}
            />
          </div>

          {/* Step 4: Exports & Downloads */}
          <ExportPanel
            outputFaces={outputFaces}
            master={master}
            seamReport={seamReport}
            settings={effectiveExportSettings}
            hasPendingChanges={hasPendingChanges}
            onApplyAndConvert={handleTriggerRun}
          />
        </main>

        {/* Quiet Footer */}
        <footer className="border-t border-slate-200 bg-white py-6 mt-8">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
            <span>
              SphereCast · Client-side spherical skybox studio for Roblox
            </span>
            <span>
              Cloudflare Pages ready · 100% browser processing
            </span>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
