import { expect, getFile, test } from './site';
import { describeChange } from '../src/lib/videoEditor/describeChange';
import { addTitle, createReel, splitClip } from '../src/lib/videoEditor/timeline';
import { toTicks, type Clip, type Media } from '../src/lib/videoEditor/types';
import { describeEdits } from '../src/lib/editor/describeEdits';
import { DEFAULT_EDITS } from '../src/lib/editor/types';

test.describe('what undo says', () => {
  test.skip(({ isMobile }) => isMobile, 'The same words everywhere');

  test('in a video', () => {
    const media = { id: 'one', name: 'one.mp4', kind: 'video', width: 1920, height: 1080, duration: toTicks(6) } as Media;
    const video = createReel('landscape', [media]);
    const empty = { ...video, clips: [] };
    const [clip] = video.clips;
    const change = (next: Partial<Clip>) => describeChange(video, { ...video, clips: [{ ...clip, ...next }] });
    expect(describeChange(empty, video)).toBe('Clip added');
    expect(describeChange(video, empty)).toBe('Clip deleted');
    expect(describeChange(video, splitClip(video, clip.id, toTicks(2))!.timeline)).toBe('Split');
    expect(describeChange(video, addTitle(video, { title: 'Hi', subtitle: '', design: 'clean', color: '#ffffff' }, 0).timeline)).toBe('Title added');
    expect(change({ transition: 'flash', dissolve: toTicks(1) })).toBe('Transition');
    expect(change({ effect: { id: 'glitch', strength: 0.6 } })).toBe('Effect');
    expect(change({ grade: { exposure: 1 } })).toBe('Exposure');
    expect(change({ grade: { exposure: 1, contrast: 0.2 } })).toBe('Adjust');
    expect(change({ steps: [{ id: 'a', kind: 'look', look: { id: 'golden', strength: 1 } }] })).toBe('Creative LUT');
    expect(change({ steps: [{ id: 'a', kind: 'swap' }] })).toBe('Change a color');
    expect(change({ speed: 2, duration: toTicks(3) })).toBe('Speed');
  });

  test('in a photo', () => {
    const { adjustments, crop } = DEFAULT_EDITS;
    const before = { ...DEFAULT_EDITS, adjustments: { ...adjustments, contrast: 10 } };
    const change = (next: Partial<typeof adjustments>) => describeEdits(before, { ...before, adjustments: { ...before.adjustments, ...next } });
    expect(change({ exposure: 1 })).toBe('Exposure');
    expect(change({ redHue: 5 })).toBe('Color mixer');
    expect(change({ shadowsTintHue: 5 })).toBe('Color grading');
    expect(change({ exposure: 1, whites: 4 })).toBe('Several values');
    expect(describeEdits(before, { ...before, crop: { ...crop, isFlipped: true } })).toBe('Flip');
    expect(describeEdits(before, DEFAULT_EDITS)).toBe('Reset');
  });
});

test('a file can leave the video and the list, and undo says what comes back', async ({ page }) => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  const clip = page.locator('[data-clip][aria-label^="clip.mp4,"]:not([data-leaving])');
  await expect(clip).toHaveCount(1);
  const more = page.getByRole('button', { name: 'Options for clip.mp4' });
  /** A phone held upright shows the files in a window, which closes after every choice. */
  const openOptions = async () => {
    if (!(await more.isVisible())) {
      await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Media' }).click();
    }
    await more.click();
  };
  await openOptions();
  await page.getByRole('menuitem', { name: 'Take out of the video' }).click();
  await expect(clip).toHaveCount(0);
  await expect(page.getByText('The file is still in Media.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(page.getByText('Undone: Clip deleted')).toBeVisible();
  await expect(clip).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByText('Redone: Clip deleted')).toBeVisible();

  await openOptions();
  await expect(page.getByRole('menuitem', { name: 'Take out of the video' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Remove from Media' }).click();
  await expect(more).toHaveCount(0);
});
