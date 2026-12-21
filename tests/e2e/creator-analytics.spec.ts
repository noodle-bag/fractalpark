import { expect, test, type Page } from '@playwright/test';

const STORAGE_KEY = 'fractalpark-e2e-creator-analytics';

test.beforeEach(async ({ context }) => {
  await context.route(url => !['localhost', '127.0.0.1'].includes(url.hostname), route => route.abort());
});

type AnalyticsEvent = [
  'event',
  string,
  Record<string, string | number | boolean> | undefined,
];

test.setTimeout(90_000);

async function installRecorder(page: Page) {
  await page.addInitScript((storageKey) => {
    window.gtag = (...args: unknown[]) => {
      const events = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
      events.push(args);
      sessionStorage.setItem(storageKey, JSON.stringify(events));
    };
  }, STORAGE_KEY);
}

async function eventsNamed(page: Page, eventName: string): Promise<AnalyticsEvent[]> {
  return page.evaluate(({ storageKey, name }) => {
    const events = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return events.filter((event: unknown[]) => event[0] === 'event' && event[1] === name);
  }, { storageKey: STORAGE_KEY, name: eventName });
}

test('measures one ordered creator loop and excludes non-user renders', async ({ page }) => {
  await installRecorder(page);
  await page.goto('/en/explore?fm=m&remix=formula:mandelbrot');

  const canvas = page.getByTestId('fractal-canvas');
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', {
    timeout: 30_000,
  });
  await expect.poll(() => eventsNamed(page, 'first_render_complete')).toHaveLength(1);
  expect(await eventsNamed(page, 'creator_render_complete')).toHaveLength(0);
  const hint = page.getByTestId('output-hint');
  await expect(hint).toHaveCount(0);
  await expect.poll(() => eventsNamed(page, 'remix_complete')).toHaveLength(1);
  expect((await eventsNamed(page, 'remix_complete'))[0][2]).toMatchObject({
    source_type: 'formula',
    source_id: 'mandelbrot',
    completion_surface: 'explore_render',
  });
  expect(await eventsNamed(page, 'creator_change')).toHaveLength(0);
  expect(await eventsNamed(page, 'creator_loop_complete')).toHaveLength(0);

  await page.setViewportSize({ width: 1200, height: 720 });
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', {
    timeout: 30_000,
  });
  expect(await eventsNamed(page, 'creator_change')).toHaveLength(0);
  expect(await eventsNamed(page, 'creator_loop_complete')).toHaveLength(0);

  await canvas.hover();
  await page.mouse.wheel(0, -300);
  await expect(hint).toBeVisible({ timeout: 30_000 });
  await hint.getByRole('button', { name: 'Dismiss tip' }).click();
  await expect(hint).toHaveCount(0);
  await expect.poll(() => eventsNamed(page, 'creator_loop_complete'), {
    timeout: 30_000,
  }).toHaveLength(1);

  const [completion] = await eventsNamed(page, 'creator_loop_complete');
  expect(completion[2]).toMatchObject({
    surface: 'explore',
    change_id: 1,
    change_type: 'viewport',
    traffic_class: 'automation',
    traffic_type: 'internal',
  });

  await page.getByRole('button', { name: 'Reset Artwork' }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', { timeout: 30_000 });
  await expect(hint).toHaveCount(0);

  await page.getByRole('button', { name: 'Reset Artwork' }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', {
    timeout: 30_000,
  });
  expect(await eventsNamed(page, 'creator_change')).toHaveLength(0);

  await canvas.hover();
  await page.mouse.wheel(0, -300);
  await expect(hint).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', {
    timeout: 30_000,
  });
  expect(await eventsNamed(page, 'creator_loop_complete')).toHaveLength(1);

  await page.reload();
  await expect(hint).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', {
    timeout: 30_000,
  });
  expect(await eventsNamed(page, 'creator_loop_complete')).toHaveLength(1);
});

test('mobile output hint works without analytics or storage and stays in the inspector', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('denied'); } });
  });
  await page.goto('/en/explore');
  const canvas = page.getByTestId('fractal-canvas');
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', { timeout: 30_000 });
  const hint = page.getByTestId('output-hint');
  await expect(hint).toHaveCount(0);
  await canvas.hover();
  await page.mouse.wheel(0, -300);
  await expect(hint).toBeVisible({ timeout: 30_000 });
  await hint.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  expect((await hint.boundingBox())!.y).toBeGreaterThanOrEqual(box!.y + box!.height - 1);
  await hint.getByRole('button').click();
  await canvas.hover();
  await page.mouse.wheel(0, 300);
  await expect(canvas).toHaveAttribute('data-render-status', 'ready');
  await expect(hint).toHaveCount(0);
});
