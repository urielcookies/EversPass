import type { Locator, Page } from '@playwright/test';
import { getRowIndex, liftBelow } from '../src/lib/videoEditor/newRow';
import { addLayer, createReel, getVideoClips } from '../src/lib/videoEditor/timeline';
import { toTicks, type Media } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

const getSection = (page: Page) => page.getByRole('region', { name: 'Timeline' });
const getClips = (page: Page, name: string) => getSection(page).locator(`[aria-label^="${name},"]:not([data-leaving])`);
const openTab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

/** Places can only be measured once nothing slides in anymore. */
const settle = (page: Page) =>
  expect
    .poll(async () => {
      const measure = () => getSection(page).evaluate((section) => [section, ...section.querySelectorAll('[data-clip]')].map((item) => Object.values(item.getBoundingClientRect().toJSON())).join());
      const before = await measure();
      await page.waitForTimeout(120);
      return before === (await measure());
    })
    .toBe(true);

const makeVideo = async (page: Page, ...names: string[]) => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  const input = page.locator('.video-layout input[type="file"]').first();
  for (const name of names) {
    await input.setInputFiles(getFile(name));
    await expect(getClips(page, name)).toHaveCount(1);
  }
  await settle(page);
};
const addTitles = async (page: Page, ...titles: string[]) => {
  await openTab(page, 'Edit');
  for (const words of titles) {
    await page.getByRole('button', { name: /^Title/ }).first().click();
    await page.getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill(words);
    await page.getByRole('button', { name: /^(Add it|Done)$/ }).click();
    await expect(getClips(page, words)).toHaveCount(1);
    await page.getByRole('button', { name: /^(Select nothing|Whole video)$/ }).first().click();
  }
  await settle(page);
};

/** Holds a finger still until the clip comes up, moves it and lets go. */
const lift = async (page: Page, target: Locator, across: number, down: number, whileHeld?: () => Promise<void>) => {
  const fingers = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) => fingers.send('Input.dispatchTouchEvent', { type, touchPoints });
  const spot = (await target.boundingBox())!;
  // A part of it can be past the left side of a phone
  const [x, y] = [Math.max(spot.x, 0) + 40, spot.y + spot.height / 2];
  await touch('touchStart', [{ x, y }]);
  await expect(getSection(page).locator('[data-lifted]')).toHaveCount(1);
  if (across !== 0 || down !== 0) {
    for (let step = 1; step <= 10; step += 1) {
      await touch('touchMove', [{ x: x + (across * step) / 10, y: y + (down * step) / 10 }]);
    }
  }
  await whileHeld?.();
  await touch('touchEnd', []);
  await expect(getSection(page).locator('[data-lifted]')).toHaveCount(0);
  await settle(page);
};

test.describe('a new row under the others', () => {
  const file = { id: 'a', kind: 'video', name: 'a.mp4', duration: toTicks(4), width: 1920, height: 1080 } as Media;
  const one = addLayer(createReel('landscape', [file]), file, 0);
  const two = addLayer(one.timeline, file, 0);

  test('it is right over the video, and everything else keeps its order', () => {
    const next = liftBelow(two.timeline, two.newId, toTicks(1), { x: 0.5, y: 0.5, size: 1, turn: 0, opacity: 1 });
    const kinds = next.tracks.map(({ kind }) => kind);
    expect(kinds).toEqual(['layer', 'layer', 'video', 'music']);
    expect(next.clips.find(({ id }) => id === two.newId)).toMatchObject({ trackId: next.tracks[1].id, start: toTicks(1) });
    expect(next.clips.find(({ id }) => id === one.newId)?.trackId).toBe(next.tracks[0].id);
    expect(getVideoClips(next)).toHaveLength(1);
  });

  test('an empty row knows its place', () => {
    const rows = (['text', 'text', 'layer', 'video', 'music'] as const).map((kind) => ({ kind }));
    expect([getRowIndex(rows, 'text', false), getRowIndex(rows, 'text', true), getRowIndex(rows, 'layer', false), getRowIndex(rows, 'layer', true), getRowIndex(rows, 'music', true)]).toEqual([0, 2, 2, 3, 5]);
    expect(getRowIndex(rows.slice(3), 'layer', false)).toBe(0);
  });
});

