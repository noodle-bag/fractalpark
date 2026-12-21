import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCreatorOutputFunnel } from './creator-output-funnel';
import { ga4Api, ga4Credentials, type Credentials } from './lib/ga4-api';
import { parseDate, previousCompleteWeek, type DateRange } from './query-ga4-wac';

export type Traffic = 'all' | 'external';
type Device = 'mobile' | 'desktop' | 'tablet';
type FunnelTable = {
  metricHeaders?: { name: string }[];
  rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[];
};

export function buildFunnels(range: DateRange, traffic: Traffic, device?: Device) {
  const base = buildCreatorOutputFunnel(range, 'any', traffic);
  const filter = (fieldName: string, value: string) =>
    ({ filter: { fieldName, stringFilter: { matchType: 'EXACT', value } } });
  const filters = 'andGroup' in base.dimensionFilter
    ? base.dimensionFilter.andGroup.expressions : [base.dimensionFilter];
  const expressions = device ? [...filters, filter('deviceCategory', device)] : filters;
  const common = { dateRanges: [range], dimensionFilter: { andGroup: { expressions } } };
  const step = (name: string, event: string) => ({
    name, filterExpression: { funnelEventFilter: { eventName: event } },
  });
  const next = (name: string, event: string) => ({
    ...step(name, event), isDirectlyFollowedBy: false, withinDurationFromPriorStep: '1800s',
  });
  return {
    creation: { ...common, funnel: base.funnel },
    remix: {
      ...common,
      funnel: { isOpenFunnel: false, steps: [
        { name: 'Remix started', filterExpression: { orGroup: { expressions: [
          { funnelEventFilter: { eventName: 'start_remix' } },
          { funnelEventFilter: { eventName: 'community_remix_started' } },
        ] } } },
        next('Remix completed', 'remix_complete'),
      ] },
    },
    quick_png: {
      ...common,
      dimensionFilter: { andGroup: { expressions: [...expressions, filter('customEvent:entry', 'quick_png')] } },
      funnel: { isOpenFunnel: false, steps: [
        step('Button visible', 'export_entry_view'),
        next('Download started', 'export_start'),
        next('Browser handoff', 'export_fractal'),
      ] },
    },
  };
}

function summarize(table: FunnelTable | undefined, expected: number) {
  if (!table) throw new Error('GA4 response did not contain a funnel table.');
  if (!table.rows?.length) return { status: 'no_rows' };
  const index = table.metricHeaders?.findIndex(header => header.name === 'activeUsers') ?? -1;
  if (index === -1 || table.rows.length !== expected) return { status: 'incomplete_rows' };
  const steps = table.rows.map(row => ({
    step: row.dimensionValues[0].value,
    users: Number(row.metricValues[index]?.value ?? NaN),
  }));
  if (steps.some(row => !Number.isSafeInteger(row.users) || row.users < 0)) {
    throw new Error('Invalid GA4 active user count.');
  }
  return {
    status: 'reported', steps,
    completionRate: steps[0].users ? steps[expected - 1].users / steps[0].users : null,
  };
}

export async function queryFunnels(credentials: Credentials, range: DateRange, traffic: Traffic, device?: Device) {
  const start = parseDate(range.startDate, '--start');
  const end = parseDate(range.endDate, '--end');
  // Midnight after the final day in Shanghai (UTC+8).
  const endExclusive = Date.parse(range.endDate + 'T00:00:00+08:00') + 86_400_000;
  if (start > end || endExclusive > Date.now()) {
    throw new Error('Choose completed days in Asia/Shanghai.');
  }
  if (!['external', 'all'].includes(traffic) || (device !== undefined && !['mobile', 'desktop', 'tablet'].includes(device))) {
    throw new Error('Invalid --traffic or --device filter.');
  }
  const api = ga4Api(credentials);
  await api.verifyTimeZone();
  const dimensions = await api.dimensions();
  const result: Record<string, unknown> = { range, traffic, device: device ?? 'all', timeZone: 'Asia/Shanghai' };
  for (const [name, body] of Object.entries(buildFunnels(range, traffic, device))) {
    const required = [
      ...(traffic === 'external' ? ['traffic_class'] : []),
      ...(name === 'quick_png' ? ['entry'] : []),
    ];
    const missing = required.filter(key => !dimensions.has('customEvent:' + key));
    if (missing.length) {
      result[name] = { status: 'missing_dimensions', missing };
      continue;
    }
    const response = await api.request<{ funnelTable?: FunnelTable }>(api.funnel, 'POST', body);
    result[name] = summarize(response.funnelTable, body.funnel.steps.length);
  }
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const flags = new Map<string, string>();
  for (const arg of process.argv.slice(2)) {
    const match = /^--(start|end|traffic|device)=(.+)$/.exec(arg);
    if (!match || flags.has(match[1])) throw new Error('Invalid or duplicate funnel option.');
    flags.set(match[1], match[2]);
  }
  if (flags.has('start') !== flags.has('end')) throw new Error('Pass --start and --end together.');
  const range = flags.has('start')
    ? { startDate: flags.get('start')!, endDate: flags.get('end')! } : previousCompleteWeek();
  queryFunnels(ga4Credentials(), range, (flags.get('traffic') ?? 'external') as Traffic, flags.get('device') as Device | undefined)
    .then(report => console.log(JSON.stringify(report, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
