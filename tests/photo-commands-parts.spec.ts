import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { CommandAnswer, CommandCall } from '../src/lib/editor/commands';
import { expect, test } from './site';

interface Place {
  x: number;
  y: number;
}
type Color = [red: number, green: number, blue: number];

/** Blue on the left, orange on the right, and a black dot on the blue. */
const openPhoto = async (page: Page): Promise<void> => {
  // Without it nothing is downloaded, and the commands have to say what to use instead
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto('/editor');
  const photo = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1600, 1200);
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'rgb(60 90 160)';
    context.fillRect(0, 0, 800, 1200);
    context.fillStyle = 'rgb(200 140 80)';
    context.fillRect(800, 0, 800, 1200);
    context.fillStyle = 'black';
    context.arc(400, 900, 30, 0, Math.PI * 2);
    context.fill();
    return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()));
  });
  await expect(page.getByRole('button', { name: 'Choose photos' })).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'fields.png', mimeType: 'image/png', buffer: Buffer.from(photo) });
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
};

const run = (page: Page, ...calls: CommandCall[]): Promise<CommandAnswer> => page.evaluate((list) => window.photoCommands!.run(list), calls);

const getData = (answer: CommandAnswer, index = 0): Record<string, unknown> => {
  if (!answer.ok) {
    throw new Error(answer.error);
  }
  return answer.results[index].data ?? {};
};

const getError = (answer: CommandAnswer): string => (answer.ok ? '' : answer.error);

const readColors = (page: Page, picture: Buffer, places: Place[]): Promise<Color[]> =>
  page.evaluate(
    async ([base64, spots]) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return spots.map(({ x, y }) => Array.from(context.getImageData(x * bitmap.width, y * bitmap.height, 1, 1).data.slice(0, 3)) as [number, number, number]);
    },
    [picture.toString('base64'), places] as const,
  );

const readDownload = async (page: Page, ...places: Place[]): Promise<Color[]> => {
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  return readColors(page, await readFile(await (await waiting).path()), places);
};

const isClose = (a: Color, b: Color, reach: number): boolean => a.every((value, channel) => Math.abs(value - b[channel]) <= reach);

/** What people would get, after making sure that they see the same on the screen. */
const readPhoto = async (page: Page, ...places: Place[]): Promise<Color[]> => {
  const saved = await readDownload(page, ...places);
  await expect
    .poll(async () => {
      const shown = await readColors(page, await page.getByRole('img', { name: 'Photo preview' }).screenshot(), places);
      return shown.every((color, index) => isClose(color, saved[index], 12));
    })
    .toBe(true);
  return saved;
};

const LEFT = { x: 0.25, y: 0.3 };
const RIGHT = { x: 0.75, y: 0.3 };
const BOTTOM_LEFT = { x: 0.08, y: 0.92 };
const DOT = { x: 0.25, y: 0.75 };
const brighten = (mask = 'last'): CommandCall => ({ name: 'change_mask', input: { mask, sliders: { exposure: 1 } } });

test('the list of commands says what each one does and takes', async ({ page }) => {
  await openPhoto(page);
  const commands = await page.evaluate(() => window.photoCommands!.list());
  expect(new Set(commands.map(({ name }) => name)).size).toBe(22);
  commands.forEach(({ description, parameters }) => {
    expect(description.length).toBeGreaterThan(20);
    expect(parameters).toMatchObject({ type: 'object', additionalProperties: false });
  });
  // Every request to an AI carries all of it
  expect(JSON.stringify(commands).length).toBeLessThan(24_000);
});

