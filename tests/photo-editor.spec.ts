import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const choose = (page: Page, ...names: string[]) => page.locator('input[type="file"]').first().setInputFiles(names.map(getFile));

const start = async (page: Page, address = '/editor', title = 'Photo Editor'): Promise<void> => {
  await page.goto(address);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
};

const openPhoto = async (page: Page, name = 'photo.jpg'): Promise<void> => {
  await start(page);
  await choose(page, name);
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
};

const openTool = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

const getSlider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });

/** Downloads the photo, and measures what someone would really get. */
const download = async (page: Page) => {
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const file = await waiting;
  const data = (await readFile(await file.path())).toString('base64');
  const picture = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = new OffscreenCanvas(1, 1);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    const getRed = (x: number, y: number): number => {
      context.drawImage(bitmap, x, y, 1, 1, 0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[0];
    };
    return {
      width: bitmap.width,
      height: bitmap.height,
      red,
      green,
      blue,
      middleRed: getRed(bitmap.width / 2, bitmap.height / 2),
      cornerRed: getRed(bitmap.width - 4, bitmap.height - 4),
    };
  }, data);
  return { name: file.suggestedFilename(), ...picture };
};

test('the start screen says what it is and lets someone choose photos', async ({ page }) => {
  await start(page);
  await expect(page).toHaveTitle('Free Photo Editor for RAW and JPEG | EversPass');
  await expect(page.getByRole('button', { name: 'Choose photos' })).toBeInViewport();
});

test('the start screen is in Spanish', async ({ page }) => {
  await start(page, '/es/editor', 'Editor de fotos');
  await expect(page).toHaveTitle('Editor de fotos gratis para RAW y JPEG | EversPass');
});

test('a photo opens with every tool, and nothing is outside the screen', async ({ page }) => {
  await openPhoto(page);
  for (const name of ['Presets', 'Light', 'Color', 'Detail', 'Masks', 'Retouch', 'Crop']) {
    await expect(page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true })).toBeInViewport();
  }
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('a phone held sideways has room for the photo next to the tools', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone-sideways');
  // What is left between the bars of Safari
  await page.setViewportSize({ width: 750, height: 290 });
  await openPhoto(page);
  for (const tool of ['Light', 'Presets', 'Photos']) {
    await openTool(page, tool);
    const photo = (await page.locator('[data-editor-area]').boundingBox())!;
    expect(photo.height).toBeGreaterThan(150);
    expect(photo.width).toBeGreaterThan(400);
    const tools = (await page.locator(tool === 'Photos' ? '[data-editor-strip]' : '[data-editor-panel]').boundingBox())!;
    expect(tools.x).toBeGreaterThanOrEqual(photo.x + photo.width);
  }
});

test('a RAW photo opens and downloads as a JPEG', async ({ page }) => {
  await openPhoto(page, 'raw-photo.dng');
  const picture = await download(page);
  expect(picture.name).toBe('raw-photo-edited.jpg');
  expect(picture.width / picture.height).toBeCloseTo(4 / 3, 1);
});

test('the JPEG quality changes the file, is remembered, and is gone for PNG', async ({ page }) => {
  // A choice that no longer exists counts as High
  await page.goto('/settings');
  await page.evaluate(() => localStorage.setItem('everspass-download', JSON.stringify({ quality: 'best' })));
  await page.reload();
  const inSettings = page.getByRole('radiogroup', { name: 'JPEG quality' });
  await expect(inSettings.getByRole('radio', { name: 'High' })).toBeChecked();

  await openPhoto(page, SIDEWAYS_PHOTO);
  const openMenu = () => page.getByRole('button', { name: 'Size and file type' }).click();
  const pick = (name: RegExp) => page.getByRole('menuitemradio', { name }).click();
  const getFileSize = async (): Promise<number> => {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    return (await readFile(await (await waiting).path())).length;
  };

  await openMenu();
  await expect(page.getByRole('menuitemradio', { name: /^High/ })).toBeChecked();
  await page.keyboard.press('Escape');
  const high = await getFileSize();

  await openMenu();
  await pick(/^Small/);
  await page.keyboard.press('Escape');
  expect(await getFileSize()).toBeLessThan(high);

  await openMenu();
  await pick(/^PNG/);
  await expect(page.getByRole('menuitemradio', { name: /^Small/ })).toHaveCount(0);

  await page.goto('/settings');
  await expect(inSettings.getByRole('radio', { name: 'Small' })).toBeChecked();
});

/** 3000 x 4000 and saved on its side, like most upright photos from phones. Every corner has its own color. */
const SIDEWAYS_PHOTO = 'sideways-photo.jpg';

