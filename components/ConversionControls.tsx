'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Globe,
  Info,
  Lock,
  Play,
  RotateCcw,
  Sliders,
  X,
} from 'lucide-react';
import SphereMappingEditor from './SphereMappingEditor';
import { assessOutputMemoryRisk } from '@/lib/skybox/io';
import { ANGULAR_WARP_MAX, ANGULAR_WARP_MIN } from '@/lib/skybox/projection';
import { SPHERE_CAP_LAT_DEG } from '@/lib/skybox/sphereMode';
import {
  AlphaMode,
  ConventionId,
  ConversionMode,
  ConversionSettings,
  ResamplingQuality,
  SEAM_BLEND_PRESET_VALUES,
  SeamBlendPreset,
  SPHERICAL_WARP_PRESETS,
  SphereModeSettings,
} from '@/lib/skybox/types';

interface ConversionControlsProps {
  conversionMode: ConversionMode;
  sourceMode: 'cubemap' | 'equirect';
  settings: ConversionSettings;
  sphereSettings: SphereModeSettings;
  isConverting: boolean;
  hasPendingChanges?: boolean;
  progressText: string | null;
  progressPct: number;
  onChangeConversionMode: (mode: ConversionMode) => void;
  onChangeSettings: (updater: (prev: ConversionSettings) => ConversionSettings) => void;
  onChangeSphereSettings: (updater: (prev: SphereModeSettings) => SphereModeSettings) => void;
  onRunConversion: () => void;
  onCancelConversion: () => void;
  onResetDefaults: () => void;
}

const SEAM_PRESET_LABELS: Record<SeamBlendPreset, string> = {
  off: 'Off',
  subtle: 'Gentle',
  medium: 'Smooth',
  custom: 'Custom',
};

const DOME_CURVE_PRESETS = SPHERICAL_WARP_PRESETS;

