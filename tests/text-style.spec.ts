import type { Page } from '@playwright/test';
import { getVersionFor } from '../src/lib/videoEditor/convertProject';
import { READY_TITLES } from '../src/lib/videoEditor/readyTitles';
import { applyToAll, chooseReady } from '../src/lib/videoEditor/textStyle';
import { countShown, getTitleMotion } from '../src/lib/videoEditor/titles';
import { addTitle } from '../src/lib/videoEditor/timeline';
import type { Clip, Timeline, TitleText } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

const getClips = (page: Page, name: string) => page.getByRole('region', { name: 'Timeline' }).locator(`[aria-label^="${name},"]:not([data-leaving])`);

const makeTitle = async (page: Page, words: string): Promise<void> => {
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('textbox', { name: 'Write your title' }).fill(words);
  await page.getByRole('button', { name: 'Done' }).click();
};

const makeVideo = async (page: Page): Promise<void> => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
};

/** Counts what is close to pure red in the preview, which the clip has almost nowhere and white letters not at all. */
const countRed = (page: Page): Promise<number> =>
  page.locator('[data-editor-frame] > canvas').evaluate((canvas: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    Object.assign(copy, { width: canvas.width, height: canvas.height });
    const context = copy.getContext('2d')!;
    context.drawImage(canvas, 0, 0);
    const { data } = context.getImageData(0, 0, copy.width, copy.height);
    let count = 0;
    for (let at = 0; at < data.length; at += 4) {
      count += Math.abs(data[at] - 201) < 12 && Math.abs(data[at + 1] - 75) < 12 && Math.abs(data[at + 2] - 59) < 12 ? 1 : 0;
    }
    return count;
  });

test.describe('without a screen', () => {
  test.skip(({ isMobile }) => isMobile, 'The same everywhere');
  const EMPTY: Timeline = { shape: 'landscape', tracks: [{ id: 'video', kind: 'video' }], clips: [] } as unknown as Timeline;
  const PLAIN: TitleText = { title: 'One', subtitle: '', design: 'basic', color: '#ffffff' };

  test('only a video with the new options needs the newest EversPass', () => {
    const { timeline } = addTitle(EMPTY, PLAIN, 0);
    expect(getVersionFor(timeline)).toBe(1);
    expect(getVersionFor(addTitle(timeline, { ...PLAIN, outline: null }, 0).timeline)).toBe(4);
    expect(getVersionFor(addTitle(timeline, { ...PLAIN, awayTime: 1 }, 0).timeline)).toBe(5);
  });

  test('a title takes as long as someone chose, and never comes and goes at once', () => {
    const slow = { ...PLAIN, title: 'One two', comeTime: 2, awayTime: 1 };
    expect(getTitleMotion(slow, 'soft', 'soft', 1.9, 10).opacity).toBeLessThan(1);
    expect(getTitleMotion(slow, 'soft', 'soft', 2, 10).opacity).toBe(1);
    expect(getTitleMotion(slow, 'soft', 'soft', 9.5, 10).opacity).toBeCloseTo(0.5);
    expect(countShown(slow, 'words', 0.9, 10)).toBe(3);
    expect(countShown(slow, 'words', 1.1, 10)).toBe(6);
    // In a title of one second there's a moment with all of it
    expect(getTitleMotion(slow, 'soft', 'soft', 0.6, 1).opacity).toBe(1);
  });

  test('a finished title keeps the words someone wrote, and needs the newest EversPass', () => {
    const [vows, invitation] = READY_TITLES;
    const getSample = ({ sample }: (typeof READY_TITLES)[number]) => sample;
    const first = chooseReady({ title: '', subtitle: '' }, vows, getSample);
    expect(first).toMatchObject(vows.sample);
    expect(chooseReady(first, invitation, getSample)).toMatchObject(invitation.sample);
    expect(chooseReady({ ...first, title: 'Eva & Max' }, invitation, getSample)).toMatchObject({ title: 'Eva & Max', subtitle: invitation.sample.subtitle });
    expect(chooseReady({ title: 'Eva & Max', subtitle: '' }, invitation, getSample)).toMatchObject({ title: 'Eva & Max', subtitle: '' });
    expect(getVersionFor(addTitle(EMPTY, first, 0).timeline)).toBe(7);
    expect(new Set(READY_TITLES.map(({ id }) => id)).size).toBe(READY_TITLES.length);
  });

  test('one look for all titles keeps their words and how they move', () => {
    const first = addTitle(EMPTY, { ...PLAIN, isBold: true, motion: 'pop' }, 0);
    const { timeline, newId } = addTitle(first.timeline, { ...PLAIN, title: 'Two', isItalic: true, motion: 'slam' }, 0);
    const from = timeline.clips.find(({ id }) => id === first.newId) as Clip;
    const text = applyToAll(timeline, from).clips.find(({ id }) => id === newId)?.text;
    expect(text).toEqual({ ...PLAIN, title: 'Two', isBold: true, motion: 'slam' });
  });
});

