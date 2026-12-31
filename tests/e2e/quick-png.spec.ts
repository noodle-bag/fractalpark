import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

for (const [width, height] of [[390, 844], [1366, 768]]) {
  test(`anonymous quick PNG matches the canvas at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname.startsWith('/api/creation/')) {
        return route.abort();
      }
      return route.continue();
    });
    await page.goto('/en/explore');
    const quick = page.getByTestId('quick-png');
    const button = quick.getByRole('button', { name: 'Download PNG' });
    await expect(button).toBeEnabled({ timeout: 45_000 });
    await button.scrollIntoViewIfNeeded();
    const dimensions = await page.getByTestId('fractal-canvas').evaluate(canvas => {
      const { clientWidth: w, clientHeight: h } = canvas;
      const long = Math.round(540 * Math.max(w, h) / Math.min(w, h)) * 2;
      return w > h ? [long, 1080] : [1080, long];
    });
    await expect(quick).toContainText(dimensions.join(' × '));
    const downloads: string[] = [];
    page.on('download', download => downloads.push(download.suggestedFilename()));
    const pending = page.waitForEvent('download', { timeout: 85_000 });
    await button.evaluate(element => {
      (element as HTMLButtonElement).click();
      (element as HTMLButtonElement).click();
    });
    const download = await pending;
    expect(download.suggestedFilename()).toMatch(/\.png$/);
    const bytes = await readFile(await download.path());
    expect(await page.evaluate(async base64 => {
      const blob = await (await fetch('data:image/png;base64,' + base64)).blob();
      const image = await createImageBitmap(blob);
      const size = [image.width, image.height];
      image.close();
      return size;
    }, bytes.toString('base64'))).toEqual(dimensions);
    expect(downloads).toHaveLength(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(button).toBeEnabled();
  });
}

test('losing WebGL after drawing prevents a blank download and allows one retry', async ({ page }) => {
  test.setTimeout(120_000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname.startsWith('/api/')) {
      return route.abort();
    }
    return route.continue();
  });
  await page.goto('/en/explore');
  const quick = page.getByTestId('quick-png');
  const button = quick.getByRole('button', { name: 'Download PNG' });
  await expect(button).toBeEnabled({ timeout: 45_000 });
  const downloads: string[] = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await page.evaluate(() => {
    const proto = WebGLRenderingContext.prototype;
    const draw = proto.drawArrays;
    proto.drawArrays = function (...args) {
      draw.apply(this, args);
      if (!(this.canvas instanceof HTMLCanvasElement) || this.canvas.isConnected) return;
      proto.drawArrays = draw;
      this.getExtension('WEBGL_lose_context')!.loseContext();
    };
  });
  await button.click();
  await expect(quick).toContainText('Rendering failed', { timeout: 45_000 });
  expect(downloads).toHaveLength(0);
  const retry = page.waitForEvent('download', { timeout: 60_000 });
  await button.click();
  await retry;
  await expect(quick).toContainText('Download sent');
  expect(downloads).toHaveLength(1);
});

test('guide Remix allows cancellation during decode, then a single successful retry', async ({ page }) => {
  test.setTimeout(150_000);
  await page.route(url => !['localhost', '127.0.0.1'].includes(url.hostname), route => route.abort());
  await page.addInitScript(() => {
    window.gtag = (command, name, params) => {
      if (command !== 'event') return;
      const events = JSON.parse(sessionStorage.getItem('events') ?? '[]');
      sessionStorage.setItem('events', JSON.stringify([...events, [name, params]]));
    };
  });
  await page.goto('/en/formulas/mandelbrot');
  await page.getByRole('link', { name: 'Remix in Explorer' }).click();
  const canvas = page.getByTestId('fractal-canvas');
  await expect(canvas).toHaveAttribute('data-render-status', 'ready', { timeout: 45_000 });
  await canvas.hover();
  await page.mouse.wheel(0, -240);
  await expect(page.getByTestId('output-hint')).toBeVisible({ timeout: 30_000 });
  const quick = page.getByTestId('quick-png');
  const download = quick.getByRole('button', { name: 'Download PNG' });
  const downloads: string[] = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    window.createImageBitmap = async (...args: Parameters<typeof createImageBitmap>) => {
      if (args[0] instanceof Blob && args[0].type === 'image/png') {
        window.createImageBitmap = decode;
        document.body.dataset.decoding = 'true';
        await new Promise<void>(resolve => window.addEventListener('resume-decode', () => resolve(), { once: true }));
      }
      return decode(...args);
    };
  });
  await download.click();
  await expect(page.locator('body')).toHaveAttribute('data-decoding', 'true', { timeout: 55_000 });
  await quick.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(download).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event('resume-decode')));
  await expect(quick).toContainText('Canceled');
  const retry = page.waitForEvent('download', { timeout: 55_000 });
  await download.click();
  await retry;
  await expect(quick).toContainText('Download sent');
  expect(downloads).toHaveLength(1);
  const events: [string, { entry?: string; locale?: string; format?: string }][] = await page.evaluate(() => JSON.parse(sessionStorage.getItem('events') ?? '[]'));
  expect(events.filter(([, data]) => data?.entry === 'quick_png').map(([name]) => name))
    .toEqual(['export_entry_view', 'export_start', 'export_cancel', 'export_start', 'export_fractal']);
  expect(events.filter(([, data]) => data?.entry === 'quick_png').every(([, data]) => data.locale === 'en')).toBe(true);
  expect(events.find(([name]) => name === 'export_fractal')?.[1].format).toBe('png');
  expect(events.some(([name]) => name === 'export_workspace_open')).toBe(false);
});
