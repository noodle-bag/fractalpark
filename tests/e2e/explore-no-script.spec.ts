import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 640 } });

for (const locale of ['en', 'zh', 'pt', 'ko', 'ru', 'es', 'fr']) {
  test(`Explore has a readable fallback without scripts in ${locale}`, async ({ page }) => {
    const response = await page.goto('/' + locale + '/explore');
    expect(response?.status()).toBe(200);
    const help = page.locator('main section').filter({ hasText: 'JavaScript' });
    await expect(help).toBeVisible();
    await expect(help).toContainText('WebGL');
    await expect(help).toContainText('534');
    for (const destination of ['formulas', 'about']) {
      await expect(help.locator(`a[href="/${locale}/${destination}"]`)).toBeVisible();
    }
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
      'href', `https://www.fractalpark.com/${locale}/explore`,
    );
  });
}
