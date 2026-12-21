import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleAnalytics } from '@/components/analytics/GoogleAnalytics';
import { PageViewTracker, trackEvent } from '@/components/analytics/PageViewTracker';
import { getAnalyticsTrafficParams } from '@/lib/analytics-traffic';
import { trackFormulaSelection } from '@/lib/creator-analytics';

const pathname = vi.hoisted(() => vi.fn(() => '/en/explore'));
vi.mock('next/navigation', () => ({ usePathname: pathname }));

vi.mock('next/script', () => ({
  default: ({ src, children }: { src?: string; children?: React.ReactNode }) => (
    <div data-testid="analytics-script" data-src={src}>{children}</div>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  window.gtag = undefined;
  delete window.dataLayer;
  window.localStorage.removeItem('fractalpark.analytics.consent.v1');
});

describe('analytics integration', () => {
  it('does not use campaign source for selection, random choice or undo', () => {
    const send = vi.fn();
    window.gtag = send;
    trackFormulaSelection('builtin-picker', 'burningShip');
    trackFormulaSelection('published-library', 'mandelbrot');
    trackFormulaSelection('feeling-lucky', 'lambda');
    trackFormulaSelection('published-library', null);
    trackEvent('start_remix', { source_type: 'formula', source_id: 'mandelbrot' });
    expect(send.mock.calls.map(([, name, params]) => [name, params.selection_origin])).toEqual([
      ['change_formula', 'builtin-picker'], ['change_formula', 'published-library'], ['change_formula', 'feeling-lucky'],
      ['undo_formula_change', 'published-library'], ['start_remix', undefined],
    ]);
    for (const [, , params] of send.mock.calls) expect(params).not.toHaveProperty('source');
    expect(send.mock.calls[4][2]).toMatchObject({ source_type: 'formula', source_id: 'mandelbrot' });
  });

  it.each([
    ['localhost', false, null, 'development'],
    ['www.fractalpark.com', true, 'internal', 'automation'],
    ['fractalpark.com', false, 'internal', 'internal'],
    ['www.fractalpark.com', false, null, 'external'],
    ['fractalpark.com', false, 'blocked', 'external'],
  ] as const)('classifies %s webdriver=%s marker=%s', (hostname, webdriver, marker, traffic) => {
    vi.stubGlobal('window', {
      location: { hostname }, navigator: { webdriver },
      localStorage: { getItem: () => {
        if (marker === 'blocked') throw new Error('unavailable');
        return marker;
      } },
    });
    expect(getAnalyticsTrafficParams()).toEqual({
      traffic_class: traffic, traffic_type: traffic === 'external' ? 'external' : 'internal',
    });
  });

  it('does not load Google Analytics without a measurement ID', () => {
    render(<GoogleAnalytics measurementId="" />);
    expect(screen.queryByTestId('analytics-script')).toBeNull();
  });

  it('loads configured analytics without requiring a stored choice', () => {
    render(<StrictMode><GoogleAnalytics measurementId="G-TEST123" /></StrictMode>);
    expect(screen.getByTestId('analytics-script')).toHaveAttribute('data-src', 'https://www.googletagmanager.com/gtag/js?id=G-TEST123');
    expect(window.dataLayer?.map(command => Array.from(command as IArguments))).toEqual([
      ['js', expect.any(Date)],
      ['set', { traffic_class: 'development', traffic_type: 'internal' }],
      ['config', 'G-TEST123', {
        send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false,
      }],
    ]);
  });

  it('adds only the supported route locale to an export without sending URL state', () => {
    const send = vi.fn();
    window.gtag = send;
    const previous = window.location.href;
    try {
      window.history.replaceState({}, '', '/es/explore?draft=private');
      trackEvent('export_start', { entry: 'quick_png', format: 'png' });
      window.history.replaceState({}, '', '/private/explore');
      trackEvent('export_cancel');
      expect(send.mock.calls[0][2]).toMatchObject({ locale: 'es', entry: 'quick_png' });
      expect(send.mock.calls[1][2]).not.toHaveProperty('locale');
      expect(JSON.stringify(send.mock.calls)).not.toContain('private');
    } finally {
      window.history.replaceState({}, '', previous);
    }
  });

  it('does not let the removed preference gate current events', () => {
    window.localStorage.setItem('fractalpark.analytics.consent.v1', 'denied');
    window.gtag = vi.fn();
    expect(trackEvent('save_fractal', { formula_kind: 'builtin' })).toBe(true);
    expect(window.gtag).toHaveBeenCalledWith('event', 'save_fractal', expect.objectContaining({
      formula_kind: 'builtin', traffic_type: 'internal',
    }));
  });

  it('does not affect product actions when analytics is unavailable', () => {
    expect(trackEvent('save_fractal')).toBe(false);
    window.gtag = () => { throw new Error('blocked'); };
    expect(trackEvent('export_fractal')).toBe(false);
  });

  it('handles late page bootstrap without replaying query edits', () => {
    const { rerender } = render(<PageViewTracker />);
    window.gtag = vi.fn();
    window.dispatchEvent(new Event('fractalpark:analytics-ready'));
    pathname.mockReturnValue('/en/explore?fm=m');
    rerender(<PageViewTracker />);
    expect(window.gtag).toHaveBeenCalledTimes(1);
    pathname.mockReturnValue('/en/about');
    rerender(<PageViewTracker />);
    pathname.mockReturnValue('/en/explore');
    rerender(<PageViewTracker />);
    expect(window.gtag).toHaveBeenCalledTimes(3);
  });
});