test('a large photo saved on its side downloads with every part in its place', async ({ page }) => {
  await openPhoto(page, SIDEWAYS_PHOTO);
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const data = (await readFile(await (await waiting).path())).toString('base64');
  const picture = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    const getColor = (x: number, y: number): string => {
      context.drawImage(bitmap, x, y, 1, 1, 0, 0, 1, 1);
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
      return [red, green, blue].map((value) => (value > 120 ? 1 : 0)).join('');
    };
    // Next to the corners, and on both sides of where the colors meet
    const colors = [100, 1300, 1500, 2900].map((x) => [100, 1700, 1900, 3900].map((y) => getColor(x, y)));
    return { width: bitmap.width, height: bitmap.height, colors };
  }, data);
  const [red, green, blue, yellow] = ['100', '010', '001', '110'];
  expect(picture).toEqual({
    width: 3000,
    height: 4000,
    colors: [
      [red, red, blue, blue],
      [red, red, blue, blue],
      [green, green, yellow, yellow],
      [green, green, yellow, yellow],
    ],
  });
});

test('zooming in on a photo saved on its side shows the right part', async ({ page }) => {
  await openPhoto(page, SIDEWAYS_PHOTO);
  await page.getByRole('button', { name: '100%', exact: true }).click();
  const preview = page.getByRole('img', { name: 'Photo preview' });
  const sharpPart = preview.locator('xpath=following-sibling::canvas[1]');
  await expect(sharpPart).toBeVisible();
  // Away from the middle, where the wrong part would look the same
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 3, height / 2);
  await page.mouse.down();
  await page.mouse.move(width / 3 + 90, height / 2 + 120, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await expect(sharpPart).toBeVisible();

  const box = (await sharpPart.boundingBox())!;
  const clip = { x: Math.max(0, box.x), y: Math.max(0, box.y), width: 0, height: 0 };
  clip.width = Math.min(width, box.x + box.width) - clip.x;
  clip.height = Math.min(height, box.y + box.height) - clip.y;
  const sharp = (await page.screenshot({ clip })).toString('base64');
  await sharpPart.evaluate((canvas) => (canvas.style.visibility = 'hidden'));
  const soft = (await page.screenshot({ clip })).toString('base64');
  const different = await page.evaluate(async (both) => {
    const [first, second] = await Promise.all(
      both.map(async (base64) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      }),
    );
    return first.filter((value, index) => Math.abs(value - second[index]) > 60).length / first.length;
  }, [sharp, soft]);
  expect(different).toBeLessThan(0.01);
});

test('less light makes the downloaded photo darker', async ({ page }) => {
  await openPhoto(page);
  const before = await download(page);
  expect(before).toMatchObject({ name: 'photo-edited.jpg', width: 960, height: 640 });
  await openTool(page, 'Light');
  await getSlider(page, 'Exposure').fill('-1');
  const after = await download(page);
  expect(after.red).toBeLessThan(before.red - 20);
});

test('an edit can be undone and done again', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Light');
  const exposure = getSlider(page, 'Exposure');
  await exposure.fill('1');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(exposure).toHaveValue('0');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(exposure).toHaveValue('1');
});

