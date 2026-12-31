import type { Locator, Page } from '@playwright/test';
import { expect, getFile, test } from './site';

/** Both clips look like they come from the same camera, which is what most people have. */
const MAIN = 'top-blue.mp4';
const TOP = 'top-red.mp4';

/** The colors of the video in the middle of the clip on top, and at the lower left of the main one. */
const getColors = (page: Page): Promise<string[]> =>
  page.locator('[data-editor-area] canvas').first().evaluate((canvas: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    Object.assign(copy, { width: 100, height: 100 });
    const context = copy.getContext('2d')!;
    context.drawImage(canvas, 0, 0, 100, 100);
    return [[74, 26], [10, 90]].map(([x, y]) => {
      const [red, , blue] = context.getImageData(x, y, 1, 1).data;
      return red > 150 ? 'red' : blue > 150 ? 'blue' : 'black';
    });
  });

/** Puts one file on top of another in a new video. */
const putOnTop = async (page: Page, main: string, top: string): Promise<void> => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile(main));
  await expect(page.locator('[data-row="video"] [data-clip]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Pro', exact: true }).click();
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.keyboard.press('Escape');

  const waiting = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'On top', exact: true }).first().click();
  await (await waiting).setFiles(getFile(top));
};

test('two clips from one camera show at the same time, also while the video plays', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'The same player everywhere');
  await putOnTop(page, MAIN, TOP);
  await expect.poll(() => getColors(page)).toEqual(['red', 'blue']);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Play', exact: true }).first().click();
  await page.waitForTimeout(700);
  const seen: string[] = [];
  while (await page.getByRole('button', { name: 'Pause', exact: true }).count()) {
    seen.push((await getColors(page)).join());
    await page.waitForTimeout(150);
  }
  expect([...new Set(seen)]).toEqual(['red,blue']);
});

test('the outline of a selected clip only shows where the clip is', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'The same outlines everywhere');
  await putOnTop(page, 'clip.mp4', 'photo.jpg');
  const outline = page.getByRole('group', { name: 'Drag to move it' });
  const expectOnlyThere = async (outline: Locator) => {
    await page.keyboard.press('Home');
    await expect(outline).toBeVisible();
    await page.keyboard.press('End');
    await expect(outline).toHaveCount(0);
    await page.keyboard.press('Home');
  };
  await expectOnlyThere(outline);

  // A normal clip has an outline of its own. The second one makes the video longer than the title
  await page.keyboard.press('Escape');
  const mains = page.locator('[data-row="video"] [data-clip]');
  await mains.first().click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).last().click();
  await expect(mains).toHaveCount(2);
  await mains.first().click();
  await expectOnlyThere(page.locator('[data-frame-box]'));

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Title', exact: true }).first().click();
  await page.getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill('Hi');
  await page.getByRole('button', { name: /^(Add it|Done)$/ }).click();
  await expectOnlyThere(outline);
});
