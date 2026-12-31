import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const start = async (page: Page, address = '/video-editor', title = 'Video Editor'): Promise<void> => {
  await page.goto(address);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
};

/** A clip that was moved or removed leaves a fading copy behind for a moment, which doesn't count. */
const getClips = (page: Page, name: string) => page.getByRole('region', { name: 'Timeline' }).locator(`[aria-label^="${name},"]:not([data-leaving])`);

/** The tools of the pro mode are in groups, and only one shows. */
const openGroup = (page: Page, name: string) => page.locator('[data-tool-panel]').getByRole('group', { name: 'Tools', exact: true }).getByRole('button', { name, exact: true }).click();

const openTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

const makeVideo = async (page: Page, ...names: string[]): Promise<void> => {
  await start(page);
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(names.map(getFile));
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
};

const playForAMoment = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
};

/** Puts a finger on the middle of something, moves it and lifts it. */
const dragFinger = async (page: Page, target: Locator, across: number, down: number, pause = 0): Promise<void> => {
  const fingers = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
    fingers.send('Input.dispatchTouchEvent', { type, touchPoints });
  const spot = (await target.boundingBox())!;
  const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
  await touch('touchStart', [{ x, y }]);
  for (let step = 1; step <= 10; step++) {
    await touch('touchMove', [{ x: x + (across * step) / 10, y: y + (down * step) / 10 }]);
    await page.waitForTimeout(pause);
  }
  await touch('touchEnd', []);
  // The timeline slides back under the red line for a moment
  await page.waitForTimeout(400);
};

const splitClip = async (page: Page): Promise<void> => {
  await playForAMoment(page);
  await page.getByRole('button', { name: 'Split', exact: true }).first().click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(2);
};

const exportVideo = async (page: Page): Promise<void> => {
  await openTab(page, 'Export');
  await page.getByRole('button', { name: 'Make video' }).click();
  await expect(page.getByRole('dialog', { name: 'Your video is ready' })).toBeVisible({ timeout: 40_000 });
};

test('the start screen says what it is and lets someone make a video', async ({ page }) => {
  await start(page);
  await expect(page).toHaveTitle('Free Video Editor With No Watermark | EversPass');
  await expect(page.getByRole('button', { name: /^Make a video/ })).toBeInViewport();
});

test('the start screen is in Spanish', async ({ page }) => {
  await start(page, '/es/video-editor', 'Editor de video');
  await expect(page).toHaveTitle('Editor de video gratis sin marca de agua | EversPass');
});

test('clips and songs go on the timeline, and nothing is outside the screen', async ({ page }) => {
  await makeVideo(page, 'clip.mp4', 'song.m4a');
  await expect(getClips(page, 'song.m4a')).toHaveCount(1);
  for (const name of ['Media', 'Edit', 'Color', 'Export']) {
    await expect(page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

for (const { device, isApple, accepted } of [
  { device: 'an iPhone or iPad', isApple: true, accepted: '.mp3,.m4a,.wav,.aac,.flac,.ogg' },
  { device: 'other devices', isApple: false, accepted: 'audio/*' },
]) {
  test(`the song button only asks for songs on ${device}`, async ({ page }) => {
    await page.addInitScript((isAppleDevice) => {
      // Not in Safari, and tests can't see the window it opens
      Reflect.deleteProperty(window, 'showOpenFilePicker');
      if (isAppleDevice) {
        Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' });
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      }
    }, isApple);
    await start(page);
    await page.locator('input[type="file"][multiple]').first().setInputFiles(getFile('clip.mp4'));
    await page.getByRole('button', { name: /^Blank/ }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /^Choose a song/ }).click();
    const chooser = await choosing;
    expect(await chooser.element().getAttribute('accept')).toBe(accepted);
    await chooser.setFiles(getFile('song.m4a'));
    await expect(page.getByRole('button', { name: /^song/ })).toBeVisible();
  });
}

test('a clip can be split, and put back with undo', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await splitClip(page);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
});

test('a title can be added', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('dialog').getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill('Our day');
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(getClips(page, 'Our day')).toHaveCount(1);
});

test('a title shows how long it is, also while its edge is dragged', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('dialog').getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill('Our day');
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  const title = getClips(page, 'Our day');
  await expect(title.getByText('4.0s', { exact: true })).toBeVisible();

  const edge = (await title.locator('[data-handle="start"]').boundingBox())!;
  const [x, y] = [edge.x + edge.width / 2, edge.y + edge.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y, { steps: 5 });
  await expect(title.getByText(/^[23]\.\ds$/)).toBeVisible();
  await page.mouse.up();
  await expect(title.getByText(/^[23]\.\ds$/)).toBeVisible();
});