test.describe('with a finger', () => {
  test.beforeEach(({}, { project }) => test.skip(project.name === 'desktop', 'For phones and tablets'));

  test('holding a clip and letting go opens its menu', async ({ page }) => {
    await makeVideo(page, 'clip.mp4');
    // In the middle of the clip, where it could be split
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await settle(page);
    await page.evaluate(() => window.addEventListener('click', () => document.body.toggleAttribute('data-clicked', true), true));
    await lift(page, getClips(page, 'clip.mp4'), 0, 0, () => expect(page.getByRole('menu')).toHaveCount(0));
    await expect(page.getByRole('menu')).toBeVisible();
    // Letting go isn't a click too, which would press what the menu has under the finger
    await page.waitForTimeout(400);
    await expect(page.locator('body[data-clicked]')).toHaveCount(0);
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
    await expect(getClips(page, 'clip.mp4')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a lifted title goes to another row, over all of them, and under all of them', async ({ page }) => {
    await makeVideo(page, 'clip.mp4');
    await addTitles(page, 'First', 'Second');
    const rows = page.locator('[data-row="text"]');
    const getOrder = () => rows.locator('[data-clip]').evaluateAll((clips) => clips.map((clip) => clip.getAttribute('aria-label')?.split(',')[0]));
    expect(await getOrder()).toEqual(['Second', 'First']);
    const height = (await getClips(page, 'First').boundingBox())!.height + 5;

    // The one that wasn't selected before, under the other one
    await lift(page, getClips(page, 'Second'), 0, height * 2 + 6);
    expect(await getOrder()).toEqual(['First', 'Second']);
    await expect(rows).toHaveCount(2);
    await lift(page, getClips(page, 'Second'), 0, -height * 2 - 8);
    expect(await getOrder()).toEqual(['Second', 'First']);
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    expect(await getOrder()).toEqual(['First', 'Second']);
  });

  test('a lifted video goes over the main one and back', async ({ page }) => {
    await makeVideo(page, 'clip.mp4', 'photo.jpg');
    const layers = page.locator('[data-row="layer"]');
    const height = (await getClips(page, 'clip.mp4').boundingBox())!.height;
    await lift(page, getClips(page, 'clip.mp4'), 0, -height);
    await expect(layers.locator('[data-clip]')).toHaveCount(1);
    await expect(page.locator('[data-row="video"] [data-clip]')).toHaveCount(1);
    await lift(page, layers.locator('[data-clip]'), 0, height);
    await expect(layers).toHaveCount(0);
    await expect(page.locator('[data-row="video"] [data-clip]')).toHaveCount(2);
  });

  test('the looks and what is under them stay above the tabs', async ({ page }) => {
    test.skip(test.info().project.name === 'phone-sideways', 'Its tabs are next to the tools');
    await makeVideo(page, 'clip.mp4');
    await openTab(page, 'Color');
    const hint = page.getByText('For the whole video. Tap a clip to change only that one.');
    const strength = page.getByRole('slider', { name: 'Strength', exact: true });
    const getTabs = async () => (await page.getByRole('navigation', { name: 'Editing tools' }).boundingBox())!.y;
    const getBottom = async (item: Locator) => {
      const { y, height } = (await item.boundingBox())!;
      return y + height;
    };
    await expect(hint).toBeVisible();
    await expect.poll(async () => (await getBottom(hint)) <= (await getTabs())).toBe(true);
    await page.getByRole('button', { name: 'Golden', exact: true }).click();
    await expect(hint).toHaveCount(0);
    await expect.poll(async () => (await getBottom(strength)) <= (await getTabs()) + 1).toBe(true);
  });

  test('the timeline gets higher, stays that way, and goes away for only the video', async ({ page }) => {
    await makeVideo(page, 'clip.mp4');
    const fingers = await page.context().newCDPSession(page);
    const pull = async (down: number, across = 0) => {
      const box = (await page.getByRole('separator', { name: 'Height of the timeline' }).boundingBox())!;
      const [x, y] = [box.x + box.width / 2 + across, box.y + box.height / 2];
      await fingers.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 10; step += 1) {
        await fingers.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (down * step) / 10 }] });
      }
      await fingers.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const getHeight = async () => Math.round((await getSection(page).boundingBox())!.height);
    const before = await getHeight();
    // Only the handle in the middle moves it
    await pull(-60, -110);
    await pull(-60, 110);
    await page.waitForTimeout(200);
    expect(await getHeight()).toBe(before);
    await pull(-60);
    await expect.poll(getHeight).toBeGreaterThan(before + 40);
    const higher = await getHeight();
    // Much further than there is room for
    await pull(-900);
    expect((await page.getByLabel('Video preview').boundingBox())!.height).toBeGreaterThan(70);
    await pull((await getHeight()) - higher);

    const small = (await page.getByLabel('Video preview').boundingBox())!;
    const kept = await getHeight();
    await pull(kept + 20);
    const bar = page.locator('[data-watch-bar]');
    await expect(bar).toBeVisible();
    await expect(getSection(page)).toBeHidden();
    await expect.poll(async () => (await page.getByLabel('Video preview').boundingBox())!.width).toBeGreaterThanOrEqual(small.width);
    await bar.getByRole('button', { name: 'Back to editing' }).click();
    await expect(bar).toHaveCount(0);
    expect(Math.abs((await getHeight()) - kept)).toBeLessThan(3);

    await expect(page.getByText('Saving', { exact: false })).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
    await settle(page);
    expect(Math.abs((await getHeight()) - kept)).toBeLessThan(3);
  });
});

