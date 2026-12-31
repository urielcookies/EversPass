import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { getCaptionMoment, getShownCaption } from '../src/lib/videoEditor/captionArt';
import { addHeard, CAPTION_STYLES, editCaption, getCaptionLines, getLookOf, getUnheard, moveCaption, placeCaption, setCaptionLook, setLookOfAll, splitCaption, toggleLit } from '../src/lib/videoEditor/captions';
import { getVersionFor } from '../src/lib/videoEditor/convertProject';
import { moveVideoClips, setSpeed, splitClip } from '../src/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Media, type Timeline } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

/** A wide video, with room for two whole sentences. */
const readSample = async () => {
  const sample = JSON.parse(await readFile(new URL('./samples/captions.json', import.meta.url), 'utf8'));
  const { timeline } = sample.project;
  return { ...sample, project: { ...sample.project, timeline: { ...timeline, shape: 'landscape', captions: { ...timeline.captions, size: undefined } } } };
};
const getText = (timeline: Timeline) => getCaptionLines(timeline).map(({ words, start, end }) => [words.map(({ text }) => text).join(' '), Number(toSeconds(start).toFixed(2)), Number(toSeconds(end).toFixed(2))]);

test.describe('sentences', () => {
  test.beforeEach(({}, { project }) => test.skip(project.name !== 'desktop', 'The same everywhere'));
  let timeline: Timeline;
  test.beforeEach(async () => {
    timeline = (await readSample()).project.timeline;
  });
  const find = (current: Timeline, words: string) => getCaptionLines(current).find((line) => line.words[0].text === words)!;

  test('one that was moved stays there, and never goes over another one', () => {
    expect(getText(timeline)).toEqual([['This is our lake', 0.2, 2], ['and our boat', 2, 3.95]]);
    const moved = placeCaption(timeline, find(timeline, 'and'), toTicks(3), 'whole');
    expect(getText(moved)).toEqual([['This is our lake', 0.2, 2.25], ['and our boat', 3, 4.95]]);
    expect(toSeconds(find(moved, 'and').words[1].start)).toBeCloseTo(3.3, 2);
    // There is no room between the first one and the start
    expect(getText(placeCaption(moved, find(moved, 'and'), 0, 'whole'))[1][1]).toBeCloseTo(1.9, 2);
    // Over the other one, behind it
    expect(getText(placeCaption(timeline, find(timeline, 'This'), toTicks(5), 'whole')).map(([words]) => words)).toEqual(['and our boat', 'This is our lake']);
  });

  test('its ends can be trimmed, but not away', () => {
    const later = placeCaption(timeline, find(timeline, 'and'), toTicks(2.5), 'start');
    expect(getText(later)[1]).toEqual(['and our boat', 2.5, 3.95]);
    expect(getText(placeCaption(later, find(later, 'and'), toTicks(5), 'end'))[1]).toEqual(['and our boat', 2.5, 5]);
    expect(getText(placeCaption(timeline, find(timeline, 'and'), toTicks(9), 'start'))[1][1]).toBeCloseTo(3.75, 2);
    expect(getText(placeCaption(timeline, find(timeline, 'This'), toTicks(3), 'end'))[0][2]).toBeCloseTo(2, 2);
  });

  test('it goes along with its clip', () => {
    const moved = placeCaption(timeline, find(timeline, 'and'), toTicks(3), 'whole');
    const swapped = moveVideoClips(moved, ['a'], 1);
    expect(toSeconds(find(swapped, 'and').start)).toBeCloseTo(5, 2);
    const fast = setSpeed(moved, 'a', 2);
    expect(toSeconds(find({ ...fast, clips: fast.clips.map((clip) => ({ ...clip, hasSpeedSound: true })) }, 'and').start)).toBeCloseTo(1.5, 2);
    // A cut through it leaves words on both sides, each on their own
    const cut = splitClip(placeCaption(timeline, find(timeline, 'and'), toTicks(2.05), 'whole'), 'a', toTicks(2.5))!;
    expect(getText(cut.timeline)).toEqual([['This is our lake', 0.2, 2.05], ['and our', 2.05, 2.5], ['boat', 2.5, 4]]);
  });

  test('splitting, editing, highlighting and deleting', () => {
    const cut = splitCaption(timeline, find(timeline, 'This'), toTicks(1));
    expect(getText(cut).map(([words]) => words)).toEqual(['This is', 'our lake', 'and our boat']);
    const moved = placeCaption(timeline, find(timeline, 'and'), toTicks(3), 'whole');
    const cutMoved = splitCaption(moved, find(moved, 'and'), toTicks(3.7));
    expect(getText(cutMoved).slice(1)).toEqual([['and our', 3, 3.6], ['boat', 3.6, 4.95]]);

    const lit = toggleLit(moved, find(moved, 'and'), 2);
    expect(find(lit, 'and').words.map(({ isLit }) => isLit === true)).toEqual([false, false, true]);
    const edited = editCaption(lit, find(lit, 'and'), 'and here is our boat');
    expect(getText(edited)[1]).toEqual(['and here is our boat', 3, 4.95]);
    expect(find(edited, 'and').words.at(-1)?.isLit).toBe(true);
    expect(getText(editCaption(moved, find(moved, 'and'), ''))).toEqual([['This is our lake', 0.2, 2.25]]);
    expect(getText(moveCaption(moved, find(moved, 'and'), -0.1))[1][1]).toBeCloseTo(2.9, 2);
  });

  test('only what is new needs a newer version', () => {
    const [line] = getCaptionLines(timeline);
    expect(getVersionFor(timeline)).toBe(1);
    expect(getVersionFor(editCaption(timeline, line, 'Something else'))).toBe(1);
    expect(getVersionFor(toggleLit(timeline, line, 0))).toBe(6);
    expect(getVersionFor(placeCaption(timeline, line, toTicks(1), 'start'))).toBe(6);
  });

  test('one caption can look different, until all of them get the same look', () => {
    const own = setCaptionLook(timeline, find(timeline, 'and'), { style: 'boxed' });
    expect(getText(own)).toEqual(getText(timeline));
    expect(getCaptionLines(own).map(({ look }) => look?.style)).toEqual([undefined, 'boxed']);
    expect(getVersionFor(own)).toBe(6);
    // A style of its own takes no letters or colors from the others
    const loud = { ...own.captions!, font: 'bangers', color: '#c94b3b', size: 1.5 };
    expect(getLookOf(loud, { style: 'boxed' })).toMatchObject({ style: 'boxed', font: undefined, color: undefined, size: 1.5 });
    expect(getLookOf(loud, undefined)).toBe(loud);

    for (const look of [{ style: 'paper' }, { style: 'simple', moves: 'pop' as const }, { style: 'simple', background: null }]) {
      expect(getVersionFor(setCaptionLook(timeline, find(timeline, 'and'), look))).toBe(8);
      expect(getVersionFor(setLookOfAll(timeline, look))).toBe(8);
    }
    const same = setLookOfAll(own, { style: 'poster' });
    expect(same.captions?.style).toBe('poster');
    expect(getCaptionLines(same).every(({ look }) => look === undefined)).toBe(true);
    expect(getVersionFor(same)).toBe(getVersionFor(timeline));
  });

  test('words come the way someone chose', () => {
    const [{ words }] = getCaptionLines(timeline);
    const at = (moves: 'whole' | 'words' | 'typed' | 'pop', later: number) => getCaptionMoment({ style: 'simple', moves }, words, 1, words[1].start + toTicks(later));
    expect(at('whole', 0)).toEqual({ active: 1 });
    expect(at('words', 0)).toEqual({ active: 1, shown: 2 });
    expect([at('typed', 0).letters, at('typed', 1).letters]).toEqual([1, words[1].text.length]);
    expect(at('pop', 0).grow).toBeLessThan(0.7);
    expect(at('pop', 0.3).grow).toBe(1);
    expect(CAPTION_STYLES).toHaveLength(12);
    expect(getShownCaption({ style: 'typewriter' }).moves).toBe('typed');
    expect(getShownCaption({ style: 'boxed', background: null }).background).toBeNull();
  });

  test('listening to one clip leaves the others for later', () => {
    const getMedia = (id: string) => ({ id, hasSound: id === 'clip' }) as Media;
    const cut = splitClip({ ...timeline, captions: undefined }, 'a', toTicks(2))!;
    const [first, second] = cut.timeline.clips.filter(({ mediaId }) => mediaId === 'clip').map(({ id }) => id);
    const own = getUnheard(cut.timeline, getMedia, false, first);
    expect(own).toEqual([{ mediaId: 'clip', from: 0, to: 2 }]);
    const captions = addHeard(undefined, { clip: [{ text: 'Mine', from: 0.5, to: 1 }] }, own);
    const once = { ...cut.timeline, captions };
    expect(getUnheard(once, getMedia, false, first)).toEqual([]);
    expect(getUnheard(once, getMedia)).toEqual([{ mediaId: 'clip', from: 2, to: 4 }]);
    expect(getUnheard(once, getMedia, false, second)).toEqual([{ mediaId: 'clip', from: 2, to: 4 }]);
    // What was heard before stays the way it is now
    const all = addHeard(captions, { clip: [{ text: 'Wrong', from: 0.5, to: 1 }, { text: 'New', from: 2.5, to: 3 }] }, [{ mediaId: 'clip', from: 0, to: 4 }]);
    expect(all.words.clip.map(({ text }) => text)).toEqual(['Mine', 'New']);
    expect(all.heard?.clip).toEqual([{ from: 0, to: 4 }]);
    // Videos from before this don't say which parts were heard
    expect(getUnheard(timeline, getMedia)).toEqual([]);
  });
});

