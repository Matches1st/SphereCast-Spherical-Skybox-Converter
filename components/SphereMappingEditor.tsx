'use client';

import React, { useMemo, useState } from 'react';
import { Compass, Lock, RotateCcw } from 'lucide-react';
import {
  mappingRotationToQuaternion,
  rotateVectorByQuaternion,
} from '@/lib/skybox/sphereMode';
import { MappingRotation, createDefaultMappingRotation } from '@/lib/skybox/types';

interface SphereMappingEditorProps {
  rotation: MappingRotation;
  isStale: boolean;
  onChange: (next: MappingRotation) => void;
  onApply?: () => void;
}

type AxisKey = 'yawDeg' | 'pitchDeg' | 'rollDeg';

const AXIS_META: ReadonlyArray<{
  key: AxisKey;
  label: string;
  axisTag: string;
  color: string;
  min: number;
  max: number;
}> = [
  { key: 'yawDeg', label: 'Yaw', axisTag: 'Y-axis · Horizon Spin', color: '#4F6EF7', min: -180, max: 180 },
  { key: 'pitchDeg', label: 'Pitch', axisTag: 'X-axis · Tilt Up/Down', color: '#7C3AED', min: -90, max: 90 },
  { key: 'rollDeg', label: 'Roll', axisTag: 'Z-axis · Bank', color: '#E11D48', min: -180, max: 180 },
];

