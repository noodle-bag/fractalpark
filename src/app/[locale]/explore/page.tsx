import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import ExploreClient from './ExploreClient';
import { buildSoftwareApplicationJsonLd, renderJsonLd } from '@/lib/json-ld';
import { PUBLIC_PROJECT } from '@/content/public-project';

/**
 * Explore page — server component wrapper.
 *
 * Explore is the default landing and the canonical product entity page:
 *  - emits the shared SoftwareApplication JSON-LD (single stable `@id`,
 *    facts from the public-project content contract);
 *  - the workspace is progressively enhanced: the initial HTML ships a
 *    fixed-size static poster with a descriptive alt, then the WebGL
 *    workspace takes over.
 */
export default async function ExplorePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const tProduct = await getTranslations({ locale, namespace: 'publicProject' });
  const tLanding = await getTranslations({ locale, namespace: 'explore.landing' });
  const nav = await getTranslations({ locale, namespace: 'common.nav' });
  const metadata = await getTranslations({ locale, namespace: 'metadata.explore' });
  const facts = PUBLIC_PROJECT.facts;
  // The workspace placeholder uses the same published Definition and default
  // Profile as the first live frame, not the separate marketing hero crop.
  const poster = {
    src: '/images/formulas/explore-default.webp',
    width: 512,
    height: 320,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: renderJsonLd(
            buildSoftwareApplicationJsonLd({
              description: tProduct('aiDescription', { ...facts }),
            })
          ),
        }}
      />
      <h1 className="sr-only">{tLanding('heading')}</h1>
      <noscript>
        <section className="mx-auto max-w-3xl space-y-3 px-5 py-6">
          <h2 className="text-xl font-semibold">{tLanding('whatIsHeading')}</h2>
          <p>{metadata('description')}</p>
          <p>{tLanding('requirements')}</p>
          <nav className="flex flex-wrap gap-4 underline" aria-label={tLanding('linksHeading')}>
            <a href={`/${locale}/formulas`}>{nav('formulas')}</a>
            <a href={`/${locale}/about`}>{nav('about')}</a>
          </nav>
        </section>
      </noscript>
      <Suspense
        fallback={
          <div className="relative h-[calc(100dvh-3rem)] overflow-hidden bg-black">
            {/* Static poster: fixed dimensions + descriptive alt; replaced by
                the WebGL workspace once the client bundle hydrates. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={poster.src}
              width={poster.width}
              height={poster.height}
              alt={tLanding('posterAlt')}
              className="absolute inset-0 h-full w-full object-cover"
            />
          </div>
        }
      >
        <ExploreClient posterImage={poster.src} />
      </Suspense>
    </>
  );
}
