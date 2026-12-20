import { describe, expect, it } from 'vitest';

import { DEFAULT_FRACTAL_DOCUMENT } from '@/engine/document';
import {
  quickPngSettings,
  MediaExportJobController,
  createMediaExportRequest,
  getMediaExportPreviewDimensions,
  preflightMediaExportRequest,
  resolveMediaExportVideoBitrate,
  sanitizeMediaExportBasename,
} from '@/lib/media-export';

const base = {
  document: DEFAULT_FRACTAL_DOCUMENT,
  formulaAssets: [],
  width: 1920,
  height: 1080,
  sourceViewport: { width: 1200, height: 800 },
  renderQuality: 'high' as const,
  background: '#000000',
  composition: { mode: 'fit' as const, baseline: 'fit' as const, panX: 0, panY: 0, scale: 1, rotation: 0 },
  createdAt: Date.UTC(2026, 8, 25, 8, 0, 0),
};

describe('quick PNG', () => {
  it.each([[1600, 900, 1920, 1080], [390, 520, 1080, 1440], [1, 1, 1080, 1080],
    [1081, 1080, 1082, 1080], [1080, 8192, 1080, 8192]])(
    'fits %i × %i without changing the scene rotation', (width, height, w, h) => {
      const sourceViewport = { width, height };
      const quick = quickPngSettings(sourceViewport);
      expect(quick).toMatchObject({ ok: true, value: {
        width: w, height: h, format: 'png', renderQuality: 'high', composition: base.composition,
      } });
      if (!quick.ok) return;
      const document = structuredClone(base.document);
      document.scene.bounds.rotation = 0.7;
      const request = createMediaExportRequest({
        ...base, document, sourceViewport, kind: 'image', ...quick.value,
      });
      if (!request.ok) throw Error(request.code);
      expect(request.value.document.scene.bounds.rotation).toBe(0.7);
      expect(preflightMediaExportRequest(request.value, { qualified: true }))
        .toMatchObject({ ok: true, value: { renderSamples: 9, outputPixels: w * h } });
    },
  );

  it.each([0, -1, Infinity, NaN])('rejects invalid dimensions (%i)', width => {
    expect(quickPngSettings({ width, height: 1 })).toEqual({ ok: false, code: 'invalid-request' });
  });

  it('rejects extreme aspects without reducing quality', () => {
    expect(quickPngSettings({ width: 10, height: 1 })).toEqual({ ok: false, code: 'resource-limit' });
  });
});

