import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_FRACTAL_DOCUMENT } from '@/engine/document';
import { useArtworkActions } from '@/hooks/useArtworkActions';
import { exportImageBlob, handoffMediaExportDownload, ImageRenderError } from '@/lib/media-export-image';
import { quickPngSettings } from '@/lib/media-export';

vi.mock('@/components/cloud/CloudSessionProvider', () => ({
  useCloudSession: () => ({ state: { status: 'disabled' } }),
}));
vi.mock('@/lib/media-export-image', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/media-export-image')>(),
  exportImageBlob: vi.fn(), handoffMediaExportDownload: vi.fn(),
}));

afterEach(() => { window.gtag = undefined; vi.resetAllMocks(); });

function setup() {
  const send = vi.fn();
  const onOutput = vi.fn();
  window.gtag = send;
  const canvas = document.createElement('canvas');
  const settings = quickPngSettings(canvas);
  if (!settings.ok) throw Error(settings.code);
  const hook = renderHook(() => useArtworkActions({
    onOutput,
    document: DEFAULT_FRACTAL_DOCUMENT, effectiveIterations: 333, getCanvas: () => canvas,
    loadDocument: vi.fn(), cloudDraft: { identity: null, saveDraft: vi.fn(), savePhase: 'idle' },
  }));
  const start = () => hook.result.current.exportImage(settings.value, 'quick_png');
  return { ...hook, start, onOutput, events: () => send.mock.calls.map(call => call[1]) };
}

it('ignores late delivery and keeps a newer task locked even when status clears', async () => {
  const { result, start, events, onOutput } = setup();
  const first = Promise.withResolvers<Blob>();
  const next = Promise.withResolvers<Blob>();
  vi.mocked(exportImageBlob).mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
  await act(async () => {
    const old = start();
    expect(await start()).toBe(false);
    result.current.cancelImage();
    const retry = start();
    first.resolve(new Blob());
    expect(await old).toBe(false);
    result.current.clearStatus();
    expect(await start()).toBe(false);
    next.resolve(new Blob());
    expect(await retry).toBe(true);
  });
  expect(vi.mocked(exportImageBlob).mock.calls[0][1].aborted).toBe(true);
  expect(vi.mocked(exportImageBlob).mock.calls[1][0].document.render.maxIterations).toBe(333);
  expect(handoffMediaExportDownload).toHaveBeenCalledOnce();
  expect(onOutput).toHaveBeenCalledOnce();
  expect(events()).toEqual(['export_start', 'export_cancel', 'export_start', 'export_fractal']);
});

it('drops a pending download on unmount', async () => {
  const { unmount, start, events } = setup();
  vi.mocked(exportImageBlob).mockResolvedValue(new Blob());
  await act(async () => {
    const pending = start();
    unmount();
    expect(await pending).toBe(false);
  });
  expect(handoffMediaExportDownload).not.toHaveBeenCalled();
  expect(events()).toEqual(['export_start', 'export_cancel']);
});

it('reports a bounded reason for lost PNG frames without delivering them', async () => {
  const { result, start, onOutput } = setup();
  vi.mocked(exportImageBlob).mockRejectedValueOnce(new ImageRenderError('context-lost'));
  await act(async () => { expect(await start()).toBe(false); });
  expect(result.current.status).toMatchObject({ phase: 'error', mediaError: 'render-failed' });
  expect(handoffMediaExportDownload).not.toHaveBeenCalled();
  expect(onOutput).not.toHaveBeenCalled();
  expect(window.gtag).toHaveBeenLastCalledWith('event', 'export_failed', expect.objectContaining({
    error_code: 'render-failed', status: 'context-lost', export_duration_ms: expect.any(Number),
  }));
});

it('allows a retry after renderer and download failures', async () => {
  const { start, events } = setup();
  vi.mocked(exportImageBlob).mockRejectedValueOnce('render-failed').mockResolvedValue(new Blob());
  vi.mocked(handoffMediaExportDownload).mockImplementationOnce(() => { throw 'download-failed'; });
  await act(async () => {
    expect(await start()).toBe(false);
    expect(await start()).toBe(false);
    expect(await start()).toBe(true);
  });
  expect(events()).toEqual(['export_start', 'export_failed', 'export_start', 'export_failed',
    'export_start', 'export_fractal']);
});
