import type { Page } from '@playwright/test';
import { cutParts, findSilences, getPartsToHear, getSoundFiles, hasOwnSound } from '../src/lib/videoEditor/silences';
import { addEffect, addLayer, addMedia, addTitle, createReel, getEnd, getLength, getMediaTime, getVideoClips, updateTrack } from '../src/lib/videoEditor/timeline';
import { PEAKS_PER_SECOND, toSeconds, toTicks, type Clip, type Media } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

/** How loud a file is: someone talks in these parts, in seconds, and the room is a little noisy. */
const makePeaks = (seconds: number, talking: [number, number][], noise = 4): Uint8Array =>
  Uint8Array.from({ length: seconds * PEAKS_PER_SECOND }, (_, index) => (talking.some(([from, to]) => index / PEAKS_PER_SECOND >= from && index / PEAKS_PER_SECOND < to) ? 120 + (index % 7) * 12 : noise));

const makeFile = (id: string, kind: Media['kind'], seconds: number, peaks: Uint8Array): Media =>
  ({ id, kind, name: `${id}.mp4`, duration: toTicks(seconds), width: 1920, height: 1080, hasSound: true, peaks }) as Media;

const talk = makeFile('talk', 'video', 20, makePeaks(20, [[1, 5], [8, 12], [12.6, 16]]));
const song = makeFile('song', 'music', 30, makePeaks(30, [[0, 30]]));
const files = { talk, song };
const video = createReel('landscape', [talk]);
const usual = { source: 'video', level: 'usual', longerThan: 1 } as const;
const inSeconds = (parts: { from: number; to: number }[]) => parts.map(({ from, to }) => [from, to].map((time) => Math.round(toSeconds(time) * 100) / 100));

test.describe('finding quiet parts', () => {
  test('breaks are found, with a little room before and after the words', () => {
    expect(inSeconds(findSilences(video, files, usual))).toEqual([[0, 0.86], [5.2, 7.86], [16.2, 20]]);
  });

  test('a short break only counts when someone asks for it', () => {
    const short = findSilences(video, files, { ...usual, longerThan: 0.5 });
    expect(inSeconds(short)).toEqual([[0, 0.86], [5.2, 7.86], [12.2, 12.46], [16.2, 20]]);
  });

  test('a click in the middle does not end a quiet part, but a word does', () => {
    const withSound = (from: number, to: number) => ({ talk: { ...talk, peaks: makePeaks(20, [[1, 5], [from, to], [8, 16]]) } });
    expect(findSilences(video, withSound(6.5, 6.52), usual)).toHaveLength(3);
    expect(findSilences(video, withSound(6.4, 6.7), { ...usual, longerThan: 2 })).toHaveLength(1);
  });

  test('nothing is quiet in a clip that is always equally loud, or while its file is not ready', () => {
    expect(findSilences(video, { talk: { ...talk, peaks: makePeaks(20, [[0, 20]]) } }, usual)).toEqual([]);
    expect(findSilences(video, { talk: { ...talk, peaks: undefined } }, usual)).toEqual([]);
  });

  test('a song is not listened to, and neither is a video without sound', () => {
    const { timeline: withSong } = addMedia(video, [song], 0);
    expect(getSoundFiles(withSong, files)).toEqual(['song']);
    expect(hasOwnSound(withSong, files)).toBe(true);
    expect(findSilences(withSong, files, usual)).toEqual(findSilences(video, files, usual));
    const silent = updateTrack(withSong, getVideoClips(withSong)[0].trackId, { isMuted: true });
    expect(hasOwnSound(silent, files)).toBe(false);
  });

  test('only one clip can be asked for', () => {
    expect(inSeconds(findSilences(video, files, { ...usual, within: { from: toTicks(6), to: toTicks(10) } }))).toEqual([[6, 7.86]]);
  });

  test('a title that would be gone completely keeps its part', () => {
    const titled = addTitle(video, { title: 'Hi', subtitle: '', design: 'clean', color: '#ffffff' }, toTicks(5.5), toTicks(2)).timeline;
    expect(inSeconds(findSilences(titled, files, usual)).map(([from]) => from)).toEqual([0, 16.2]);
  });
});