test('a dragged title sticks to the same margin in every corner, and to the middle', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('dialog').getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill('Our day');
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  const title = page.getByRole('group', { name: 'Drag to move it' });
  const lines = page.locator('[data-guide-line]');
  await expect(title).toBeVisible();
  // The video glides to its new place first
  await page.waitForTimeout(600);
  const frame = (await title.locator('..').boundingBox())!;
  const margin = Math.min(frame.width, frame.height) * 0.05;
  const getRoom = async () => {
    const box = (await title.boundingBox())!;
    return { left: box.x - frame.x, right: frame.x + frame.width - box.x - box.width, top: box.y - frame.y, bottom: frame.y + frame.height - box.y - box.height };
  };
  await expect(lines).toHaveCount(0);

  for (const [side, end] of [['left', 'top'], ['right', 'top'], ['right', 'bottom'], ['left', 'bottom']] as const) {
    const room = await getRoom();
    const box = (await title.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    // Almost there, so the last bit has to come from the line
    const across = (room[side] - margin - 2) * (side === 'left' ? -1 : 1);
    const down = (room[end] - margin - 1) * (end === 'top' ? -1 : 1);
    await page.mouse.move(x, y);
    await page.mouse.down();
    // Long enough for a Mac to drag selected text instead, which other computers do right away
    await page.waitForTimeout(300);
    await page.mouse.move(x + across / 2, y + down / 2, { steps: 3 });
    await page.mouse.move(x + across, y + down, { steps: 3 });
    await expect(lines).toHaveCount(2);
    await page.mouse.up();
    await expect(lines).toHaveCount(0);
    const now = await getRoom();
    expect(Math.abs(now[side] - margin)).toBeLessThan(0.6);
    expect(Math.abs(now[end] - margin)).toBeLessThan(0.6);
  }

  const box = (await title.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width / 2 + 2, frame.y + frame.height / 2 + 1, { steps: 6 });
  await expect(lines).toHaveCount(2);
  await page.mouse.up();
  const middle = await getRoom();
  expect(Math.abs(middle.left - middle.right)).toBeLessThan(1);
  expect(Math.abs(middle.top - middle.bottom)).toBeLessThan(1);
});

test('a finger moves a selected title to another row and back', async ({ page }, { project }) => {
  test.skip(project.name === 'desktop', 'Fingers are for phones and tablets');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  for (const words of ['First', 'Second']) {
    await page.getByRole('button', { name: /^Title/ }).first().click();
    await page.getByRole('dialog').getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill(words);
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    await expect(getClips(page, words)).toHaveCount(1);
    await page.getByRole('button', { name: 'Select nothing' }).click();
  }
  // Both titles have to fit on the screen
  for (let press = 0; press < 3; press++) {
    await page.getByRole('button', { name: 'Zoom out' }).click();
  }
  const rows = page.locator('[data-row="text"]');
  await expect(rows).toHaveCount(2);
  const { width, height } = (await getClips(page, 'First').boundingBox())!;

  const drag = (across: number, down: number) => dragFinger(page, getClips(page, 'Second'), across, down);

  await drag(0, height + 5);
  await expect(rows).toHaveCount(2);
  await getClips(page, 'Second').tap();
  await expect(getClips(page, 'Second')).toHaveAttribute('aria-pressed', 'true');
  await drag(width + 12, 12);
  await expect(rows).toHaveCount(2);
  await drag(0, height + 5);
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('[data-clip]')).toHaveCount(2);
  await drag(0, -height - 12);
  await expect(rows).toHaveCount(2);
  // A slow finger doesn't open the menu on its way
  await dragFinger(page, getClips(page, 'Second'), 0, height + 5, 90);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(rows).toHaveCount(1);
});

test('a slider only follows a finger that goes sideways', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone-sideways', 'For fingers, and Simple has no volume here');
  await makeVideo(page, 'clip.mp4');
  const clip = (await getClips(page, 'clip.mp4').boundingBox())!;
  await page.touchscreen.tap(clip.x + 60, clip.y + clip.height / 2);
  await openTab(page, 'Edit');
  await page.locator('[data-tool-panel], [data-video-tools]').getByText('Sound', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Volume', exact: true }).click();
  const slider = page.getByRole('slider').first();
  await expect(slider).toHaveValue('1');

  const { width, height } = (await slider.boundingBox())!;
  const box = (await slider.boundingBox())!;
  await page.touchscreen.tap(box.x + width * 0.1, box.y + height / 2);
  await page.waitForTimeout(400);
  await expect(slider).toHaveValue('1');
  await dragFinger(page, slider, 5, -60);
  await expect(slider).toHaveValue('1');
  // The ruler goes along with the finger, so the smaller numbers come from the left
  await dragFinger(page, slider, 140, 0, 20);
  expect(Number(await slider.inputValue())).toBeLessThan(0.9);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(slider).toHaveValue('1');
});

test('a menu opens with a tap, and stays closed while scrolling', async ({ page }, { project }) => {
  test.skip(project.name === 'desktop', 'A mouse opens it right away');
  await makeVideo(page, 'clip.mp4', 'photo.jpg');
  const sort = page.getByRole('button', { name: /^Sort by/ });
  if (!(await sort.isVisible())) {
    await openTab(page, 'Media');
  }
  const choices = page.getByRole('menuitemradio');
  await dragFinger(page, sort, 0, -60);
  await expect(choices).toHaveCount(0);
  const tapPlace = async (place: { x: number; y: number; width: number; height: number } | null) => {
    if (!place) {
      throw new Error('Nothing to tap');
    }
    // Its right side, because the menu covers the left one on a phone
    await page.touchscreen.tap(place.x + place.width - 4, place.y + place.height / 2);
  };
  const sortPlace = await sort.boundingBox();
  await sort.tap();
  await expect(choices).not.toHaveCount(0);
  // The open menu covers the page, so only the place can be tapped
  await tapPlace(sortPlace);
  await expect(choices).toHaveCount(0);

  const infoPlace = await page.getByRole('button', { name: /^About / }).last().boundingBox();
  await sort.tap();
  await expect(choices).not.toHaveCount(0);
  await tapPlace(infoPlace);
  await expect(choices).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'About this file' })).toHaveCount(0);
});

