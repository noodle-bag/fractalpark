import { PUBLISHED_ARTWORK_PAGES, artworkPagePath } from '@/content/artwork-pages';
import {
  loadFormulaRecordSeoSetsV1,
  loadIndexableFormulaRecordIdsV1,
} from '@/content/formula-record-seo-policy';
import {
  parseFormulaLocaleKeyV1,
} from '@/content/teaching/formula-seo-policy';
import { routing } from '@/i18n/routing';
import { SITE } from '@/lib/site';

/**
 * Canonical non-formula indexable page paths. Formula pages are projected from
 * published Record projection below so held formulas never leak into sitemap
 * or IndexNow inputs.
 */
export const BASE_INDEXABLE_PAGE_PATHS: readonly string[] = Object.freeze([
  '/explore',
  '/gallery',
  '/formulas',
  '/formulas/frm',
  '/formulas/editor',
  '/about',
  '/privacy',
  '/terms',
  '/community-rules',
  ...PUBLISHED_ARTWORK_PAGES.map(artworkPagePath),
]);

export const INDEXABLE_FORMULA_PATHS_V1: readonly string[] = Object.freeze(
  loadIndexableFormulaRecordIdsV1().map(
    (formulaId) => `/formulas/${formulaId}`,
  ),
);

/** Maximum candidate set; runtime URL builders still filter formula locales. */
export const INDEXABLE_PAGE_PATHS: readonly string[] = Object.freeze([
  ...BASE_INDEXABLE_PAGE_PATHS,
  ...INDEXABLE_FORMULA_PATHS_V1,
]);

/** All canonical indexable absolute URLs using the exact formula locale set. */
export function buildIndexableUrls(baseUrl: string = SITE.url): string[] {
  return projectUrls(baseUrl, loadFormulaRecordSeoSetsV1().indexSet);
}

/** Active submissions may be narrower than the canonical indexable set. */
export function buildSubmissionUrls(baseUrl: string = SITE.url, sets = loadFormulaRecordSeoSetsV1()): string[] {
  return projectUrls(baseUrl, sets.sitemapSet);
}

function projectUrls(baseUrl: string, formulaKeys: readonly string[]): string[] {
  const origin = baseUrl.replace(/\/$/, '');
  const baseUrls = routing.locales.flatMap((locale) =>
    BASE_INDEXABLE_PAGE_PATHS.map((page) => `${origin}/${locale}${page}`),
  );
  const formulaUrls = formulaKeys.flatMap((key) => {
    const parsed = parseFormulaLocaleKeyV1(key);
    return parsed
      ? [`${origin}/${parsed.locale}/formulas/${parsed.formulaId}`]
      : [];
  });
  return [...baseUrls, ...formulaUrls];
}

/** Locale alternates (hreflang) for a given page path. */
export function buildIndexableAlternates(
  page: string,
): Record<string, string> {
  const languages: Record<string, string> = {};
  for (const locale of routing.locales) {
    languages[locale] = `${SITE.url}/${locale}${page}`;
  }
  languages['x-default'] = `${SITE.url}/en${page}`;
  return languages;
}
