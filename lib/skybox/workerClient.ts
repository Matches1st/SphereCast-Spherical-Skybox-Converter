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
  RgbaImage,
  SeamReport,
  SphereModeSettings,
  SpherePatchBoundaryReport,
} from './types';
import type { WorkerRequest, WorkerResponse } from './skybox.worker';

export interface ConversionResult {
  master: RgbaImage;
  outputFaces: CubemapFaces;
  seamReport: SeamReport;
  patchBoundaryReport?: SpherePatchBoundaryReport;
}

export interface ProgressEvent {
  stage: 'master' | 'faces' | 'seams';
  progress: number;
}

export class SkyboxConversionRunner {
  private worker: Worker | null = null;
  private activeJobId = 0;

  private ensureWorker(): Worker | null {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return null;
    }
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./skybox.worker.ts', import.meta.url));
      } catch {
        this.worker = null;
      }
    }
    return this.worker;
  }

  public cancel(): void {
    this.activeJobId++;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  public dispose(): void {
    this.cancel();
  }

  public async runFromCubemap(
    sourceFaces: CubemapFaces,
    settings: ConversionSettings,
    onProgress?: (ev: ProgressEvent) => void
  ): Promise<ConversionResult> {
    const jobId = ++this.activeJobId;
    const worker = this.ensureWorker();

    if (!worker) {
      // Synchronous fallback (only if Web Worker is unavailable)
      return convertCubemapPipeline(sourceFaces, settings, {
        onStage: (stage, progress) => onProgress?.({ stage, progress }),
        shouldCancel: () => this.activeJobId !== jobId,
      });
    }

    return new Promise<ConversionResult>((resolve, reject) => {
      const handleMessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.jobId !== jobId) return;
        if (msg.type === 'progress') {
          onProgress?.({ stage: msg.stage, progress: msg.progress });
        } else if (msg.type === 'complete') {
          cleanup();
          resolve({
            master: msg.master,
            outputFaces: msg.outputFaces,
            seamReport: msg.seamReport,
          });
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      const handleError = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'Web Worker error'));
      };

      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      // Post structured clone (source buffers remain intact on main thread)
      const req: WorkerRequest = {
        type: 'convert_cubemap',
        jobId,
        sourceFaces,
        settings,
      };
      worker.postMessage(req);
    });
  }

  public async runFromEquirectangular(
    sourceMaster: RgbaImage,
    settings: ConversionSettings,
    onProgress?: (ev: ProgressEvent) => void
  ): Promise<ConversionResult> {
    const jobId = ++this.activeJobId;
    const worker = this.ensureWorker();

    if (!worker) {
      const master = conditionEquirectangularPoles(
        sourceMaster,
        settings.alphaMode,
        settings.flattenColor
      );
      const outputFaces = equirectangularToCubemap(master, settings.faceSize, {
        convention: settings.targetConvention,
        angularWarpK: settings.angularWarpK,
        quality: settings.quality,
        alphaMode: settings.alphaMode,
        flattenColor: settings.flattenColor,
        onProgress: (p) => onProgress?.({ stage: 'faces', progress: p }),
      });
      const seamReport = analyzeCubemapSeams(outputFaces, settings.targetConvention);
      return { master, outputFaces, seamReport };
    }

    return new Promise<ConversionResult>((resolve, reject) => {
      const handleMessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.jobId !== jobId) return;
        if (msg.type === 'progress') {
          onProgress?.({ stage: msg.stage, progress: msg.progress });
        } else if (msg.type === 'complete') {
          cleanup();
          resolve({
            master: msg.master,
            outputFaces: msg.outputFaces,
            seamReport: msg.seamReport,
          });
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      const handleError = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'Web Worker error'));
      };

      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const req: WorkerRequest = {
        type: 'convert_equirect',
        jobId,
        sourceMaster,
        settings,
      };
      worker.postMessage(req);
    });
  }

  public async runFromSphereMode(
    sourceFaces: CubemapFaces,
    settings: SphereModeSettings,
    onProgress?: (ev: ProgressEvent) => void
  ): Promise<ConversionResult> {
    const jobId = ++this.activeJobId;
    const worker = this.ensureWorker();

    if (!worker) {
      return convertSphereModePipeline(sourceFaces, settings, {
        onStage: (stage, progress) => onProgress?.({ stage, progress }),
        shouldCancel: () => this.activeJobId !== jobId,
      });
    }

    return new Promise<ConversionResult>((resolve, reject) => {
      const handleMessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.jobId !== jobId) return;
        if (msg.type === 'progress') {
          onProgress?.({ stage: msg.stage, progress: msg.progress });
        } else if (msg.type === 'complete') {
          cleanup();
          resolve({
            master: msg.master,
            outputFaces: msg.outputFaces,
            seamReport: msg.seamReport,
            patchBoundaryReport: msg.patchBoundaryReport,
          });
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      const handleError = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'Web Worker error'));
      };

      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const req: WorkerRequest = {
        type: 'convert_sphere',
        jobId,
        sourceFaces,
        settings,
      };
      worker.postMessage(req);
    });
  }
}