test('the i on a file shows what the file knows, and does not add it to the video', async ({ page }) => {
  await makeVideo(page, 'clip.mp4', 'photo.jpg');
  const about = page.getByRole('button', { name: 'About clip.mp4' });
  if (!(await about.isVisible())) {
    await openTab(page, 'Media');
  }
  await about.click();
  const info = page.getByRole('dialog', { name: 'About this file' });
  const getRow = (section: string, label: string) => info.getByRole('region', { name: section, exact: true }).locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
  await expect(getRow('Picture', 'Size')).toHaveText('640 × 360');
  await expect(getRow('Picture', 'Frames per second')).toHaveText('30');
  await expect(getRow('Picture', 'Format')).toHaveText('H.264, 8-bit');
  await expect(getRow('Sound', 'Format')).toHaveText('AAC');
  await expect(getRow('Sound', 'Quality')).toHaveText('44.1 kHz, Mono');
  await expect(getRow('File', 'Name')).toHaveText('clip.mp4');
  await expect(getRow('File', 'Length')).toHaveText('4.0s');
  // This one doesn't say when it was filmed, so nothing should claim it does
  await expect(getRow('File', 'Date of the file')).toBeVisible();
  await expect(info.getByRole('region', { name: 'Filmed' })).toHaveCount(0);
  await info.getByRole('button', { name: 'Got it' }).click();
  await expect(info).toHaveCount(0);
  await expect(about).toBeVisible();
  if (await page.getByRole('dialog', { name: 'Media' }).isVisible()) {
    await page.keyboard.press('Escape');
  }
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
});

const FONTS = 'src/styles/fonts';

/** It saves by itself, shortly after the last change. */
const waitForSave = (page: Page): Promise<void> => page.waitForTimeout(1200);

/** Writes a title at the red line, in the window or right on the phone that is held sideways. */
const writeTitle = async (page: Page, words: string): Promise<void> => {
  await page.getByRole('button', { name: /^Title/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a title' });
  const field = dialog.getByRole('textbox', { name: /^(Title|Write your title)$/ });
  await expect(field).toBeFocused();
  await field.fill(words);
};

test('a title starts plain, gets another font, and says what is the default', async ({ page }, { project }) => {
  test.skip(project.name === 'phone-sideways', 'The keyboard leaves no room for fonts there');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await writeTitle(page, 'Ma\u00f1ana');
  const fonts = page.getByRole('dialog', { name: 'Add a title' }).getByRole('group', { name: 'Font', exact: true });
  await expect(fonts.getByRole('button', { name: 'Default' })).toHaveAttribute('aria-pressed', 'true');
  await fonts.getByRole('button', { name: 'Lobster' }).click();
  await expect(page.getByRole('textbox', { name: 'Write your title' })).toBeFocused();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  const style = page.getByRole('dialog', { name: 'Style' });
  await style.getByRole('button', { name: 'Designs', exact: true }).click();
  await expect(style.getByRole('button', { name: 'Basic' }).first()).toHaveAttribute('aria-pressed', 'true');
  // Another design keeps the font, and brings its own way of coming in
  await style.getByRole('group', { name: 'Design' }).getByRole('button', { name: 'Elegant' }).click();
  await style.getByRole('button', { name: 'Font', exact: true }).click();
  await expect(style.getByRole('button', { name: 'Lobster' })).toHaveAttribute('aria-pressed', 'true');
  await style.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'In and out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Rises (default)' })).toHaveAttribute('aria-pressed', 'true');
});

const openFonts = async (page: Page): Promise<Locator> => {
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  const style = page.getByRole('dialog', { name: 'Style' });
  await style.getByRole('button', { name: 'Font', exact: true }).click();
  return style;
};

test('an own font can be added, says which letters it lacks, and can be removed', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Only Pro has it, and the panel is the same everywhere');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  const style = await openFonts(page);
  const input = style.locator('input[type="file"]');
  await input.setInputFiles([`${FONTS}/archivo-latin.woff2`, getFile('photo.jpg')]);
  const own = style.getByRole('button', { name: 'archivo-latin', exact: true });
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await expect(style.getByRole('alert')).toContainText('photo.jpg');
  await expect(style.getByRole('status')).toHaveCount(0);
  await input.setInputFiles(`${FONTS}/archivo-vietnamese.woff2`);
  await expect(style.getByRole('status')).toContainText('This font has no B C D');
  await style.getByRole('button', { name: 'Remove archivo-vietnamese' }).click();
  await own.click();
  await style.getByRole('button', { name: 'Done' }).click();
  await waitForSave(page);
  await page.reload();
  await openFonts(page);
  await expect(page.getByRole('button', { name: 'archivo-latin', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'archivo-vietnamese', exact: true })).toHaveCount(0);
});