/** The same file that "Save as a project file" makes. */
const openSample = async (page: Page) => {
  const { version, project, media } = await readSample();
  const clips = await Promise.all(media.map(({ name }: Media) => readFile(getFile(name))));
  const files = Object.fromEntries(media.map(({ id }: Media, index: number) => [id, { $part: index }]));
  const parts = media.map(({ name }: Media, index: number) => ({ is: 'file', size: clips[index].length, type: '', name, changedAt: 0 }));
  const notes = Buffer.from(JSON.stringify({ version, project, media, luts: [], files, parts }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(notes.length);
  await page.goto('/video-editor');
  await page.getByLabel('Open a project file').and(page.locator('input')).setInputFiles({ name: 'captions.everspass', mimeType: 'application/octet-stream', buffer: Buffer.concat([Buffer.from('EVERSPASS VIDEO\n'), length, notes, ...clips]) });
  await expect(getBlocks(page)).toHaveCount(2);
  await page.waitForTimeout(600);
};
const getBlocks = (page: Page) => page.locator('[data-caption]');
const getTool = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) }).last();

test('a sentence is a block with tools of its own', async ({ page }) => {
  await openSample(page);
  await expect(getBlocks(page).first()).toHaveAttribute('aria-label', /^Caption: This is our lake, /);
  await getBlocks(page).first().click({ position: { x: 12, y: 10 } });
  await expect(getBlocks(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'This caption' })).toBeVisible();

  await getTool(page, 'Highlight').click();
  const words = page.getByRole('group', { name: 'Tap the words to highlight' });
  await words.getByRole('button', { name: 'lake' }).click();
  await expect(words.getByRole('button', { name: 'lake' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back', exact: true }).click();

  await getTool(page, 'Edit words').click();
  const field = page.getByRole('dialog').getByRole('textbox').first();
  await expect(field).toBeFocused();
  await field.fill('This is our big lake');
  await page.getByRole('dialog').getByRole('textbox').nth(1).focus();
  await expect(getBlocks(page).first()).toHaveAttribute('aria-label', /^Caption: This is our big lake, /);
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(getBlocks(page).first()).toHaveAttribute('aria-pressed', 'true');

  await getTool(page, 'Split').click();
  await expect(getBlocks(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(getBlocks(page)).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(getBlocks(page)).toHaveCount(1);
  await expect(page.locator('[data-clip]')).toHaveCount(2);
});

test('a mouse moves and trims a sentence', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'With a mouse');
  await openSample(page);
  const block = getBlocks(page).last();
  const before = (await block.boundingBox())!;
  const [x, y] = [before.x + before.width / 2, before.y + before.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 6 });
  await expect(page.locator('[data-edge-time]')).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await block.boundingBox())!.x - before.x - 60)).toBeLessThan(12);
  await page.waitForTimeout(400);
  const handle = (await block.locator('[data-handle="end"]').boundingBox())!;
  const width = (await block.boundingBox())!.width;
  await page.mouse.move(handle.x + 7, handle.y + 10);
  await page.mouse.down();
  await page.mouse.move(handle.x - 33, handle.y + 10, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await block.boundingBox())!.width - width + 40)).toBeLessThan(12);
});

