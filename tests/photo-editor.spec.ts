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

test('a dial changes the photo in one undo step, and a double click takes it back', async ({ page }) => {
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
  await page.mouse.move(middle, down);
  await page.mouse.down();
  await page.mouse.move(middle - 60, down, { steps: 6 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  const value = Number(await contrast.inputValue());
  expect(value).toBeGreaterThanOrEqual(6);
  expect(value).toBeLessThanOrEqual(9);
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
