'use client';

import { useEffect, useRef } from 'react';
import Script from 'next/script';
import { getAnalyticsTrafficParams } from '@/lib/analytics-traffic';

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

type GoogleAnalyticsProps = {
  measurementId?: string;
};

export function GoogleAnalytics({
  measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
}: GoogleAnalyticsProps) {
  const configured = useRef<string | null>(null);
  useEffect(() => {
    if (!measurementId || configured.current === measurementId) return;
    try {
      const queue = window.dataLayer ??= [];
      window.gtag ??= function gtag() {
        // Google's command queue expects an Arguments object.
        // eslint-disable-next-line prefer-rest-params
        queue.push(arguments);
      };
      window.gtag('js', new Date());
      window.gtag('set', getAnalyticsTrafficParams());
      window.gtag('config', measurementId, {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      });
      configured.current = measurementId;
      window.dispatchEvent(new Event('fractalpark:analytics-ready'));
    } catch {
      // A browser extension can disable the queue. Product actions stay available.
    }
  }, [measurementId]);

  return measurementId ? (
    <Script
      src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`}
      strategy="afterInteractive"
    />
  ) : null;
}
