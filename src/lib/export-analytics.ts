import { trackEvent } from '@/components/analytics/PageViewTracker';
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
  trackEvent('export_start', { entry, format });
  let finished = false;
  return (outcome: 'success' | MediaExportErrorCode, details?: {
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
    if (outcome === 'success') {
      trackEvent('export_fractal', { ...details, entry, format });
    } else if (outcome === 'canceled') {
      trackEvent('export_cancel', { entry, format });
    } else {
      trackEvent('export_failed', { entry, format, error_code: outcome });
    }
  };
}