test('words are written right on the video, and Cancel leaves nothing behind', async ({ page }, { project }) => {
  test.skip(project.name === 'phone-sideways', 'It has a writer of its own');
  await makeVideo(page);
  await page.getByRole('button', { name: /^Title/ }).first().click();
  const field = page.getByRole('textbox', { name: 'Write your title' });
  await expect(field).toBeFocused();
  await page.keyboard.type('Our big');
  await page.keyboard.press('Enter');
  await page.keyboard.type('trip');
  await expect(field).toHaveValue('Our big\ntrip');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(getClips(page, 'Our big')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();

  await makeTitle(page, 'Hello');
  await page.getByRole('button', { name: 'Edit words' }).click();
  await expect(field).toHaveValue('Hello');
  await field.fill('Goodbye');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(getClips(page, 'Goodbye')).toHaveCount(1);
});

test('an outline shows on the video at once, is one undo step, and goes away with Cancel', async ({ page }) => {
  await makeVideo(page);
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill('Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  const openStyle = async () => {
    await page.getByRole('button', { name: 'Style', exact: true }).click();
    await page.getByRole('dialog', { name: 'Style' }).getByRole('button', { name: 'Outline', exact: true }).click();
  };
  const style = page.getByRole('dialog', { name: 'Style' });
  await openStyle();
  await style.getByRole('button', { name: '#c94b3b' }).click();
  await expect.poll(() => countRed(page)).toBeGreaterThan(100);
  // The video stays in sight above or next to the choices
  await expect(page.locator('[data-editor-frame]')).toBeInViewport({ ratio: 0.9 });
  await style.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => countRed(page)).toBeLessThan(20);
  await expect(getClips(page, 'Hello')).toHaveCount(1);

  await openStyle();
  await style.getByRole('button', { name: '#c94b3b' }).click();
  await style.getByRole('slider', { name: 'Thickness' }).fill('0.25');
  await style.getByRole('button', { name: 'Done' }).click();
  await expect.poll(() => countRed(page)).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => countRed(page)).toBeLessThan(20);
  await expect(getClips(page, 'Hello')).toHaveCount(1);
});

test('pictures show how a title comes and goes, with a time for each', async ({ page }) => {
  await makeVideo(page);
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill('Hello');
  await page.getByRole('button', { name: 'Done' }).click();
  const open = () => page.getByRole('button', { name: 'In and out', exact: true }).click();
  const moves = page.getByRole('dialog', { name: 'In and out' });
  const time = moves.getByRole('slider', { name: 'How long it takes' });
  await open();
  const pops = moves.getByRole('button', { name: 'Pops', exact: true });
  // It really moves
  const getPicture = () => pops.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const before = await getPicture();
  await expect.poll(getPicture).not.toBe(before);
  await pops.click();
  await expect(pops).toHaveAttribute('aria-pressed', 'true');
  await time.fill('1.5');
  await moves.getByRole('button', { name: 'At the end' }).click();
  await moves.getByRole('button', { name: 'Into the blur' }).click();
  await time.fill('1');
  await moves.getByRole('button', { name: 'Hard cut' }).click();
  await expect(time).toHaveCount(0);
  await moves.getByRole('button', { name: 'Done' }).click();
  await open();
  await expect(moves.getByRole('button', { name: 'Hard cut' })).toHaveAttribute('aria-pressed', 'true');
  await moves.getByRole('button', { name: 'At the start' }).click();
  await expect(time).toHaveValue('1.5');
  // Another one has its own time
  await moves.getByRole('button', { name: 'Slow fade' }).click();
  await expect(time).not.toHaveValue('1.5');
  await moves.getByRole('button', { name: 'Cancel' }).click();
  await open();
  await expect(time).toHaveValue('1.5');
});

test('a finished title goes on the video with a tap, and its words can be typed', async ({ page }, { project }) => {
  test.skip(project.name === 'phone-sideways', 'It has a writer of its own');
  await makeVideo(page);
  await page.getByRole('button', { name: /^Title/ }).first().click();
  const writer = page.getByRole('dialog', { name: 'Add a title' });
  await writer.getByRole('button', { name: 'Ready made' }).click();
  await writer.getByRole('button', { name: 'Quinceañera' }).click();
  await expect(writer.getByRole('button', { name: 'Quinceañera' })).toHaveAttribute('aria-pressed', 'true');
  await writer.getByRole('button', { name: 'Mis quince' }).click();
  const field = writer.getByRole('textbox', { name: 'Write your title' });
  await expect(field).toHaveValue('Mis quince');
  // The first letter replaces the sample
  await field.click();
  await page.keyboard.type('Camila');
  await expect(field).toHaveValue('Camila');
  await writer.getByRole('textbox', { name: 'Second line' }).click();
  await page.keyboard.type('15');
  await writer.getByRole('button', { name: 'Done' }).click();
  await expect(getClips(page, 'Camila')).toHaveCount(1);

  await page.getByRole('button', { name: 'Style', exact: true }).click();
  const style = page.getByRole('dialog', { name: 'Style' });
  await expect(style.getByRole('button', { name: 'Mis quince' })).toHaveAttribute('aria-pressed', 'true');
  await style.getByRole('button', { name: 'XV', exact: true }).click();
  await style.getByRole('button', { name: 'Color', exact: true }).click();
  await style.getByRole('group', { name: 'Second color' }).getByRole('button', { name: '#c94b3b' }).click();
  await expect.poll(() => countRed(page)).toBeGreaterThan(20);
  await style.getByRole('button', { name: 'Done' }).click();
  await expect(getClips(page, 'Camila')).toHaveCount(1);
});
