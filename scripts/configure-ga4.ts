import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { ga4Api, ga4Credentials, type Credentials } from './lib/ga4-api';

export const eventDimensions = [
  'traffic_class', 'entry', 'format', 'error_code', 'change_type',
  'formula', 'formula_kind', 'source_type', 'completion_surface', 'selection_origin',
  'formula_id', 'preset_id', 'source_id', 'source_page', 'locale',
  'render_quality', 'mode', 'file_size_bucket', 'is_first_save', 'status',
];
const outcomes = [
  'creator_loop_complete', 'project_download', 'remix_complete', 'cloud_draft_saved',
  'artwork_published', 'export_fractal', 'custom_formula_save',
];
const engagement = [
  'first_visit', 'scroll', 'first_render_complete', 'change_formula',
  'julia_mode_toggle', 'fullscreen_toggle',
];

interface KeyEvent {
  name: string;
  eventName: string;
  deletable?: boolean;
  countingMethod: string;
  defaultValue?: unknown;
}
type Dimension = { parameterName: string; scope: string };

export async function configureGa4(credentials: Credentials, apply = false) {
  const api = ga4Api(credentials);
  async function list<T>(resource: string): Promise<T[]> {
    const items: T[] = [];
    const params = new URLSearchParams({ pageSize: '100' });
    for (;;) {
      const page = await api.request<Record<string, unknown>>(api.admin + '/' + resource + '?' + params);
      const batch = page[resource] ?? [];
      if (!Array.isArray(batch)) throw new Error('Invalid GA4 list.');
      items.push(...batch);
      if (!page.nextPageToken) return items;
      params.set('pageToken', String(page.nextPageToken));
    }
  }

  await api.verifyTimeZone();
  const streams = await list<{ webStreamData?: { defaultUri: string } }>('dataStreams');
  if (!streams.some(stream => {
    const uri = stream.webStreamData?.defaultUri;
    return uri && ['www.fractalpark.com', 'fractalpark.com'].includes(new URL(uri).hostname);
  })) throw new Error('Expected a FractalPark production web stream.');

  async function plan() {
    const dims = await list<Dimension>('customDimensions');
    const keys = await list<KeyEvent>('keyEvents');
    const create = eventDimensions.filter(parameter =>
      !dims.some(d => d.scope === 'EVENT' && d.parameterName === parameter));
    const mark = outcomes.filter(event => !keys.some(k => k.eventName === event));
    const unmark = keys.filter(k => engagement.includes(k.eventName));
    return { create, mark, unmark };
  }

  const before = await plan();
  const summary = ({ create, mark, unmark }: typeof before) =>
    ({ create, mark, unmark: unmark.map(k => k.eventName) });
  if (!apply) return { mode: 'audit', pending: summary(before) };

  function checkRemovals(keys: KeyEvent[]) {
    for (const key of keys) {
      if (!key.deletable || key.defaultValue || key.countingMethod !== 'ONCE_PER_EVENT' ||
          !key.name.startsWith(api.property + '/') || !/^properties\/\d+\/keyEvents\/\d+$/.test(key.name)) {
        throw new Error('Review the changed key event before unmarking: ' + key.eventName);
      }
    }
  }
  checkRemovals(before.unmark);
  if (before.unmark.length && (await list('googleAdsLinks')).length) {
    throw new Error('Review linked advertising conversions before changing key events.');
  }
  for (const parameterName of before.create) {
    await api.request(api.admin + '/customDimensions', 'POST', {
      parameterName, scope: 'EVENT', displayName: 'FP ' + parameterName.replaceAll('_', ' '),
    });
  }
  for (const eventName of before.mark) {
    await api.request(api.admin + '/keyEvents', 'POST', { eventName, countingMethod: 'ONCE_PER_EVENT' });
  }

  const staged = await plan();
  checkRemovals(staged.unmark);
  if (staged.create.length || staged.mark.length || staged.unmark.some(k =>
    !before.unmark.some(old => old.name === k.name && old.eventName === k.eventName))) {
    throw new Error('GA4 did not confirm the expected changes. Audit again before unmarking.');
  }
  for (const key of staged.unmark) {
    await api.request(api.admin + '/keyEvents/' + key.name.split('/').pop(), 'DELETE');
  }
  const after = await plan();
  if (after.create.length || after.mark.length || after.unmark.length) {
    throw new Error('GA4 changes pending. Recheck in audit mode.');
  }
  return { mode: 'applied', changes: summary(before), pending: summary(after) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--apply')) throw new Error('Expected [--apply].');
  configureGa4(ga4Credentials(), args[0] === '--apply')
    .then(report => console.log(JSON.stringify(report, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
