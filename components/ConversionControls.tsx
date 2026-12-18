'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Info, Play, RotateCcw, Sliders, X } from 'lucide-react';
import { ANGULAR_WARP_MAX, ANGULAR_WARP_MIN } from '@/lib/skybox/projection';
import {
  AlphaMode,
  ConventionId,
  ConversionSettings,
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

  const approxBlendDegrees = ((settings.seamBlendBand * 45) / 1).toFixed(1);

  return (
    <section
      aria-label="Spherical Conversion Controls"
      className="rounded-xl border border-white/10 bg-[#121722] overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-2.5">
          <Sliders className="w-4 h-4 text-indigo-400" />
          <h2 className="text-base font-semibold text-white">2. Conversion Controls</h2>
          {hasPendingChanges && !isConverting && (
            <span className="text-xs font-medium text-amber-300">
              Settings changed — apply to re-render
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 bg-[#0B0E14] border border-white/10 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Settings
          </button>
          {isConverting ? (
            <button
              type="button"
              onClick={onCancelConversion}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-400/40 hover:bg-rose-500/30 transition-colors whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunConversion}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                hasPendingChanges
                  ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                  : 'bg-indigo-500 text-white hover:bg-indigo-400'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              Apply & Convert
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-4">
        {/* Primary Controls Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Seam Blending */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Seam Blending Band</span>
              <span className="font-mono tabular-nums text-slate-400">
                {(settings.seamBlendBand * 100).toFixed(1)}% (~{approxBlendDegrees}°)
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10">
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
                          ? prev.seamBlendBand || 0.04
                          : SEAM_BLEND_PRESET_VALUES[preset],
                    }))
                  }
                  className={`py-1 rounded text-xs font-medium capitalize transition-colors ${
                    settings.seamBlendPreset === preset
                      ? 'bg-indigo-500 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            {settings.seamBlendPreset === 'custom' && (
              <input
                type="range"
                aria-label="Custom seam blend band width"
                min={0}
                max={0.15}
                step={0.005}
                value={settings.seamBlendBand}
                onChange={(e) =>
                  onChangeSettings((prev) => ({
                    ...prev,
                    seamBlendBand: Number(e.target.value),
                  }))
                }
                className="w-full accent-indigo-500"
              />
            )}
          </div>

          {/* Output Face Size */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Output Face Resolution</span>
              <span className="font-mono tabular-nums text-slate-400">
                {settings.faceSize} × {settings.faceSize} px
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10">
              {([512, 1024, 2048, 4096] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() =>
                    onChangeSettings((prev) => ({ ...prev, faceSize: sz }))
                  }
                  className={`py-1 rounded text-xs font-mono transition-colors ${
                    settings.faceSize === sz
                      ? 'bg-indigo-500 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-400">
              1024px matches Roblox standard; 4096px uses more browser memory.
            </p>
          </div>

          {/* Filename Prefix */}
          <div className="space-y-2">
            <label
              htmlFor="filename-prefix-input"
              className="block text-xs font-medium text-slate-200"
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
              className="w-full px-3 py-1.5 rounded-lg bg-[#0B0E14] border border-white/15 text-sm text-white font-mono focus:outline-none focus:border-indigo-400"
            />
            <p className="text-[11px] text-slate-400 font-mono truncate">
              e.g. {(settings.filenamePrefix.trim() || 'Skybox')}_FRONT.png
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        {isConverting && (
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-xs font-mono text-indigo-300">
              <span>{progressText ?? 'Projecting spherical environment...'}</span>
              <span className="tabular-nums">{Math.round(progressPct * 100)}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#0B0E14] overflow-hidden">
              <div
                className="h-full bg-indigo-500 transition-transform duration-150 origin-left"
                style={{ transform: `scaleX(${Math.max(0.04, progressPct)})` }}
              />
            </div>
          </div>
        )}

        {/* Expandable Advanced Controls */}
        <div className="border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors"
          >
            {showAdvanced ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            Advanced Projection, Angular Warp & Conventions
          </button>

          {showAdvanced && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 mt-4 pt-4 border-t border-white/10">
              {/* Angular Warp */}
              <div className="space-y-2 md:col-span-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    Spherical Feel / Latitude Warp (k)
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-indigo-300">
                      {settings.angularWarpK >= 0 ? '+' : ''}
                      {settings.angularWarpK.toFixed(2)}
                    </span>
                    {settings.angularWarpK !== 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings((prev) => ({ ...prev, angularWarpK: 0 }))
                        }
                        className="text-[11px] text-slate-300 underline hover:text-white"
                      >
                        Reset Neutral
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Angular latitude warp k"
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
                  className="w-full accent-indigo-500"
                />
                <p className="text-[11px] text-slate-400 flex items-start gap-1.5 leading-relaxed">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                  Monotonic latitude remap g(φ; k) = φ + (k/2)sin(2φ). Horizon (0°) and poles (±90°) remain anchored. This is an intentional artistic remap, not recovered physical geometry.
                </p>
              </div>

              {/* Quality & Conventions */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-200 mb-1">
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
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E14] border border-white/15 text-xs text-white"
                  >
                    <option value="bilinear">Bilinear (Fast Baseline)</option>
                    <option value="supersampled">Supersampled 4× (Ring-Free Export)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-200 mb-1">
                    Source Face Convention
                  </label>
                  <select
                    aria-label="Source cubemap convention"
                    value={settings.sourceConvention}
                    onChange={(e) =>
                      onChangeSettings((prev) => ({
                        ...prev,
                        sourceConvention: e.target.value as ConventionId,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E14] border border-white/15 text-xs text-white"
                  >
                    <option value="roblox">Roblox Standard (Default)</option>
                    <option value="opengl">OpenGL / Three.js</option>
                    <option value="unity">Unity / DirectX</option>
                  </select>
                </div>
              </div>

              {/* Target Convention & Alpha */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-200 mb-1">
                    Target Export Convention
                  </label>
                  <select
                    aria-label="Target export convention"
                    value={settings.targetConvention}
                    onChange={(e) =>
                      onChangeSettings((prev) => ({
                        ...prev,
                        targetConvention: e.target.value as ConventionId,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0E14] border border-white/15 text-xs text-white"
                  >
                    <option value="roblox">Roblox Sky (Default)</option>
                    <option value="opengl">OpenGL / Three.js</option>
                    <option value="unity">Unity / DirectX</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-200 mb-1">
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
                      className="flex-1 px-2.5 py-1.5 rounded bg-[#0B0E14] border border-white/15 text-xs text-white"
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
                        className="w-8 h-8 rounded bg-transparent border border-white/15 cursor-pointer"
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