test('a dial or slider changes the photo in one undo step, and a double click takes it back', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Light');
  const contrast = getSlider(page, 'Contrast');
  const pick = page.getByRole('button', { name: 'Contrast', exact: true });
  if (await pick.isVisible()) {
    await pick.click();
  }
  await expect(contrast).toBeVisible();
  await page.waitForTimeout(400);
  const { x, y, width, height } = (await contrast.boundingBox())!;
  const [middle, down] = [x + width / 2, y + height / 2];
  // A dial on small screens, a slider where the whole range fits
  const isWide = page.viewportSize()!.width >= 1024;
  await page.mouse.move(middle, down);
  await page.mouse.down();
  await page.mouse.move(isWide ? middle + width / 4 : middle - 60, down, { steps: 6 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  const value = Number(await contrast.inputValue());
  expect(value).toBeGreaterThanOrEqual(isWide ? 45 : 6);
  expect(value).toBeLessThanOrEqual(isWide ? 62 : 9);
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/photo-dial-${page.viewportSize()!.width}.png` });
  }
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(contrast).toHaveValue('0');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(contrast).toHaveValue(String(value));
  await page.waitForTimeout(500);
  await page.mouse.dblclick(middle, down);
  await expect(contrast).toHaveValue('0');
});

test('the photo and its edits are still there after a reload', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Light');
  await getSlider(page, 'Exposure').fill('1');
  await page.reload();
  await expect(getSlider(page, 'Exposure')).toHaveValue('1');
});

test('the black and white preset takes the color away', async ({ page }) => {
  await openPhoto(page);
  await page.getByRole('button', { name: 'B&W', exact: true }).click();
  const { red, green, blue } = await download(page);
  expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThan(6);
});

test('a square crop downloads as a square', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Crop');
  await page.getByRole('button', { name: 'Square', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const { width, height } = await download(page);
  expect(Math.abs(width - height)).toBeLessThanOrEqual(1);
});

test('the 9:16 button makes a tall crop, also from a wide photo', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Crop');
  await page.getByRole('button', { name: '9:16', exact: true }).click();
  await expect(page.getByRole('button', { name: '16:9', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const { width, height } = await download(page);
  expect(Math.abs(width / height - 9 / 16)).toBeLessThan(0.01);
});

/** Which of red, green, blue and yellow is in each quarter: top left, top right, bottom left, bottom right. */
const getQuarters = (page: Page, base64: string): Promise<string[]> =>
  page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))]));
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    const names: Record<string, string> = { '100': 'red', '010': 'green', '001': 'blue', '110': 'yellow' };
    return [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([x, y]) => {
      context.drawImage(bitmap, Math.round(x * bitmap.width), Math.round(y * bitmap.height), 1, 1, 0, 0, 1, 1);
      const code = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => (value > 120 ? 1 : 0)).join('');
      return names[code] ?? code;
    });
  }, base64);

test('a flipped photo is mirrored on the screen, in the list and in the download, and still turns clockwise', async ({ page }) => {
  await openPhoto(page, SIDEWAYS_PHOTO);
  const check = async (quarters: string[]) => {
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.waitForTimeout(500);
    const shown = await page.locator('[data-editor-frame]').screenshot();
    expect(await getQuarters(page, shown.toString('base64'))).toEqual(quarters);
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const file = await readFile(await (await waiting).path());
    expect(await getQuarters(page, file.toString('base64'))).toEqual(quarters);
  };
  // Without the flip it's red, green, blue, yellow
  await openTool(page, 'Crop');
  await page.getByRole('button', { name: 'Flip left to right' }).click();
  await check(['green', 'red', 'yellow', 'blue']);

  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: /^Crop/ }).click();
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  const straighten = getSlider(page, 'Straighten');
  await straighten.fill('3');
  await expect(straighten).toHaveValue('3');
  await check(['yellow', 'green', 'blue', 'red']);

  await page.getByRole('button', { name: 'All photos', exact: true }).first().click();
  const small = page.locator('main img, [data-photo] img, li img').first();
  await expect(small).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await getQuarters(page, (await small.screenshot()).toString('base64'))).toEqual(['yellow', 'green', 'blue', 'red']);
});

test('on a flipped photo, a mask and a removed spot are where someone puts them', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Crop');
  await page.getByRole('button', { name: 'Flip left to right' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const measure = async () => {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const data = (await readFile(await (await waiting).path())).toString('base64');
    return page.evaluate(async (base64) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
      const context = new OffscreenCanvas(1, 1).getContext('2d')!;
      return [0.2, 0.8].map((x) => {
        context.drawImage(bitmap, x * bitmap.width, bitmap.height / 2, 1, 1, 0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[0];
      });
    }, data);
  };
  const before = await measure();
  await openTool(page, 'Masks');
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  const handle = page.getByRole('button', { name: /^Move circle/ });
  await expect(handle).toBeVisible();
  const frame = (await page.locator('[data-editor-frame]').boundingBox())!;
  const from = (await handle.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width * 0.2, frame.y + frame.height / 2, { steps: 5 });
  await page.mouse.up();
  await getSlider(page, 'Exposure').fill('-3');
  const after = await measure();
  expect(after[0]).toBeLessThan(before[0] - 20);
  expect(Math.abs(after[1] - before[1])).toBeLessThan(6);

  await openTool(page, 'Retouch');
  const place = { x: frame.x + frame.width * 0.75, y: frame.y + frame.height * 0.3 };
  await page.mouse.click(place.x, place.y);
  const dot = page.locator('[data-editor-frame] button').first();
  await expect(dot).toBeVisible();
  const at = (await dot.boundingBox())!;
  expect(Math.abs(at.x + at.width / 2 - place.x)).toBeLessThan(4);
  expect(Math.abs(at.y + at.height / 2 - place.y)).toBeLessThan(4);
});

test('a double click takes the brush and Retouch back to their usual size', async ({ page }) => {
  await openPhoto(page);
  const check = async (name: string, usual: string) => {
    const slider = getSlider(page, name);
    await slider.fill('90');
    await slider.dblclick();
    await expect(slider).toHaveValue(usual);
  };
  await openTool(page, 'Retouch');
  await check('Size', '36');
  await openTool(page, 'Masks');
  await page.getByRole('button', { name: 'Brush', exact: true }).click();
  await check('Size', '43');
  await check('Softness', '60');
});

test('the size of the grain waits until there is some grain', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Detail');
  const isWide = page.viewportSize()!.width >= 1024;
  const pick = (name: string) => page.getByRole('button', { name, exact: true });
  if (isWide) {
    await expect(getSlider(page, 'Grain size')).toBeDisabled();
  } else {
    await expect(pick('Grain size')).toBeDisabled();
    await pick('Grain').click();
  }
  await getSlider(page, 'Grain').fill('30');
  if (!isWide) {
    await pick('Grain size').click();
  }
  await expect(getSlider(page, 'Grain size')).toBeEnabled();
});

test('phones show Auto as a button, that more tools follow, and top buttons for thumbs', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 1024);
  await openPhoto(page);
  const sizes = await page.locator('header button:visible').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(40);
  await openTool(page, 'Light');
  const auto = page.getByRole('button', { name: 'Auto', exact: true });
  await expect(auto).toBeInViewport({ ratio: 1 });
  expect((await auto.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await openTool(page, 'Detail');
  const more = page.getByRole('button', { name: 'Show more tools' });
  const grainSize = page.getByRole('button', { name: 'Grain size', exact: true });
  await expect(more).toBeVisible();
  for (let step = 0; step < 4 && (await more.isVisible()); step += 1) {
    await more.click();
    await page.waitForTimeout(600);
  }
  await expect(more).toBeHidden();
  await expect(grainSize).toBeInViewport({ ratio: 1 });
});

test('a mask can be added, and it only changes part of the photo', async ({ page }) => {
  await openPhoto(page);
  const before = await download(page);
  await openTool(page, 'Masks');
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Move circle/ })).toBeVisible();
  await getSlider(page, 'Exposure').fill('-2');
  const after = await download(page);
  expect(after.middleRed).toBeLessThan(before.middleRed - 20);
  expect(Math.abs(after.cornerRed - before.cornerRed)).toBeLessThan(6);
});

test('a tap with Retouch removes a spot', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Retouch');
  const dots = page.getByRole('button', { name: 'Dots', exact: true });
  await expect(dots).toBeDisabled();
  // The photo has a layer on top that takes the taps
  const box = (await page.getByRole('img', { name: 'Photo preview' }).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(dots).toBeEnabled();
});

test('the back button of the browser goes from a photo to all photos', async ({ page }) => {
  await openPhoto(page);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor$/);
});

test('many photos can be added, and one removed', async ({ page }) => {
  await start(page);
  await choose(page, 'photo.jpg', 'tall-photo.jpg');
  await page.getByRole('button', { name: 'All photos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit tall-photo.jpg' }).click();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  expect(await download(page)).toMatchObject({ width: 640, height: 960 });
  await page.getByRole('button', { name: 'All photos', exact: true }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: /tall-photo\.jpg$/ }).click();
  await page.getByRole('button', { name: /^Remove/ }).click();
  await page.getByRole('dialog', { name: 'Remove this photo?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('button', { name: 'Edit tall-photo.jpg' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
});

test('sending to an album asks to sign in, and comes back to the editor', async ({ page }) => {
  await openPhoto(page);
  const more = page.getByRole('button', { name: 'More', exact: true });
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Send to album' }).click();
  } else {
    await page.getByRole('button', { name: 'Send to album' }).click();
  }
  await page.getByRole('dialog').getByRole('button', { name: 'sign in' }).click();
  const asked = await page.evaluate(() => (window as Window & { askedToSignIn?: object }).askedToSignIn);
  expect(asked).toMatchObject({ fallbackRedirectUrl: '/editor', signUpFallbackRedirectUrl: '/editor' });
});

test('search engines can read the page before any code runs', async ({ request }) => {
  for (const { address, title, text } of [
    { address: '/editor', title: 'Photo Editor', text: 'A free photo editor in your browser' },
    { address: '/es/editor', title: 'Editor de fotos', text: 'Un editor de fotos gratis en tu navegador' },
  ]) {
    const html = await (await request.get(address)).text();
    expect(html).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
    expect(html).toContain(text);
  }
});

test('the text below is there on the start screen, and gone once there are photos', async ({ page }) => {
  await start(page);
  const text = page.getByRole('heading', { name: 'A free photo editor in your browser' });
  await text.scrollIntoViewIfNeeded();
  await expect(text).toBeInViewport();
  await choose(page, 'photo.jpg');
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(text).toBeHidden();
  await page.getByRole('button', { name: 'All photos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  await expect(text).toBeHidden();
});

test('people with an account do not see the text below', async ({ page }) => {
  // Set in the page, since the server would ask the real login about it
  await page.addInitScript(() => {
    document.cookie = '__client_uat=1';
  });
  await start(page);
  await expect(page.getByRole('button', { name: 'Choose photos' })).toBeVisible();
  await page.waitForFunction(() => (window as Window & { Clerk?: { loaded: boolean } }).Clerk?.loaded);
  await expect(page.getByRole('heading', { name: 'A free photo editor in your browser' })).toBeHidden();
});

test('a photo dropped on the text below still opens', async ({ page }) => {
  await start(page);
  const photo = (await readFile(getFile('photo.jpg'))).toString('base64');
  const files = await page.evaluateHandle((base64) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    transfer.items.add(new File([bytes], 'photo.jpg', { type: 'image/jpeg' }));
    return transfer;
  }, photo);
  await expect(page.getByRole('button', { name: 'Choose photos' })).toBeEnabled();
  await page.getByRole('heading', { name: 'Common questions' }).dispatchEvent('drop', { dataTransfer: files });
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
});

test('the language button changes the editor and the text below without a reload', async ({ page }) => {
  await start(page);
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));
  await page.locator('a[data-lang-switch="es"]').first().evaluate((link: HTMLElement) => link.click());
  await expect(page.getByRole('heading', { level: 1, name: 'Editor de fotos' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Preguntas comunes' })).toBeVisible();
  expect(await page.evaluate(() => 'isSamePage' in window)).toBe(true);
});

test('the page does not load the code of the old app', async ({ page }) => {
  const code: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('.js') && response.url().includes('/_astro/')) {
      code.push(response.text());
    }
  });
  await openPhoto(page);
  expect((await Promise.all(code)).filter((text) => text.includes('/albums/photos/$sessionId'))).toEqual([]);
});

test('a mask can blur around what was drawn around, with a soft edge, and the download has it too', async ({ page }) => {
  await start(page);
  // Red stripes on top and blue ones below, so a blur that is upside down would show
  const photo = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(900, 600);
    const context = canvas.getContext('2d')!;
    for (let x = 0; x < 900; x += 4) {
      context.fillStyle = x % 8 ? '#000000' : '#ff0000';
      context.fillRect(x, 0, 4, 300);
      context.fillStyle = x % 8 ? '#000000' : '#0000ff';
      context.fillRect(x, 300, 4, 300);
    }
    context.fillStyle = '#ffffff';
    context.fillRect(350, 200, 200, 200);
    for (let x = 350; x < 550; x += 20) {
      context.fillStyle = '#dddddd';
      context.fillRect(x, 200, 10, 200);
    }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    return Array.from(bytes);
  });
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'stripes.png', mimeType: 'image/png', buffer: Buffer.from(photo) });
  const shown = page.getByRole('img', { name: 'Photo preview' });
  await expect(shown).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();

  const measure = async () => {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const data = (await readFile(await (await waiting).path())).toString('base64');
    return page.evaluate(async (base64) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      /** How different the pixels of a row are, and its color. */
      const read = (left: number, top: number) => {
        const { data: pixels } = context.getImageData(left, top, 40, 1);
        const pick = (channel: number) => Array.from({ length: 40 }, (_, at) => pixels[at * 4 + channel]);
        const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
        const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
        return { spread: Math.max(spread(pick(0)), spread(pick(2))), red: mean(pick(0)), blue: mean(pick(2)) };
      };
      return { top: read(100, 80), bottom: read(100, 520), middle: read(430, 300), beside: read(308, 320) };
    }, data);
  };

  const before = await measure();
  expect(before.top.spread).toBeGreaterThan(200);

  await openTool(page, 'Masks');
  await page.getByRole('button', { name: 'Object', exact: true }).locator('visible=true').click();

  const box = (await shown.boundingBox())!;
  const go = (x: number, y: number) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
  await go(0.36, 0.3);
  await page.mouse.down();
  await go(0.64, 0.3);
  await go(0.64, 0.7);
  await go(0.36, 0.7);
  await go(0.36, 0.31);
  await page.mouse.up();
  await expect(page.getByText('Draw around more to add it.').locator('visible=true')).toBeVisible({ timeout: 15_000 });
  const tap = async (name: string) => {
    const button = page.getByRole('button', { name, exact: true }).locator('visible=true');
    if (await button.count()) {
      await button.click();
    }
  };
  await tap('Invert');
  await tap('Edit this part');
  await tap('Blur');
  await getSlider(page, 'Blur').fill('50');

  const after = await measure();
  expect(after.top.spread).toBeLessThan(60);
  expect(after.bottom.spread).toBeLessThan(60);
  expect(after.top.red).toBeGreaterThan(after.top.blue + 60);
  expect(after.bottom.blue).toBeGreaterThan(after.bottom.red + 60);
  expect(Math.abs(after.middle.spread - before.middle.spread)).toBeLessThan(12);

  // With a soft edge the blur starts slowly, so the stripes right beside it show again
  await tap('Area');
  await getSlider(page, 'Softness').fill('100');
  const soft = await measure();
  expect(soft.beside.spread).toBeGreaterThan(after.beside.spread + 20);
  expect(Math.abs(soft.middle.spread - before.middle.spread)).toBeLessThan(12);

  await tap('Edit this part');
  await getSlider(page, 'Blur').fill('0');
  expect((await measure()).top.spread).toBeGreaterThan(200);
});

test('after drawing around an object, one clear button opens its sliders on phones', async ({ page }, { project }) => {
  await openPhoto(page);
  const preview = page.getByRole('img', { name: 'Photo preview' });
  const edit = page.getByRole('button', { name: 'Edit this part', exact: true }).locator('visible=true');
  await openTool(page, 'Masks');
  await page.getByRole('button', { name: 'Object', exact: true }).locator('visible=true').click();
  await expect(edit).toHaveCount(0);
  const box = (await preview.boundingBox())!;
  const go = (x: number, y: number) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
  await go(0.3, 0.25);
  await page.mouse.down();
  await go(0.7, 0.25);
  await go(0.7, 0.75);
  await go(0.3, 0.75);
  await go(0.3, 0.27);
  await page.mouse.up();
  await expect(page.getByText('Draw around more to add it.').locator('visible=true')).toBeVisible({ timeout: 15_000 });
  const lit = await preview.screenshot();
  await page.waitForTimeout(1500);
  const after = await preview.screenshot();
  expect(lit.equals(after)).toBe(false);
  await page.waitForTimeout(300);
  expect(after.equals(await preview.screenshot())).toBe(true);

  if (project.name === 'desktop') {
    await expect(edit).toHaveCount(0);
    return;
  }
  await expect(edit).toBeInViewport({ ratio: 1 });
  await edit.click();
  await expect(getSlider(page, 'Exposure').locator('visible=true')).toBeVisible();
  await expect(edit).toHaveCount(0);
});

// While the slider moves the edge is worked out at half the size, also for the blur
test('a soft edge is exact again once the slider rests, even with the finger still on it', async ({ page }) => {
  await openPhoto(page);
  const preview = page.getByRole('img', { name: 'Photo preview' });
  await openTool(page, 'Masks');
  await page.getByRole('button', { name: 'Object', exact: true }).locator('visible=true').click();
  const box = (await preview.boundingBox())!;
  const go = (x: number, y: number) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
  await go(0.3, 0.25);
  await page.mouse.down();
  await go(0.7, 0.25);
  await go(0.7, 0.75);
  await go(0.3, 0.75);
  await go(0.3, 0.27);
  await page.mouse.up();
  await expect(page.getByText('Draw around more to add it.').locator('visible=true')).toBeVisible({ timeout: 15_000 });
  const tap = async (name: string) => {
    const button = page.getByRole('button', { name, exact: true }).locator('visible=true');
    if (await button.count()) {
      await button.click();
    }
  };
  await tap('Invert');
  await tap('Edit this part');
  await tap('Blur');
  await getSlider(page, 'Blur').fill('100');
  await tap('Area');

  const slider = (await getSlider(page, 'Softness').locator('visible=true').boundingBox())!;
  const slide = (share: number, steps: number) => page.mouse.move(slider.x + slider.width * share, slider.y + slider.height / 2, { steps });
  await slide(0.05, 1);
  await page.mouse.down();
  await slide(0.35, 30);
  await page.waitForTimeout(600);
  const held = await preview.screenshot();
  await page.mouse.up();
  await page.waitForTimeout(600);
  expect(held.equals(await preview.screenshot())).toBe(true);

  // Opened again, the slider never moved
  await openTool(page, 'Light');
  await page.waitForTimeout(600);
  const dragged = await preview.screenshot();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await openTool(page, 'Light');
  await page.waitForTimeout(600);
  expect(dragged.equals(await preview.screenshot())).toBe(true);
});

/** Opens a picture made of flat fields next to each other, each 200 pixels wide. */
const openFields = async (page: Page, colors: number[][], stripes = 0): Promise<void> => {
  await start(page);
  const photo = await page.evaluate(
    async ([fields, depth]) => {
      const canvas = new OffscreenCanvas(fields.length * 200, 600);
      const context = canvas.getContext('2d')!;
      const picture = context.createImageData(canvas.width, 600);
      for (let at = 0; at < picture.data.length / 4; at += 1) {
        const x = at % canvas.width;
        const change = x % 4 < 2 ? depth : -depth;
        fields[Math.floor(x / 200)].forEach((value, channel) => {
          picture.data[at * 4 + channel] = value + change;
        });
        picture.data[at * 4 + 3] = 255;
      }
      context.putImageData(picture, 0, 0);
      return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()));
    },
    [colors, stripes] as const,
  );
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'fields.png', mimeType: 'image/png', buffer: Buffer.from(photo) });
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
};

/** Downloads the photo, and gives the average color and the depth of the stripes in the middle of every field. */
const measureFields = async (page: Page) => {
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const data = (await readFile(await (await waiting).path())).toString('base64');
  return page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    return Array.from({ length: bitmap.width / 200 }, (_, field) => {
      const { data: pixels } = context.getImageData(field * 200 + 60, 280, 80, 40);
      const values = [0, 1, 2].map((channel) => Array.from({ length: 3200 }, (__, at) => pixels[at * 4 + channel]));
      const [red, green, blue] = values.map((list) => list.reduce((sum, value) => sum + value, 0) / list.length);
      return { red, green, blue, depth: Math.max(...values[1]) - Math.min(...values[1]) };
    });
  }, data);
};

const fillSlider = async (page: Page, name: string, value: string): Promise<void> => {
  const button = page.getByRole('button', { name, exact: true }).locator('visible=true');
  if (!(await getSlider(page, name).locator('visible=true').count()) && (await button.count())) {
    await button.first().click();
  }
  await getSlider(page, name).locator('visible=true').fill(value);
};

/** Masks the color of one field with a tap, and opens the sliders. */
const maskField = async (page: Page, share: number): Promise<void> => {
  await openTool(page, 'Masks');
  await page.locator('[data-editor-panel]').getByRole('button', { name: 'Color', exact: true }).locator('visible=true').click();
  const box = (await page.getByRole('img', { name: 'Photo preview' }).boundingBox())!;
  await page.mouse.click(box.x + box.width * share, box.y + box.height / 2);
  const sliders = page.getByRole('button', { name: 'Sliders', exact: true }).locator('visible=true');
  if (await sliders.count()) {
    await sliders.click();
  }
};

test('an object gets a new color, and nothing around it changes', async ({ page }) => {
  await openFields(page, [[128, 128, 128], [30, 110, 125], [180, 80, 50]]);
  const before = await measureFields(page);
  await openTool(page, 'Masks');
  const panel = page.locator('[data-editor-panel]');
  await panel.getByRole('button', { name: 'Object', exact: true }).locator('visible=true').click();
  const box = (await page.getByRole('img', { name: 'Photo preview' }).boundingBox())!;
  const go = (x: number, y: number) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
  await go(0.28, 0.04);
  await page.mouse.down();
  await go(0.72, 0.04);
  await go(0.72, 0.96);
  await go(0.28, 0.96);
  await go(0.28, 0.06);
  await page.mouse.up();
  await expect(page.getByText('Draw around more to add it.').locator('visible=true')).toBeVisible({ timeout: 15_000 });
  const sliders = page.getByRole('button', { name: 'Edit this part', exact: true }).locator('visible=true');
  if (await sliders.count()) {
    await sliders.click();
  }
  await fillSlider(page, 'New color', '262');
  const after = await measureFields(page);
  expect(after[1].blue).toBeGreaterThan(after[1].green + 50);
  expect(after[1].blue).toBeGreaterThan(after[1].red + 80);
  // Yellow has to be bright, or it looks like olive or brown
  await fillSlider(page, 'New color', '108');
  const yellow = (await measureFields(page))[1];
  expect(yellow.red).toBeGreaterThan(185);
  expect(yellow.green).toBeGreaterThan(150);
  expect(yellow.blue).toBeLessThan(yellow.green - 70);
  for (const field of [0, 2]) {
    expect(Math.abs(after[field].red - before[field].red)).toBeLessThan(3);
    expect(Math.abs(after[field].blue - before[field].blue)).toBeLessThan(3);
  }
  await fillSlider(page, 'Color strength', '0');
  expect(Math.abs((await measureFields(page))[1].blue - before[1].blue)).toBeLessThan(3);
});

test('a mask can sharpen one part, and the rest stays as it was', async ({ page }) => {
  await openFields(page, [[40, 120, 135], [180, 100, 70]], 12);
  const before = await measureFields(page);
  await maskField(page, 1 / 4);
  // A color mask has folds and lookalikes left over, which a new color would make plain
  await expect(page.getByText('New color', { exact: true }).locator('visible=true')).toHaveCount(0);
  await fillSlider(page, 'Sharpen', '100');
  const sharp = await measureFields(page);
  expect(sharp[0].depth).toBeGreaterThan(before[0].depth * 1.1);
  expect(Math.abs(sharp[1].depth - before[1].depth)).toBeLessThan(3);
  await fillSlider(page, 'Sharpen', '0');
  await fillSlider(page, 'Texture', '100');
  const textured = await measureFields(page);
  expect(textured[0].depth).toBeGreaterThan(before[0].depth + 5);
  expect(Math.abs(textured[1].depth - before[1].depth)).toBeLessThan(3);
});

test('glow spreads light from bright things, and leaves the dark far away from them dark', async ({ page }) => {
  await openFields(page, [[245, 245, 245], [20, 20, 20], [20, 20, 20], [20, 20, 20], [20, 20, 20]]);
  const before = await measureFields(page);
  await openTool(page, 'Detail');
  await fillSlider(page, 'Glow', '100');
  const after = await measureFields(page);
  expect(after[1].green).toBeGreaterThan(before[1].green);
  expect(after[4].green).toBeLessThan(before[4].green + 4);
  expect(after[0].green).toBeGreaterThan(240);
});

const importPreset = (page: Page, name: string, text: string) =>
  page.locator('[data-preset-files]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });

test('a LUT comes in with its exact colors, stays after a reload, and lies on top of other edits', async ({ page }) => {
  await openFields(page, [[200, 100, 50], [60, 60, 60]]);
  await openTool(page, 'Presets');
  // Red and blue change places
  const rows = [0, 1].flatMap((blue) => [0, 1].flatMap((green) => [0, 1].map((red) => `${blue} ${green} ${red}`)));
  await importPreset(page, 'Swap.cube', ['LUT_3D_SIZE 2', ...rows].join('\n'));
  await expect(page.getByRole('button', { name: 'Swap', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Swap', exact: true })).toBeInViewport({ ratio: 0.9 });
  const bar = (await getSlider(page, 'Preset strength').locator('visible=true').boundingBox())!;
  expect(bar.width).toBeGreaterThan(70);
  const swapped = await measureFields(page);
  expect(Math.abs(swapped[0].red - 50)).toBeLessThan(4);
  expect(Math.abs(swapped[0].green - 100)).toBeLessThan(4);
  expect(Math.abs(swapped[0].blue - 200)).toBeLessThan(4);

  await getSlider(page, 'Preset strength').fill('50');
  expect(Math.abs((await measureFields(page))[0].red - 125)).toBeLessThan(5);

  await openTool(page, 'Light');
  await fillSlider(page, 'Exposure', '1');
  await openTool(page, 'Presets');
  await expect(page.getByRole('button', { name: 'Swap', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await getSlider(page, 'Preset strength').fill('100');
  const brighter = await measureFields(page);
  expect(brighter[0].blue).toBeGreaterThan(230);
  expect(brighter[1].green).toBeGreaterThan(75);

  // Saving waits a moment after the last change
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  expect(Math.abs((await measureFields(page))[0].blue - brighter[0].blue)).toBeLessThan(3);
});

test('a Lightroom preset fills in the sliders, and says what it had to leave out', async ({ page }) => {
  await openFields(page, [[200, 100, 50], [60, 60, 60]]);
  await openTool(page, 'Presets');
  await importPreset(
    page,
    'file.xmp',
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Exposure2012="+0.50" crs:Contrast2012="-20" crs:Saturation="-100" crs:CameraProfile="My Film" crs:ColorGradeMidtoneLum="20" crs:PostCropVignetteAmount="-10" crs:PostCropVignetteMidpoint="20">
        <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Soft gray</rdf:li></rdf:Alt></crs:Name>
      </rdf:Description></rdf:RDF></x:xmpmeta>`,
  );
  await expect(page.getByText("only work in Lightroom: Adobe's own base colors, color wheel brightness, vignette size and shape.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Soft gray', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const [first] = await measureFields(page);
  expect(Math.abs(first.red - first.blue)).toBeLessThan(3);
  expect(first.red).toBeGreaterThan(130);

  await openTool(page, 'Presets');
  await importPreset(page, 'notes.cube', 'hello');
  await expect(page.getByText("notes.cube couldn't be read.")).toBeVisible();
  const files = ['One', 'Two'].map((name, index) => ({ name: `${name}.cube`, mimeType: 'text/plain', buffer: Buffer.from(['LUT_3D_SIZE 2', ...Array.from({ length: 8 }, () => `${index} 0 0`)].join('\n')) }));
  await page.locator('[data-preset-files]').setInputFiles(files);
  await expect(page.getByText('2 presets added.')).toBeVisible();
});
