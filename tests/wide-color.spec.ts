import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const openTab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();
/** The middle of the picture, so a change of color shows. */
const readPicture = (page: Page) =>
  page.locator('[data-editor-area] canvas').first().evaluate((canvas: HTMLCanvasElement) => {
    const small = new OffscreenCanvas(8, 8).getContext('2d')!;
    small.drawImage(canvas, 0, 0, 8, 8);
    return [...small.getImageData(0, 0, 8, 8).data].join();
  });

test('on a computer every group of tools shows, and the wheels and curves are next to the video', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Only computers have room for it');
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles([getFile('photo.jpg'), getFile('clip.mp4')]);
  await expect(page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first()).toBeVisible();
  const tools = page.locator('[data-work-tools]');
  const values = page.getByRole('complementary', { name: 'Every value' });

  await openTab(page, 'Edit');
  for (const name of ['Add', 'Cut', 'Effects', 'Sound']) {
    await expect(tools.getByRole('region', { name, exact: true })).toBeVisible();
  }
  await expect(tools.getByRole('button', { name: 'Mute clips' })).toBeInViewport({ ratio: 1 });

  await openTab(page, 'Color');
  for (const name of ['Match', 'Adjust', 'Look']) {
    await expect(tools.getByRole('region', { name, exact: true })).toBeVisible();
  }
  await expect(tools.getByRole('button', { name: 'Base LUT' })).toBeInViewport({ ratio: 1 });
  await expect(tools.getByRole('button', { name: 'Wheels' })).toHaveCount(0);

  // A wheel changes the whole video
  const before = await readPicture(page);
  const wheel = values.getByRole('slider', { name: 'Midtones', exact: true });
  const round = (await wheel.boundingBox())!;
  await page.mouse.click(round.x + round.width * 0.8, round.y + round.height / 2);
  await expect.poll(() => readPicture(page)).not.toBe(before);
  const warm = await readPicture(page);

  // A tap on the curve puts a point right there, also though the curve is wider than tall
  const curve = values.getByRole('img', { name: 'Curve from dark to bright' });
  const box = (await curve.boundingBox())!;
  await expect(curve).toBeInViewport({ ratio: 0.99 });
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.25);
  await expect(curve.locator('circle')).toHaveCount(3);
  const point = (await curve.locator('circle').nth(1).boundingBox())!;
  expect(Math.abs(point.x + point.width / 2 - (box.x + box.width * 0.5))).toBeLessThan(2);
  expect(Math.abs(point.y + point.height / 2 - (box.y + box.height * 0.25))).toBeLessThan(2);
  await expect.poll(() => readPicture(page)).not.toBe(warm);
  await values.getByRole('button', { name: 'Make it straight again' }).click();
  await expect.poll(() => readPicture(page)).toBe(warm);

  // For one clip they are there too, and a part of the picture has only its own values
  await page.getByRole('button', { name: 'This clip', exact: true }).click();
  await expect(values.getByText('Color wheels', { exact: true })).toBeVisible();
  await expect(values.getByText('Color steps', { exact: true }).first()).toBeAttached();
  await page.getByRole('button', { name: 'Pick a thing', exact: true }).click();
  await expect(values.getByText('Color wheels', { exact: true })).toHaveCount(0);

  // The search brings them back
  await page.getByRole('button', { name: 'Find a tool' }).click();
  await page.getByRole('textbox', { name: 'Find a tool' }).fill('curves');
  await page.keyboard.press('Enter');
  await expect(values.getByRole('img', { name: 'Curve from dark to bright' })).toBeInViewport();

  // With less room they open from buttons
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(values.getByText('Color wheels', { exact: true })).toHaveCount(0);
  await tools.getByRole('button', { name: 'Wheels' }).click();
  await expect(page.getByRole('slider', { name: 'Midtones', exact: true })).toBeVisible();
});
