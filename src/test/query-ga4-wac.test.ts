import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertCompleteIsoWeek,
  buildRunReportRequest,
  previousCompleteWeek,
  queryWac,
} from '../../scripts/query-ga4-wac';

describe('GA4 WAC report query', () => {
  const options = {
    propertyId: '123', accessToken: 'fixture',
    dateRange: { startDate: '2025-01-06', endDate: '2025-01-12' },
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('does not report a zero or run a report without the event dimension', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ timeZone: 'Asia/Shanghai' }))
      .mockResolvedValueOnce(Response.json({ dimensions: [{ apiName: 'customUser:traffic_class' }] }));
    vi.stubGlobal('fetch', fetch);
    await expect(queryWac(options)).rejects.toThrow(/WAC unavailable.*traffic_class/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('distinguishes unavailable rows from a reported zero', async () => {
    for (const rows of [[], [{ metricValues: [{ value: '0' }] }]]) {
      vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(Response.json({ timeZone: 'Asia/Shanghai' }))
        .mockResolvedValueOnce(Response.json({ dimensions: [{ apiName: 'customEvent:traffic_class' }] }))
        .mockResolvedValueOnce(Response.json({ rows: [
          { dimensionValues: [{ value: 'external' }], metricValues: [{ value: '2' }] },
        ] }))
        .mockResolvedValueOnce(Response.json({ rows })));
      expect(await queryWac(options)).toMatchObject({ status: rows.length ? 'reported' : 'no_rows', rows });
    }
  });

  it('flags partial registration weeks before external segmentation', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ timeZone: 'Asia/Shanghai' }))
      .mockResolvedValueOnce(Response.json({ dimensions: [{ apiName: 'customEvent:traffic_class' }] }))
      .mockResolvedValueOnce(Response.json({ rows: [
        { dimensionValues: [{ value: '(not set)' }], metricValues: [{ value: '9' }] },
        { dimensionValues: [{ value: 'external' }], metricValues: [{ value: '17' }] },
      ] }));
    vi.stubGlobal('fetch', fetch);
    expect(await queryWac(options)).toMatchObject({ status: 'incomplete_traffic_class', rows: [] });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetch.mock.calls[2][1].body).dimensionFilter.andGroup.expressions).toHaveLength(2);
  });

  it('rejects a calendar week that has not finished', async () => {
    await expect(queryWac({ ...options, dateRange: {
      startDate: '2099-01-05', endDate: '2099-01-11',
    } })).rejects.toThrow(/not ended/);
  });

  it('defaults to the previous complete Asia/Shanghai week', () => {
    expect(previousCompleteWeek(new Date('2026-09-10T04:00:00Z'))).toEqual({
      startDate: '2026-08-31',
      endDate: '2026-09-06',
    });
  });

  it('rejects partial and multi-week date ranges', () => {
    expect(() => assertCompleteIsoWeek({
      startDate: '2026-09-01',
      endDate: '2026-09-06',
    })).toThrow('Monday through Sunday');
    expect(() => assertCompleteIsoWeek({
      startDate: '2026-08-31',
      endDate: '2026-09-13',
    })).toThrow('exactly one complete week');
  });

  it('queries unique external creators on production hosts only', () => {
    expect(buildRunReportRequest({
      startDate: '2026-08-31',
      endDate: '2026-09-06',
    })).toMatchObject({
      dimensions: [{ name: 'isoYearIsoWeek' }],
      metrics: [{ name: 'totalUsers' }],
      dimensionFilter: {
        andGroup: {
          expressions: [
            { filter: { fieldName: 'eventName' } },
            { filter: { fieldName: 'hostName' } },
            { filter: { fieldName: 'customEvent:traffic_class' } },
          ],
        },
      },
    });
  });
});