export default function ConversionControls({
  conversionMode,
  sourceMode,
  settings,
  sphereSettings,
  isConverting,
  hasPendingChanges = false,
  progressText,
  progressPct,
  onChangeConversionMode,
  onChangeSettings,
  onChangeSphereSettings,
  onRunConversion,
  onCancelConversion,
  onResetDefaults,
}: ConversionControlsProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmHighMem, setConfirmHighMem] = useState(false);

  const activeFaceSize =
    conversionMode === 'sphere' ? sphereSettings.faceSize : settings.faceSize;
  const activeQuality =
    conversionMode === 'sphere' ? sphereSettings.quality : settings.quality;

  const memoryRisk = useMemo(
    () => assessOutputMemoryRisk(activeFaceSize, activeQuality),
    [activeFaceSize, activeQuality]
  );

  const approxBlendDegrees = ((settings.seamBlendBand * 45) / 1).toFixed(1);
  const sphereBlockedByEquirect =
    conversionMode === 'sphere' && sourceMode === 'equirect';

  const handleApplyClick = () => {
    if (sphereBlockedByEquirect) return;
    if (memoryRisk.level === 'high' && !confirmHighMem) {
      setConfirmHighMem(true);
      return;
    }
    setConfirmHighMem(false);
    onRunConversion();
  };

  return (
    <section
      aria-label="Spherical Conversion Controls"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#4F6EF7]" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              {conversionMode === 'sphere'
                ? '2. Sphere Mode Geometry & Mapping'
                : '2. Shape & Edge Blending'}
            </h2>
          </div>

          {/* Mode Selector: Classic vs Sphere Mode */}
          <div
            role="tablist"
            aria-label="Conversion mode"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={conversionMode === 'classic'}
              onClick={() => {
                setConfirmHighMem(false);
                onChangeConversionMode('classic');
              }}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                conversionMode === 'classic'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Classic Mode
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={conversionMode === 'sphere'}
              onClick={() => {
                setConfirmHighMem(false);
                onChangeConversionMode('sphere');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                conversionMode === 'sphere'
                  ? 'bg-[#4F6EF7] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Sphere Mode
            </button>
          </div>

          {hasPendingChanges && !isConverting && (
            <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-md">
              {conversionMode === 'sphere'
                ? 'Updated — click Apply & Reproject'
                : 'Settings updated — click Apply & Convert'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setConfirmHighMem(false);
              onResetDefaults();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Settings
          </button>
          {isConverting ? (
            <button
              type="button"
              onClick={onCancelConversion}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          ) : (
            <button
              type="button"
              disabled={sphereBlockedByEquirect}
              onClick={handleApplyClick}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                hasPendingChanges
                  ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-xs'
                  : 'bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              {conversionMode === 'sphere' ? 'Apply & Reproject' : 'Apply & Convert'}
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-5">
        {sphereBlockedByEquirect && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Sphere Mode requires six cubemap faces (FRONT, BACK, LEFT, RIGHT, UP, DOWN). Your current input is a 2:1 equirectangular panorama — switch to Classic Mode to convert it, or upload 6 faces above.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onChangeConversionMode('classic')}
              className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              Switch to Classic Mode
            </button>
          </div>
        )}

        {/* Memory safety alert + explicit high-memory confirmation */}
        {memoryRisk.warning && (
          <div
            role="status"
            className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
              memoryRisk.level === 'high'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <div className="flex items-start gap-2 max-w-2xl">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  memoryRisk.level === 'high' ? 'text-amber-600' : 'text-slate-500'
                }`}
              />
              <span>{memoryRisk.warning}</span>
            </div>
            {confirmHighMem && memoryRisk.level === 'high' && !isConverting && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmHighMem(false)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmHighMem(false);
                    onRunConversion();
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
                >
                  Confirm &amp; Run High-Memory Convert
                </button>
              </div>
            )}
          </div>
        )}

        {conversionMode === 'sphere' ? (
          <>
            {/* Sphere Mode Primary Controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
              {/* Geometry & Color-Lock Spec Summary */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">6-Patch Spherical Shell</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                    <Lock className="w-3 h-3" />
                    Color-Locked
                  </span>
                </div>
                <ul className="text-[11px] text-slate-600 space-y-1 font-mono">
                  <li>Caps: ±{SPHERE_CAP_LAT_DEG.toFixed(2)}° (0.75 R)</li>
                  <li>Belt: 45° / 135° / 225° / 315°</li>
                  <li>Capture: Center 90° Rectilinear</li>
                </ul>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Zero brightness, gamma, or tone-mapping changes. Preserves source artwork untouched.
                </p>
              </div>

              {/* Output Resolution */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">Output Resolution</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {sphereSettings.faceSize} × {sphereSettings.faceSize} px
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {([512, 1024, 2048, 4096] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => {
                        setConfirmHighMem(false);
                        onChangeSphereSettings((prev) => ({ ...prev, faceSize: sz }));
                      }}
                      className={`py-1.5 rounded-lg text-xs font-mono transition-colors ${
                        sphereSettings.faceSize === sz
                          ? 'bg-[#4F6EF7] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  1024×1024 matches the approved Golden Reference output and Roblox Skybox standard.
                </p>
              </div>

              {/* Resampling & Alpha */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-800">
                  Resampling &amp; Alpha
                </label>
                <select
                  aria-label="Sphere Mode resampling quality"
                  value={sphereSettings.quality}
                  onChange={(e) =>
                    onChangeSphereSettings((prev) => ({
                      ...prev,
                      quality: e.target.value as ResamplingQuality,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                >
                  <option value="bilinear">Bilinear (Golden Reference Exact)</option>
                  <option value="supersampled">Supersampled 4× RGSS</option>
                </select>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Sphere Mode alpha mode"
                    value={sphereSettings.alphaMode}
                    onChange={(e) =>
                      onChangeSphereSettings((prev) => ({
                        ...prev,
                        alphaMode: e.target.value as AlphaMode,
                      }))
                    }
                    className="flex-1 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                  >
                    <option value="preserve">Preserve Alpha (Default)</option>
                    <option value="flatten">Flatten Background</option>
                  </select>
                  {sphereSettings.alphaMode === 'flatten' && (
                    <input
                      type="color"
                      aria-label="Sphere Mode flatten color"
                      value={sphereSettings.flattenColor}
                      onChange={(e) =>
                        onChangeSphereSettings((prev) => ({
                          ...prev,
                          flattenColor: e.target.value,
                        }))
                      }
                      className="w-9 h-9 rounded-lg bg-white border border-slate-200 cursor-pointer"
                    />
                  )}
                </div>
              </div>

              {/* Prefix & Target Convention */}
              <div className="space-y-2">
                <label
                  htmlFor="sphere-prefix-input"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Output Prefix &amp; Layout
                </label>
                <div className="flex gap-2">
                  <input
                    id="sphere-prefix-input"
                    type="text"
                    value={sphereSettings.filenamePrefix}
                    onChange={(e) =>
                      onChangeSphereSettings((prev) => ({
                        ...prev,
                        filenamePrefix: e.target.value,
                      }))
                    }
                    placeholder="SphereMode"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 font-mono focus:outline-none focus:bg-white focus:border-[#4F6EF7]"
                  />
                  <select
                    aria-label="Sphere Mode target convention"
                    value={sphereSettings.targetConvention}
                    onChange={(e) =>
                      onChangeSphereSettings((prev) => ({
                        ...prev,
                        targetConvention: e.target.value as ConventionId,
                      }))
                    }
                    className="px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                  >
                    <option value="roblox">Roblox</option>
                    <option value="opengl">OpenGL</option>
                    <option value="unity">Unity</option>
                  </select>
                </div>
                <p className="text-[11px] text-slate-500 font-mono truncate">
                  e.g. {(sphereSettings.filenamePrefix.trim() || 'SphereMode')}_FRONT.png
                </p>
              </div>
            </div>

            {/* Mapping Edit Mode */}
            <SphereMappingEditor
              rotation={sphereSettings.mappingRotation}
              isStale={hasPendingChanges}
              onChange={(nextRot) =>
                onChangeSphereSettings((prev) => ({
                  ...prev,
                  mappingRotation: nextRot,
                }))
              }
              onApply={handleApplyClick}
            />
          </>
        ) : (
          /* Classic Mode Primary Controls Grid (100% preserved) */
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
              {/* Spherical Dome Curve (Promoted for circular zenith control) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-semibold text-slate-800">Spherical Dome Curve</span>
                  <div className="flex items-center gap-2">
                    {settings.angularWarpK !== 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings((prev) => ({ ...prev, angularWarpK: 0 }))
                        }
                        className="text-[11px] font-medium text-slate-500 underline hover:text-slate-900"
                      >
                        Neutral
                      </button>
                    )}
                    <span className="font-mono tabular-nums text-[#4F6EF7] font-medium">
                      {settings.angularWarpK >= 0 ? '+' : ''}
                      {settings.angularWarpK.toFixed(2)}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {DOME_CURVE_PRESETS.map((preset) => {
                    const active = Math.abs(settings.angularWarpK - preset.k) < 0.01;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          onChangeSettings((prev) => ({
                            ...prev,
                            angularWarpK: preset.k,
                          }))
                        }
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#4F6EF7] text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="range"
                  aria-label="Spherical dome curve strength"
                  min={ANGULAR_WARP_MIN}
                  max={ANGULAR_WARP_MAX}
                  step={0.05}
                  value={settings.angularWarpK}
                  onChange={(e) =>
                    onChangeSettings((prev) => ({
                      ...prev,
                      angularWarpK: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-[#4F6EF7]"
                />
                <p className="text-[11px] text-slate-500 leading-snug">
                  Recommended (-0.20) gently rounds the overhead zenith; pick Neutral (V7) for 1:1 exact reprojection.
                </p>
              </div>

              {/* Seam Blending */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">Edge Seam Smoothing</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {(settings.seamBlendBand * 100).toFixed(1)}% (~{approxBlendDegrees}°)
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {(['off', 'subtle', 'medium', 'custom'] as SeamBlendPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        onChangeSettings((prev) => ({
                          ...prev,
                          seamBlendPreset: preset,
                          seamBlendBand:
                            preset === 'custom'
                              ? prev.seamBlendBand || 0.08
                              : SEAM_BLEND_PRESET_VALUES[preset],
                        }))
                      }
                      className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                        settings.seamBlendPreset === preset
                          ? 'bg-[#4F6EF7] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                      }`}
                    >
                      {SEAM_PRESET_LABELS[preset]}
                    </button>
                  ))}
                </div>
                {settings.seamBlendPreset === 'custom' ? (
                  <input
                    type="range"
                    aria-label="Custom seam blend band width"
                    min={0}
                    max={0.25}
                    step={0.005}
                    value={settings.seamBlendBand}
                    onChange={(e) =>
                      onChangeSettings((prev) => ({
                        ...prev,
                        seamBlendBand: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#4F6EF7]"
                  />
                ) : (
                  <p className="text-[11px] text-slate-500 leading-snug">
                    Softly averages minor source edge differences across all 12 joins.
                  </p>
                )}
              </div>

              {/* Output Face Size */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">Output Resolution</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {settings.faceSize} × {settings.faceSize} px
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {([512, 1024, 2048, 4096] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => {
                        setConfirmHighMem(false);
                        onChangeSettings((prev) => ({ ...prev, faceSize: sz }));
                      }}
                      className={`py-1.5 rounded-lg text-xs font-mono transition-colors ${
                        settings.faceSize === sz
                          ? 'bg-[#4F6EF7] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  1024px matches Roblox standard; 4096px uses high browser memory (~{assessOutputMemoryRisk(4096, settings.quality).estimatedMb} MB).
                </p>
              </div>

              {/* Filename Prefix */}
              <div className="space-y-2">
                <label
                  htmlFor="filename-prefix-input"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Output Filename Prefix
                </label>
                <input
                  id="filename-prefix-input"
                  type="text"
                  value={settings.filenamePrefix}
                  onChange={(e) =>
                    onChangeSettings((prev) => ({ ...prev, filenamePrefix: e.target.value }))
                  }
                  placeholder="Skybox"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-mono focus:outline-none focus:bg-white focus:border-[#4F6EF7]"
                />
                <p className="text-[11px] text-slate-500 font-mono truncate">
                  e.g. {(settings.filenamePrefix.trim() || 'Skybox')}_FRONT.png
                </p>
              </div>
            </div>

            {/* Expandable Advanced Controls (Classic Mode) */}
            <div className="border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                {showAdvanced ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                Advanced Filter, Orientation Conventions &amp; Alpha Options
              </button>

              {showAdvanced && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mt-4 pt-4 border-t border-slate-200">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      Resampling Filter
                    </label>
                    <select
                      aria-label="Resampling quality"
                      value={settings.quality}
                      onChange={(e) =>
                        onChangeSettings((prev) => ({
                          ...prev,
                          quality: e.target.value as ResamplingQuality,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                    >
                      <option value="bilinear">Bilinear (Fast Baseline)</option>
                      <option value="supersampled">Supersampled 4× (Ring-Free Export)</option>
                    </select>
                    <p className="text-[11px] text-slate-500 mt-1.5 flex items-start gap-1">
                      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                      Use Supersampled 4× for crisp stars and subtle night-sky gradients.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      Source &amp; Target Conventions
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Source cubemap convention"
                        value={settings.sourceConvention}
                        onChange={(e) =>
                          onChangeSettings((prev) => ({
                            ...prev,
                            sourceConvention: e.target.value as ConventionId,
                          }))
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                      >
                        <option value="roblox">In: Roblox</option>
                        <option value="opengl">In: OpenGL</option>
                        <option value="unity">In: Unity</option>
                      </select>
                      <select
                        aria-label="Target export convention"
                        value={settings.targetConvention}
                        onChange={(e) =>
                          onChangeSettings((prev) => ({
                            ...prev,
                            targetConvention: e.target.value as ConventionId,
                          }))
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                      >
                        <option value="roblox">Out: Roblox</option>
                        <option value="opengl">Out: OpenGL</option>
                        <option value="unity">Out: Unity</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      Alpha Channel Handling
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Alpha handling mode"
                        value={settings.alphaMode}
                        onChange={(e) =>
                          onChangeSettings((prev) => ({
                            ...prev,
                            alphaMode: e.target.value as AlphaMode,
                          }))
                        }
                        className="flex-1 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800"
                      >
                        <option value="flatten">Flatten to Background</option>
                        <option value="preserve">Preserve Alpha (RGBA)</option>
                      </select>
                      {settings.alphaMode === 'flatten' && (
                        <input
                          type="color"
                          aria-label="Background flatten color"
                          value={settings.flattenColor}
                          onChange={(e) =>
                            onChangeSettings((prev) => ({
                              ...prev,
                              flattenColor: e.target.value,
                            }))
                          }
                          className="w-9 h-9 rounded-lg bg-white border border-slate-200 cursor-pointer"
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* Progress Bar (shared cleanly) */}
        {isConverting && (
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-xs font-mono text-[#4F6EF7]">
              <span>{progressText ?? 'Projecting spherical environment...'}</span>
              <span className="tabular-nums">{Math.round(progressPct * 100)}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-[#4F6EF7] transition-transform duration-150 origin-left"
                style={{ transform: `scaleX(${Math.max(0.04, progressPct)})` }}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