test('an own font travels in the project file', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Only Pro can add fonts');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  const style = await openFonts(page);
  await style.locator('input[type="file"]').setInputFiles(`${FONTS}/archivo-latin.woff2`);
  const own = page.getByRole('button', { name: 'archivo-latin', exact: true });
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await style.getByRole('button', { name: 'Done' }).click();
  await openTab(page, 'Export');
  await page.getByRole('button', { name: 'Save the project as a file' }).click();
  await page.getByRole('button', { name: /^With the clips/ }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
  const buffer = await readFile(await download.path());
  await page.keyboard.press('Escape');
  // As if this browser never had it
  await openFonts(page);
  await page.getByRole('button', { name: 'Remove archivo-latin' }).click();
  await expect(own).toHaveCount(0);
  await style.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'All projects' }).click();
  await page.getByLabel('Open a project file').and(page.locator('input')).setInputFiles({ name: 'video.everspass', mimeType: 'application/octet-stream', buffer });
  await getClips(page, 'Hello').click();
  await openFonts(page);
  await expect(own).toHaveAttribute('aria-pressed', 'true');
});

test('a phone that is held sideways writes titles without a window', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone-sideways');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await writeTitle(page, 'Hello');
  const writer = page.getByRole('dialog', { name: 'Add a title' });
  await expect(writer.getByRole('group', { name: 'Design' })).toHaveCount(0);
  // The keyboard of a phone closes when nothing is being written in, even for a moment
  await page.evaluate(() => document.addEventListener('focusout', ({ relatedTarget }) => { document.body.dataset.lostFocus = String(relatedTarget === null); }));
  await writer.getByRole('button', { name: 'Second line' }).click();
  await expect(writer.getByRole('textbox', { name: 'Date, place or name' })).toBeFocused();
  expect(await page.evaluate(() => document.body.dataset.lostFocus)).toBe('false');
  await writer.getByRole('textbox', { name: 'Date, place or name' }).fill('Chihuahua');
  // A keyboard leaves very little, and the words have to stay in sight
  const size = page.viewportSize()!;
  for (const height of [90, 56, 30]) {
    await page.setViewportSize({ ...size, height });
    await writer.getByRole('textbox', { name: 'Title' }).focus();
    await expect(writer.getByRole('textbox', { name: 'Title' })).toBeInViewport({ ratio: 0.9 });
    await expect(writer.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 0.9 });
  }
  await page.setViewportSize(size);
  await writer.getByRole('button', { name: 'Done' }).click();
  await expect(getClips(page, 'Hello')).toHaveCount(1);
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  const style = page.getByRole('dialog', { name: 'Style' });
  for (const [topic, choice] of [['Designs', 'Bold'], ['Font', 'Oswald'], ['Color', '#f4c95d']]) {
    await style.getByRole('button', { name: topic, exact: true }).click();
    await style.getByRole('button', { name: choice, exact: true }).click();
  }
  await style.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'In and out', exact: true }).click();
  await page.getByRole('button', { name: 'At the end', exact: true }).click();
  await page.getByRole('button', { name: 'Hard cut', exact: true }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Edit words' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit the title' }).getByRole('textbox', { name: 'Title' })).toHaveValue('Hello');
});

