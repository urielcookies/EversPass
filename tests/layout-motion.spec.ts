import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const start = async (page: Page) => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[data-clip][aria-label^="clip.mp4,"]')).toHaveCount(1);
  await expect(page.locator('[data-editor-frame] canvas')).toBeVisible();
  // The editor itself glides in first
  await expect.poll(() => page.evaluate(() => document.querySelector('[data-video-tools]')?.getAnimations().length)).toBe(0);
};

/** Taps a button, and says which of these moved right after it, and where they were in the first picture. */
const tap = (page: Page, button: string, parts: Record<string, string>) =>
  page.evaluate(
    async ([name, list]) => {
      const find = (query: string) => document.querySelector<HTMLElement>(query);
      const getTop = (query: string) => Math.round(find(query)?.getBoundingClientRect().top ?? -1);
      const tops = Object.fromEntries(Object.entries(list).map(([key, query]) => [key, getTop(query)]));
      const pressed = [...document.querySelectorAll('nav[aria-label="Editing tools"] button')].find(({ textContent }) => textContent === name);
      pressed?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      (pressed as HTMLElement).click();
      // Sizes are only looked at after a picture was laid out, and before it is drawn
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Object.fromEntries(
        Object.entries(list).map(([key, query]) => {
          const moves = find(query)?.getAnimations() ?? [];
          moves.forEach((move) => {
            move.pause();
            move.currentTime = 0;
          });
          const first = getTop(query);
          moves.forEach((move) => move.finish());
          return [key, { moves: moves.length > 0, startsWhereItWas: Math.abs(first - tops[key]) <= 1, end: getTop(query) - tops[key] }];
        }),
      );
    },
    [button, parts] as const,
  );

const PARTS = { video: '[data-editor-frame]', tools: '[data-comes-up]', tabs: 'nav[aria-label="Editing tools"]' };

test('tools that need more room glide up together with the video, and the tabs stay', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only an upright phone has its tools under the timeline');
  await start(page);
  const opened = await tap(page, 'Color', PARTS);
  expect(opened.tools).toMatchObject({ moves: true, startsWhereItWas: true });
  expect(opened.tools.end).toBeLessThan(-20);
  expect(opened.video).toMatchObject({ moves: true, startsWhereItWas: true });
  expect(opened.video.end).toBeLessThan(-10);
  expect(opened.tabs).toEqual({ moves: false, startsWhereItWas: true, end: 0 });

  const closed = await tap(page, 'Edit', PARTS);
  expect(closed.tools).toMatchObject({ moves: true, startsWhereItWas: true });
  expect(closed.tools.end).toBeGreaterThan(20);
  await expect(page.locator('[data-video-gliding]')).toHaveCount(0);
});

test('touching the video while it glides puts it where it belongs at once', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only an upright phone has its tools under the timeline');
  await start(page);
  const [during, after] = await page.evaluate(async () => {
    const frame = document.querySelector<HTMLElement>('[data-editor-frame]')!;
    const color = [...document.querySelectorAll<HTMLElement>('nav[aria-label="Editing tools"] button')].find(({ textContent }) => textContent === 'Color')!;
    color.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    color.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const moving = frame.getAnimations().length;
    frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return [moving, frame.getAnimations().length];
  });
  expect(during).toBe(1);
  expect(after).toBe(0);
});

test('nothing moves for people who turned animations off', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'The same everywhere');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  const opened = await tap(page, 'Color', PARTS);
  expect(opened.tools.moves).toBe(false);
  expect(opened.video.moves).toBe(false);
  expect(opened.tools.end).toBeLessThan(-20);
});
