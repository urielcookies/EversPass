import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const getStage = (page: Page) => page.locator('[data-move-stage="on"]');

const makeVideo = async (page: Page): Promise<void> => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Portrait' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  const clip = page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first();
  await expect(clip).toBeVisible();
  await clip.click();
  if (page.viewportSize()!.width >= 1200) {
    // The list of files is over the preview there
    await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit' }).click();
  }
  await expect(page.locator('[data-frame-box]')).toBeVisible();
  // Panels can still be on their way
  await page.waitForTimeout(500);
};

const getMiddle = async (page: Page, selector: string) => {
  const { x, y, width, height } = (await page.locator(selector).boundingBox())!;
  return { x: x + width / 2, y: y + height / 2, width, height };
};

const look = async (page: Page, name: string): Promise<void> => {
  if (process.env.LOOK) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.LOOK}/${name}-${page.viewportSize()!.width}.png` });
  }
};

test('moving a clip shows where it is, and the middle has a name', async ({ page }) => {
  await makeVideo(page);
  const { x, y, width } = await getMiddle(page, '[data-frame-box]');
  const stage = getStage(page);
  await page.mouse.move(x, y);
  // It fades right after the last turn of the wheel
  await expect(async () => {
    await page.mouse.wheel(0, -350);
    await expect(stage.getByText('Size')).toBeVisible({ timeout: 300 });
    await expect(stage.getByText('0°')).toBeVisible({ timeout: 100 });
  }).toPass();
  await expect(stage).toHaveCount(0);

  await page.mouse.down();
  await page.mouse.move(x + width * 0.3, y, { steps: 6 });
  await expect(stage.getByText('X position')).toBeVisible();
  await expect(stage.getByText('Center')).toHaveCount(1);
  await expect(page.locator('[data-guide-line="x"]')).toHaveCount(0);
  await expect(stage.locator('[data-ghost]')).toHaveCount(1);
  await look(page, 'move-clip');
  await page.mouse.move(x, y, { steps: 6 });
  await expect(stage.getByText('Center')).toHaveCount(2);
  await expect(page.locator('[data-guide-line="x"]')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('[data-move-stage]')).toHaveCount(0);
});

test('two fingers turn a clip and make it larger, and one undo takes it back', async ({ page }, { project }) => {
  test.skip(project.name === 'desktop', 'A mouse has one finger');
  await makeVideo(page);
  const { x, y, width } = await getMiddle(page, '[data-frame-box]');
  const stage = getStage(page);
  const fingers = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', turn?: number, spread = 0.25) => {
    const angle = ((turn ?? 0) * Math.PI) / 180;
    const [across, down] = [Math.cos(angle) * width * spread, Math.sin(angle) * width * spread];
    return fingers.send('Input.dispatchTouchEvent', { type, touchPoints: turn === undefined ? [] : [{ x: x - across, y: y - down, id: 1 }, { x: x + across, y: y + down, id: 2 }] });
  };
  await touch('touchStart', 0);
  for (let step = 1; step <= 10; step += 1) {
    await touch('touchMove', step * 3, 0.25 + step * 0.01);
  }
  await expect(stage.getByText(/^(29|30|31)°$/)).toBeVisible();
  await expect(stage.getByText(/^1[34]\d%$/)).toBeVisible();
  await look(page, 'twist-clip');
  await touch('touchEnd');
  await expect(page.locator('[data-move-stage]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true }).first()).toBeEnabled();

  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await touch('touchStart', 0);
  // A pinch that is a little crooked doesn't turn it
  await touch('touchMove', 1, 0.28);
  await touch('touchMove', 2, 0.32);
  await expect(stage.getByText('0°')).toBeVisible();
  await expect(stage.getByText(/^1[23]\d%$/)).toBeVisible();
  await touch('touchEnd');
});

test('moving a sticker shows its place, but a tap changes nothing', async ({ page }) => {
  await makeVideo(page);
  await page.getByRole('button', { name: 'Find a tool' }).click();
  await page.getByRole('textbox', { name: 'Find a tool' }).fill('sticker');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /sticker/i });
  await dialog.getByRole('button', { name: '😎', exact: true }).click();
  const box = page.getByRole('group', { name: 'Drag to move it' });
  await expect(box).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(400);
  const { x, y, width, height } = (await box.boundingBox())!;
  const frame = (await box.locator('..').boundingBox())!;
  const stage = getStage(page);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await expect(page.locator('[data-move-stage]')).toHaveCount(0);
  await page.mouse.move(frame.x + frame.width * 0.97, y + height / 2, { steps: 6 });
  await expect(stage.getByText('X position')).toBeVisible();
  await expect(stage.getByText(/^4\d$/)).toBeVisible();
  await look(page, 'move-sticker');
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2, { steps: 6 });
  await expect(stage.getByText('Center')).toHaveCount(2);
  await page.mouse.up();
  await expect(page.locator('[data-move-stage]')).toHaveCount(0);
});
