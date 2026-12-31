import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { expect, getFile, test } from './site';

type Rgb = [number, number, number];

const makeVideo = async (page: Page): Promise<void> => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  const clip = page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first();
  await expect(clip).toBeVisible();
  await clip.click();
};

const openPart = async (page: Page, words: string): Promise<void> => {
  await page.getByRole('button', { name: 'Find a tool' }).click();
  await page.getByRole('textbox', { name: 'Find a tool' }).fill(words);
  await page.keyboard.press('Enter');
};

const type = async (page: Page, name: string, text: string): Promise<Locator> => {
  await page.getByRole('button', { name: `${name}: type a number` }).first().click();
  const field = page.getByRole('textbox', { name, exact: true });
  await field.fill(text);
  await field.press('Enter');
  return page.getByRole('slider', { name, exact: true }).first();
};

/** Colors at places all over a picture, for comparing two of them. */
const readColors = (page: Page, base64: string, kind: 'image' | 'video'): Promise<Rgb[]> =>
  page.evaluate(
    async ([data, type]) => {
      const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: type === 'video' ? 'video/mp4' : 'image/png' }));
      const element = document.createElement(type === 'video' ? 'video' : 'img') as HTMLVideoElement & HTMLImageElement;
      element.src = url;
      await new Promise((resolve, reject) => {
        element.onload = resolve;
        element.onloadeddata = resolve;
        element.onerror = reject;
      });
      if (type === 'video') {
        // The first picture only shows after a seek
        element.currentTime = 0.01;
        await new Promise((resolve) => (element.onseeked = resolve));
      }
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [320, 180];
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(element, 0, 0, 320, 180);
      const colors: [number, number, number][] = [];
      for (let y = 15; y < 180; y += 30) {
        for (let x = 20; x < 320; x += 40) {
          const [r, g, b] = context.getImageData(x, y, 1, 1).data;
          colors.push([r, g, b]);
        }
      }
      return colors;
    },
    [base64, kind] as const,
  );

test('a clip can turn all the way around and get much larger, and the export looks the same', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1200, 'The values are next to the video there');
  await makeVideo(page);
  await openPart(page, 'position');
  await expect(await type(page, 'Straighten', '-135')).toHaveValue('-135');
  await expect(await type(page, 'Straighten', '999')).toHaveValue('180');
  await type(page, 'Straighten', '160');
  await expect(await type(page, 'Size', '2000')).toHaveValue('10');
  await type(page, 'Size', '130');
  await page.getByRole('button', { name: /^(Select nothing|Whole video)$/ }).first().click();
  await page.waitForTimeout(800);
  const preview = await readColors(page, (await page.getByLabel('Video preview').first().screenshot()).toString('base64'), 'image');

  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Export' }).click();
  await page.getByRole('button', { name: 'Make video' }).click();
  await expect(page.getByRole('dialog', { name: 'Your video is ready' })).toBeVisible({ timeout: 40_000 });
  const waiting = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Download' }).click();
  const exported = await readColors(page, (await readFile(await (await waiting).path())).toString('base64'), 'video');
  const apart = preview.map((color, index) => Math.max(...color.map((value, part) => Math.abs(value - exported[index][part])))).sort((one, other) => one - other);
  // Edges between colors are never exactly the same after a video was packed, and Linux makes strong colors a bit darker
  expect(apart[Math.floor(apart.length * 0.8)]).toBeLessThan(45);
});

test('speed, volume and light have more room, and it stays after a reload', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1200, 'The values are next to the video there');
  await makeVideo(page);
  await openPart(page, 'volume');
  await expect(await type(page, 'Volume', '400')).toHaveValue('4');
  await openPart(page, 'speed');
  await expect(await type(page, 'Exact speed', '99')).toHaveValue('16');
  await expect(await type(page, 'Exact speed', '0,05')).toHaveValue('0.05');
  await expect(await type(page, 'Exact speed', '16')).toHaveValue('16');
  await page.waitForTimeout(1200);
  await page.reload();
  const clip = page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first();
  await clip.click();
  await openPart(page, 'speed');
  await expect(page.getByRole('slider', { name: 'Exact speed' })).toHaveValue('16');
  // This fast it has no sound at all
  await type(page, 'Exact speed', '1');
  await openPart(page, 'volume');
  await expect(page.getByRole('slider', { name: 'Volume', exact: true })).toHaveValue('4');
});

test('all keyframes of one value can go at once, and the others stay', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1200, 'The values are next to the video there');
  await makeVideo(page);
  await openPart(page, 'volume');
  const removeAll = page.getByRole('button', { name: 'Volume: Remove all keyframes' });
  await expect(removeAll).toHaveCount(0);
  await page.getByRole('button', { name: 'Volume: Add a keyframe' }).click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(await type(page, 'Volume', '50')).toHaveValue('0.5');
  await openPart(page, 'blur');
  await page.getByRole('button', { name: 'Blur: Add a keyframe' }).click();
  await openPart(page, 'volume');
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/keys-1440.png` });
  }
  await removeAll.click();
  await expect(removeAll).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Volume', exact: true })).toHaveValue('0.5');
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(removeAll).toBeVisible();
  await removeAll.click();
  await openPart(page, 'blur');
  await expect(page.getByRole('button', { name: 'Blur: Remove all keyframes' })).toBeVisible();
});

test('the size of a clip has its own row in Simple, with a number', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Simple has small trays there');
  await makeVideo(page);
  await openPart(page, 'position');
  const dial = page.getByRole('slider', { name: 'Size', exact: true });
  await expect(dial).toBeInViewport();
  expect((await dial.boundingBox())!.width).toBeGreaterThan(300);
  const bar = page.getByRole('navigation', { name: 'Editing tools' });
  const expectAbove = async () => {
    const { y, height } = (await dial.boundingBox())!;
    expect(y + height).toBeLessThanOrEqual((await bar.boundingBox())!.y + 1);
  };
  await expectAbove();
  // A short phone, or one with the browser's own bars
  await page.setViewportSize({ width: 390, height: 600 });
  await expect(dial).toBeInViewport();
  await expectAbove();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(await type(page, 'Size', '150')).toHaveValue('1.5');
  if (process.env.LOOK) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.LOOK}/tray-390.png` });
  }
});
