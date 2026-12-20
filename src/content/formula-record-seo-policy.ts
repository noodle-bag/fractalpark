import {
  PUBLISHED_FORMULA_DIRECTORY_V1,
  getPublishedFormulaDirectoryRowV1,
} from '@/content/published-formula-directory';
import {
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from '@/i18n/supported-locales';
import { formulaLocaleKeyV1, loadFormulaSeoSetsV1 } from '@/content/teaching/formula-seo-policy';

export interface FormulaRecordSeoSetsV1 {
  readonly indexSet: readonly string[];
  readonly sitemapSet: readonly string[];
  readonly hreflangSet: readonly string[];
}

interface SubmissionPilot {
  readonly directoryHash: string;
  readonly omitFormulaIds: readonly string[];
}

// Only reviewed public UUIDs belong here. Use the same revision for both
// submission clients. Returning to null restores the current published set.
const ACTIVE_PILOT: SubmissionPilot | null = null;

export function loadFormulaRecordSeoSetsV1(
  pilot: SubmissionPilot | null = ACTIVE_PILOT,
  protectedIds: ReadonlySet<string> = new Set(),
): FormulaRecordSeoSetsV1 {
  const keys = PUBLISHED_FORMULA_DIRECTORY_V1.rows.flatMap((row) =>
    SUPPORTED_LOCALES.map((locale) => formulaLocaleKeyV1(locale, row.formulaId)),
  );
  const frozen = Object.freeze(keys);
  const omitted = new Set<string>();
  if (pilot && pilot.omitFormulaIds.length) {
    const teaching = loadFormulaSeoSetsV1();
    if (!teaching.valid || pilot.directoryHash !== PUBLISHED_FORMULA_DIRECTORY_V1.contentHash ||
        pilot.omitFormulaIds.length > 20) throw new Error('Invalid submission pilot baseline');
    const protectedKeys = new Set(teaching.indexSet);
    for (const id of pilot.omitFormulaIds) {
      const group = SUPPORTED_LOCALES.map(locale => formulaLocaleKeyV1(locale, id));
      if (!getPublishedFormulaDirectoryRowV1(id) || protectedIds.has(id) ||
          group.some(key => omitted.has(key) || protectedKeys.has(key) || !frozen.includes(key))) {
        throw new Error('Invalid or protected submission group');
      }
      for (const key of group) omitted.add(key);
    }
  }
  return Object.freeze({
    indexSet: frozen,
    sitemapSet: omitted.size ? Object.freeze(keys.filter(key => !omitted.has(key))) : frozen,
    hreflangSet: frozen,
  });
}

export function isPublishedFormulaRecordIndexableV1(
  formulaId: unknown,
  locale: unknown,
): boolean {
  return (
    getPublishedFormulaDirectoryRowV1(formulaId) !== undefined &&
    typeof locale === 'string' &&
    (SUPPORTED_LOCALES as readonly string[]).includes(locale)
  );
}

export function loadIndexableFormulaRecordIdsV1(): readonly string[] {
  return Object.freeze(
    PUBLISHED_FORMULA_DIRECTORY_V1.rows.map((row) => row.formulaId),
  );
}

export function loadIndexableFormulaRecordLocalesV1(
  formulaId: unknown,
): readonly SupportedLocale[] {
  return getPublishedFormulaDirectoryRowV1(formulaId)
    ? Object.freeze([...SUPPORTED_LOCALES])
    : Object.freeze([]);
}
