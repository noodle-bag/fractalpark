import { trackEvent } from '@/components/analytics/PageViewTracker';
import type { ImageRenderError } from '@/lib/media-export-image';
import type {
  MediaExportAnimationFormat, MediaExportErrorCode, MediaExportImageFormat,
} from '@/lib/media-export';

type Entry = 'workspace' | 'quick_png';
type Format = MediaExportImageFormat | MediaExportAnimationFormat;

export function trackExportEntry(entry: Entry) {
  trackEvent('export_entry_view', { entry });
}

export function trackWorkspaceOpen() {
  trackEvent('export_workspace_open', { entry: 'workspace' });
}

/** Only accepted jobs start a funnel. A late result cannot change the outcome. */
export function startExportAttempt(entry: Entry, format: Format) {
  const started = performance.now();
  trackEvent('export_start', { entry, format });
  let finished = false;
  return (outcome: 'success' | MediaExportErrorCode | ImageRenderError, details?: {
    width: number;
    height: number;
    render_quality: string;
    fps?: number;
    document_version: number;
    formula_kind: 'builtin' | 'custom';
    formula?: string;
  }) => {
    if (finished) return;
    finished = true;
    const timing: Record<string, number> = format === 'png'
      ? { export_duration_ms: Math.round(performance.now() - started) } : {};
    if (outcome === 'success') {
      trackEvent('export_fractal', { ...details, entry, format, ...timing });
    } else if (outcome === 'canceled') {
      trackEvent('export_cancel', { entry, format });
    } else {
      const failure: Record<string, string> = typeof outcome === 'string'
        ? { error_code: outcome }
        : { error_code: 'render-failed', status: outcome.reason };
      trackEvent('export_failed', { entry, format, ...failure, ...timing });
    }
  };
}
