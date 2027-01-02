import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const expectOpen = (page: Page) => expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();

const openPhoto = async (page: Page): Promise<void> => {
  await page.goto('/editor');
  await page.locator('input[type="file"]').first().setInputFiles(getFile('photo.jpg'));
  await expectOpen(page);
};

const openTool = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();

const getMenuButton = (page: Page) => page.getByRole('banner').or(page.locator('header')).getByRole('button', { name: /^(More|Grid)$/ }).locator('visible=true');

const pick = async (page: Page, name: string): Promise<void> => {
  await getMenuButton(page).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
};

const getGrid = (page: Page) => page.locator('[data-editor-area] [data-grid]');

const readDownload = async (page: Page): Promise<Buffer> => {
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  return readFile(await (await waiting).path());
};

/** The grid and the cropped photo have to be the same rectangle. */
const expectOnPhoto = async (page: Page): Promise<void> => {
  const grid = (await getGrid(page).boundingBox())!;
  const frame = (await page.locator('[data-editor-frame]').boundingBox())!;
  for (const side of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(grid[side] - frame[side])).toBeLessThan(0.6);
  }
};

test('the grid is off at first while editing, and remembers the choice', async ({ page }) => {
  await openPhoto(page);
  await expect(getGrid(page)).toHaveCount(0);
  await getMenuButton(page).click();
  await expect(page.getByRole('menuitemradio')).toHaveText(['Off', 'Thirds', 'Diagonals']);
  await expect(page.getByRole('menuitemradio', { name: 'Off' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await pick(page, 'Diagonals');
  await expect(getGrid(page)).toHaveAttribute('data-grid', 'diagonals');
  await expectOnPhoto(page);
  await page.reload();
  await expectOpen(page);
  await expect(getGrid(page)).toHaveAttribute('data-grid', 'diagonals');
  await pick(page, 'Off');
  await expect(getGrid(page)).toHaveCount(0);
});

test('the grid menu works with the keyboard', async ({ page }) => {
  await openPhoto(page);
  await getMenuButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitemradio', { name: 'Diagonals' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitemradio', { name: 'Thirds' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(getGrid(page)).toHaveAttribute('data-grid', 'thirds');
});

test('Crop starts with thirds, goes through the three, and has its own choice', async ({ page }) => {
  await openPhoto(page);
  await openTool(page, 'Crop');
  await expect(getGrid(page)).toHaveAttribute('data-grid', 'thirds');
  const press = (now: string) => page.getByRole('button', { name: `Grid: ${now}`, exact: true }).click();
  await press('Thirds');
  await expect(getGrid(page)).toHaveAttribute('data-grid', 'diagonals');
  const crop = (await page.getByRole('group', { name: /^Crop area/ }).boundingBox())!;
  const grid = (await getGrid(page).boundingBox())!;
  expect(Math.abs(grid.width - crop.width) + Math.abs(grid.height - crop.height)).toBeLessThan(1);
  await press('Diagonals');
  await expect(getGrid(page)).toHaveCount(0);
  await press('Off');
  await press('Thirds');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(getGrid(page)).toHaveCount(0);
  await page.reload();
  await expectOpen(page);
  await openTool(page, 'Crop');
  await expect(getGrid(page)).toHaveAttribute('data-grid', 'diagonals');
});

test('the grid lies on the cropped photo, also turned and zoomed', async ({ page }) => {
  await openPhoto(page);
  await pick(page, 'Thirds');
  await openTool(page, 'Crop');
  await page.getByRole('button', { name: 'Square', exact: true }).click();
  await page.getByRole('slider', { name: 'Straighten', exact: true }).locator('visible=true').fill('8');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expectOnPhoto(page);
  const { width, height } = (await getGrid(page).boundingBox())!;
  expect(Math.abs(width - height)).toBeLessThan(1);
  await page.getByRole('button', { name: '100%', exact: true }).click();
  await page.waitForTimeout(500);
  await expectOnPhoto(page);
});

test('the grid is never in the download, and painting goes through it', async ({ page }) => {
  await openPhoto(page);
  const without = await readDownload(page);
  await pick(page, 'Diagonals');
  expect((await readDownload(page)).equals(without)).toBe(true);
  // Right on the middle, where three lines cross
  await openTool(page, 'Retouch');
  const box = (await getGrid(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('button', { name: 'Dots', exact: true })).toBeEnabled();
});

test('in Spanish on a narrow phone, every button of Crop still fits', async ({ page }) => {
  test.skip((await page.viewportSize())!.width >= 640, 'Only for phones held upright');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/es/editor');
  await page.locator('input[type="file"]').first().setInputFiles(getFile('photo.jpg'));
  await expect(page.getByRole('button', { name: 'Descargar', exact: true })).toBeEnabled();
  await page.getByRole('navigation').getByRole('button', { name: 'Recorte', exact: true }).click();
  for (const name of ['Restablecer', 'Cuadrícula: Tercios', 'Cancelar', 'Listo']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
});
