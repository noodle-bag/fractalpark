import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PUBLIC_PROJECT } from '@/content/public-project';
import { SUPPORTED_LOCALES } from '@/i18n/supported-locales';
import { productMessages } from '@/i18n/product-messages';

const { facts, version, tagline } = PUBLIC_PROJECT;
const formats = ['PNG', 'JPEG', 'MP4', 'WebM'];

function missingFacts(text: string) {
  return [
    tagline, `Version ${version}\n`,
    `${facts.formulaCount} published Standard Definitions`,
    `${facts.classicFormulaCount} Classic formulas`,
    `${facts.formulaGuideCount} in-depth Formula Guides`,
    `${facts.galleryPresetCount} curated gallery presets`,
    ...formats, 'CC BY 4.0', 'MIT',
  ].filter(fact => !text.includes(fact));
}

it.each(['llms.txt', 'llms-full.txt'])('checks current product facts in %s', file => {
  const text = readFileSync('public/' + file, 'utf8');
  expect(missingFacts(text)).toEqual([]);
  expect(missingFacts(text.replace(version, '0.0.0'))).toHaveLength(1);
  expect(missingFacts(text.replace(String(facts.formulaCount), '0'))).toHaveLength(1);
  expect(text).not.toMatch(/up to 4[x×]|94 built-in formulas/i);
});

it.each(SUPPORTED_LOCALES)('uses current export capabilities on %s public surfaces', locale => {
  const messages = productMessages(JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')));
  for (const text of [
    messages.explore.landing.whatIsAnswer, messages.explore.landing.capabilitiesIntro,
    messages.metadata.explore.description, messages.metadata.explore.ogDescription,
    messages.about.aiDescription, messages.publicProject.aiDescription,
    messages.publicProject.capabilities.saveExport.summary,
  ]) {
    for (const format of formats) expect(text).toContain(format);
    expect(text).not.toMatch(/maxExportScale|4[×x]/);
  }
  expect(messages.metadata.explore.description).toContain(String(facts.formulaCount));
  expect(messages.publicProject.aiDescription).toContain('{formulaCount}');
});