test('a text template writes the time that the clock of the camera showed', async ({ page }, { project }) => {
  test.skip(project.name === 'phone' || project.name === 'tablet', 'Only Pro has it');
  // Like a Sony camera, with the right clock and the wrong time zone
  const note = Buffer.from('<NonRealTimeMeta><CreationDate value="2026-11-23T17:10:42+00:00"/></NonRealTimeMeta>');
  const head = Buffer.alloc(8);
  head.writeUInt32BE(note.length + 8);
  head.write('free', 4);
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles({ name: 'sony.mp4', mimeType: 'video/mp4', buffer: Buffer.concat([await readFile(getFile('clip.mp4')), head, note]) });
  await expect(getClips(page, 'sony.mp4')).toHaveCount(1);
  await openTab(page, 'Edit');
  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save as text template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as text template' });
  await dialog.getByRole('textbox', { name: 'Name of the text template' }).fill('Clock');
  await dialog.getByRole('textbox', { name: 'Title' }).fill('');
  await dialog.getByRole('button', { name: '+ Time filmed' }).click();
  await dialog.getByRole('button', { name: '24 hours' }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('button', { name: 'Add Clock' }).click();
  await expect(page.getByRole('region', { name: 'Timeline' }).locator('[aria-label]').filter({ hasText: '17:10' }).first()).toBeVisible();
});

test('a title becomes a template that fills in the date and time', async ({ page }, { project }) => {
  test.skip(project.name === 'phone' || project.name === 'tablet', 'Only Pro has it');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save as text template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as text template' });
  await dialog.getByRole('textbox', { name: 'Name of the text template' }).fill('When');
  await dialog.getByRole('textbox', { name: 'Title' }).fill('');
  await dialog.getByRole('button', { name: '+ Time filmed' }).click();
  await dialog.getByRole('button', { name: '+ Date' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('{time} {date}');
  await dialog.getByRole('button', { name: '24 hours' }).click();
  await dialog.getByRole('group', { name: 'Date' }).getByRole('button').last().click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('button', { name: 'Add When' }).click();
  await expect(page.getByRole('region', { name: 'Timeline' }).locator('[aria-label]').filter({ hasText: /\d\d:\d\d \d{4}-\d\d-\d\d/ }).first()).toBeVisible();
  // The clip has no date of its own, so nobody should trust this one blindly
  await expect(page.getByText('This is the date of its file')).toBeVisible();
  await page.getByRole('button', { name: 'Same look for all' }).click();
  await expect(page.getByText('The other title from this text template looks the same now.')).toBeVisible();
  // It is there for the next video too, until someone removes it
  await waitForSave(page);
  await page.reload();
  await page.getByRole('button', { name: 'Edit words' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('button', { name: 'Remove When' }).click();
  await page.getByRole('button', { name: 'Delete When?' }).click();
  await expect(page.getByRole('button', { name: 'Add When' })).toHaveCount(0);
});

test('one button saves the title under the red line, and offers the saved ones where there is none', async ({ page }, { project }) => {
  test.skip(project.name === 'phone' || project.name === 'tablet', 'Only Pro has it');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await page.keyboard.press('Escape');
  const save = page.getByRole('button', { name: 'Save as text template', exact: true });
  const saved = page.getByRole('button', { name: 'My text templates', exact: true });
  await saved.click();
  await expect(page.getByText('You have no text templates yet.')).toBeVisible();
  await expect(save).toHaveCount(0);

  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await expect(saved).toHaveCount(0);
  await save.click();
  const dialog = page.getByRole('dialog', { name: 'Save as text template' });
  await dialog.getByRole('textbox', { name: 'Name of the text template' }).fill('Mine');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press('Escape');
  await page.keyboard.press('End');
  await expect(save).toHaveCount(0);
  await saved.click();
  await page.getByRole('button', { name: 'Add Mine' }).click();
  await expect(getClips(page, 'Hello')).toHaveCount(2);
});

test('a change made while the fonts of a title load stays', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save as text template' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Name of the text template' }).fill('Again');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  // Like a slow connection, until the test lets them go
  const waiting: (() => void)[] = [];
  await page.exposeFunction('waitForFonts', () => new Promise<void>((resolve) => waiting.push(resolve)));
  await page.evaluate(() => {
    const load = FontFace.prototype.load;
    FontFace.prototype.load = async function () {
      await (window as unknown as { waitForFonts: () => Promise<void> }).waitForFonts();
      return load.call(this);
    };
  });
  const changeMeanwhile = async (title: string, titles: number, clips: number) => {
    await getClips(page, 'clip.mp4').first().click();
    await page.getByRole('button', { name: 'Duplicate', exact: true }).first().click();
    await expect(getClips(page, 'clip.mp4')).toHaveCount(clips);
    await expect(getClips(page, title)).toHaveCount(titles - 1);
    waiting.splice(0).forEach((go) => go());
    await expect(getClips(page, title)).toHaveCount(titles);
    await expect(getClips(page, 'clip.mp4')).toHaveCount(clips);
    await page.keyboard.press('Escape');
  };
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('button', { name: 'Add Again' }).click();
  await changeMeanwhile('Hello', 2, 2);
  await writeTitle(page, 'Later');
  await page.getByRole('button', { name: 'Done' }).click();
  await changeMeanwhile('Later', 1, 3);
});

test('a video opens again where someone left it', async ({ page }) => {
  await makeVideo(page, 'clip.mp4', 'photo.jpg');
  await openTab(page, 'Edit');
  await page.getByRole('button', { name: 'Zoom in' }).first().click();
  await playForAMoment(page);
  await writeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  const title = getClips(page, 'Hello');
  await expect(title).toHaveCount(1);
  const read = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('everspass-video-view:'))?.[1]);
  await page.waitForTimeout(1200);
  const view = await read();
  const width = (await title.boundingBox())!.width;
  expect(JSON.parse(view ?? '{}')).toMatchObject({ page: 'edit', time: expect.any(Number) });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit words' })).toBeVisible();
  await expect.poll(async () => (await title.boundingBox())?.width).toBeCloseTo(width, 0);
  await page.waitForTimeout(1200);
  expect(await read()).toBe(view);
  await openTab(page, 'Color');
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(title).toHaveCount(1);
  await expect(page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Color', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Undo' }).first()).toBeDisabled();
});

test('a LUT is only for its project until someone wants it everywhere', async ({ page }, { project }) => {
  test.skip(['phone', 'tablet'].includes(project.name), 'My LUTs is in Pro');
  const cube = ['LUT_3D_SIZE 2', '0 0 0', '1 0.1 0', '0 0.9 0', '1 0.9 0', '0 0 0.7', '1 0 0.7', '0 0.9 0.7', '1 0.9 0.7'].join('\n');
  const dialog = page.getByRole('dialog', { name: 'My LUTs' });
  const openLuts = async () => {
    await openTab(page, 'Color');
    await openGroup(page, 'Look');
    await page.getByRole('button', { name: 'My LUTs', exact: true }).click();
    await expect(dialog).toBeVisible();
  };
  const closeProject = async () => {
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'All projects', exact: true }).click();
  };
  const countSaved = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const request = indexedDB.open('everspass-video-editor');
          request.onsuccess = () => {
            const count = request.result.transaction('luts').objectStore('luts').count();
            count.onsuccess = () => {
              request.result.close();
              resolve(count.result);
            };
          };
        }),
    );
  await makeVideo(page, 'clip.mp4');
  await openLuts();
  await page.locator('input[accept=".cube"]').first().setInputFiles(['Warm', 'Cold'].map((name, index) => ({ name: `${name}.cube`, mimeType: 'text/plain', buffer: Buffer.from(cube.replace('0.1', `0.${index + 1}`)) })));
  const own = dialog.getByRole('region', { name: 'This project' });
  const everywhere = dialog.getByRole('region', { name: 'All projects' });
  await expect(own.getByRole('listitem')).toHaveCount(2);
  await expect(everywhere).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Warm: Use in all projects' }).click();
  await expect(everywhere.getByRole('listitem')).toHaveText(['Warm']);
  await expect(own.getByRole('listitem')).toHaveCount(1);
  await closeProject();

  await makeVideo(page, 'clip.mp4');
  await openLuts();
  await expect(dialog.getByRole('listitem')).toHaveText(['Warm']);
  await closeProject();

  // The first project takes the one that only it had along
  expect(await countSaved()).toBe(2);
  await page.getByRole('button', { name: /options/i }).last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(countSaved).toBe(1);
});

