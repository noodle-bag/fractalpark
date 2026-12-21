import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';
import { productMessages } from './product-messages';

type Locale = (typeof routing.locales)[number];

function isValidLocale(locale: string): locale is Locale {
  return routing.locales.includes(locale as Locale);
}

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;

  if (!locale || !isValidLocale(locale)) {
    locale = routing.defaultLocale;
  }

  const messages = await import(`../../messages/${locale}.json`);

  return {
    locale,
    messages: productMessages(messages.default),
  };
});