test('holding a sentence lifts it, and letting go opens its menu', async ({ page }, { project }) => {
  test.skip(project.name === 'desktop', 'With a finger');
  await openSample(page);
  const fingers = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) => fingers.send('Input.dispatchTouchEvent', { type, touchPoints });
  const block = getBlocks(page).last();
  const box = (await block.boundingBox())!;
  const [x, y] = [box.x + 20, box.y + box.height / 2];
  const hold = async () => {
    await touch('touchStart', [{ x, y }]);
    await expect(page.locator('[data-lifted]')).toHaveCount(1);
  };
  await hold();
  await touch('touchEnd', []);
  await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Highlight' })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(getBlocks(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(block).toHaveAttribute('aria-pressed', 'true');
});

test('a tapped clip can have captions alone', async ({ page }) => {
  await page.addInitScript(() => {
    // The files for listening are there already
    const real = window.fetch;
    window.fetch = (input, init) => (String(input instanceof Request ? input.url : input).includes('/captions/') ? Promise.resolve(new Response('ok')) : real(input, init));
  });
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  const input = page.locator('.video-layout input[type="file"]').first();
  for (const name of ['clip.mp4', 'photo.jpg']) {
    await input.setInputFiles(getFile(name));
    await expect(page.locator(`[data-clip][aria-label^="${name},"]`)).toHaveCount(1);
  }
  await page.waitForTimeout(600);
  const box = (await page.locator('[data-clip]').first().boundingBox())!;
  await page.mouse.click(Math.max(box.x, 0) + 20, box.y + box.height / 2);
  const more = page.getByRole('button', { name: /^More/ });
  const sound = page.locator('[data-tool-panel]').getByRole('group', { name: 'Tools', exact: true }).getByRole('button', { name: 'Sound', exact: true });
  const tool = page.getByRole('button', { name: /^Captions/ });
  if (page.viewportSize()!.width >= 1000) {
    await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  }
  await page.waitForTimeout(300);
  if ((await tool.count()) === 0) {
    // The simple mode has it in More, and Pro with the sound
    await ((await sound.count()) > 0 ? sound : more.last()).click();
  }
  await tool.last().click();
  const dialog = page.getByRole('dialog', { name: 'Captions' });
  await expect(dialog.getByRole('radio', { name: /^Only this clip/ })).toBeChecked();
  await dialog.getByRole('radio', { name: /^The whole video/ }).check();
  await expect(dialog.getByRole('radio', { name: /^Only this clip/ })).not.toBeChecked();
});

