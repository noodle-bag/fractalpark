export interface Credentials {
  propertyId: string;
  accessToken: string;
  quotaProject?: string;
}

export function ga4Credentials(): Credentials {
  const { GA4_PROPERTY_ID: propertyId, GA4_ACCESS_TOKEN: accessToken } = process.env;
  if (!propertyId || !/^\d+$/.test(propertyId) || !accessToken) {
    throw new Error('Set numeric GA4_PROPERTY_ID and a short-lived GA4_ACCESS_TOKEN.');
  }
  return { propertyId, accessToken, quotaProject: process.env.GOOGLE_CLOUD_QUOTA_PROJECT };
}

export function ga4Api({ propertyId, accessToken, quotaProject }: Credentials) {
  if (!/^\d+$/.test(propertyId) || !accessToken) throw new Error('Invalid GA4 credentials.');
  const property = 'properties/' + propertyId;
  const admin = 'https://analyticsadmin.googleapis.com/v1beta/' + property;
  const data = 'https://analyticsdata.googleapis.com/v1beta/' + property;
  const funnel = 'https://analyticsdata.googleapis.com/v1alpha/' + property + ':runFunnelReport';

  async function request<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
    if (![admin, data, funnel].some(base => url === base || url.startsWith(base + '/') || url.startsWith(base + ':'))) {
      throw new Error('Unexpected GA4 endpoint.');
    }
    const response = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: {
        authorization: 'Bearer ' + accessToken,
        'content-type': 'application/json',
        ...(quotaProject ? { 'x-goog-user-project': quotaProject } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // Never echo property identifiers, credentials or raw server diagnostics.
    if (!response.ok) throw new Error('GA4 ' + method + ' failed (HTTP ' + response.status + ').');
    if (method === 'DELETE') return undefined as T;
    return response.json();
  }

  async function verifyTimeZone() {
    const result = await request<{ timeZone: string }>(admin);
    if (result.timeZone !== 'Asia/Shanghai') throw new Error('Expected GA4 time zone Asia/Shanghai.');
  }

  async function dimensions() {
    const result = await request<{ dimensions?: { apiName: string }[] }>(data + '/metadata');
    return new Set(result.dimensions?.map(field => field.apiName));
  }

  return { property, admin, data, funnel, request, verifyTimeZone, dimensions };
}
