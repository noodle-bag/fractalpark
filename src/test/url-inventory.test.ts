import { describe, expect, it, vi } from 'vitest';
import { auditUrls, inventoryInputs } from '../../scripts/audit-url-inventory';
import { SUPPORTED_LOCALES } from '@/i18n/supported-locales';
import { SITE } from '@/lib/site';

describe('local URL inventory', () => {
  it('reports the exact sorted baseline without network traffic', () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      vi.stubEnv('FRACTALPARK_PREVIEW_PREBUILD', '');
      const input = inventoryInputs();
      const { rows, summary } = auditUrls(input);
      expect(summary).toEqual({
        total: 3983, sitemap: 3983, prebuilt: 378, onDemand: 3360,
        counts: { base: 63, 'gallery-detail': 182, guide: 147, record: 3591 },
        byLocale: Object.fromEntries(SUPPORTED_LOCALES.map(locale => [locale, 569])),
      });
      expect(rows.map(row => row.url)).toEqual(input.entries.map(entry => entry.url).sort());
      expect(rows.filter(row => row.formulaPrebuild).map(row => row.url)).toEqual(input.prebuild.sort());
      expect(rows.filter(row => row.kind === 'guide').every(row => row.formulaPrebuild)).toBe(true);
      expect(JSON.stringify(auditUrls())).toBe(JSON.stringify({ summary, rows }));
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      fetch.mockRestore();
    }
  });

  it('rejects duplicated, noncanonical, unknown and unpublished paths', () => {
    const data = inventoryInputs();
    const withUrl = (url: string) => auditUrls({ ...data, indexable: [...data.indexable, url] });
    expect(() => withUrl(data.indexable[0])).toThrow(/Duplicate/);
    expect(() => withUrl(`${SITE.url}/de/explore`)).toThrow(/locale/);
    expect(() => withUrl(`${SITE.url}/en/explore?q=x`)).toThrow(/Noncanonical/);
    expect(() => withUrl(`${SITE.url}/en/formulas/unknown`)).toThrow(/Unpublished URL/);
    expect(() => auditUrls({ ...data, prebuild: ['unknown'] })).toThrow(/Unpublished prebuild/);
  });

  it('detects submission drift and broken language links', () => {
    const data = inventoryInputs();
    expect(() => auditUrls({ ...data, submissions: data.submissions.slice(1) })).toThrow(/mismatch/);
    data.entries[0] = { ...data.entries[0], alternates: { languages: {} } };
    expect(() => auditUrls(data)).toThrow(/alternates/);
  });
});