test('the time of an edge shows while someone drags it', async ({ page }) => {
  await makeVideo(page, 'clip.mp4', 'photo.jpg');
  const clip = getClips(page, 'clip.mp4');
  const box = (await clip.boundingBox())!;
  await page.mouse.click(Math.max(box.x, 0) + 20, box.y + box.height / 2);
  await settle(page);
  const handle = (await clip.locator('[data-handle="end"]').boundingBox())!;
  const time = page.locator('[data-edge-time]');
  await expect(time).toBeHidden();
  const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y, { steps: 5 });
  await expect(time).toBeVisible();
  await expect(time).toHaveText(/^0:0[23]/);
  const line = (await page.locator('[data-edge-line]').boundingBox())!;
  expect(Math.abs(line.x - (x - 40))).toBeLessThan(14);
  await page.mouse.up();
  await expect(time).toBeHidden();

  // The start of a clip in the video always has the same time, so its length shows
  await settle(page);
  const start = (await clip.locator('[data-handle="start"]').boundingBox())!;
  const [left, middle] = [start.x + start.width / 2, start.y + start.height / 2];
  if (left > 0) {
    await page.mouse.move(left, middle);
    await page.mouse.down();
    await page.mouse.move(left + 30, middle, { steps: 5 });
    await expect(time).toHaveText(/^[23]\.\ds$/);
    await page.mouse.up();
  }
});

test('a swipe on the button for a song slides the timeline, and a press still opens it', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only an upright phone has the button there');
  // Chrome has two ways to choose files, and only one of them tells the tests
  await page.addInitScript(() => Object.assign(window, { opened: 0, showOpenFilePicker: async () => { Object.assign(window, { opened: 1 }); return []; } }));
  await makeVideo(page, 'clip.mp4');
  const isOpened = () => page.evaluate(() => (window as unknown as { opened: number }).opened === 1);
  const song = page.getByRole('button', { name: 'Add a song', exact: true });
  await expect(song).toBeVisible();
  const clip = getSection(page).locator('[data-clip]').first();
  const { x, y, height } = (await song.boundingBox())!;
  const before = (await clip.boundingBox())!.x;
  const fingers = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) => fingers.send('Input.dispatchTouchEvent', { type, touchPoints });
  const at = { x: x + 220, y: y + Math.min(height / 2, 12) };
  await touch('touchStart', [at]);
  for (let step = 1; step <= 10; step += 1) {
    await touch('touchMove', [{ x: at.x - step * 18, y: at.y }]);
  }
  await touch('touchEnd', []);
  await expect.poll(async () => (await clip.boundingBox())!.x).toBeLessThan(before - 50);
  // The name of the clip stays in sight
  await expect.poll(async () => (await clip.locator('[data-label-from]').boundingBox())!.x).toBeGreaterThanOrEqual(0);
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/slide-${page.viewportSize()!.width}.png` });
  }
  expect(await isOpened()).toBe(false);
  await song.tap();
  await expect.poll(isOpened).toBe(true);
});

test('in Pro an empty audio track is a button for a song, until there is one', async ({ page }, { project }) => {
  test.skip(!['desktop', 'phone-sideways'].includes(project.name), 'Pro needs a wide screen');
  await makeVideo(page, 'clip.mp4');
  const offer = getSection(page).getByRole('button', { name: 'Add a song', exact: true });
  const track = getSection(page).locator('[data-row="music"]');
  await expect(offer).toBeVisible();
  await expect(track).toHaveCount(0);
  await settle(page);
  const getVideo = () => page.locator('[data-editor-frame]').boundingBox();
  const video = await getVideo();
  await expect(getSection(page).getByRole('button', { name: 'Add text', exact: true })).toHaveCount(0);

  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('song.m4a'));
  await expect(getClips(page, 'song.m4a')).toHaveCount(1);
  await expect(track).toHaveCount(1);
  await expect(offer).toHaveCount(0);
  await settle(page);
  expect(await getVideo()).toEqual(video);

  // Without its song it is empty again, and the song can still be dragged to it from the list
  await getClips(page, 'song.m4a').click({ position: { x: 30, y: 10 } });
  await page.keyboard.press('Delete');
  await expect(getClips(page, 'song.m4a')).toHaveCount(0);
  await expect(offer).toBeVisible();
  if (project.name !== 'desktop') {
    return;
  }
  // The list is open from the start on a computer
  const from = (await page.locator('li[data-glide]').filter({ hasText: 'song' }).locator('[draggable="true"]').boundingBox())!;
  const to = (await offer.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 200, to.y - 60, { steps: 8 });
  await expect(track).toHaveCount(1);
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(getClips(page, 'song.m4a')).toHaveCount(1);
  await expect(track).toHaveCount(1);
});
