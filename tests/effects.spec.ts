import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { convertProject, getVersionFor } from '../src/lib/videoEditor/convertProject';
import { addMotions, getEffect } from '../src/lib/videoEditor/effects';
import { isAudible } from '../src/lib/videoEditor/levels';
import { addEffect, addTitle, createReel, duplicateClip, getEffectsAt, getEnd, getTrack, isEffectBlock, liftClip, moveMusicClip, NO_END, removeClips, trimEnd, updateTrack, type NewClip } from '../src/lib/videoEditor/timeline';
import { toTicks, type Effect, type Timeline } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

const GLITCH: Effect = { id: 'glitch', strength: 0.6 };
const video = createReel('landscape', [{ id: 'party', kind: 'video', duration: toTicks(10) } as NewClip]);
const getBlock = (timeline: Timeline, id: string) => timeline.clips.find((clip) => clip.id === id)!;

test.describe('blocks on the timeline', () => {
  test('an effect starts at the red line, on a row right above the video', () => {
    const { timeline, newId } = addEffect(addTitle(video, { title: 'Hi', subtitle: '', design: 'clean', color: '#ffffff' }, 0).timeline, GLITCH, toTicks(3));
    const block = getBlock(timeline, newId);
    expect(block).toMatchObject({ start: toTicks(3), duration: toTicks(1), effect: GLITCH });
    expect(isEffectBlock(block)).toBe(true);
    expect(isAudible(timeline, block)).toBe(false);
    expect(timeline.tracks.map(({ kind }) => kind)).toEqual(['text', 'effect', 'video', 'music']);
  });

  test('it never goes past the end of the video', () => {
    for (const time of [9.5, 10]) {
      const { timeline, newId } = addEffect(video, GLITCH, toTicks(time));
      const block = getBlock(timeline, newId);
      expect(getEnd(block)).toBe(toTicks(10));
      expect(block.duration).toBeGreaterThan(0);
    }
  });

  test('they share a row while they have room, and an empty row goes away', () => {
    const first = addEffect(video, GLITCH, toTicks(1));
    const second = addEffect(first.timeline, GLITCH, toTicks(4));
    const third = addEffect(second.timeline, { id: 'shake', strength: 1 }, toTicks(4.5));
    expect(second.timeline.tracks.filter(({ kind }) => kind === 'effect')).toHaveLength(1);
    expect(third.timeline.tracks.filter(({ kind }) => kind === 'effect')).toHaveLength(2);
    const without = removeClips(third.timeline, [third.newId]);
    expect(without.tracks.filter(({ kind }) => kind === 'effect')).toHaveLength(1);
    expect(removeClips(without, [first.newId, second.newId])).toEqual(video);
  });

  test('it can be moved, made longer, copied and put on another row', () => {
    const { timeline, newId } = addEffect(video, GLITCH, toTicks(1));
    expect(getBlock(moveMusicClip(timeline, newId, toTicks(6)), newId).start).toBe(toTicks(6));
    expect(getBlock(trimEnd(timeline, newId, toTicks(5), NO_END), newId).duration).toBe(toTicks(4));
    const copied = duplicateClip(timeline, newId)!;
    expect(getBlock(copied.timeline, copied.newId)).toMatchObject({ start: toTicks(2), effect: GLITCH });
    const lifted = liftClip(timeline, newId, toTicks(2), null, { x: 0.5, y: 0.5, size: 1, turn: 0, opacity: 1 });
    expect(getTrack(lifted, getBlock(lifted, newId).trackId)?.kind).toBe('effect');
  });

  test('it only counts during its own time, and not while its row is hidden', () => {
    const { timeline, newId } = addEffect(video, GLITCH, toTicks(3));
    const { trackId } = getBlock(timeline, newId);
    expect([2.9, 3, 3.9, 4].map((time) => getEffectsAt(timeline, toTicks(time)).length)).toEqual([0, 1, 1, 0]);
    expect(getEffectsAt(updateTrack(timeline, trackId, { isMuted: true }), toTicks(3.5))).toEqual([]);
  });

  test('two at once are both there, and of the same kind the stronger one counts', () => {
    const film = getEffect({ id: 'film', strength: 0.4 }, 2);
    expect(addMotions(film, [])).toBe(film);
    expect(addMotions(film, [getEffect({ id: 'film', strength: 0.9 }, 0)])).toMatchObject({ aged: 0.9, seconds: 2 });
    expect(addMotions({}, [getEffect({ id: 'bars', strength: 0.5 }, 0), getEffect({ id: 'dream', strength: 0.3 }, 0)])).toMatchObject({ bars: 0.5, glow: 0.3 });
  });
});

test.describe('the saved format', () => {
  test('only a project with such a block needs the new version', () => {
    const { timeline, newId } = addEffect(video, GLITCH, 0);
    expect(getVersionFor(video)).toBe(1);
    expect(getVersionFor(timeline)).toBe(2);
    expect(getVersionFor(removeClips(timeline, [newId]))).toBe(1);
  });

  test('older projects open without a change', () => {
    expect(convertProject({ version: 1, timeline: video }).timeline).toEqual(video);
  });
});

const getBlocks = (page: Page, name: string) => page.getByRole('region', { name: 'Timeline' }).locator(`[aria-label^="${name},"]:not([data-leaving])`);

const openTab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

const makeVideo = async (page: Page): Promise<void> => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(getBlocks(page, 'clip.mp4')).toHaveCount(1);
  await openTab(page, 'Edit');
};

