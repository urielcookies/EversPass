import { expect, test } from './site';

for (const { address, title } of [
  { address: '/editor', title: 'Photo Editor' },
  { address: '/video-editor', title: 'Video Editor' },
]) {
  test(`${title} opens without internet after one visit`, async ({ page, context }) => {
    await page.goto(address);
    const heading = page.getByRole('heading', { level: 1, name: title });
    await expect(heading).toBeVisible();
    await expect
      .poll(() => page.evaluate(async (path) => Boolean(await caches.match(location.origin + path)), address), { timeout: 30_000 })
      .toBe(true);
    await page.waitForTimeout(2000);
    await context.setOffline(true);
    await page.reload();
    await expect(heading).toBeVisible();
  });
}
