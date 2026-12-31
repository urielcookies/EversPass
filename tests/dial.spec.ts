import type { Locator, Page } from '@playwright/test';
import { expect, getFile, test } from './site';

/** Opens the volume of a clip, which is 100% at first. */
const openVolume = async (page: Page): Promise<Locator> => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  const clip = page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first();
  await expect(clip).toBeVisible();
  await clip.click();
  await page.getByRole('button', { name: 'Find a tool' }).click();
  await page.getByRole('textbox', { name: 'Find a tool' }).fill('volume');
  await page.keyboard.press('Enter');
  const dial = page.getByRole('slider', { name: /^(Volume|clip)$/ });
  await expect(dial).toBeInViewport();
  await expect(dial).toHaveValue('1');
  return dial;
};

/** Drags with the mouse. Without a rest at the end it's a flick. */
const drag = async (page: Page, dial: Locator, across: number, isFlick = false): Promise<void> => {
  // Panels can still be on their way
  await page.waitForTimeout(500);
  const { x, y, width, height } = (await dial.boundingBox())!;
  const [from, middle] = [x + width / 2, y + height / 2];
  await page.mouse.move(from, middle);
  if (isFlick) {
    // In one go inside the page, or a busy computer turns it into a slow drag
    await dial.evaluate((input, [startX, y, far]) => {
      const send = (type: string, x: number) =>
        input.parentElement!.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      const wait = (time: number) => {
        for (const until = performance.now() + time; performance.now() < until; );
      };
      send('pointerdown', startX);
      for (let step = 1; step <= 8; step += 1) {
        wait(6);
        send('pointermove', startX + (far * step) / 8);
      }
      send('pointerup', startX + far);
    }, [from, middle, across]);
    return;
  }
  await page.mouse.down();
  await page.mouse.move(from + across, middle, { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
};

test('a dial moves one step with every tick, and one undo takes a drag back', async ({ page }) => {
  const dial = await openVolume(page);
  const back = page.getByRole('button', { name: /: back to 100%$/ });
  await expect(back).toHaveCount(0);
  await drag(page, dial, 84);
  // The first pixels only say which way it goes
  const value = Number(await dial.inputValue());
  expect(value).toBeGreaterThanOrEqual(0.87);
  expect(value).toBeLessThanOrEqual(0.95);
  await expect(back).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(dial).toHaveValue('1');

  await dial.press('ArrowLeft');
  await expect(dial).toHaveValue('0.99');
  await back.click();
  await expect(dial).toHaveValue('1');
  await expect(back).toHaveCount(0);
});

test('a flick rolls on and stops at the end, and stays still with less motion', async ({ page }) => {
  const dial = await openVolume(page);
  await drag(page, dial, 100, true);
  await page.waitForTimeout(1500);
  const rolled = Number(await dial.inputValue());
  expect(rolled).toBeLessThan(0.82);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(dial).toHaveValue('1');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await drag(page, dial, 100, true);
  await page.waitForTimeout(400);
  expect(Number(await dial.inputValue())).toBeGreaterThanOrEqual(0.85);
});

test('the number of a dial can be typed, but not past its end', async ({ page }) => {
  const dial = await openVolume(page);
  const number = page.getByRole('button', { name: /: type a number$/ }).first();
  const type = async (text: string, key = 'Enter') => {
    await page.getByRole('button', { name: /^(Volume|clip): type a number$/ }).click();
    const field = page.getByRole('textbox', { name: /^(Volume|clip)$/ });
    await field.fill(text);
    await field.press(key);
  };
  await expect(number).toBeVisible();
  await type('42');
  await expect(dial).toHaveValue('0.42');
  await type('999');
  const most = (await dial.getAttribute('max'))!;
  await expect(dial).toHaveValue(most);
  await type('7', 'Escape');
  await expect(dial).toHaveValue(most);
  await type('abc');
  await expect(dial).toHaveValue(most);
});
