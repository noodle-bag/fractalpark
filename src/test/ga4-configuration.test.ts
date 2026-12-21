import { afterEach, expect, it, vi } from 'vitest';
import { configureGa4, eventDimensions } from '../../scripts/configure-ga4';

const credentials = { propertyId: '123', accessToken: 'fixture' };
afterEach(() => { vi.unstubAllGlobals(); });

function property({ host = 'www.fractalpark.com', ads = false, stale = false, denied = false } = {}) {
  const changes: string[] = [];
  const dims = [{ parameterName: 'entry', scope: 'USER' }];
  const keys = ['scroll', 'purchase', 'custom_formula_save', 'export_fractal', 'unrelated'].map(
    (eventName, i) => ({ eventName, name: 'properties/123/keyEvents/' + i,
      countingMethod: 'ONCE_PER_EVENT', deletable: eventName !== 'purchase' }),
  );
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const endpoint = new URL(url);
    const resource = endpoint.pathname.split('/').pop();
    if (init.method === 'GET') {
      if (resource === '123') return Response.json({ timeZone: 'Asia/Shanghai' });
      if (resource === 'dataStreams') return Response.json({ dataStreams: [{ webStreamData: { defaultUri: 'https://' + host } }] });
      if (resource === 'customDimensions') return Response.json({ customDimensions: dims });
      if (resource === 'keyEvents') return Response.json(endpoint.searchParams.has('pageToken')
        ? { keyEvents: keys.slice(1) } : { keyEvents: keys.slice(0, 1), nextPageToken: 'more' });
      if (resource === 'googleAdsLinks') return Response.json(ads ? { googleAdsLinks: [{}] } : {});
    }
    if (init.method === 'POST') {
      if (denied) return Response.json({ error: 'private reply' }, { status: 403 });
      const body = JSON.parse(String(init.body));
      if (resource === 'customDimensions') {
        changes.push(body.parameterName);
        if (!stale) dims.push(body);
      } else if (resource === 'keyEvents') {
        changes.push(body.eventName);
        keys.push(body);
      } else throw new Error('unexpected write');
      return Response.json(body);
    }
    if (init.method === 'DELETE' && endpoint.pathname.endsWith('/keyEvents/0')) {
      changes.push('unmark scroll');
      keys.shift();
      return new Response(null, { status: 204 });
    }
    throw new Error('unexpected request');
  }));
  return changes;
}

it('audits without writing and checks event scope across all pages', async () => {
  const changes = property();
  const audit = await configureGa4(credentials);
  expect(changes).toEqual([]);
  expect(new Set(eventDimensions).size).toBe(20);
  expect(audit.pending.create).toContain('entry');
  expect(audit.pending.mark).toEqual(['creator_loop_complete', 'project_download',
    'remix_complete', 'cloud_draft_saved', 'artwork_published']);
  expect(audit.pending.unmark).toEqual(['scroll']);
});

it('verifies additions before unmarking and makes a second run a no-op', async () => {
  const changes = property();
  const result = await configureGa4(credentials, true);
  expect(changes).toEqual([...eventDimensions, ...result.changes!.mark, 'unmark scroll']);
  expect(result.pending).toEqual({ create: [], mark: [], unmark: [] });
  changes.length = 0;
  await configureGa4(credentials, true);
  expect(changes).toEqual([]);
});

it('refuses the wrong host, advertising impact and unconfirmed removals', async () => {
  for (const options of [{ host: 'fractalpark.com.invalid' }, { ads: true }, { stale: true }]) {
    const changes = property(options);
    await expect(configureGa4(credentials, true)).rejects.toThrow();
    expect(changes).not.toContain('unmark scroll');
    if (!options.stale) expect(changes).toEqual([]);
  }
});

it('stops on insufficient permissions without disclosing the server response', async () => {
  const changes = property({ denied: true });
  await expect(configureGa4(credentials, true)).rejects.toThrow(/^GA4 POST failed \(HTTP 403\)\.$/);
  expect(changes).toEqual([]);
});