describe('media export request and job core', () => {
  it('caps previews at a 720px long edge without upscaling', () => {
    expect(getMediaExportPreviewDimensions(1920, 1080)).toEqual({ width: 720, height: 405 });
    expect(getMediaExportPreviewDimensions(2000, 3000)).toEqual({ width: 480, height: 720 });
    expect(getMediaExportPreviewDimensions(1200, 628)).toEqual({ width: 600, height: 314 });
    expect(getMediaExportPreviewDimensions(320, 180)).toEqual({ width: 320, height: 180 });
    expect(() => getMediaExportPreviewDimensions(0, 180)).toThrow(TypeError);
  });

  it('freezes an immutable image snapshot and resolves a safe filename', () => {
    const document = structuredClone(DEFAULT_FRACTAL_DOCUMENT);
    document.metadata = { name: 'Sea / Stars.' };
    const result = createMediaExportRequest({
      ...base,
      document,
      kind: 'image',
      format: 'jpeg',
      jpegQuality: 'high',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    document.scene.bounds.zoom = 99;
    expect(result.value.document.scene.bounds.zoom).toBe(DEFAULT_FRACTAL_DOCUMENT.scene.bounds.zoom);
    expect(result.value.filename).toBe('Sea - Stars-1920x1080-2026-09-25T08-00-00.jpg');
    expect(Object.isFrozen(result.value.document.scene.bounds)).toBe(true);
  });

  it('uses the product fallback for an unusable filename', () => {
    expect(sanitizeMediaExportBasename('  ...  ')).toBe('fractalpark');
  });

  it('keeps generated filenames within the cross-platform total length limit', () => {
    const result = createMediaExportRequest({
      ...base,
      kind: 'animation',
      format: 'webm',
      fps: 60,
      speed: 1,
      range: { start: 0, end: 1 },
      bitrate: 12_000_000,
      filename: '星'.repeat(200),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.filename.length).toBeLessThanOrEqual(140);
    expect(result.value.filename).toMatch(/-1920x1080-60fps-2026-09-25T08-00-00\.webm$/);
  });

  it('reports image work and rejects hard dimension limits', () => {
    const valid = createMediaExportRequest({ ...base, kind: 'image', format: 'png' });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(preflightMediaExportRequest(valid.value, { qualified: true })).toEqual({
      ok: true,
      value: {
        outputPixels: 2_073_600,
        renderSamples: 9,
        renderSampleWork: 18_662_400,
        capabilityQualified: true,
      },
    });
    const oversized = createMediaExportRequest({ ...base, kind: 'image', format: 'png', width: 8192, height: 8192 });
    expect(oversized.ok && preflightMediaExportRequest(oversized.value, { qualified: true })).toEqual({ ok: false, code: 'resource-limit' });

    const exactSampleBudget = createMediaExportRequest({
      ...base,
      kind: 'image',
      format: 'png',
      width: 4096,
      height: 4096,
      renderQuality: 'high',
    });
    expect(exactSampleBudget.ok && preflightMediaExportRequest(exactSampleBudget.value, { qualified: true })).toMatchObject({ ok: true });
    const overSampleBudget = createMediaExportRequest({
      ...base,
      kind: 'image',
      format: 'png',
      width: 4096,
      height: 4096,
      renderQuality: 'ultra',
    });
    expect(overSampleBudget.ok && preflightMediaExportRequest(overSampleBudget.value, { qualified: true }))
      .toEqual({ ok: false, code: 'resource-limit' });
  });

  it('allows up to sixty seconds without an independent frame cap while retaining byte budgets', () => {
    const request = createMediaExportRequest({
      ...base,
      kind: 'animation',
      format: 'mp4',
      fps: 60,
      speed: 1,
      range: { start: 0, end: 60 },
      bitrate: 12_000_000,
    });
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    const result = preflightMediaExportRequest(request.value, { qualified: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.frameCount).toBe(3_600);
    expect(result.value.rawQueueBytes).toBe(1920 * 1080 * 4 * 3);
    const tooLong = createMediaExportRequest({
      ...base,
      kind: 'animation',
      format: 'mp4',
      fps: 60,
      speed: 1,
      range: { start: 0, end: 60.01 },
      bitrate: 12_000_000,
    });
    expect(tooLong.ok && preflightMediaExportRequest(tooLong.value, { qualified: true })).toEqual({ ok: false, code: 'resource-limit' });
  });

  it('maps all three video quality tiers to frozen HD/UHD targets and scales lower frame rates', () => {
    expect(resolveMediaExportVideoBitrate(1920, 1080, 60, 'balanced')).toBe(8_000_000);
    expect(resolveMediaExportVideoBitrate(1920, 1080, 60, 'high')).toBe(12_000_000);
    expect(resolveMediaExportVideoBitrate(1920, 1080, 60, 'maximum')).toBe(20_000_000);
    expect(resolveMediaExportVideoBitrate(3840, 2160, 60, 'balanced')).toBe(28_000_000);
    expect(resolveMediaExportVideoBitrate(3840, 2160, 60, 'high')).toBe(40_000_000);
    expect(resolveMediaExportVideoBitrate(3840, 2160, 60, 'maximum')).toBe(60_000_000);
    expect(resolveMediaExportVideoBitrate(1920, 1080, 30, 'high')).toBe(6_000_000);
  });

  it('fails closed for an unqualified exact capability tuple', () => {
    const request = createMediaExportRequest({ ...base, kind: 'image', format: 'png' });
    expect(request.ok && preflightMediaExportRequest(request.value, { qualified: false, reason: 'format-unavailable' }))
      .toEqual({ ok: false, code: 'format-unavailable' });
  });

  it('cancels replacement work and ignores its late result', async () => {
    const request = createMediaExportRequest({ ...base, kind: 'image', format: 'png' });
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    const states: string[] = [];
    const controller = new MediaExportJobController(state => states.push(state.phase));
    let finishFirst!: (blob: Blob) => void;
    const first = controller.start(request.value, ({ transition }) => {
      transition('rendering', { completed: 0, total: 1 });
      return new Promise(resolve => { finishFirst = resolve; });
    });
    const second = controller.start(request.value, async ({ transition }) => {
      transition('ready');
      transition('rendering', { completed: 1, total: 1 });
      transition('finalizing');
      return new Blob(['new'], { type: 'image/png' });
    });
    finishFirst(new Blob(['old'], { type: 'image/png' }));
    expect(await first).toEqual({ phase: 'canceled', error: 'canceled' });
    expect((await second).phase).toBe('succeeded');
    expect(controller.state.phase).toBe('succeeded');
    expect(states).toContain('canceled');
  });

  it('treats explicit cancellation as a terminal non-success state', async () => {
    const request = createMediaExportRequest({ ...base, kind: 'image', format: 'png' });
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    const controller = new MediaExportJobController();
    const running = controller.start(request.value, ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    controller.cancel();
    expect(await running).toEqual({ phase: 'canceled', error: 'canceled' });
    expect(controller.state).toEqual({ phase: 'canceled', error: 'canceled' });
  });
});
