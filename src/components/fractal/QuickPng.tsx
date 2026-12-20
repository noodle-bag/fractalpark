'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { onAnalyticsReady } from '@/components/analytics/PageViewTracker';
import { trackExportEntry } from '@/lib/export-analytics';
import { canvasViewport, quickPngDimensions, quickPngSettings } from '@/lib/media-export';
import type { ArtworkActionStatus } from '@/hooks/useArtworkActions';
import type { ImageExportWorkspaceSubmission } from './MediaExportWorkspace';

export function observeExportEntry(button: HTMLElement, entry: 'workspace' | 'quick_png') {
  if (typeof IntersectionObserver === 'undefined') return;
  let unsubscribe: (() => void) | undefined;
  const observer = new IntersectionObserver(([item]) => {
    unsubscribe?.();
    if (!item.isIntersecting || item.intersectionRatio === 0) return;
    unsubscribe = onAnalyticsReady(() => {
      if (!button.isConnected || !button.getClientRects().length) return;
      observer.disconnect();
      trackExportEntry(entry);
    });
  }, { threshold: [0, 0.01] });
  observer.observe(button);
  return () => { observer.disconnect(); unsubscribe?.(); };
}

type Viewport = { width: number; height: number };

export function QuickPng({ getCanvas, ready, status, onExport, onCancel }: {
  getCanvas: () => HTMLCanvasElement | null;
  ready: boolean;
  status: ArtworkActionStatus;
  onExport: (submission: ImageExportWorkspaceSubmission, entry: 'quick_png') => Promise<boolean>;
  onCancel: () => void;
}) {
  const t = useTranslations('explore.artworkActions');
  const button = useRef<HTMLButtonElement>(null);
  const [viewport, setViewport] = useState<Viewport>();
  useEffect(() => {
    if (button.current) return observeExportEntry(button.current, 'quick_png');
  }, []);
  useEffect(() => {
    const canvas = ready && getCanvas();
    if (!canvas) return;
    const measure = () => {
      const next = canvasViewport(canvas);
      setViewport(old => old?.width === next.width && old.height === next.height ? old : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(canvas);
    return () => observer?.disconnect();
  }, [getCanvas, ready]);

  const settings = ready && viewport ? quickPngSettings(viewport) : undefined;
  const limited = settings && !settings.ok && settings.code === 'resource-limit';
  const working = status.quick && status.phase === 'pending';
  const size = working ? status.quick : settings?.ok ? settings.value
    : limited && viewport ? quickPngDimensions(viewport) : undefined;
  const submit = () => {
    const canvas = ready && getCanvas();
    if (!canvas || !settings?.ok || status.phase === 'pending') return;
    const current = canvasViewport(canvas);
    if (current.width !== viewport?.width || current.height !== viewport.height) {
      setViewport(current);
      return;
    }
    void onExport(settings.value, 'quick_png');
  };

  const result = () => {
    if (status.phase === 'canceled') return t('quick.canceled');
    if (working) return t('quick.pending');
    if (status.quick && status.phase === 'success') return t('quick.sent');
    if (status.quick && status.phase === 'error') {
      if (status.mediaError === 'download-failed') return t('quick.downloadError');
      if (status.mediaError === 'render-failed') return t('quick.renderError');
      return t('quick.encodeError');
    }
    if (limited) return t('quick.limit');
    return settings?.ok ? null : t('quick.wait');
  };

  return (
    <div className="mt-1 border-t pt-2 text-xs" data-testid="quick-png">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" ref={button} className="min-h-11" onClick={submit}
          disabled={!settings?.ok || status.phase === 'pending'}>
          <Download aria-hidden />{t('quick.action')}
        </Button>
        {working && (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => {
            onCancel();
            requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
          }}>{t('common.cancel')}</Button>
        )}
        {size && <span className="min-w-28 flex-1 tabular-nums">
          {size.width} × {size.height}
          {!working && !limited && <span className="block text-muted-foreground">{t('quick.hint')}</span>}
        </span>}
      </div>
      <div role="status" aria-live="polite" className="mt-1 empty:hidden">{result()}</div>
    </div>
  );
}
