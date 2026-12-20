import type en from '../../messages/en.json';

type ProductMessages = Pick<typeof en, 'publicProject' | 'about' | 'explore' | 'metadata'>;

/**
 * The FRM localization review pins historical descriptions in the raw catalogs.
 * Publish the current product copy consistently on all request surfaces.
 */
export function productMessages<T extends ProductMessages>(messages: T) {
  const { mediaDescription, overview, ...product } = messages.publicProject;
  return {
    ...messages,
    publicProject: { ...product, aiDescription: mediaDescription },
    about: { ...messages.about, aiDescription: overview },
    explore: {
      ...messages.explore,
      landing: { ...messages.explore.landing, whatIsAnswer: mediaDescription },
    },
    metadata: {
      ...messages.metadata,
      explore: { ...messages.metadata.explore, description: overview, ogDescription: overview },
    },
  };
}
