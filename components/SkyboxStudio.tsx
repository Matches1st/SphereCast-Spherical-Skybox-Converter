'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { MotionConfig, motion } from 'motion/react';
import { Archive, Compass, Globe, Layers, Sparkles } from 'lucide-react';
import ImportWorkbench, { UploadedFaceSlot } from './ImportWorkbench';
import ConversionControls from './ConversionControls';
import Skybox3DViewport from './Skybox3DViewport';
import SphereMode3DViewport from './SphereMode3DViewport';
import Maps2DView from './Maps2DView';
import SeamDiagnostics from './SeamDiagnostics';
import ExportPanel from './ExportPanel';
import {
  buildAndDownloadSkyboxZip,
  buildAndDownloadSphereZip,
  decodeUrlToRgba,
  rgbaToPreviewDataUrl,
} from '@/lib/skybox/browserExport';
import { validateSourceFaces } from '@/lib/skybox/io';
import { generateCalibrationCubemap } from '@/lib/skybox/projection';
import { generateSphereCalibrationCubemap } from '@/lib/skybox/sphereMode';
import {
  ConversionMode,
  ConversionSettings,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  PreflightWarning,
  RgbaImage,
  SeamReport,
  SphereModeSettings,
  SpherePatchBoundaryReport,
  createDefaultFaceTransforms,
  createDefaultSettings,
  createDefaultSphereModeSettings,
} from '@/lib/skybox/types';
import { SkyboxConversionRunner } from '@/lib/skybox/workerClient';

const BUILTIN_SKYBOX_URLS: Record<FaceName, { url: string; filename: string }> = {
  FRONT: { url: '/samples/sphere-mode/Images_FRONT.png', filename: 'Images_FRONT (1).png' },
  BACK: { url: '/samples/sphere-mode/Images_BACK.webp', filename: 'Images_BACK.webp' },
  LEFT: { url: '/samples/sphere-mode/Images_LEFT3.webp', filename: 'Images_LEFT3.webp' },
  RIGHT: { url: '/samples/sphere-mode/Images_RIGHT.webp', filename: 'Images_RIGHT.webp' },
  UP: { url: '/samples/sphere-mode/Images_UP.webp', filename: 'Images_UP.webp' },
  DOWN: { url: '/samples/sphere-mode/Images_DOWN.webp', filename: 'Images_DOWN.webp' },
};

function serializeClassicKey(cfg: ConversionSettings): string {
  return JSON.stringify({
    seamBlendBand: cfg.seamBlendBand,
    faceSize: cfg.faceSize,
    angularWarpK: cfg.angularWarpK,
    quality: cfg.quality,
    sourceConvention: cfg.sourceConvention,
    targetConvention: cfg.targetConvention,
    alphaMode: cfg.alphaMode,
    flattenColor: cfg.flattenColor,
    faceTransforms: cfg.faceTransforms,
  });
}

function serializeSphereKey(cfg: SphereModeSettings): string {
  return JSON.stringify({
    faceSize: cfg.faceSize,
    quality: cfg.quality,
    targetConvention: cfg.targetConvention,
    alphaMode: cfg.alphaMode,
    flattenColor: cfg.flattenColor,
    faceTransforms: cfg.faceTransforms,
    mappingRotation: cfg.mappingRotation,
  });
}