export default function SphereMappingEditor({
  rotation,
  isStale,
  onChange,
  onApply,
}: SphereMappingEditorProps) {
  const [snapDeg, setSnapDeg] = useState<0 | 15 | 45 | 90>(0);

  const quat = useMemo(() => mappingRotationToQuaternion(rotation), [rotation]);

  const gizmoProject = useMemo(() => {
    const projectAxis = (v: [number, number, number]) => {
      const r = rotateVectorByQuaternion(v, quat);
      // Isometric 2D projection from slightly elevated front-right vantage
      const px = 48 + r[0] * 26 - r[2] * 12;
      const py = 48 - r[1] * 26 + r[2] * 10;
      return { x: px, y: py, z: r[2] };
    };
    return {
      x: projectAxis([1, 0, 0]),
      y: projectAxis([0, 1, 0]),
      z: projectAxis([0, 0, 1]),
    };
  }, [quat]);

  const isIdentity =
    Math.abs(rotation.yawDeg) < 0.001 &&
    Math.abs(rotation.pitchDeg) < 0.001 &&
    Math.abs(rotation.rollDeg) < 0.001;

  const updateAxis = (key: AxisKey, rawVal: number, min: number, max: number) => {
    if (!Number.isFinite(rawVal)) return;
    let val = Math.max(min, Math.min(max, rawVal));
    if (snapDeg > 0) {
      val = Math.round(val / snapDeg) * snapDeg;
      val = Math.max(min, Math.min(max, val));
    }
    onChange({
      ...rotation,
      [key]: Number(val.toFixed(2)),
    });
  };

  const nudgeAxis = (key: AxisKey, delta: number, min: number, max: number) => {
    const next = Math.max(min, Math.min(max, Number((rotation[key] + delta).toFixed(2))));
    onChange({
      ...rotation,
      [key]: next,
    });
  };

  return (
    <div className="rounded-2xl border border-indigo-100 bg-[#F8FAFF] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-[#4F6EF7]" />
            <h3 className="text-xs font-semibold text-slate-900">
              Sphere Mapping Edit Mode (Rotate Texture Field on Sphere)
            </h3>
            {isStale && (
              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-medium">
                Preview live · Reproject to update exports
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Rotates the 6-patch sky shell around the fixed capture center before capturing the 90° Roblox faces. Colors remain locked.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-slate-200 text-[11px]">
            <span className="px-1.5 text-slate-500 font-medium">Snap</span>
            {([0, 15, 45, 90] as const).map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => setSnapDeg(step)}
                className={`px-2 py-0.5 rounded-lg font-mono transition-colors ${
                  snapDeg === step
                    ? 'bg-[#4F6EF7] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {step === 0 ? 'Free' : `${step}°`}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={isIdentity}
            onClick={() => onChange(createDefaultMappingRotation())}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:text-slate-900 hover:border-slate-300 disabled:opacity-45 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset (0,0,0)
          </button>

          {isStale && onApply && (
            <button
              type="button"
              onClick={onApply}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600 transition-colors shadow-2xs"
            >
              Apply &amp; Reproject
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        {/* 3-Axis Orientation Gizmo + Quaternion Readout */}
        <div className="lg:col-span-3 rounded-xl bg-white border border-slate-200 p-3 flex items-center gap-3">
          <svg
            viewBox="0 0 96 96"
            className="w-20 h-20 shrink-0"
            aria-label="Mapping rotation 3-axis gizmo"
          >
            <circle cx="48" cy="48" r="34" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
            <ellipse cx="48" cy="48" rx="34" ry="11" fill="none" stroke="#E2E8F0" strokeWidth="1" strokeDasharray="3 2" />
            <line x1="48" y1="48" x2={gizmoProject.x.x} y2={gizmoProject.x.y} stroke="#7C3AED" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx={gizmoProject.x.x} cy={gizmoProject.x.y} r="3.5" fill="#7C3AED" />
            <line x1="48" y1="48" x2={gizmoProject.y.x} y2={gizmoProject.y.y} stroke="#4F6EF7" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx={gizmoProject.y.x} cy={gizmoProject.y.y} r="3.5" fill="#4F6EF7" />
            <line x1="48" y1="48" x2={gizmoProject.z.x} y2={gizmoProject.z.y} stroke="#E11D48" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx={gizmoProject.z.x} cy={gizmoProject.z.y} r="3.5" fill="#E11D48" />
            <circle cx="48" cy="48" r="3" fill="#0F172A" />
          </svg>
          <div className="min-w-0 space-y-1 text-[11px]">
            <div className="font-semibold text-slate-800 flex items-center gap-1">
              <Lock className="w-3 h-3 text-emerald-600" />
              Rigid Field Quat
            </div>
            <div className="font-mono text-[10px] text-slate-500 break-all leading-snug">
              [{quat.map((v) => v.toFixed(3)).join(', ')}]
            </div>
            <div className="text-[10px] text-slate-400">Order: Y · X · Z</div>
          </div>
        </div>

        {/* Yaw, Pitch, Roll Controls */}
        <div className="lg:col-span-9 grid grid-cols-1 md:grid-cols-3 gap-3">
          {AXIS_META.map((axis) => {
            const val = rotation[axis.key];
            return (
              <div
                key={axis.key}
                className="rounded-xl bg-white border border-slate-200 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{axis.label}</div>
                    <div className="text-[10px] text-slate-500">{axis.axisTag}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      aria-label={`${axis.label} degrees`}
                      min={axis.min}
                      max={axis.max}
                      step={0.5}
                      value={val}
                      onChange={(e) => updateAxis(axis.key, Number(e.target.value), axis.min, axis.max)}
                      className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-right font-mono text-xs text-slate-900 focus:outline-none focus:border-[#4F6EF7]"
                    />
                    <span className="text-xs font-mono text-slate-500">°</span>
                  </div>
                </div>

                <input
                  type="range"
                  aria-label={`${axis.label} rotation slider`}
                  min={axis.min}
                  max={axis.max}
                  step={snapDeg > 0 ? snapDeg : 0.5}
                  value={val}
                  onChange={(e) => updateAxis(axis.key, Number(e.target.value), axis.min, axis.max)}
                  className="w-full accent-[#4F6EF7]"
                />

                <div className="grid grid-cols-4 gap-1">
                  {([-1, -0.1, 0.1, 1] as const).map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => nudgeAxis(axis.key, delta, axis.min, axis.max)}
                      className="py-1 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-mono text-slate-700 hover:bg-slate-100 hover:border-slate-300 transition-colors"
                    >
                      {delta > 0 ? `+${delta}°` : `${delta}°`}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