test('a style for one caption, or for all of them', async ({ page }) => {
  await openSample(page);
  const style = page.getByRole('dialog', { name: 'Style' });
  const openStyle = async () => {
    await getTool(page, 'Style').click();
    await style.getByRole('button', { name: 'Ready made', exact: true }).click();
  };
  await getBlocks(page).last().click({ position: { x: 50, y: 10 } });
  await openStyle();
  await style.getByRole('button', { name: 'White label' }).click();
  await expect(style.getByRole('button', { name: 'White label' })).toHaveAttribute('aria-pressed', 'true');
  await style.getByRole('button', { name: 'Color', exact: true }).click();
  await style.getByRole('group', { name: 'Highlighted word' }).getByRole('button', { name: '#f08a6b' }).click();
  await style.getByRole('button', { name: 'Moves', exact: true }).click();
  await style.getByRole('button', { name: 'Pops' }).click();
  await style.getByRole('button', { name: 'Only this' }).click();
  await expect(style).toHaveCount(0);

  // The other one looks the way it did, and says that this one is different
  await getBlocks(page).first().click({ position: { x: 50, y: 10 } });
  await openStyle();
  await expect(style.getByRole('button', { name: 'White label' })).toHaveAttribute('aria-pressed', 'false');
  await expect(style.getByText('One caption has a look of its own. All captions replaces it.')).toBeVisible();
  await style.getByRole('button', { name: 'Typewriter' }).click();
  await style.getByRole('button', { name: 'All captions' }).click();
  await getBlocks(page).last().click({ position: { x: 50, y: 10 } });
  await openStyle();
  await expect(style.getByRole('button', { name: 'Typewriter' })).toHaveAttribute('aria-pressed', 'true');
  await expect(style.getByText(/of its own/)).toHaveCount(0);
  await style.getByRole('button', { name: 'Cancel' }).click();

  // Each of them was one step
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await openStyle();
  await expect(style.getByRole('button', { name: 'White label' })).toHaveAttribute('aria-pressed', 'true');
  await style.getByRole('button', { name: 'Poster' }).click();
  await style.getByRole('button', { name: 'Cancel' }).click();
  await openStyle();
  await expect(style.getByRole('button', { name: 'White label' })).toHaveAttribute('aria-pressed', 'true');
});