test('the color of a clip can be saved and used again', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Color steps are next to the video there');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Color');
  await getClips(page, 'clip.mp4').click();
  const steps = page.locator('[data-step]');
  const values = page.locator('[data-part="steps"]');
  const light = values.getByRole('slider', { name: /^Exposure/ });
  await values.getByRole('button', { name: 'Adjust', exact: true }).click();
  await light.fill('1.5');
  await page.getByRole('button', { name: 'Save color' }).click();
  await page.getByRole('textbox', { name: 'Name of this color' }).fill('Sunny');
  await page.keyboard.press('Enter');
  const saved = page.getByRole('region', { name: 'This project' });
  await expect(saved.getByRole('listitem')).toHaveCount(1);

  // On a clip that has other color work, and on one without any
  await light.fill('-2');
  await saved.getByText('Sunny').click();
  await expect(light).toHaveValue('1.5');
  await expect(steps).toHaveCount(1);
  await page.getByRole('button', { name: 'Adjust: Options' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(steps).toHaveCount(0);
  await saved.getByText('Sunny').click();
  await expect(light).toHaveValue('1.5');

  await page.getByRole('button', { name: 'Sunny: Use in all projects' }).click();
  await expect(page.getByRole('region', { name: 'All projects' }).getByText('Sunny')).toBeVisible();
  await page.getByRole('button', { name: 'Remove Sunny' }).click();
  await expect(page.getByText('Sunny')).toHaveCount(0);
  await expect(light).toHaveValue('1.5');
});

