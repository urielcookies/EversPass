import type { Page } from '@playwright/test';
import { addSwap, getStages, showBefore } from '../src/lib/videoEditor/colorSteps';
import { fromHex, getRisk, getSwapTable, makeSwap, toHex, USUAL_SWAP } from '../src/lib/videoEditor/colorSwap';
import { getVersionFor } from '../src/lib/videoEditor/convertProject';
import { createReel, getVideoClips } from '../src/lib/videoEditor/timeline';
import { toTicks, type ColorStep, type Media, type Rgb } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

const WALL = '#3f6fa8';
const swap = { from: fromHex(WALL), to: fromHex('#b9603f'), ...USUAL_SWAP };
const paint = (color: string) => toHex(makeSwap(swap)(fromHex(color)));
const getLight = ([red, green, blue]: Rgb) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
const isNear = (one: string, other: string, by = 0.02) => fromHex(one).every((value, index) => Math.abs(value - fromHex(other)[index]) < by);

test.describe('one color turns into another', () => {
  test('the chosen color becomes exactly the new one', () => {
    expect(isNear(paint(WALL), '#b9603f', 0.01)).toBe(true);
  });

  test('other colors stay as they are', () => {
    for (const color of ['#e0ac8a', '#8d5a3c', '#ffffff', '#808080', '#000000', '#4c9a4c', '#c23b3b']) {
      expect(paint(color)).toBe(color);
    }
  });

  test('shadows and light on the wall stay', () => {
    const [shade, wall, sun] = ['#2f547f', WALL, '#5583bd'].map((color) => getLight(fromHex(paint(color))));
    expect(shade).toBeLessThan(wall - 0.05);
    expect(sun).toBeGreaterThan(wall + 0.03);
    // All of them are the new color, with more red than blue
    ['#2f547f', '#5583bd'].forEach((color) => {
      const [red, , blue] = fromHex(paint(color));
      expect(red).toBeGreaterThan(blue + 0.15);
    });
  });

  test('a white wall can get a color, and black stays black', () => {
    const white = makeSwap({ from: fromHex('#dcdad6'), to: fromHex('#a3c7dc'), ...USUAL_SWAP });
    expect(isNear(toHex(white(fromHex('#dcdad6'))), '#a3c7dc', 0.01)).toBe(true);
    expect(toHex(white(fromHex('#101010')))).toBe('#101010');
    expect([getRisk(fromHex('#dcdad6')), getRisk(fromHex('#d9a98a')), getRisk(fromHex(WALL))]).toEqual(['gray', 'skin', null]);
  });

  test('dark gray turns green without the rest of a gray street', () => {
    const hat = makeSwap({ from: fromHex('#2b2b2b'), to: fromHex('#5f8a5a'), ...USUAL_SWAP });
    const [, green, blue] = hat(fromHex('#2b2b2b'));
    expect(green).toBeGreaterThan(blue + 0.1);
    ['#8a8a8a', '#a8a6a2', '#d0d0d0'].forEach((color) => expect(toHex(hat(fromHex(color)))).toBe(color));
  });

  test('more similar colors change with a larger reach, and nothing without a new color', () => {
    const cyan = '#3f97a8';
    expect(toHex(makeSwap({ ...swap, reach: 0 })(fromHex(cyan)))).toBe(cyan);
    expect(toHex(makeSwap({ ...swap, reach: 1 })(fromHex(cyan)))).not.toBe(cyan);
    expect(toHex(makeSwap({ ...swap, to: undefined })(fromHex(WALL)))).toBe(WALL);
    expect(getSwapTable({ ...swap })).toBe(getSwapTable({ ...swap }));
  });
});

