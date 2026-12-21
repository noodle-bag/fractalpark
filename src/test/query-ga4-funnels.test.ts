import { afterEach, expect, it, vi } from 'vitest';
import { buildFunnels, queryFunnels } from '../../scripts/query-ga4-funnels';

const credentials = { propertyId: '123', accessToken: 'fixture' };
const range = { startDate: '2025-01-06', endDate: '2025-01-12' };
afterEach(() => { vi.unstubAllGlobals(); });

function mockProperty(fields: string[]) {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ timeZone: 'Asia/Shanghai' }))
    .mockResolvedValueOnce(Response.json({ dimensions: fields.map(apiName => ({ apiName })) }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('restricts all three closed funnels to external production traffic and the requested device', () => {
  const funnels = buildFunnels(range, 'external', 'mobile');
  for (const funnel of Object.values(funnels)) {
    expect(funnel.funnel.isOpenFunnel).toBe(false);
    expect(funnel.dimensionFilter.andGroup.expressions.map(item => item.filter?.fieldName).slice(0, 3))
      .toEqual(['hostName', 'customEvent:traffic_class', 'deviceCategory']);
    for (const step of funnel.funnel.steps.slice(1)) {
      expect(step).toMatchObject({ isDirectlyFollowedBy: false, withinDurationFromPriorStep: '1800s' });
    }
  }
  expect(funnels.quick_png.dimensionFilter.andGroup.expressions.at(-1)).toEqual({
    filter: { fieldName: 'customEvent:entry', stringFilter: { matchType: 'EXACT', value: 'quick_png' } },
  });
  expect(funnels.quick_png.funnel.steps.map(s => s.filterExpression.funnelEventFilter.eventName))
    .toEqual(['export_entry_view', 'export_start', 'export_fractal']);
  expect(JSON.stringify(funnels.remix.funnel.steps[0])).toContain('community_remix_started');
  expect(JSON.stringify(funnels.remix.funnel.steps[0])).toContain('start_remix');
});

it('never substitutes all traffic for external users', async () => {
  const fetch = mockProperty(['customUser:traffic_class']);
  const result = await queryFunnels(credentials, range, 'external');
  expect(result.creation).toEqual({ status: 'missing_dimensions', missing: ['traffic_class'] });
  expect(result.quick_png).toMatchObject({ missing: ['traffic_class', 'entry'] });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps missing entry, empty reports and a measured zero distinct', async () => {
  const fetch = mockProperty([])
    .mockResolvedValueOnce(Response.json({ funnelTable: {} }))
    .mockResolvedValueOnce(Response.json({ funnelTable: {
      metricHeaders: [{ name: 'activeUsers' }],
      rows: ['7', '0'].map((value, i) => ({
        dimensionValues: [{ value: 'step' + i }], metricValues: [{ value }],
      })),
    } }));
  const result = await queryFunnels(credentials, range, 'all');
  expect(result.creation).toEqual({ status: 'no_rows' });
  expect(result.remix).toMatchObject({ status: 'reported', completionRate: 0 });
  expect(result.quick_png).toMatchObject({ status: 'missing_dimensions', missing: ['entry'] });
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('rejects invalid periods before contacting GA4', async () => {
  const fetch = mockProperty([]);
  await expect(queryFunnels(credentials, { ...range, endDate: '2099-01-01' }, 'all')).rejects.toThrow(/completed/);
  await expect(queryFunnels(credentials, { ...range, endDate: '2025-01-01' }, 'all')).rejects.toThrow(/completed/);
  expect(fetch).not.toHaveBeenCalled();
});
