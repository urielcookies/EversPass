import type { Locator, Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const makeVideo = async (page: Page): Promise<void> => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[aria-label^="clip.mp4,"]:not([data-leaving])').first()).toBeVisible();
};
const getBar = (page: Page) => page.locator('.video-layout > header');
const look = async (page: Page, name: string) => {
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/bar-${name}.png` });
  }
};

/** Buttons of the bar that are cut off or lie on each other. */
const findCrowded = (page: Page) =>
  getBar(page).evaluate((bar) => {
    const buttons = [...bar.querySelectorAll('button, p')].filter((item) => item.checkVisibility());
    const boxes = buttons.map((item) => ({ name: item.getAttribute('aria-label') ?? item.textContent, box: item.getBoundingClientRect() }));
    return boxes.flatMap(({ name, box }, index) => {
      const next = boxes[index + 1]?.box;
      return box.left < 0 || box.right > window.innerWidth || (next && next.left < box.right - 1) ? [name] : [];
    });
  });

test('Settings opens the switches for the tools', async ({ page }) => {
  await makeVideo(page);
  await getBar(page).getByRole('button', { name: 'Settings', exact: true }).click();
  const choice = page.getByRole('dialog', { name: 'Choose your tools' });
  const voice = choice.getByRole('switch', { name: /^Voice/ });
  await expect(voice).toBeChecked();
  await look(page, `settings-${page.viewportSize()!.width}`);
  await voice.click();
  await expect(voice).not.toBeChecked();
  await expect(choice.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
  await choice.getByRole('button', { name: 'Close' }).click();
  await expect(choice).toHaveCount(0);

  // The way through the search is still there
  await getBar(page).getByRole('button', { name: 'Find a tool' }).click();
  await page.getByRole('button', { name: 'Choose your tools' }).click();
  await expect(page.getByRole('switch', { name: /^Voice/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Back', exact: true }).last()).toBeVisible();
});

test('everything in the top bar has room on small phones', async ({ page }, { project }) => {
  const sizes = { phone: [[360, 740], [390, 844]], 'phone-sideways': [[667, 375], [740, 360], [844, 390]] }[project.name];
  test.skip(!sizes, 'Only phones are this small');
  await makeVideo(page);
  for (const [width, height] of sizes!) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => findCrowded(page), { message: `${width} wide` }).toEqual([]);
    await look(page, `${width}`);
  }
});

// Some phones take longer to turn than the editor waits for
for (const [phone, slowness] of [['a phone', 0], ['a slow phone', 1200]] as const) {
  test(`Pro turns ${phone}, and nothing in the bar turns it back by accident`, async ({ page }, { project }) => {
    test.skip(project.name !== 'phone', 'Only an upright phone has to be turned');
    // Only what the page sees turns, because a window can't change its size while it fills the screen
    const tools = await page.context().newCDPSession(page);
    await page.exposeFunction('turnPhone', async (isSideways: boolean) => {
      const [width, height] = isSideways ? [844, 390] : [390, 844];
      await tools.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    });
    await page.addInitScript((delay) => {
      const turn = async (isSideways: boolean) => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        await (window as unknown as { turnPhone: (isSideways: boolean) => Promise<void> }).turnPhone(isSideways);
      };
      // Like Chrome on Android, with turning by itself switched off
      Object.assign(ScreenOrientation.prototype, {
        lock: async (way: string) => {
          if (!document.fullscreenElement) {
            throw new DOMException('Only on the whole screen', 'SecurityError');
          }
          await turn(way === 'landscape');
        },
        unlock: () => void turn(false),
      });
    }, slowness);
    const isFull = () => page.evaluate(() => document.fullscreenElement !== null);
    const mode = (name: string) => page.getByRole('button', { name, exact: true });
    const leave = page.getByRole('button', { name: 'Leave full screen' });
    await makeVideo(page);
    await mode('Pro').click();
    await expect(mode('Pro')).toHaveAttribute('aria-pressed', 'true');
    expect(await isFull()).toBe(true);
    await expect(page.getByRole('button', { name: 'Hide the tabs' })).toBeVisible();
    await expect(leave).toHaveCount(0);
    await mode('Simple').click();
    await expect(mode('Simple')).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(slowness * 3);
    await expect(mode('Simple')).toHaveAttribute('aria-pressed', 'true');
    expect(await isFull()).toBe(false);
  });
}

test('the tabs of a phone held sideways slide away, so the video and the tools get their room', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone-sideways', 'Computers can hide the tools instead');
  await makeVideo(page);
  const panel = page.locator('[data-tool-panel]');
  const getWidth = (item: Locator) => item.evaluate(({ clientWidth }) => clientWidth);
  const video = page.locator('[data-editor-area]');
  const tabs = page.getByRole('navigation', { name: 'Editing tools' });
  await expect(tabs).toBeVisible();
  const [videoBefore, panelBefore] = [await getWidth(video), await getWidth(panel)];

  await page.getByRole('button', { name: 'Hide the tabs' }).click();
  await expect(tabs).toHaveCount(0);
  await expect(panel).toBeVisible();
  expect(await getWidth(video)).toBeGreaterThan(videoBefore + 20);
  expect(await getWidth(panel)).toBeGreaterThan(panelBefore + 20);
  await expect(page.locator('[data-leaving]')).toHaveCount(0);
  await look(page, 'hidden');
  await page.getByRole('button', { name: 'Show the tabs' }).click();
  await expect(tabs).toBeVisible();
  expect(await getWidth(video)).toBe(videoBefore);
  expect(await getWidth(panel)).toBe(panelBefore);
});

test('a long panel stays above the tabs after the phone is turned upright', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone-sideways', 'Only a phone can be turned');
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  const clip = page.locator('[data-clip][aria-label^="clip.mp4,"]');
  await expect(clip).toHaveCount(1);
  const tabs = page.getByRole('navigation', { name: 'Editing tools' });
  await tabs.getByRole('button', { name: 'Color', exact: true }).click();
  await clip.click({ position: { x: 20, y: 15 } });
  await page.locator('[data-tool-panel]').getByRole('button', { name: /Adjust$/ }).first().click();
  await page.getByRole('button', { name: 'All steps', exact: true }).click({ timeout: 8000 });
  const steps = page.getByRole('group', { name: 'Color steps' });
  await expect(steps).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(steps).toBeVisible();
  const [panel, bar] = await Promise.all([steps.locator('..').boundingBox(), tabs.boundingBox()]);
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(bar!.y + 1);
  expect(await steps.locator('..').evaluate((element) => element.scrollHeight >= element.clientHeight && getComputedStyle(element).overflowY)).toBe('auto');
});
