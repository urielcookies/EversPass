import type { Locator, Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const makeVideo = async (page: Page, address = '/video-editor', make = /^Make a video/, shape = 'Landscape'): Promise<void> => {
  await page.goto(address);
  await page.getByRole('button', { name: make }).click();
  await page.getByRole('dialog').getByRole('button', { name: shape }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first()).toBeVisible();
};

const isUpright = (page: Page): boolean => page.viewportSize()!.width < page.viewportSize()!.height;

const search = async (page: Page, words: string) => {
  await page.getByRole('button', { name: 'Find a tool' }).click();
  const box = page.getByRole('dialog', { name: 'Find a tool' });
  await box.getByRole('textbox', { name: 'Find a tool' }).fill(words);
  return box;
};

test('the search finds a tool by other words and opens it', async ({ page }) => {
  await makeVideo(page);
  const box = await search(page, 'cámara lenta');
  await expect(box.getByRole('listitem').first()).toContainText('Speed');
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
  await expect(page.getByRole('button', { name: 'Select nothing' }).or(page.getByRole('group', { name: 'Speed' })).or(page.getByRole('heading', { name: 'Speed' })).first()).toBeVisible();

  await search(page, 'cortar');
  await page.keyboard.press('Enter');
  await expect(page.getByText('That tool can\'t be used here.')).toBeHidden();

  await search(page, 'xyzxyz');
  await expect(page.getByRole('status').filter({ hasText: 'Nothing found' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Nobody should lose a clip because of a word they typed
  if (await page.getByRole('button', { name: 'Back', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  }
  await page.getByRole('button', { name: /^(Select nothing|Whole video)$/ }).first().click();
  await search(page, 'delete');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Tap what you want to change first.')).toBeVisible();
  await expect(page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first()).toBeVisible();
});

test('a tool that is off is gone from the buttons, and the search turns it on again', async ({ page }) => {
  await makeVideo(page);
  // Upright, only a few tools show, and Effects is in More
  const canSee = !isUpright(page);
  const button = page.locator('[data-tool-panel], [data-video-tools]').getByRole('button', { name: 'Effect', exact: true });
  if (canSee) {
    await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit' }).click();
    const clear = page.getByRole('button', { name: /^(Select nothing|Whole video)$/ }).first();
    if (await clear.isVisible()) {
      await clear.click();
    }
    await page.locator('[data-tool-panel]').getByRole('button', { name: 'Effects', exact: true }).click();
    await expect(button).toBeVisible();
  }
  await page.getByRole('button', { name: 'Find a tool' }).click();
  await page.getByRole('button', { name: 'Choose your tools' }).click();
  await page.getByRole('switch', { name: 'Effects' }).click();
  await expect(page.getByRole('switch', { name: 'Effects' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(button).toBeHidden();

  await page.reload();
  const box = await search(page, 'glitch');
  await expect(box.getByText('Turned off. Tap to turn it on.')).toBeVisible();
  await box.getByRole('button', { name: /^Effects/ }).click();
  await expect(page.getByRole('dialog', { name: /effect/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Find a tool' }).click();
  await expect(page.getByText('Turned off. Tap to turn it on.')).toBeHidden();
});

test('a tool of the pro mode opens there', async ({ page }) => {
  test.skip(isUpright(page), 'a phone has to be turned for it');
  await makeVideo(page);
  const simple = page.getByRole('button', { name: 'Simple', exact: true });
  const isWide = page.viewportSize()!.width >= 1024;
  if (isWide) {
    await simple.click();
  }
  const box = await search(page, 'blur');
  if (isWide) {
    await expect(box.getByRole('listitem').first()).toContainText('Pro');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Pro', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Blur' })).toBeVisible();
});

test('on a phone, a tool of the pro mode opens once the phone is turned', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'only a phone is turned for it');
  await makeVideo(page);
  await search(page, 'blur');
  await page.keyboard.press('Enter');
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: height, height: width });
  await expect(page.getByRole('heading', { name: 'Blur' })).toBeVisible();
});

test('the search is in Spanish on the Spanish page', async ({ page }) => {
  await makeVideo(page, '/es/video-editor', /^Haz un video|^Hacer un video|^Crear un video/, 'Horizontal');
  await page.getByRole('button', { name: 'Buscar una herramienta' }).click();
  await page.getByRole('textbox', { name: 'Buscar una herramienta' }).fill('titulo');
  await expect(page.getByRole('listitem').filter({ hasText: 'Título' }).first()).toBeVisible();
});

test('tools have the color of their kind, also in the search', async ({ page }) => {
  await makeVideo(page);
  const getColor = (icon: Locator) => icon.evaluate((element) => getComputedStyle(element).color);
  const getTool = (name: string) => page.locator('[data-video-tools], [data-tool-panel]').getByRole('button', { name, exact: true }).first();
  if (!(await getTool('Song').isVisible())) {
    await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  }
  const clear = page.getByRole('button', { name: /^(Select nothing|Whole video)$/ }).first();
  if (await clear.isVisible()) {
    await clear.click();
  }
  const [song, title] = [await getColor(getTool('Song').locator('svg')), await getColor(getTool('Title').locator('svg'))];
  expect(song).not.toBe(title);
  await page.getByRole('button', { name: 'Find a tool' }).click();
  const list = page.getByRole('dialog', { name: 'Find a tool' });
  expect(await getColor(list.getByRole('button', { name: /^Song/ }).first().locator('svg'))).toBe(song);
  expect(await getColor(list.getByRole('button', { name: /^Title/ }).first().locator('svg'))).toBe(title);
});
