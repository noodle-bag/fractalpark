import type { DateRange } from './query-ga4-wac';

const OUTPUT_EVENTS = [
  'project_download', 'export_fractal', 'cloud_draft_saved', 'save_fractal', 'artwork_published',
];

function eventFilter(eventName: string) {
  return { funnelEventFilter: { eventName } };
}

/** GA4 Data API runFunnelReport body. Keep activation separate from delivery. */
export function buildCreatorOutputFunnel(
  range: DateRange,
  output: 'any' | 'media',
  traffic: 'all' | 'external',
) {
  const hosts = {
    filter: {
      fieldName: 'hostName',
      inListFilter: { values: ['www.fractalpark.com', 'fractalpark.com'] },
    },
  };
  const external = {
    filter: {
      fieldName: 'customEvent:traffic_class',
      stringFilter: { matchType: 'EXACT', value: 'external' },
    },
  };
  return {
    dateRanges: [range],
    dimensionFilter: traffic === 'external'
      ? { andGroup: { expressions: [hosts, external] } } : hosts,
    funnel: {
      isOpenFunnel: false,
      steps: [
        { name: 'Created', filterExpression: eventFilter('creator_loop_complete') },
        {
          name: output === 'any' ? 'Output' : 'Media handed off',
          isDirectlyFollowedBy: false,
          withinDurationFromPriorStep: '1800s',
          filterExpression: output === 'any'
            ? { orGroup: { expressions: OUTPUT_EVENTS.map(eventFilter) } }
            : eventFilter('export_fractal'),
        },
      ],
    },
  };
}
