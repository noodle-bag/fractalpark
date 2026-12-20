import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sitemap from '@/app/sitemap';
import { PUBLISHED_FORMULA_DIRECTORY_V1 } from '@/content/published-formula-directory';
import { loadIndexableTeachingFormulaIdsForLocaleV1 } from '@/content/teaching/formula-seo-policy';
import { getTeachingGuideForFormulaRecordV1 } from '@/content/teaching/guide-route-policy';
import { SUPPORTED_LOCALES } from '@/i18n/supported-locales';
import { BASE_INDEXABLE_PAGE_PATHS, buildIndexableUrls } from '@/lib/indexable-pages';
import { SITE } from '@/lib/site';

export function inventoryInputs() {
  return {
    indexable: buildIndexableUrls(),
    entries: sitemap(),
    submissions: buildIndexableUrls(),
    prebuild: SUPPORTED_LOCALES.flatMap(locale =>
      loadIndexableTeachingFormulaIdsForLocaleV1(locale)
        .map(id => `${SITE.url}/${locale}/formulas/${id}`)),
  };
}

function unique(label: string, urls: string[]) {
  const set = new Set(urls);
  if (set.size !== urls.length) throw new Error(`Duplicate ${label} URL`);
  return set;
}

export function auditUrls(input = inventoryInputs()) {
  const published = new Map<string, 'guide' | 'record'>(PUBLISHED_FORMULA_DIRECTORY_V1.rows.map(row => [
    row.formulaId,
    getTeachingGuideForFormulaRecordV1({ formulaId: row.formulaId, availability: 'published' })
      ? 'guide' : 'record',
  ] as const));
  const index = unique('indexable', input.indexable);
  const prebuilt = unique('prebuild', input.prebuild);
  const submitted = unique('submission', input.submissions);
  const listed = unique('sitemap', input.entries.map(entry => entry.url));
  const entries = new Map(input.entries.map(entry => [entry.url, entry]));
  for (const url of prebuilt) {
    if (!index.has(url)) throw new Error(`Unpublished prebuild: ${url}`);
  }
  for (const url of new Set([...listed, ...submitted])) {
    if (!index.has(url) || !listed.has(url) || !submitted.has(url)) {
      throw new Error(`Submission mismatch: ${url}`);
    }
  }

  const counts = { base: 0, 'gallery-detail': 0, guide: 0, record: 0 };
  const byLocale: Record<string, number> = {};
  const rows = [...index].sort().map(url => {
    const { pathname } = new URL(url);
    const locale = SUPPORTED_LOCALES.find(code => pathname.startsWith(`/${code}/`));
    if (!locale) throw new Error(`Unsupported locale: ${url}`);
    const path = pathname.slice(locale.length + 1);
    if (url !== `${SITE.url}/${locale}${path}`) throw new Error(`Noncanonical URL: ${url}`);
    const base = BASE_INDEXABLE_PAGE_PATHS.includes(path);
    const formulaId = base ? null : /^\/formulas\/([^/]+)$/.exec(path)?.[1] ?? null;
    const kind = base ? (path.startsWith('/gallery/') ? 'gallery-detail' : 'base')
      : formulaId && published.get(formulaId);
    if (!kind) throw new Error(`Unpublished URL: ${url}`);
    if (base && prebuilt.has(url)) throw new Error(`Non-formula prebuild: ${url}`);

    const alternates = entries.get(url)?.alternates?.languages;
    if (listed.has(url)) {
      const expected = SUPPORTED_LOCALES.filter(code => index.has(`${SITE.url}/${code}${path}`));
      if (!alternates || Object.keys(alternates).length !== expected.length + Number(expected.includes('en'))
        || expected.some(code => alternates[code] !== `${SITE.url}/${code}${path}`)
        || (expected.includes('en') && alternates['x-default'] !== `${SITE.url}/en${path}`)) {
        throw new Error(`Invalid alternates: ${url}`);
      }
    }
    counts[kind]++;
    byLocale[locale] = (byLocale[locale] ?? 0) + 1;
    return {
      url, locale, kind, formulaId, indexCandidate: true, sitemap: listed.has(url),
      alternates: alternates ?? null, defaultSubmission: submitted.has(url),
      formulaPrebuild: base ? null : prebuilt.has(url),
      reason: base ? 'base-path' : prebuilt.has(url) ? 'teaching-prebuild' : 'published-on-demand',
    };
  });
  return {
    summary: {
      total: rows.length, counts, byLocale, sitemap: listed.size,
      prebuilt: prebuilt.size, onDemand: counts.guide + counts.record - prebuilt.size,
    },
    rows,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    console.log(JSON.stringify(auditUrls()));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Inventory failed');
    process.exitCode = 1;
  }
}
