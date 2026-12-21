import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import { ga4Api, ga4Credentials, type Credentials } from './lib/ga4-api';

const PROPERTY_TIME_ZONE = 'Asia/Shanghai';
const PRODUCTION_HOSTNAMES = ['fractalpark.com', 'www.fractalpark.com'];
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DateRange {
  startDate: string;
  endDate: string;
}

interface CliOptions extends Credentials {
  dateRange: DateRange;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseDate(value: string, optionName: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${optionName} must use YYYY-MM-DD.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || formatDate(date) !== value) {
    throw new Error(`${optionName} is not a valid date.`);
  }
  return date;
}

export function assertCompleteIsoWeek(dateRange: DateRange): void {
  const start = parseDate(dateRange.startDate, '--start');
  const end = parseDate(dateRange.endDate, '--end');
  if (start.getUTCDay() !== 1 || end.getUTCDay() !== 0) {
    throw new Error('WAC date range must run from Monday through Sunday.');
  }
  if (end.valueOf() - start.valueOf() !== 6 * DAY_MS) {
    throw new Error('WAC date range must contain exactly one complete week.');
  }
}

export function previousCompleteWeek(now = new Date()): DateRange {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PROPERTY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const datePart = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  const today = parseDate(
    `${datePart('year')}-${datePart('month')}-${datePart('day')}`,
    'current date',
  );
  const daysSinceMonday = (today.getUTCDay() + 6) % 7;
  const currentMonday = new Date(today.valueOf() - daysSinceMonday * DAY_MS);
  const start = new Date(currentMonday.valueOf() - 7 * DAY_MS);
  const end = new Date(start.valueOf() + 6 * DAY_MS);
  return { startDate: formatDate(start), endDate: formatDate(end) };
}

export function buildRunReportRequest(dateRange: DateRange) {
  assertCompleteIsoWeek(dateRange);
  return {
    dateRanges: [dateRange],
    dimensions: [{ name: 'isoYearIsoWeek' }],
    metrics: [{ name: 'totalUsers' }],
    dimensionFilter: {
      andGroup: {
        expressions: [
          {
            filter: {
              fieldName: 'eventName',
              stringFilter: { matchType: 'EXACT', value: 'creator_loop_complete' },
            },
          },
          {
            filter: {
              fieldName: 'hostName',
              inListFilter: { values: PRODUCTION_HOSTNAMES },
            },
          },
          {
            filter: {
              fieldName: 'customEvent:traffic_class',
              stringFilter: { matchType: 'EXACT', value: 'external' },
            },
          },
        ],
      },
    },
    keepEmptyRows: false,
  };
}

function readFlag(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((argument) => argument.startsWith(prefix))
    ?.slice(prefix.length);
}

function readOptions(): CliOptions {
  const startDate = readFlag('start');
  const endDate = readFlag('end');
  if (Boolean(startDate) !== Boolean(endDate)) {
    throw new Error('--start and --end must be provided together.');
  }
  const dateRange = startDate && endDate
    ? { startDate, endDate }
    : previousCompleteWeek();
  assertCompleteIsoWeek(dateRange);

  return { ...ga4Credentials(), dateRange };
}

export async function queryWac(options: CliOptions) {
  assertCompleteIsoWeek(options.dateRange);
  if (options.dateRange.endDate > previousCompleteWeek().endDate) {
    throw new Error('WAC unavailable: the selected week has not ended in Asia/Shanghai.');
  }
  const api = ga4Api(options);
  await api.verifyTimeZone();
  if (!(await api.dimensions()).has('customEvent:traffic_class')) {
    throw new Error('WAC unavailable: register the event-scoped traffic_class dimension and verify a full week of coverage.');
  }
  const query = buildRunReportRequest(options.dateRange);
  const endpoint = api.data + ':runReport';
  // Check all creator events before restricting the result to external users.
  const coverage = await api.request<{
    rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[];
  }>(endpoint, 'POST', {
    ...query,
    dimensions: [{ name: 'customEvent:traffic_class' }],
    metrics: [{ name: 'eventCount' }],
    dimensionFilter: { andGroup: { expressions: query.dimensionFilter.andGroup.expressions.filter(
      item => item.filter.fieldName !== 'customEvent:traffic_class',
    ) } },
  });
  const traffic = (coverage.rows ?? []).map(row => ({
    classification: row.dimensionValues[0].value, events: Number(row.metricValues[0].value),
  }));
  if (traffic.some(row => !['external', 'internal', 'automation', 'development'].includes(row.classification))) {
    return { dateRange: options.dateRange, status: 'incomplete_traffic_class', traffic, rows: [] };
  }
  const report = await api.request<{ rows?: unknown[] }>(endpoint, 'POST', query);
  return {
    traffic,
    definition: 'unique external users completing render -> user change -> successful render',
    timeZone: PROPERTY_TIME_ZONE,
    dateRange: options.dateRange,
    status: Array.isArray(report.rows) && report.rows.length ? 'reported' : 'no_rows',
    rows: report.rows ?? [],
  };
}

async function main(): Promise<void> {
  const report = await queryWac(readOptions());
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
