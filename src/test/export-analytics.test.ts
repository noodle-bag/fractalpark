import { afterEach, expect, it, vi } from 'vitest';
import { buildCreatorOutputFunnel } from '../../scripts/creator-output-funnel';
import { startExportAttempt, trackExportEntry, trackWorkspaceOpen } from '@/lib/export-analytics';

afterEach(() => { window.gtag = undefined; });

it('records only one outcome for each accepted export and only handoffs count', () => {
  const send = vi.fn();
  window.gtag = send;
  trackExportEntry('quick_png');
  const canceled = startExportAttempt('quick_png', 'png');
  canceled('canceled');
  canceled('success');
  trackWorkspaceOpen();
  const failed = startExportAttempt('workspace', 'webm');
  failed('encode-failed');
  failed('success');
  const completed = startExportAttempt('workspace', 'jpeg');
  completed('success');
  completed('canceled');
  expect(send.mock.calls.map(call => call[1])).toEqual([
    'export_entry_view', 'export_start', 'export_cancel', 'export_workspace_open',
    'export_start', 'export_failed', 'export_start', 'export_fractal',
  ]);
  expect(send.mock.calls[5][2]).toMatchObject({ error_code: 'encode-failed', format: 'webm' });
});

it('uses a closed, indirect 30-minute funnel with a single union step', () => {
  const range = { startDate: '2025-01-06', endDate: '2025-01-12' };
  const all = buildCreatorOutputFunnel(range, 'any', 'all');
  expect(all.funnel).toEqual({
    isOpenFunnel: false,
    steps: [
      { name: 'Created', filterExpression: { funnelEventFilter: { eventName: 'creator_loop_complete' } } },
      {
        name: 'Output', withinDurationFromPriorStep: '1800s', isDirectlyFollowedBy: false,
        filterExpression: { orGroup: { expressions: [
          'project_download', 'export_fractal', 'cloud_draft_saved', 'save_fractal', 'artwork_published',
        ].map(eventName => ({ funnelEventFilter: { eventName } })) } },
      },
    ],
  });
  const media = buildCreatorOutputFunnel(range, 'media', 'external');
  expect(media.funnel.steps[1].filterExpression).toEqual({ funnelEventFilter: { eventName: 'export_fractal' } });
  expect(JSON.stringify(media.dimensionFilter)).toContain('customEvent:traffic_class');
  expect(JSON.stringify(all.dimensionFilter)).not.toContain('traffic_class');
});
