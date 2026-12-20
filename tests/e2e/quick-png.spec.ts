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