test.describe('cutting them', () => {
  const parts = findSilences(video, files, usual);
  const total = parts.reduce((sum, { from, to }) => sum + to - from, 0);

  test('the video gets shorter by exactly that, and every piece shows the same moment as before', () => {
    const next = cutParts(video, parts, 'video', files);
    const pieces = getVideoClips(next);
    expect(getLength(next)).toBe(getLength(video) - total);
    expect(pieces).toHaveLength(2);
    expect(pieces.map(({ start }) => start)).toEqual([0, getEnd(pieces[0])]);
    expect(pieces.map(({ offset }) => offset)).toEqual([parts[0].to, parts[1].to]);
    expect(new Set(pieces.map(({ id }) => id)).size).toBe(2);
  });

  test('what is on top and separate sounds stay with their moment, and a song goes on', () => {
    const layered = addLayer(video, { ...talk, id: 'top' }, 0).timeline;
    const sound: Clip = { ...getVideoClips(video)[0], id: 'sound', trackId: 'music', mediaId: 'talk', isSound: true };
    const { timeline: all } = addMedia({ ...layered, clips: [...layered.clips, sound] }, [song], 0);
    const before = all.clips.find(({ mediaId }) => mediaId === 'song')!;
    const next = cutParts(all, parts, 'video', { ...files, top: { ...talk, id: 'top' } });
    for (const main of getVideoClips(next)) {
      for (const other of next.clips.filter(({ mediaId, isSound }) => mediaId === 'top' || isSound)) {
        const time = main.start + 1000;
        if (time >= other.start && time < getEnd(other)) {
          expect(getMediaTime(other, time)).toBe(getMediaTime(main, time));
        }
      }
    }
    expect(next.clips.filter(({ isSound }) => isSound)).toHaveLength(2);
    expect(next.clips.find(({ mediaId }) => mediaId === 'song')).toEqual(before);
  });

  test('titles and effects move along in one piece, and locked tracks stay', () => {
    const titled = addTitle(video, { title: 'Hi', subtitle: '', design: 'clean', color: '#ffffff' }, toTicks(9), toTicks(2)).timeline;
    const { timeline, newId } = addEffect(titled, { id: 'shake', strength: 1 }, toTicks(4.5));
    const next = cutParts(timeline, parts, 'video', files);
    const title = next.clips.find(({ text }) => text)!;
    expect(title).toMatchObject({ start: toTicks(9) - (parts[0].to - parts[0].from) - (parts[1].to - parts[1].from), duration: toTicks(2) });
    const effect = next.clips.find(({ id }) => id === newId)!;
    expect(effect.duration).toBeLessThan(toTicks(1));
    const locked = updateTrack(timeline, title.trackId, { isLocked: true });
    expect(cutParts(locked, parts, 'video', files).clips.find(({ text }) => text)?.start).toBe(toTicks(9));
  });

  test('a clip that plays backwards still shows the same moments', () => {
    const backwards = { ...video, clips: video.clips.map((clip) => ({ ...clip, isReversed: true, hasSpeedSound: true })) };
    const found = findSilences(backwards, files, usual);
    const [old] = getVideoClips(backwards);
    const kept = getVideoClips(cutParts(backwards, found, 'video', files));
    let gone = 0;
    for (const piece of kept) {
      gone = found.filter(({ from }) => from - gone <= piece.start).reduce((sum, { from, to }) => sum + to - from, 0);
      expect(Math.abs(getMediaTime(piece, piece.start) - getMediaTime(old, piece.start + gone))).toBeLessThanOrEqual(1);
    }
    expect(kept).toHaveLength(2);
  });
});