test('a style without a title leaves no empty row behind', async ({ page }, { project }) => {
  test.skip(['phone', 'tablet'].includes(project.name), 'Only Pro asks for the title of a style');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  const rows = page.locator('[data-row="text"]');
  for (const { words, count } of [{ words: 'Our day', count: 1 }, { words: '', count: 0 }]) {
    await openGroup(page, 'Effects');
    await page.getByRole('button', { name: 'Styles', exact: true }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill(words);
    await page.getByRole('dialog').getByRole('button', { name: 'Make my video' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(getClips(page, 'Our day')).toHaveCount(count);
    await expect(rows).toHaveCount(count);
  }
});

test('a point shows its time while it is dragged', async ({ page }, { project }) => {
  test.skip(['phone', 'tablet'].includes(project.name), 'Fades of a clip are in Pro');
  await makeVideo(page, 'clip.mp4');
  // A click of the test tool itself can scroll the timeline out of place when the computer is busy
  const clip = (await getClips(page, 'clip.mp4').boundingBox())!;
  await page.mouse.click(clip.x + clip.width / 2, clip.y + clip.height / 2);
  await openTab(page, 'Edit');
  if (!(await page.getByRole('button', { name: 'Fade in' }).first().isVisible())) {
    await openGroup(page, 'Effects');
    await page.getByRole('button', { name: 'Opacity and fades', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Fade in' }).first().click();

  const point = getClips(page, 'clip.mp4').locator('[data-key]').nth(1);
  const time = page.locator('[data-key-time]');
  await expect(time).toHaveCount(0);
  const spot = (await point.boundingBox())!;
  const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await expect(time).toHaveText(/^0:01:\d\d$/);
  await page.mouse.move(x + 60, y, { steps: 4 });
  await expect(time).toHaveText(/^0:02:\d\d$/);
  await expect(time).toBeInViewport({ ratio: 1 });
  await page.mouse.up();
  await expect(time).toHaveCount(0);
});

test('the tools of Pro are in groups, and opacity and fades are one tool', async ({ page }, { project }) => {
  test.skip(['phone', 'tablet'].includes(project.name), 'Only Pro has groups');
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  const getTool = async (group: string, name: string) => {
    await openGroup(page, group);
    return page.locator('[data-work-tools]').getByRole('button', { name, exact: true });
  };
  await expect(await getTool('Add', 'Title')).toBeVisible();
  await expect(await getTool('Effects', 'Fades')).toBeAttached();

  const clip = (await getClips(page, 'clip.mp4').boundingBox())!;
  await page.mouse.click(clip.x + clip.width / 2, clip.y + clip.height / 2);
  await expect(page.getByRole('button', { name: 'This clip', exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Split', exact: true }).first()).toBeVisible();
  await expect(await getTool('Sound', 'Volume')).toBeAttached();
  await expect(await getTool('Effects', 'Opacity')).toHaveCount(0);
  await (await getTool('Effects', 'Opacity and fades')).click();
  const opacity = page.getByRole('slider', { name: /^Opacity/ });
  await expect(opacity).toBeInViewport();
  const picture = page.getByRole('group', { name: 'Picture', exact: true }).getByRole('button', { name: 'Fade in' });
  await expect(picture).toBeInViewport();
  expect((await opacity.boundingBox())!.y).toBeGreaterThan((await picture.boundingBox())!.y);
  await opacity.fill('0.5');
  await expect(opacity).toHaveValue('0.5');
});

test('the video downloads as an MP4 that plays', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await exportVideo(page);
  const waiting = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Download' }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(/\.mp4$/);
  const data = (await readFile(await file.path())).toString('base64');
  const video = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    const element = document.createElement('video');
    element.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    await new Promise((resolve, reject) => {
      element.onloadeddata = resolve;
      element.onerror = () => reject(new Error('The video does not play'));
    });
    return { width: element.videoWidth, height: element.videoHeight, seconds: element.duration };
  }, data);
  expect(video.width / video.height).toBeCloseTo(16 / 9, 1);
  expect(video.seconds).toBeCloseTo(4, 0);
});

test('the video and its edits are still there after a reload', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await splitClip(page);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(2);
});

test('the back button of the browser goes to all videos, where it can be opened and deleted', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await page.goBack();
  await expect(page).toHaveURL(/\/video-editor$/);
  await page.getByRole('button', { name: 'Open My project' }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await page.getByRole('button', { name: 'More options for My project' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: 'Open My project' })).toHaveCount(0);
});

test('guided mode asks its questions, and gives the clip to the full editor', async ({ page }) => {
  await start(page);
  await page.locator('input[type="file"][multiple]').first().setInputFiles(getFile('clip.mp4'));
  await page.getByRole('button', { name: /^Blank/ }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Add a song?' })).toBeVisible();
  await page.getByRole('button', { name: 'Do it myself' }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
});

test('sending a video to an album asks to sign in, and comes back to the editor', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await exportVideo(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Send to album' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'sign in' }).click();
  const asked = await page.evaluate(() => (window as Window & { askedToSignIn?: object }).askedToSignIn);
  expect(asked).toMatchObject({ fallbackRedirectUrl: '/video-editor', signUpFallbackRedirectUrl: '/video-editor' });
});

test('search engines can read the page before any code runs', async ({ request }) => {
  for (const { address, title, text } of [
    { address: '/video-editor', title: 'Video Editor', text: 'A free video editor in your browser' },
    { address: '/es/video-editor', title: 'Editor de video', text: 'Un editor de video gratis en tu navegador' },
  ]) {
    const html = await (await request.get(address)).text();
    expect(html).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
    expect(html).toContain(text);
    expect(html).not.toMatch(/coming soon|muy pronto/i);
  }
});

test('the text below is there on the start screen, and gone once there are videos', async ({ page }) => {
  await start(page);
  const text = page.getByRole('heading', { name: 'A free video editor in your browser' });
  await text.scrollIntoViewIfNeeded();
  await expect(text).toBeInViewport();
  await makeVideo(page, 'clip.mp4');
  await expect(text).toBeHidden();
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open My project' })).toBeVisible();
  await expect(text).toBeHidden();
});

test('people with an account do not see the text below', async ({ page }) => {
  // Set in the page, since the server would ask the real login about it
  await page.addInitScript(() => {
    document.cookie = '__client_uat=1';
  });
  await start(page);
  await expect(page.getByRole('button', { name: /^Make a video/ })).toBeVisible();
  await page.waitForFunction(() => (window as Window & { Clerk?: { loaded: boolean } }).Clerk?.loaded);
  await expect(page.getByRole('heading', { name: 'A free video editor in your browser' })).toBeHidden();
});

test('the language button changes the editor and the text below without a reload', async ({ page }) => {
  await start(page);
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));
  await page.locator('a[data-lang-switch="es"]').first().evaluate((link: HTMLElement) => link.click());
  await expect(page.getByRole('heading', { level: 1, name: 'Editor de video' })).toBeVisible();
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
  await makeVideo(page, 'clip.mp4');
  expect((await Promise.all(code)).filter((text) => text.includes('/albums/photos/$sessionId'))).toEqual([]);
});

test('a video opened before its screen has loaded waits for it, and says so when it cannot load', async ({ page }) => {
  let release = (_isLoaded: boolean): void => undefined;
  const isLoaded = new Promise<boolean>((resolve) => {
    release = resolve;
  });
  await page.route(/\/_astro\/EditorScreen\.[^/]+\.js$/, async (route) => ((await isLoaded) ? route.continue() : route.abort()));
  await start(page);
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await expect(page.locator('.page-loading-ghost')).toBeVisible();
  release(false);
  await expect(page.getByRole('alert')).toContainText("This page couldn't be loaded");
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(page.getByRole('button', { name: 'Try again' }).last()).toBeVisible();
});

test('nothing jumps when the editor takes the place of the loading ghost', async ({ page }) => {
  await page.addInitScript(() => {
    const measured = Object.assign(window, { jumped: 0 });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        measured.jumped += (entry as PerformanceEntry & { value: number }).value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await start(page);
  await expect(page.getByRole('heading', { name: 'A free video editor in your browser' })).toBeVisible();
  await page.waitForTimeout(500);
  // Google calls anything up to this good
  expect(await page.evaluate(() => (window as Window & { jumped?: number }).jumped)).toBeLessThan(0.1);
});

test('Reset in Color takes the look, the LUT and every color off one clip', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await getClips(page, 'clip.mp4').click();
  await openTab(page, 'Color');
  const reset = page.getByRole('button', { name: 'Reset', exact: true });
  await expect(reset).toBeDisabled();
  const isPro = (await page.getByRole('button', { name: 'Pro', exact: true }).getAttribute('aria-pressed')) === 'true';
  if (isPro) {
    await openGroup(page, 'Look');
  }
  const look = page.getByRole('button', { name: 'Golden', exact: true }).first();
  await look.click();
  await expect(look).toHaveAttribute('aria-pressed', 'true');
  if (isPro && (await reset.isHidden())) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  }
  await reset.click();
  await expect(page.getByText('The colors of this clip are reset. Undo brings them back.')).toBeVisible();
  await expect(reset).toBeDisabled();
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(reset).toBeEnabled();
});

test('a transition starts at 1 second, keeps its time and can be typed', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1200, 'the values are next to the video there');
  await makeVideo(page, 'clip.mp4', 'photo.jpg');
  await getClips(page, 'photo.jpg').click();
  await openTab(page, 'Edit');
  const transition = page.locator('[data-part="transition"]');
  await transition.getByRole('button', { name: 'Blend', exact: true }).click();
  const takes = transition.getByRole('group', { name: 'Takes' });
  const time = takes.getByRole('button', { name: 'Takes: type a number' });
  const type = async (group: Locator, text: string) => {
    await group.getByRole('button', { name: /: type a number$/ }).click();
    await group.getByRole('textbox').fill(text);
    await group.getByRole('textbox').press('Enter');
  };
  await expect(time).toHaveText('1s');

  await type(takes, '0.7');
  await transition.getByRole('button', { name: 'Glitch', exact: true }).click();
  await expect(time).toHaveText('0.7s');

  // Only half of the shorter clip fits
  await type(takes, '30');
  await expect(takes.getByText(/half of the shorter clip/)).toBeVisible();
  await expect(time).toHaveText('1.5s');

  await page.getByRole('button', { name: 'Whole video', exact: true }).first().click();
  const black = page.getByRole('group', { name: 'Goes to black' });
  if (await black.isHidden()) {
    await openGroup(page, 'Effects');
    await page.getByRole('button', { name: 'Fades', exact: true }).click();
  }
  await type(black, '3,5');
  await expect(black.getByRole('button', { name: /: type a number$/ })).toHaveText('3.5s');
  await type(black, '99');
  await expect(black.getByText(/longer than the video/)).toBeVisible();
});

test('the full screen button hides the browser in the pro mode and brings it back', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  const enter = page.getByRole('button', { name: 'Full screen', exact: true });
  const isPro = (await page.getByRole('button', { name: 'Pro', exact: true }).getAttribute('aria-pressed')) === 'true';
  await expect(enter).toBeVisible({ visible: isPro });
  if (!isPro) {
    return;
  }
  const isFull = () => page.evaluate(() => document.fullscreenElement !== null);
  await enter.click();
  const leave = page.getByRole('button', { name: 'Leave full screen' });
  await expect(leave).toBeVisible();
  expect(await isFull()).toBe(true);
  await leave.click();
  await expect(enter).toBeVisible();
  expect(await isFull()).toBe(false);

  // It ends when someone leaves the project
  await enter.click();
  await expect(leave).toBeVisible();
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await expect.poll(isFull).toBe(false);
});

test('a zoom goes from one frame of the picture to another', async ({ page }, info) => {
  // Zoom is one of the tools of the pro mode, which upright screens don't have
  test.skip(['phone', 'tablet'].includes(info.project.name));
  await makeVideo(page, 'clip.mp4');
  const pro = page.getByRole('button', { name: 'Pro', exact: true });
  if ((await pro.getAttribute('aria-pressed')) !== 'true') {
    await pro.click();
  }
  await getClips(page, 'clip.mp4').first().click();
  const openZoom = async () => {
    await page.getByRole('button', { name: 'Find a tool' }).click();
    await page.getByRole('textbox', { name: 'Find a tool' }).fill('dynamic zoom');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'From one frame to another' }).click();
  };
  const frames = page.locator('[data-zoom-frames]');
  const end = frames.getByRole('group', { name: 'Frame: At the end' });
  const getPlace = async () => {
    const [all, box] = [await frames.boundingBox(), await end.boundingBox()];
    return { left: (box!.x - all!.x) / all!.width, top: (box!.y - all!.y) / all!.height, width: box!.width / all!.width };
  };

  // Escape forgets the frames, but not the clip
  await openZoom();
  await expect(frames).toBeVisible();
  await expect(page.locator('[data-frames-panel]').getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 0.9 });
  await page.keyboard.press('Escape');
  await expect(frames).toBeHidden();
  await page.getByRole('button', { name: 'From one frame to another' }).click();

  // Far past the corner, where it has to stop at the edge
  const box = (await end.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 2, box.y + box.height * 2, { steps: 6 });
  await page.mouse.up();
  const chosen = await getPlace();
  expect(chosen.left + chosen.width).toBeCloseTo(1, 1);
  expect(chosen.width).toBeCloseTo(1 / 1.4, 1);
  await page.locator('[data-frames-panel]').getByRole('button', { name: 'Done' }).click();
  await expect(frames).toBeHidden();

  // They are kept as keyframes, so they are the same after a reload
  await waitForSave(page);
  await page.reload();
  await getClips(page, 'clip.mp4').first().click();
  await openZoom();
  await expect(page.getByText('This replaces the zoom and movement this clip has now.')).toBeVisible();
  const kept = await getPlace();
  expect(kept.left).toBeCloseTo(chosen.left, 2);
  expect(kept.top).toBeCloseTo(chosen.top, 2);
  expect(kept.width).toBeCloseTo(chosen.width, 2);
});
