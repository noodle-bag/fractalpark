import { FractalRenderer } from '@/engine/fractals/renderer';
import { createRenderSnapshot, type RenderSnapshot } from '@/engine/render-snapshot';
import type { ViewBounds } from '@/engine/types';
import {
  MEDIA_EXPORT_JPEG_QUALITY,
  type AnimationExportRequest,
  type ImageExportRequest,
  type MediaExportErrorCode,
} from '@/lib/media-export';

interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d', options?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D | null;
  getContext(contextId: 'webgl', options?: WebGLContextAttributes): WebGLRenderingContext | null;
  toBlob(callback: BlobCallback, type?: string, quality?: number): void;
}

export interface ImageExportDependencies {
  createCanvas: () => CanvasLike;
  render?: (canvas: CanvasLike, snapshot: RenderSnapshot, signal: AbortSignal) => Promise<void>;
  decode: (blob: Blob) => Promise<{ width: number; height: number; close: () => void }>;
}

function positiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function resolveMediaExportBounds(
  request: ImageExportRequest | AnimationExportRequest,
  current: ViewBounds = request.document.scene.bounds,
): ViewBounds {
  const source = request.sourceViewport;
  const target = { width: request.width, height: request.height };
  if (![source.width, source.height, target.width, target.height, current.zoom].every(positiveFinite)) {
    throw 'invalid-request' satisfies MediaExportErrorCode;
  }
  const sourceMin = Math.min(source.width, source.height);
  const sourceWorldWidth = source.width / sourceMin / current.zoom;
  const sourceWorldHeight = source.height / sourceMin / current.zoom;
  const targetMin = Math.min(target.width, target.height);
  const targetWidthUnits = target.width / targetMin;
  const targetHeightUnits = target.height / targetMin;
  const widthZoom = targetWidthUnits / sourceWorldWidth;
  const heightZoom = targetHeightUnits / sourceWorldHeight;
  const baseline = request.composition.mode === 'custom'
    ? request.composition.baseline
    : request.composition.mode;
  const baseZoom = baseline === 'fit'
    ? Math.min(widthZoom, heightZoom)
    : Math.max(widthZoom, heightZoom);
  const zoom = baseZoom * request.composition.scale;
  const worldWidth = targetWidthUnits / zoom;
  const worldHeight = targetHeightUnits / zoom;
  const rotation = (current.rotation ?? 0) + request.composition.rotation;
  const panX = request.composition.panX * worldWidth;
  const panY = request.composition.panY * worldHeight;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  return {
    centerX: current.centerX + panX * cosine - panY * sine,
    centerY: current.centerY + panX * sine + panY * cosine,
    zoom,
    rotation,
  };
}

export function resolveImageExportBounds(request: ImageExportRequest): ViewBounds {
  return resolveMediaExportBounds(request);
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
}

export class ImageRenderError extends Error {
  constructor(readonly reason: 'context-unavailable' | 'context-lost' | 'buffer-size' |
    'compile-timeout' | 'shader-link' | 'draw-failed') {
    super('render-failed');
  }
}

function checkFrame(gl: WebGLRenderingContext, canvas: CanvasLike) {
  if (gl.isContextLost()) throw new ImageRenderError('context-lost');
  if (gl.drawingBufferWidth !== canvas.width || gl.drawingBufferHeight !== canvas.height) {
    throw new ImageRenderError('buffer-size');
  }
  if (gl.getError() !== gl.NO_ERROR) throw new ImageRenderError('draw-failed');
}

const DEFAULT_DEPENDENCIES: ImageExportDependencies = {
  createCanvas: () => document.createElement('canvas'),
  decode: async blob => createImageBitmap(blob),
};

function encodeCanvasBlob(canvas: CanvasLike, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject('encode-failed'), mime, quality);
  });
}

export async function exportImageBlob(
  request: ImageExportRequest,
  signal: AbortSignal,
  dependencies: ImageExportDependencies = DEFAULT_DEPENDENCIES,
): Promise<Blob> {
  abortIfNeeded(signal);
  const renderCanvas = dependencies.createCanvas();
  renderCanvas.width = request.width;
  renderCanvas.height = request.height;
  const snapshot = createRenderSnapshot(request.document, {
    bounds: resolveImageExportBounds(request),
    useSSAA: request.renderQuality !== 'off',
    ssaaLevel: { off: 0, standard: 4, high: 9, ultra: 16 }[request.renderQuality],
  });
  const mime = request.format === 'png' ? 'image/png' : 'image/jpeg';
  let gl: WebGLRenderingContext | null = null;
  let blob: Blob;
  try {
    if (dependencies.render) {
      await dependencies.render(renderCanvas, snapshot, signal);
    } else {
      // The shader already supersamples this fullscreen quad.
      gl = renderCanvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false, depth: false });
      if (!gl) throw new ImageRenderError('context-unavailable');
      const renderer = new FractalRenderer(gl);
      try {
        if (!await renderer.render(snapshot)) throw new ImageRenderError('draw-failed');
      } finally {
        renderer.dispose();
      }
    }
    abortIfNeeded(signal);
    if (gl) checkFrame(gl, renderCanvas);
    blob = await encodeImage(renderCanvas, request, mime, dependencies);
    abortIfNeeded(signal);
    // Context loss during readback can produce a correctly sized transparent PNG.
    if (gl) checkFrame(gl, renderCanvas);
  } catch (error) {
    abortIfNeeded(signal);
    if (gl?.isContextLost()) throw new ImageRenderError('context-lost');
    if (error instanceof Error && error.message === 'Shader compile timeout') {
      throw new ImageRenderError('compile-timeout');
    }
    if (error instanceof Error && error.message.startsWith('Program linking failed:')) {
      throw new ImageRenderError('shader-link');
    }
    throw error;
  } finally {
    if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  if (blob.type !== mime) throw 'mime-mismatch' satisfies MediaExportErrorCode;
  const decoded = await dependencies.decode(blob).catch(() => {
    throw 'encode-failed' satisfies MediaExportErrorCode;
  });
  try {
    abortIfNeeded(signal);
    if (decoded.width !== request.width || decoded.height !== request.height) {
      throw 'profile-unavailable' satisfies MediaExportErrorCode;
    }
  } finally {
    decoded.close();
  }
  return blob;
}

async function encodeImage(
  renderCanvas: CanvasLike, request: ImageExportRequest, mime: string, dependencies: ImageExportDependencies,
): Promise<Blob> {
  let outputCanvas = renderCanvas;
  if (request.format === 'jpeg') {
    outputCanvas = dependencies.createCanvas();
    outputCanvas.width = request.width;
    outputCanvas.height = request.height;
    const context = outputCanvas.getContext('2d', { alpha: false });
    if (!context) throw 'encode-failed' satisfies MediaExportErrorCode;
    context.fillStyle = request.background;
    context.fillRect(0, 0, request.width, request.height);
    context.drawImage(renderCanvas as unknown as CanvasImageSource, 0, 0);
  }

  const quality = request.format === 'jpeg' && request.jpegQuality
    ? MEDIA_EXPORT_JPEG_QUALITY[request.jpegQuality]
    : undefined;
  try {
    return await encodeCanvasBlob(outputCanvas, mime, quality);
  } catch {
    throw 'encode-failed' satisfies MediaExportErrorCode;
  }
}

export function handoffMediaExportDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  } catch {
    throw 'download-failed' satisfies MediaExportErrorCode;
  } finally {
    URL.revokeObjectURL(url);
  }
}
