import {
  analyzeCubemapSeams,
  conditionEquirectangularPoles,
  convertCubemapPipeline,
  equirectangularToCubemap,
} from './projection';
import { convertSphereModePipeline } from './sphereMode';
import {
  ConversionSettings,
  CubemapFaces,
  FACE_ORDER,
  RgbaImage,
  SphereModeSettings,
  SpherePatchBoundaryReport,
} from './types';

export interface WorkerRunCubemapRequest {
  type: 'convert_cubemap';
  jobId: number;
  sourceFaces: CubemapFaces;
  settings: ConversionSettings;
}

export interface WorkerRunEquirectRequest {
  type: 'convert_equirect';
  jobId: number;
  sourceMaster: RgbaImage;
  settings: ConversionSettings;
}

export interface WorkerRunSphereRequest {
  type: 'convert_sphere';
  jobId: number;
  sourceFaces: CubemapFaces;
  settings: SphereModeSettings;
}

export type WorkerRequest =
  | WorkerRunCubemapRequest
  | WorkerRunEquirectRequest
  | WorkerRunSphereRequest;

export type WorkerResponse =
  | { type: 'progress'; jobId: number; stage: 'master' | 'faces' | 'seams'; progress: number }
  | {
      type: 'complete';
      jobId: number;
      master: RgbaImage;
      outputFaces: CubemapFaces;
      seamReport: ReturnType<typeof analyzeCubemapSeams>;
      patchBoundaryReport?: SpherePatchBoundaryReport;
    }
  | { type: 'error'; jobId: number; error: string };

function collectTransferables(
  master: RgbaImage,
  outputFaces: CubemapFaces,
  seamReport: ReturnType<typeof analyzeCubemapSeams>
): ArrayBuffer[] {
  const transferables: ArrayBuffer[] = [master.data.buffer as ArrayBuffer];
  for (const f of FACE_ORDER) {
    transferables.push(outputFaces[f].data.buffer as ArrayBuffer);
  }
  for (const j of seamReport.joins) {
    transferables.push(j.stripA.buffer as ArrayBuffer);
    transferables.push(j.stripB.buffer as ArrayBuffer);
    transferables.push(j.diffStrip.buffer as ArrayBuffer);
  }
  return transferables;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'convert_cubemap') {
      const { sourceFaces, settings, jobId } = msg;
      const { master, outputFaces, seamReport } = convertCubemapPipeline(sourceFaces, settings, {
        onStage: (stage, progress) => {
          self.postMessage({ type: 'progress', jobId, stage, progress } satisfies WorkerResponse);
        },
      });

      const transferables = collectTransferables(master, outputFaces, seamReport);
      self.postMessage(
        { type: 'complete', jobId, master, outputFaces, seamReport } satisfies WorkerResponse,
        transferables as unknown as StructuredSerializeOptions
      );
    } else if (msg.type === 'convert_sphere') {
      const { sourceFaces, settings, jobId } = msg;
      const { master, outputFaces, seamReport, patchBoundaryReport } = convertSphereModePipeline(
        sourceFaces,
        settings,
        {
          onStage: (stage, progress) => {
            self.postMessage({ type: 'progress', jobId, stage, progress } satisfies WorkerResponse);
          },
        }
      );

      const transferables = collectTransferables(master, outputFaces, seamReport);
      self.postMessage(
        {
          type: 'complete',
          jobId,
          master,
          outputFaces,
          seamReport,
          patchBoundaryReport,
        } satisfies WorkerResponse,
        transferables as unknown as StructuredSerializeOptions
      );
    } else if (msg.type === 'convert_equirect') {
      const { sourceMaster, settings, jobId } = msg;
      self.postMessage({ type: 'progress', jobId, stage: 'master', progress: 0.2 } satisfies WorkerResponse);
      const master = conditionEquirectangularPoles(
        sourceMaster,
        settings.alphaMode,
        settings.flattenColor
      );
      self.postMessage({ type: 'progress', jobId, stage: 'master', progress: 1 } satisfies WorkerResponse);

      const outputFaces = equirectangularToCubemap(master, settings.faceSize, {
        convention: settings.targetConvention,
        angularWarpK: settings.angularWarpK,
        quality: settings.quality,
        alphaMode: settings.alphaMode,
        flattenColor: settings.flattenColor,
        onProgress: (p) => {
          self.postMessage({ type: 'progress', jobId, stage: 'faces', progress: p } satisfies WorkerResponse);
        },
      });

      self.postMessage({ type: 'progress', jobId, stage: 'seams', progress: 0 } satisfies WorkerResponse);
      const seamReport = analyzeCubemapSeams(outputFaces, settings.targetConvention);
      self.postMessage({ type: 'progress', jobId, stage: 'seams', progress: 1 } satisfies WorkerResponse);

      const transferables = collectTransferables(master, outputFaces, seamReport);
      self.postMessage(
        { type: 'complete', jobId, master, outputFaces, seamReport } satisfies WorkerResponse,
        transferables as unknown as StructuredSerializeOptions
      );
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      jobId: msg.jobId,
      error: err instanceof Error ? err.message : 'Conversion failed in worker.',
    } satisfies WorkerResponse);
  }
};

