'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { SUPPORTED_LOCALES } from '@/i18n/supported-locales';
import { getAnalyticsTrafficParams } from '@/lib/analytics-traffic';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * Sends one manual page_view per pathname change. Explore query-state updates
 * are deliberately excluded because they are edits, not navigations.
 */
export function PageViewTracker() {
  const pathname = usePathname();
  const lastPathRef = useRef<string | null>(null);

  useEffect(() => {
    const path = pathname?.split('?')[0] ?? '';
    if (!path || path === lastPathRef.current) return;
    return onAnalyticsReady(() => {
      const sent = trackEvent('page_view', {
        page_path: path,
        page_location: window.location.origin + path,
      });
      if (sent) lastPathRef.current = path;
    });
  }, [pathname]);

  return null;
}

/** Keep only the mounted view. The GA bootstrap installs the queue. */
export function onAnalyticsReady(send: () => void) {
  const name = 'fractalpark:analytics-ready';
  const cancel = () => window.removeEventListener(name, ready);
  function ready() {
    if (typeof window.gtag !== 'function') return;
    cancel();
    send();
  }
  window.addEventListener(name, ready);
  ready();
  return cancel;
}

/** Sends a custom event without affecting the product action. */
export function trackEvent(
  eventName: string,
  params?: Record<string, string | number | boolean>,
): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.gtag !== 'function'
  ) return false;

  try {
    const pathLocale = window.location.pathname?.split('/')[1];
    const locale = SUPPORTED_LOCALES.find(code => code === pathLocale);
    window.gtag('event', eventName, {
      ...(locale ? { locale } : {}),
      ...params,
      ...getAnalyticsTrafficParams(),
    });
    return true;
  } catch {
    // A blocked or broken analytics script must never fail a product action.
    return false;
  }
}
