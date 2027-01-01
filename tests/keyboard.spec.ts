import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

/** Browsers in tests have no keyboard, so this says how much of the screen one leaves. */
const openKeyboard = (page: Page, left: number) =>
  page.evaluate((height) => {
    const view = window.visualViewport!;
    Object.defineProperty(view, 'height', { configurable: true, get: () => height });
    view.dispatchEvent(new Event('resize'));
  }, left);

/** The bottom of the window in every frame of the next half second. */
const watch = (page: Page, name: string) =>
  page.evaluate(
    (label) =>
      new Promise<number[]>((resolve) => {
        const element = [...document.querySelectorAll('[role="dialog"]')].find((dialog) => dialog.textContent?.includes(label))!;
        const seen: number[] = [];
        const end = performance.now() + 600;
        const look = () => {
          seen.push(Math.round(element.getBoundingClientRect().bottom));
          if (performance.now() < end) {
            requestAnimationFrame(look);
          } else {
            resolve(seen);
          }
        };
        look();
      }),
    name,
  );

test('windows glide out of the way of the keyboard', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'It looks the same on every phone');
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[data-clip][aria-label^="clip.mp4,"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Add text' })).toBeVisible();
  await page.waitForTimeout(500);

  await openKeyboard(page, 420);
  const seen = await watch(page, 'Cancel');
  expect(seen.at(-1)).toBe(420);
  // Every step between is shown, and none of them is most of the way
  expect(new Set(seen).size).toBeGreaterThan(5);
  const steps = seen.slice(1).map((bottom, index) => Math.abs(bottom - seen[index]));
  expect(Math.max(...steps)).toBeLessThan((seen[0] - 420) * 0.6);
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('the shape of a video changes in Edit, and Export has no choice for it', async ({ page }) => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[data-clip][aria-label^="clip.mp4,"]')).toHaveCount(1);
  const tabs = page.getByRole('navigation', { name: 'Editing tools' });
  await tabs.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.keyboard.press('Escape');
  const shape = page.getByRole('button', { name: /^Shape/ }).first();
  // The simple mode has it under More, and the pro mode with the tools for the cut, which all show on a computer
  const more = page.getByRole('button', { name: /^(More|Cut$)/ }).first();
  await expect(shape.or(more).first()).toBeVisible();
  if (!(await shape.isVisible())) {
    await more.click();
  }
  await shape.click();
  const portrait = page.getByRole('group', { name: 'Shape' }).getByRole('button', { name: 'Portrait' });
  await portrait.click();
  await expect(portrait).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => canvas.height > canvas.width)).toBe(true);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(page.getByText('Undone: Shape')).toBeVisible();
  await tabs.getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export your video' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Portrait' })).toHaveCount(0);
});