test.describe('finding where people talk', () => {
  /** Someone talks in these parts, and how sure the detector is of it. */
  const makeVoice = (parts: [number, number, number][]) => ({
    talk: { from: 0, to: 20, sureness: Uint8Array.from({ length: 20 * PEAKS_PER_SECOND }, (_, index) => (parts.find(([from, to]) => index / PEAKS_PER_SECOND >= from && index / PEAKS_PER_SECOND < to)?.[2] ?? 0.05) * 255) },
  });
  const voices = makeVoice([[1, 5, 0.9], [8, 12, 0.9], [12.6, 16, 0.9]]);
  const windy = { talk: { ...talk, peaks: makePeaks(20, [[1, 5]], 200) } };

  test('noise that is as loud as the voice goes away, and only without the voices it would stay', () => {
    expect(findSilences(video, windy, usual)).toEqual([]);
    expect(inSeconds(findSilences(video, windy, { ...usual, talking: { voices, who: 'all' } }))).toEqual([[0, 0.86], [5.2, 7.86], [16.2, 20]]);
  });

  test('someone far away only stays with everyone, and a short noise never does', () => {
    const peaks = Uint8Array.from(talk.peaks!, (peak, index) => (index >= 8 * PEAKS_PER_SECOND && index < 12 * PEAKS_PER_SECOND ? 20 : peak));
    const find = (who: 'all' | 'close', heard = voices) => inSeconds(findSilences(video, { talk: { ...talk, peaks } }, { ...usual, talking: { voices: heard, who } }));
    expect(find('all')).toEqual([[0, 0.86], [5.2, 7.86], [16.2, 20]]);
    expect(find('close')).toEqual([[0, 0.86], [5.2, 12.46], [16.2, 20]]);
    expect(find('all', makeVoice([[1, 5, 0.9], [6, 6.1, 0.9], [8, 16, 0.9]]))).toEqual([[0, 0.86], [5.2, 7.86], [16.2, 20]]);
  });

  test('more or less room stays around the words', () => {
    const find = (room: 'tight' | 'wide') => inSeconds(findSilences(video, files, { ...usual, room, talking: { voices, who: 'all' } }))[1];
    expect(find('tight')).toEqual([5.1, 7.92]);
    expect(find('wide')).toEqual([5.5, 7.65]);
  });

  test('only what is used of a file is listened to', () => {
    expect(getPartsToHear(video, 'video', files).map(({ mediaId, from, to }) => [mediaId, Math.round(from), Math.round(to)])).toEqual([['talk', 0, 20]]);
  });
});

/** A voice from 0 to 1 and from 3 to 4 seconds, as a sound file. */
const makeVoice = () => {
  const rate = 16_000;
  const buffer = Buffer.alloc(44 + 4 * rate * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  [[16, 16], [rate, 24], [rate * 2, 28], [4 * rate * 2, 40]].forEach(([value, at]) => buffer.writeUInt32LE(value, at));
  [[1, 20], [1, 22], [2, 32], [16, 34]].forEach(([value, at]) => buffer.writeUInt16LE(value, at));
  buffer.write('data', 36);
  for (let index = 0; index < 4 * rate; index += 1) {
    const isTalking = index < rate || index >= 3 * rate;
    buffer.writeInt16LE(Math.round(Math.sin(index * 0.08) * (isTalking ? 14_000 : 20)), 44 + index * 2);
  }
  return { name: 'voice.wav', mimeType: 'audio/wav', buffer };
};

const getClips = (page: Page, name: string) => page.getByRole('region', { name: 'Timeline' }).locator(`[aria-label^="${name},"]:not([data-leaving])`);

test('the window shows what goes, cuts it in one step, and undo brings it back', async ({ page }) => {
  const { width, height } = page.viewportSize()!;
  test.skip(width < height, 'Pro needs a phone or tablet held sideways');
  await page.context().route(/media\.everspass\.com/, (route) => route.abort());
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  const input = page.locator('.video-layout input[type="file"]').first();
  await input.setInputFiles(getFile('clip.mp4'));
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
  await input.setInputFiles(makeVoice());
  await expect(getClips(page, 'voice.wav')).toHaveCount(1);
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('[data-tool-panel]').getByRole('group', { name: 'Tools', exact: true }).getByRole('button', { name: 'Cut', exact: true }).click();
  await page.getByRole('button', { name: 'Cut silences', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Cut silences' });
  await dialog.getByRole('button', { name: 'voice', exact: true }).click();
  // Nothing is cut by guessing when talking can't be found
  await expect(dialog.getByText("Talking couldn't be found.")).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cut them' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Any sound', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Quiet from 0:01.2 to 0:02.8/ })).toBeVisible();
  await expect(dialog.getByRole('status')).toContainText('Cuts: 1. The video goes from 0:04.0 to 0:02.3.');
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/silence-${width}.png` });
  }
  await dialog.getByRole('button', { name: 'Cut them' }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(2);
  await expect(getClips(page, 'voice.wav')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
  await expect(getClips(page, 'voice.wav')).toHaveCount(1);
});