const goTo = async (page: Page, seconds: number): Promise<void> => {
  await page.keyboard.press('Home');
  for (let second = 0; second < seconds; second += 1) {
    await page.keyboard.press('Shift+ArrowRight');
  }
};

/** How bright the top of a picture is, from 0 to 255. Cinema bars make it black. */
const readTop = (page: Page, base64: string): Promise<number> =>
  page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(40, 40);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, 40, 40);
    const { data: colors } = context.getImageData(10, 0, 20, 1);
    return colors.filter((_, index) => index % 4 !== 3).reduce((sum, value) => sum + value, 0) / 60;
  }, base64);

const readPreview = async (page: Page): Promise<number> => readTop(page, (await page.getByLabel('Video preview').first().screenshot()).toString('base64'));

/** In Pro, the tools are in groups. */
const openEffects = async (page: Page): Promise<void> => {
  await page.locator('[data-tool-panel]').getByRole('group', { name: 'Tools', exact: true }).getByRole('button', { name: 'Effects', exact: true }).click();
  await page.locator('[data-tool-panel]').getByRole('button', { name: 'Effect', exact: true }).click();
};

/** Phones and tablets held upright only have Simple, where it's in More. */
const addAtLine = async (page: Page, name: string): Promise<void> => {
  const { width, height } = page.viewportSize()!;
  if (width < height) {
    await page.getByRole('button', { name: /^More/ }).last().click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Effects/ }).click();
  } else {
    await openEffects(page);
  }
  await page.getByRole('dialog', { name: 'Add an effect' }).getByRole('button', { name, exact: true }).click();
};

test.describe('the editor', () => {
  test('an effect lands at the red line, plays once, and undo takes it away', async ({ page }) => {
    await makeVideo(page);
    await goTo(page, 1);
    // It only plays for a second, so this has to look the whole time
    const played = page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    await addAtLine(page, 'Cinema bars');
    await expect(getBlocks(page, 'Cinema bars')).toHaveCount(1);
    await expect(getBlocks(page, 'Cinema bars')).toHaveAttribute('aria-pressed', 'true');
    await played;
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 6000 });
    // Back where it began, with the effect in the picture
    await expect.poll(() => readPreview(page)).toBeLessThan(8);
    await goTo(page, 0);
    await expect.poll(() => readPreview(page)).toBeGreaterThan(20);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(getBlocks(page, 'Cinema bars')).toHaveCount(0);
  });

  test('a block can become another effect, and is still there after a reload', async ({ page }) => {
    await makeVideo(page);
    await addAtLine(page, 'Shake');
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 6000 });
    await page.getByRole('button', { name: /^Effect(?!s)/ }).first().click();
    await page.getByRole('group', { name: 'Effect', exact: true }).getByRole('button', { name: 'Glitch' }).click();
    await expect(getBlocks(page, 'Glitch')).toHaveCount(1);
    await expect(getBlocks(page, 'Shake')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(getBlocks(page, 'Glitch')).toHaveCount(1);
  });

  test('the exported video has the effect at the same time as the preview', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Every screen exports the same way');
    await makeVideo(page);
    await goTo(page, 1);
    await addAtLine(page, 'Cinema bars');
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 6000 });
    await openTab(page, 'Export');
    await page.getByRole('button', { name: 'Make video' }).click();
    await expect(page.getByRole('dialog', { name: 'Your video is ready' })).toBeVisible({ timeout: 40_000 });
    const waiting = page.waitForEvent('download');
    await page.getByRole('dialog').getByRole('button', { name: 'Download' }).click();
    const data = (await readFile(await (await waiting).path())).toString('base64');
    const pictures = await page.evaluate(async (base64) => {
      const element = document.createElement('video');
      element.muted = true;
      element.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type: 'video/mp4' }));
      await new Promise((resolve) => (element.onloadeddata = resolve));
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [element.videoWidth, element.videoHeight];
      const taken: string[] = [];
      for (const time of [0.9, 1.05, 1.95, 2.1]) {
        await new Promise((resolve) => {
          element.onseeked = resolve;
          element.currentTime = time;
        });
        canvas.getContext('2d')!.drawImage(element, 0, 0);
        taken.push(canvas.toDataURL('image/png').split(',')[1]);
      }
      return taken;
    }, data);
    const [before, first, last, after] = await Promise.all(pictures.map((picture) => readTop(page, picture)));
    expect(Math.min(before, after)).toBeGreaterThan(20);
    expect(Math.max(first, last)).toBeLessThan(8);
  });

  test('in Pro, the effects of a clip can also go to the red line', async ({ page, viewport, isMobile }) => {
    test.skip(isMobile && viewport !== null && viewport.height > viewport.width, 'Pro needs a phone or tablet held sideways');
    await makeVideo(page);
    await getBlocks(page, 'clip.mp4').click({ position: { x: 20, y: 20 } });
    await openEffects(page);
    await page.getByRole('button', { name: 'Add one at the red line' }).click();
    await page.getByRole('dialog', { name: 'Add an effect' }).getByRole('button', { name: 'Glitch' }).click();
    const block = getBlocks(page, 'Glitch');
    await expect(block).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 6000 });
    const before = (await block.boundingBox())!;
    const handle = (await block.locator('[data-handle="end"]').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 60, handle.y + handle.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await block.boundingBox())!.width).toBeGreaterThan(before.width + 20);
  });
});