export default function SkyboxStudio() {
  const runnerRef = useRef<SkyboxConversionRunner | null>(null);

  const [conversionMode, setConversionMode] = useState<ConversionMode>('sphere');
  const [sourceMode, setSourceMode] = useState<'cubemap' | 'equirect'>('cubemap');
  const [sourceLabel, setSourceLabel] = useState('Built-in Skybox Pack');
  const [faceSlots, setFaceSlots] = useState<Partial<Record<FaceName, UploadedFaceSlot>>>({});
  const [sourceEquirect, setSourceEquirect] = useState<RgbaImage | null>(null);
  const [equirectWarnings, setEquirectWarnings] = useState<PreflightWarning[]>([]);

  const [settings, setSettings] = useState<ConversionSettings>(() => createDefaultSettings());
  const [sphereSettings, setSphereSettings] = useState<SphereModeSettings>(() =>
    createDefaultSphereModeSettings()
  );

  const [appliedMode, setAppliedMode] = useState<ConversionMode | null>(null);
  const [appliedConfigKey, setAppliedConfigKey] = useState<string | null>(null);
  const [appliedSettings, setAppliedSettings] = useState<ConversionSettings | null>(null);
  const [appliedSphereKey, setAppliedSphereKey] = useState<string | null>(null);
  const [appliedSphereSettings, setAppliedSphereSettings] = useState<SphereModeSettings | null>(
    null
  );
  const [appliedWarpK, setAppliedWarpK] = useState<number>(
    () => createDefaultSettings().angularWarpK
  );

  const [master, setMaster] = useState<RgbaImage | null>(null);
  const [outputFaces, setOutputFaces] = useState<CubemapFaces | null>(null);
  const [seamReport, setSeamReport] = useState<SeamReport | null>(null);
  const [patchBoundaryReport, setPatchBoundaryReport] =
    useState<SpherePatchBoundaryReport | null>(null);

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

  const sourceFilenames = useMemo<Partial<Record<FaceName, string>>>(() => {
    const out: Partial<Record<FaceName, string>> = {};
    for (const face of FACE_ORDER) {
      if (faceSlots[face]) out[face] = faceSlots[face]!.filename;
    }
    return out;
  }, [faceSlots]);

  const activeFaceSize =
    conversionMode === 'sphere' ? sphereSettings.faceSize : settings.faceSize;

  const activeWarnings = useMemo(() => {
    if (sourceMode === 'equirect') return equirectWarnings;
    const partialFaces: Partial<Record<FaceName, RgbaImage>> = {};
    for (const face of FACE_ORDER) {
      if (faceSlots[face]) partialFaces[face] = faceSlots[face]!.image;
    }
    return validateSourceFaces(partialFaces, activeFaceSize);
  }, [sourceMode, equirectWarnings, faceSlots, activeFaceSize]);

  const runConversionWith = useCallback(
    async (
      mode: 'cubemap' | 'equirect',
      faces: CubemapFaces | null,
      pano: RgbaImage | null,
      cfg: ConversionSettings,
      convMode: ConversionMode = conversionMode,
      sCfg: SphereModeSettings = sphereSettings
    ) => {
      const runner = runnerRef.current ?? new SkyboxConversionRunner();
      runnerRef.current = runner;
      setConversionError(null);

      if (convMode === 'sphere') {
        if (mode === 'equirect' || !faces) {
          if (mode === 'equirect') {
            setConversionError(
              'Sphere Mode requires six cubemap faces (FRONT, BACK, LEFT, RIGHT, UP, DOWN). Switch to Classic Mode to convert an equirectangular panorama.'
            );
          }
          return;
        }

        setIsConverting(true);
        setProgressPct(0.05);
        setProgressText('Mapping 6-patch spherical shell (color-locked)...');

        try {
          const result = await runner.runFromSphereMode(faces, sCfg, (ev) => {
            if (ev.stage === 'master') {
              setProgressText('Rendering 2:1 Sphere Mode panorama...');
              setProgressPct(ev.progress * 0.4);
            } else if (ev.stage === 'faces') {
              setProgressText('Capturing 6 center-origin 90° Roblox faces...');
              setProgressPct(0.4 + ev.progress * 0.55);
            } else {
              setProgressText('Checking 12 output borders & 12 source patch joins...');
              setProgressPct(0.96);
            }
          });

          setMaster(result.master);
          setOutputFaces(result.outputFaces);
          setSeamReport(result.seamReport);
          setPatchBoundaryReport(result.patchBoundaryReport ?? null);
          setAppliedMode('sphere');
          setAppliedSphereSettings(sCfg);
          setAppliedSphereKey(serializeSphereKey(sCfg));
          setProgressPct(1);
        } catch (err) {
          if (err instanceof Error && err.message === 'CANCELLED') return;
          setConversionError(err instanceof Error ? err.message : 'Sphere Mode conversion failed.');
        } finally {
          setIsConverting(false);
          setProgressText(null);
        }
        return;
      }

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
        setPatchBoundaryReport(null);
        setAppliedMode('classic');
        setAppliedWarpK(cfg.angularWarpK);
        setAppliedSettings(cfg);
        setAppliedConfigKey(serializeClassicKey(cfg));
        setProgressPct(1);
      } catch (err) {
        if (err instanceof Error && err.message === 'CANCELLED') return;
        setConversionError(err instanceof Error ? err.message : 'Conversion failed.');
      } finally {
        setIsConverting(false);
        setProgressText(null);
      }
    },
    [conversionMode, sphereSettings]
  );

  const loadSample = useCallback(
    async (sampleId: 'sphere_reference' | 'calibration') => {
      setConversionError(null);
      setIsConverting(true);
      setProgressText(
        sampleId === 'sphere_reference'
          ? 'Loading Built-in Skybox Pack...'
          : conversionMode === 'sphere'
          ? 'Generating Sphere Calibration Grid...'
          : 'Generating Classic Calibration Grid...'
      );
      setProgressPct(0.05);

      try {
        let faces: CubemapFaces;
        const nextSlots: Partial<Record<FaceName, UploadedFaceSlot>> = {};

        if (sampleId === 'sphere_reference') {
          const decoded = await Promise.all(
            FACE_ORDER.map(async (face) => {
              const spec = BUILTIN_SKYBOX_URLS[face];
              const img = await decodeUrlToRgba(spec.url);
              return [face, img, spec.filename] as const;
            })
          );
          faces = {} as CubemapFaces;
          for (const [face, img, filename] of decoded) {
            faces[face] = img;
            nextSlots[face] = {
              filename,
              image: img,
              previewUrl: rgbaToPreviewDataUrl(img, 200),
              autoDetected: true,
            };
          }
          setSourceLabel('Built-in Skybox Pack');
        } else {
          faces =
            conversionMode === 'sphere'
              ? generateSphereCalibrationCubemap(512)
              : generateCalibrationCubemap(512, 'roblox');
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

        const targetMode: ConversionMode =
          sampleId === 'sphere_reference' ? 'sphere' : conversionMode;

        const nextClassicSettings: ConversionSettings = {
          ...settings,
          sourceConvention: 'roblox',
          targetConvention: 'roblox',
          faceSize: sampleId === 'calibration' ? 512 : 1024,
          filenamePrefix:
            sampleId === 'sphere_reference' ? 'BuiltInSkybox' : 'Calibration',
          faceTransforms: createDefaultFaceTransforms(),
        };

        const nextSphereSettings: SphereModeSettings = {
          ...sphereSettings,
          targetConvention: 'roblox',
          faceSize: sampleId === 'calibration' ? 512 : 1024,
          filenamePrefix:
            sampleId === 'sphere_reference' ? 'SphereMode' : 'CalibrationSphere',
          faceTransforms: createDefaultFaceTransforms(),
        };

        setConversionMode(targetMode);
        setSourceMode('cubemap');
        setSourceEquirect(null);
        setEquirectWarnings([]);
        setFaceSlots(nextSlots);
        setSettings(nextClassicSettings);
        setSphereSettings(nextSphereSettings);

        await runConversionWith(
          'cubemap',
          faces,
          null,
          nextClassicSettings,
          targetMode,
          nextSphereSettings
        );
      } catch (err) {
        setIsConverting(false);
        setProgressText(null);
        setConversionError(
          err instanceof Error ? err.message : 'Failed to load sample skybox.'
        );
      }
    },
    [conversionMode, runConversionWith, settings, sphereSettings]
  );

  // Load Built-in Skybox sample automatically on first mount
  const didBootRef = useRef(false);
  useEffect(() => {
    if (didBootRef.current) return;
    didBootRef.current = true;
    void loadSample('sphere_reference');
    return () => {
      runnerRef.current?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTriggerRun = useCallback(() => {
    void runConversionWith(
      sourceMode,
      sourceFacesComplete,
      sourceEquirect,
      settings,
      conversionMode,
      sphereSettings
    );
  }, [
    runConversionWith,
    sourceMode,
    sourceFacesComplete,
    sourceEquirect,
    settings,
    conversionMode,
    sphereSettings,
  ]);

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
    setPatchBoundaryReport(null);
    setAppliedMode(null);
    setAppliedConfigKey(null);
    setAppliedSettings(null);
    setAppliedSphereKey(null);
    setAppliedSphereSettings(null);
    setSourceLabel('Empty Workspace');
    setSelectedJoinId(null);
    setConversionError(null);
  };

  const hasPendingChanges = useMemo(() => {
    if (conversionMode === 'sphere') {
      if (!outputFaces) return false;
      if (appliedMode !== 'sphere' || appliedSphereKey === null) return true;
      return appliedSphereKey !== serializeSphereKey(sphereSettings);
    }
    if (appliedConfigKey === null) return false;
    if (appliedMode !== 'classic') return true;
    return appliedConfigKey !== serializeClassicKey(settings);
  }, [
    conversionMode,
    outputFaces,
    appliedMode,
    appliedConfigKey,
    appliedSphereKey,
    settings,
    sphereSettings,
  ]);

  const effectiveExportSettings = useMemo<ConversionSettings>(() => {
    if (!appliedSettings) return settings;
    return {
      ...appliedSettings,
      filenamePrefix: settings.filenamePrefix,
    };
  }, [appliedSettings, settings]);

  const effectiveSphereExportSettings = useMemo<SphereModeSettings>(() => {
    if (!appliedSphereSettings) return sphereSettings;
    return {
      ...appliedSphereSettings,
      filenamePrefix: sphereSettings.filenamePrefix,
    };
  }, [appliedSphereSettings, sphereSettings]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#F6F8FC] text-slate-800 flex flex-col">
        {/* Top Bar Contract: Brand wordmark — 4 nav links — 1 primary action */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 shadow-2xs">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <a
              href="#top"
              className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              <Image
                src="/favicon.svg"
                alt="SphereCast logo"
                width={30}
                height={30}
                referrerPolicy="no-referrer"
                className="w-7.5 h-7.5 rounded-lg border border-slate-200/80 shrink-0"
              />
              <span>SphereCast</span>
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
                  disabled={conversionMode === 'sphere' && hasPendingChanges}
                  onClick={() => {
                    if (conversionMode === 'sphere') {
                      if (!hasPendingChanges && patchBoundaryReport) {
                        void buildAndDownloadSphereZip(
                          outputFaces,
                          seamReport,
                          patchBoundaryReport,
                          sourceFilenames,
                          effectiveSphereExportSettings
                        );
                      }
                      return;
                    }
                    void buildAndDownloadSkyboxZip(
                      outputFaces,
                      seamReport,
                      effectiveExportSettings
                    );
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] disabled:opacity-45 shadow-xs transition-colors whitespace-nowrap shrink-0"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Export ZIP
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void loadSample('sphere_reference')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Load Built-in Skybox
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
                Place your six sky images onto the interactive cross map, inspect the spherical dome from inside or outside, rotate the 6-patch shell, and export seam-checked Roblox faces.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => void loadSample('sphere_reference')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                <Globe className="w-4 h-4" />
                Load Built-in Skybox
              </button>
              <button
                type="button"
                onClick={() => void loadSample('calibration')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white text-[#4F6EF7] border border-indigo-200 hover:bg-indigo-50 shadow-2xs transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                Calibration Grid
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
            faceTransforms={
              conversionMode === 'sphere'
                ? sphereSettings.faceTransforms
                : settings.faceTransforms
            }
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
              const nextSphereSettings: SphereModeSettings = {
                ...sphereSettings,
                faceTransforms: {
                  ...sphereSettings.faceTransforms,
                  [face]: nextTf,
                },
              };
              setSettings(nextSettings);
              setSphereSettings(nextSphereSettings);
              if (sourceFacesComplete) {
                void runConversionWith(
                  'cubemap',
                  sourceFacesComplete,
                  null,
                  nextSettings,
                  conversionMode,
                  nextSphereSettings
                );
              }
            }}
            onResetTransforms={() => {
              const defTf = createDefaultFaceTransforms();
              const nextSettings: ConversionSettings = {
                ...settings,
                faceTransforms: defTf,
              };
              const nextSphereSettings: SphereModeSettings = {
                ...sphereSettings,
                faceTransforms: defTf,
              };
              setSettings(nextSettings);
              setSphereSettings(nextSphereSettings);
              if (sourceFacesComplete) {
                void runConversionWith(
                  'cubemap',
                  sourceFacesComplete,
                  null,
                  nextSettings,
                  conversionMode,
                  nextSphereSettings
                );
              }
            }}
            onLoadEquirectangular={(pano, label, localWarnings) => {
              setSourceMode('equirect');
              setSourceEquirect(pano);
              setEquirectWarnings(localWarnings);
              setSourceLabel(label);
              setFaceSlots({});
              if (conversionMode === 'sphere') {
                setConversionMode('classic');
              }
              void runConversionWith('equirect', null, pano, settings, 'classic', sphereSettings);
            }}
            onLoadSample={(id) => void loadSample(id)}
            onResetWorkspace={handleResetWorkspace}
          />

          {/* Step 2: Conversion Controls */}
          <ConversionControls
            conversionMode={conversionMode}
            sourceMode={sourceMode}
            settings={settings}
            sphereSettings={sphereSettings}
            isConverting={isConverting}
            hasPendingChanges={hasPendingChanges}
            progressText={progressText}
            progressPct={progressPct}
            onChangeConversionMode={(nextMode) => {
              setConversionMode(nextMode);
              setConversionError(null);
              if (sourceLabel === 'Directional Calibration Grid') {
                const calFaces =
                  nextMode === 'sphere'
                    ? generateSphereCalibrationCubemap(512)
                    : generateCalibrationCubemap(512, 'roblox');
                const nextSlots: Partial<Record<FaceName, UploadedFaceSlot>> = {};
                for (const face of FACE_ORDER) {
                  nextSlots[face] = {
                    filename: `Calibration_${face}.png`,
                    image: calFaces[face],
                    previewUrl: rgbaToPreviewDataUrl(calFaces[face], 200),
                    autoDetected: true,
                  };
                }
                setFaceSlots(nextSlots);
                void runConversionWith(
                  'cubemap',
                  calFaces,
                  null,
                  settings,
                  nextMode,
                  sphereSettings
                );
              } else if (sourceMode === 'cubemap' && sourceFacesComplete && appliedMode !== nextMode) {
                void runConversionWith(
                  'cubemap',
                  sourceFacesComplete,
                  null,
                  settings,
                  nextMode,
                  sphereSettings
                );
              }
            }}
            onChangeSettings={(updater) => setSettings((prev) => updater(prev))}
            onChangeSphereSettings={(updater) => setSphereSettings((prev) => updater(prev))}
            onRunConversion={handleTriggerRun}
            onCancelConversion={() => {
              runnerRef.current?.cancel();
              setIsConverting(false);
              setProgressText(null);
            }}
            onResetDefaults={() => {
              if (conversionMode === 'sphere') {
                const defS = createDefaultSphereModeSettings();
                setSphereSettings(defS);
                void runConversionWith(
                  sourceMode,
                  sourceFacesComplete,
                  sourceEquirect,
                  settings,
                  'sphere',
                  defS
                );
              } else {
                const def = createDefaultSettings();
                setSettings(def);
                void runConversionWith(
                  sourceMode,
                  sourceFacesComplete,
                  sourceEquirect,
                  def,
                  'classic',
                  sphereSettings
                );
              }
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
              conversionMode === 'sphere' ? (
                <SphereMode3DViewport
                  sourceFaces={sourceFacesComplete}
                  sourceTransforms={sphereSettings.faceTransforms}
                  outputFaces={outputFaces}
                  master={master}
                  targetConvention={sphereSettings.targetConvention}
                  mappingRotation={sphereSettings.mappingRotation}
                  alphaMode={sphereSettings.alphaMode}
                  flattenColor={sphereSettings.flattenColor}
                  filenamePrefix={effectiveSphereExportSettings.filenamePrefix}
                  isStale={hasPendingChanges}
                  onApplyReproject={handleTriggerRun}
                  viewTargetRequest={viewTargetRequest}
                  highlightedJoinId={selectedJoinId}
                />
              ) : (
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
              )
            ) : (
              <Maps2DView
                master={master}
                outputFaces={outputFaces}
                targetConvention={
                  conversionMode === 'sphere'
                    ? effectiveSphereExportSettings.targetConvention
                    : effectiveExportSettings.targetConvention
                }
                filenamePrefix={
                  conversionMode === 'sphere'
                    ? effectiveSphereExportSettings.filenamePrefix
                    : effectiveExportSettings.filenamePrefix
                }
                seamReport={seamReport}
                onJumpToDirection={handleJumpDirection}
                conversionMode={conversionMode}
                mappingRotation={sphereSettings.mappingRotation}
                sourceFaces={sourceFacesComplete}
                sourceTransforms={sphereSettings.faceTransforms}
                alphaMode={sphereSettings.alphaMode}
                flattenColor={sphereSettings.flattenColor}
                isStale={hasPendingChanges}
                onApplyReproject={handleTriggerRun}
              />
            )}
          </section>

          {/* Step 3B: Seam Diagnostics */}
          <div id="seam-diagnostics">
            <SeamDiagnostics
              seamReport={seamReport}
              filenamePrefix={
                conversionMode === 'sphere'
                  ? effectiveSphereExportSettings.filenamePrefix
                  : effectiveExportSettings.filenamePrefix
              }
              selectedJoinId={selectedJoinId}
              onSelectJoin={setSelectedJoinId}
              onJumpToEdge={handleJumpDirection}
              conversionMode={conversionMode}
              patchBoundaryReport={patchBoundaryReport}
              sphereSettings={effectiveSphereExportSettings}
              sourceFilenames={sourceFilenames}
            />
          </div>

          {/* Step 4: Exports & Downloads */}
          <ExportPanel
            outputFaces={outputFaces}
            master={master}
            seamReport={seamReport}
            settings={effectiveExportSettings}
            conversionMode={conversionMode}
            sphereSettings={effectiveSphereExportSettings}
            patchBoundaryReport={patchBoundaryReport}
            sourceFilenames={sourceFilenames}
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
