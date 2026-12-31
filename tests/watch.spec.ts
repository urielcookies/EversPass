import { expect, getFile, test } from './site';

test('a button shows only the video, and the controls go away while it plays', async ({ page }) => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[data-row="video"] [data-clip]')).toHaveCount(1);
  // On a computer's first page the files are where the video is
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const canvas = page.getByLabel('Video preview');
  const before = (await canvas.boundingBox())!.width;

  const open = page.getByRole('button', { name: 'See only the video' });
  await open.click();
  const bar = page.locator('[data-watch-bar]');
  await expect(bar).toBeVisible();
  await expect(page.locator('[data-video-tools]')).toBeHidden();
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThanOrEqual(before);

  await bar.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 6_000 });
  await canvas.click({ position: { x: 40, y: 40 } });
  await expect(bar).toHaveCSS('opacity', '1');

  await bar.getByRole('button', { name: 'Back to editing' }).click();
  await expect(bar).toHaveCount(0);
  await expect(open).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
});