test.describe('as a color step', () => {
  const file = { id: 'a', kind: 'video', name: 'a.mp4', duration: toTicks(4), width: 1920, height: 1080 } as Media;
  const video = createReel('landscape', [file]);
  const [{ id }] = getVideoClips(video);
  const none = { log: undefined, camera: undefined, getCameraLut: () => null, findLut: () => null, getValues: () => null };
  const painted = addSwap(video, id, 'paint', swap.from, undefined);

  test('it only does something once there is a new color, and videos without one are saved as before', () => {
    const [clip] = getVideoClips(painted);
    expect(clip.steps).toEqual([{ id: 'paint', kind: 'swap', isAfter: undefined, swap: { from: swap.from, ...USUAL_SWAP } }]);
    expect(getStages(painted, clip, none)).toEqual([]);
    const done = { ...clip, steps: [{ id: 'paint', kind: 'swap' as const, swap }] };
    expect(getStages(painted, done, none)).toHaveLength(1);
    expect([getVersionFor(video), getVersionFor(painted)]).toEqual([1, 3]);
  });

  test('while a color is chosen, this step and everything after it are off', () => {
    const steps: ColorStep[] = [{ id: 'one', kind: 'adjust' }, { id: 'paint', kind: 'swap', swap }, { id: 'two', kind: 'adjust' }];
    const all = { ...video, steps: [{ id: 'three', kind: 'adjust' as const }], clips: video.clips.map((clip) => ({ ...clip, steps })) };
    const before = showBefore(all, id, 'paint', undefined);
    expect(getVideoClips(before)[0].steps?.map(({ isOff }) => isOff === true)).toEqual([false, true, true]);
    expect(before.steps?.[0].isOff).toBe(true);
    const fresh = showBefore(all, id, null, undefined);
    expect(getVideoClips(fresh)[0].steps?.some(({ isOff }) => isOff)).toBe(false);
    expect(fresh.steps?.[0].isOff).toBe(true);
  });
});

/** The color of the preview at a place, from 0 to 1. */
const readPreview = (page: Page, x: number, y: number) =>
  page.getByLabel('Video preview').evaluate(
    (canvas, [across, down]) => {
      const source = canvas as HTMLCanvasElement;
      const small = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
      const context = small.getContext('2d')!;
      context.drawImage(source, Math.round(across * source.width), Math.round(down * source.height), 1, 1, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    },
    [x, y],
  );

test('someone taps a color in the picture, chooses the new one, and can undo it', async ({ page }) => {
  const { width, height } = page.viewportSize()!;
  test.skip(width < height, 'Pro needs a phone or tablet held sideways');
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.getByRole('region', { name: 'Timeline' }).locator('[aria-label^="clip.mp4,"]')).toHaveCount(1);
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Color', exact: true }).click();
  const panel = page.locator('[data-tool-panel]');
  await panel.getByRole('button', { name: 'Pick a thing', exact: true }).click();
  const picker = page.locator('[data-part-picker]');
  await expect(picker).toBeVisible();
  // The green bar, below the line that goes across
  const [green, red] = [[0.2, 0.6], [0.06, 0.6]] as const;
  const [greenBefore, redBefore] = [await readPreview(page, ...green), await readPreview(page, ...red)];
  expect(greenBefore[1]).toBeGreaterThan(greenBefore[2] + 80);
  const box = (await picker.boundingBox())!;
  await page.mouse.click(box.x + box.width * green[0], box.y + box.height * green[1]);
  // One tap is enough. Nothing can be selected here, so it is about the color
  await expect(panel.getByRole('heading', { name: 'This color' })).toBeVisible();
  await expect(page.locator('[data-color-picker]')).toHaveCount(0);
  const purple = panel.getByRole('button', { name: 'Purple', exact: true });
  await expect(purple).toBeInViewport();
  await purple.click();
  await expect.poll(async () => { const [r, g, b] = await readPreview(page, ...green); return b > g && r > g; }).toBe(true);
  // Every value makes a new table, and old ones go away
  const similar = panel.getByRole('slider', { name: /^Similar colors too/ });
  for (let step = 1; step <= 12; step += 1) {
    await similar.fill(String(step / 40));
  }
  await expect.poll(async () => { const [r, g, b] = await readPreview(page, ...green); return b > g && r > g; }).toBe(true);
  const redAfter = await readPreview(page, ...red);
  redAfter.forEach((value, index) => expect(Math.abs(value - redBefore[index])).toBeLessThan(6));
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/swap-${width}.png` });
  }
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => { const [, g, b] = await readPreview(page, ...green); return g > b + 80; }).toBe(true);
});