test('a circle and its slider change one part, and the undo button takes the whole list back', async ({ page }) => {
  await openPhoto(page);
  const before = await readPhoto(page, LEFT, RIGHT);
  const answer = await run(page, { name: 'add_mask', input: { kind: 'circle', center: LEFT, width: 0.3, height: 0.3, softness: 10 } }, brighten());
  expect(getData(answer).mask).toMatch(/^mask-/);

  const [left, right] = await readPhoto(page, LEFT, RIGHT);
  expect(left[2]).toBeGreaterThan(before[0][2] + 30);
  expect(isClose(right, before[1], 2)).toBe(true);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  const after = await readPhoto(page, LEFT, RIGHT);
  expect(isClose(after[0], before[0], 2)).toBe(true);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('a gradient, a color and a brightness mask reach what they should', async ({ page }) => {
  await openPhoto(page);
  const places = [LEFT, RIGHT, BOTTOM_LEFT];
  const before = await readPhoto(page, ...places);
  const shapes: { input: Record<string, unknown>; changed: boolean[] }[] = [
    { input: { kind: 'gradient', from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.7 } }, changed: [true, true, false] },
    { input: { kind: 'color', place: RIGHT, range: 10, softness: 0 }, changed: [false, true, false] },
    { input: { kind: 'brightness', darkest: 5, brightest: 45, softness: 0 }, changed: [true, false, true] },
  ];
  for (const { input, changed } of shapes) {
    getData(await run(page, { name: 'add_mask', input }, brighten()));
    const now = await readPhoto(page, ...places);
    expect(now.map((color, index) => !isClose(color, before[index], 8))).toEqual(changed);
    getData(await run(page, { name: 'undo' }));
  }
});

test('a mask can be painted, erased, turned around, shown and deleted', async ({ page }) => {
  await openPhoto(page);
  const before = await readPhoto(page, LEFT, RIGHT);
  const painted = await run(page, { name: 'paint_mask', input: { points: [LEFT, RIGHT], size: 0.1, softness: 0 } }, { name: 'change_mask', input: { mask: 'last', sliders: { saturation: -100 } } });
  const { mask } = getData(painted);
  const isGray = ([red, , blue]: Color): boolean => Math.abs(red - blue) < 12;
  expect((await readPhoto(page, LEFT, RIGHT)).map(isGray)).toEqual([true, true]);

  getData(await run(page, { name: 'paint_mask', input: { mask, points: [RIGHT], size: 0.2, softness: 0, erase: true } }));
  const erased = await readPhoto(page, LEFT, RIGHT);
  expect(erased.map(isGray)).toEqual([true, false]);
  expect(isClose(erased[1], before[1], 2)).toBe(true);

  getData(await run(page, { name: 'change_mask', input: { mask, inverted: true } }));
  expect((await readPhoto(page, LEFT, RIGHT)).map(isGray)).toEqual([false, true]);

  const shown = await page.evaluate(async (id) => {
    const answer = await window.photoCommands!.run([{ name: 'show_mask', input: { mask: id } }]);
    const picture = answer.ok ? answer.results[0].picture : undefined;
    const { width, height } = await createImageBitmap(picture!);
    return Math.max(width, height);
  }, mask);
  // The shape of the photo with as many pixels as an AI looks at
  expect(shown).toBe(1501);

  getData(await run(page, { name: 'delete_mask', input: { mask } }));
  expect(isClose((await readPhoto(page, LEFT))[0], before[0], 2)).toBe(true);
});

test('a new color goes on what was painted, and not on a circle', async ({ page }) => {
  await openPhoto(page);
  const recolor = { name: 'change_mask', input: { mask: 'last', sliders: { newHue: 30 } } };
  getData(await run(page, { name: 'paint_mask', input: { points: [LEFT], size: 0.2, softness: 0 } }, recolor));
  const [[red, , blue]] = await readPhoto(page, LEFT);
  expect(red).toBeGreaterThan(blue + 40);

  expect(getError(await run(page, { name: 'add_mask', input: { kind: 'circle', center: RIGHT, width: 0.2, height: 0.2 } }, recolor))).toContain('select_object or paint_mask');
});

test('a spot is removed, from a place of choice too, and comes back', async ({ page }) => {
  await openPhoto(page);
  const isBlue = ([, , blue]: Color): boolean => blue > 130;
  expect((await readPhoto(page, DOT)).map(isBlue)).toEqual([false]);

  const { spot } = getData(await run(page, { name: 'remove_spot', input: { points: [DOT], size: 0.06 } }));
  expect((await readPhoto(page, DOT)).map(isBlue)).toEqual([true]);
  getData(await run(page, { name: 'restore_spot', input: { spot } }));
  expect((await readPhoto(page, DOT)).map(isBlue)).toEqual([false]);

  getData(await run(page, { name: 'remove_spot', input: { points: [DOT], size: 0.06, copyFrom: LEFT } }));
  expect((await readPhoto(page, DOT)).map(isBlue)).toEqual([true]);
  expect(getError(await run(page, { name: 'remove_spot', input: { points: [DOT], size: 0.06, copyFrom: { x: 0.26, y: 0.75 } } }))).toContain('too close to the spot');
});

test('places mean the photo as it looks now, also after a quarter turn and a crop', async ({ page }) => {
  await openPhoto(page);
  // Clockwise, so the blue half is on top
  getData(await run(page, { name: 'straighten_photo', input: { turn: 'right' } }));
  const top = { x: 0.3, y: 0.2 };
  const bottom = { x: 0.3, y: 0.8 };
  const before = await readPhoto(page, top, bottom);
  expect(before[0][2]).toBeGreaterThan(before[0][0]);
  expect(before[1][0]).toBeGreaterThan(before[1][2]);

  // Flat and wide as it looks now, so it only fits when its sides turned along
  getData(await run(page, { name: 'add_mask', input: { kind: 'circle', center: { x: 0.5, y: 0.2 }, width: 0.9, height: 0.1, softness: 0 } }, brighten()));
  const after = await readPhoto(page, top, { x: 0.5, y: 0.4 }, bottom);
  expect(after[0][2]).toBeGreaterThan(before[0][2] + 30);
  expect(isClose(after[1], before[0], 3)).toBe(true);
  expect(isClose(after[2], before[1], 3)).toBe(true);
});

test('wrong input says what to do and changes nothing, not even the right part of a list', async ({ page }) => {
  await openPhoto(page);
  const circle = { name: 'add_mask', input: { kind: 'circle', center: LEFT, width: 0.3, height: 0.3 } };
  const mistakes: { calls: CommandCall[]; says: string }[] = [
    { calls: [circle, brighten('mask-nope')], says: 'The masks are: mask-' },
    { calls: [circle, { name: 'change_mask', input: { mask: 'last', sliders: { exposure: 9 } } }], says: '"sliders.exposure" must be a number from -5 to 5. Got 9.' },
    { calls: [circle, { name: 'change_mask', input: { mask: 'last', sliders: { exposure: '1' } } }], says: 'Got "1".' },
    { calls: [circle, { name: 'change_mask', input: { mask: 'last', sliders: { glow: 10 } } }], says: 'Use only: exposure' },
    { calls: [circle, { name: 'change_mask', input: { mask: 'last' } }], says: 'Nothing to change' },
    { calls: [circle, { name: 'undo' }], says: 'Use undo alone' },
    { calls: [{ name: 'add_mask', input: { kind: 'circle', center: LEFT } }], says: 'Missing: width, height' },
    { calls: [{ name: 'add_mask', input: { kind: 'gradient', from: LEFT, to: RIGHT, range: 5 } }], says: '"range" does not belong to a gradient' },
    { calls: [{ name: 'add_mask', input: { kind: 'brightness', darkest: 80, brightest: 20 } }], says: 'must be lower' },
    { calls: [{ name: 'add_mask', input: { kind: 'circle', center: { x: 1.2, y: 0 }, width: 1, height: 1 } }], says: '"center.x" must be a number from 0 to 1' },
    { calls: [{ name: 'paint_mask', input: { points: [], size: 0.1 } }], says: 'a list with 1 to 60 entries' },
    { calls: [{ name: 'paint_mask', input: { points: [LEFT], size: 0.1, erase: true } }], says: '"erase" needs "mask"' },
    { calls: [{ name: 'delete_mask', input: { mask: 'last' } }], says: 'no masks yet' },
    { calls: [{ name: 'restore_spot', input: { spot: 'x' } }], says: 'Nothing was removed' },
    { calls: [{ name: 'select_object', input: { on: [LEFT] } }], says: 'Use add_mask with a circle' },
    { calls: [{ name: 'make_pretty' }], says: 'There is no command "make_pretty". Use one of: ' },
    { calls: [], says: 'Give a list of 1 to 30' },
    { calls: [null as unknown as CommandCall], says: 'There is no command' },
  ];
  for (const { calls, says } of mistakes) {
    expect(getError(await run(page, ...calls))).toContain(says);
  }
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('a photo takes eight masks, and the ninth is refused', async ({ page }) => {
  await openPhoto(page);
  const circle = { name: 'add_mask', input: { kind: 'circle', center: LEFT, width: 0.1, height: 0.1 } };
  getData(await run(page, ...Array.from({ length: 8 }, () => circle)));
  expect(getError(await run(page, circle))).toContain('Use delete_mask first');
});

test('undo takes back only what the commands did, never what the person did', async ({ page }) => {
  await openPhoto(page);
  const before = await readPhoto(page, LEFT);
  expect(getError(await run(page, { name: 'undo' }))).toContain('nothing of yours');
  getData(await run(page, { name: 'add_mask', input: { kind: 'circle', center: LEFT, width: 0.3, height: 0.3 } }, brighten()));
  getData(await run(page, brighten()));
  const mine = await readPhoto(page, LEFT);

  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: /^Crop/ }).click();
  expect(getError(await run(page, brighten()))).toContain('cropping right now');
  await page.getByRole('button', { name: 'Flip left to right', exact: true }).locator('visible=true').click();
  await page.getByRole('button', { name: 'Done', exact: true }).locator('visible=true').click();
  expect(getError(await run(page, { name: 'undo' }))).toContain('made by the person');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect(isClose((await readPhoto(page, LEFT))[0], mine[0], 2)).toBe(true);
  getData(await run(page, { name: 'undo' }));
  const after = await readPhoto(page, LEFT);
  expect(isClose(after[0], before[0], 2)).toBe(true);
});
