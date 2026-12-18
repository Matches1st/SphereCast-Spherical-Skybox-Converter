'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Info, Play, RotateCcw, Sliders, X } from 'lucide-react';
import { assessOutputMemoryRisk } from '@/lib/skybox/io';
import { ANGULAR_WARP_MAX, ANGULAR_WARP_MIN } from '@/lib/skybox/projection';
import {
  AlphaMode,
  ConventionId,
  ConversionSettings,
  RECOMMENDED_SPHERICAL_WARP_K,
  ResamplingQuality,
  SEAM_BLEND_PRESET_VALUES,
  SeamBlendPreset,
} from '@/lib/skybox/types';

interface ConversionControlsProps {
  settings: ConversionSettings;
  isConverting: boolean;
  hasPendingChanges?: boolean;
  progressText: string | null;
  progressPct: number;
  onChangeSettings: (updater: (prev: ConversionSettings) => ConversionSettings) => void;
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

const DOME_CURVE_PRESETS: Array<{ label: string; k: number }> = [
  { label: 'Recommended', k: RECOMMENDED_SPHERICAL_WARP_K },
  { label: 'Neutral (V7)', k: 0 },
  { label: 'Round Sky', k: -0.45 },
  { label: 'Wide', k: 0.25 },
];

export default function ConversionControls({
  settings,
  isConverting,
  hasPendingChanges = false,
  progressText,
  progressPct,
  onChangeSettings,
  onRunConversion,
  onCancelConversion,
  onResetDefaults,
}: ConversionControlsProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmHighMem, setConfirmHighMem] = useState(false);

  const memoryRisk = useMemo(
    () => assessOutputMemoryRisk(settings.faceSize, settings.quality),
    [settings.faceSize, settings.quality]
  );

  const approxBlendDegrees = ((settings.seamBlendBand * 45) / 1).toFixed(1);

  const handleApplyClick = () => {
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
        <div className="flex flex-wrap items-center gap-2.5">
          <Sliders className="w-4 h-4 text-[#4F6EF7]" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            2. Shape &amp; Edge Blending
          </h2>
          {hasPendingChanges && !isConverting && (
            <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-md">
              Settings updated — click Apply &amp; Convert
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
              onClick={handleApplyClick}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                hasPendingChanges
                  ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-xs'
                  : 'bg-[#4F6EF7] text-white hover:bg-[#3F5DE6] shadow-xs'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              Apply &amp; Convert
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-5">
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

        {/* Primary Controls Grid */}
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

        {/* Progress Bar */}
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

        {/* Expandable Advanced Controls */}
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
      </div>
    </section>
  );
}
