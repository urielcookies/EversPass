import type { Page } from '@playwright/test';
import { alignClip, getAnchor, getDoubled, muteClips, suggestClips } from '../src/lib/videoEditor/alignClips';
import { MATCH_RATE, matchSounds, measureLoudness } from '../src/lib/videoEditor/matchSound';
import { addLayer, addMedia, createReel, getTrack, getVideoClips } from '../src/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Media, type Timeline } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

/** Always the same random numbers, from -0.5 to 0.5. */
const createDice = (seed: number): (() => number) => {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) % 2 ** 32;
    return value / 2 ** 32 - 0.5;
  };
};

/** Something like a person who talks: short sounds of different heights with breaks between them. */
const talk = (seconds: number, seed: number): Float32Array => {
  const roll = createDice(seed);
  const sound = new Float32Array(Math.round(seconds * MATCH_RATE));
  for (let start = 0; start < sound.length; ) {
    const length = Math.round((0.08 + (roll() + 0.5) * 0.25) * MATCH_RATE);
    const [height, level] = [200 + (roll() + 0.5) * 2500, 0.1 + (roll() + 0.5) * 0.4];
    for (let index = 0; index < length && start + index < sound.length; index += 1) {
      const fade = Math.min(1, index / 200) * Math.exp((-3 * index) / length);
      sound[start + index] = level * fade * (Math.sin((2 * Math.PI * height * index) / MATCH_RATE) + roll());
    }
    start += length + Math.round((roll() + 0.5) * 0.3 * MATCH_RATE);
  }
  return sound;
};

/** How another microphone hears it: farther away, with echo, noise and fewer low tones. */
const hearFromAfar = (sound: Float32Array): Float32Array => {
  const roll = createDice(99);
  const [echo, thin] = [new Float32Array(sound.length), new Float32Array(sound.length)];
  for (let index = 0; index < sound.length; index += 1) {
    echo[index] = sound[index] + 0.4 * (sound[index - 400] ?? 0) + 0.2 * (sound[index - 1100] ?? 0);
    thin[index] = 0.9 * ((thin[index - 1] ?? 0) + echo[index] - (echo[index - 1] ?? 0));
  }
  return thin.map((value) => 0.2 * value + 0.02 * roll());
};

const cut = (sound: Float32Array, from: number, to: number): Float32Array => sound.slice(Math.round(from * MATCH_RATE), Math.round(to * MATCH_RATE));

const makeSoundFile = (name: string, sound: Float32Array) => {
  const buffer = Buffer.alloc(44 + sound.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + sound.length * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(MATCH_RATE, 24);
  buffer.writeUInt32LE(MATCH_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(sound.length * 2, 40);
  sound.forEach((value, index) => buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + index * 2));
  return { name, mimeType: 'audio/wav', buffer };
};

const files = Object.fromEntries(
  [
    { id: 'camera', kind: 'video', seconds: 60 },
    { id: 'phone', kind: 'video', seconds: 30 },
    { id: 'recorder', kind: 'music', seconds: 90 },
  ].map(({ id, kind, seconds }) => [id, { id, kind, duration: toTicks(seconds), width: 1920, height: 1080, hasSound: true } as Media]),
);
const getClip = (timeline: Timeline, mediaId: string): Clip => timeline.clips.find((clip) => clip.mediaId === mediaId)!;
/** When the first moment of a file would play, in seconds. */
const getZero = ({ start, offset }: Clip): number => toSeconds(start - offset);

test.describe('finding where sounds fit', () => {
  test.skip(({ isMobile }) => isMobile, 'It is the same on every screen');

  const party = talk(40, 1);
  for (const { name, first, second, at } of [
    { name: 'a recording that began later', first: party, second: hearFromAfar(cut(party, 7.123, 25)), at: 7.123 },
    { name: 'a recording that began earlier', first: cut(party, 5.432, 30), second: hearFromAfar(party), at: -5.432 },
    { name: 'two that share only the last seconds', first: cut(party, 0, 16), second: hearFromAfar(cut(party, 11, 40)), at: 11 },
  ]) {
    test(name, async () => {
      const match = await matchSounds(measureLoudness(first), measureLoudness(second));
      expect(match?.isSure).toBe(true);
      expect(Math.abs(match!.at - at)).toBeLessThan(0.02);
    });
  }

  for (const { name, second } of [
    { name: 'someone else talking', second: hearFromAfar(talk(25, 2)) },
    { name: 'silence', second: new Float32Array(20 * MATCH_RATE) },
    { name: 'only noise', second: hearFromAfar(new Float32Array(20 * MATCH_RATE)) },
    { name: 'the same moment, but too short', second: cut(party, 5, 7) },
  ]) {
    test(`it isn't sure with ${name}`, async () => {
      expect((await matchSounds(measureLoudness(party), measureLoudness(second)))?.isSure ?? false).toBe(false);
    });
  }

  test('a beat that repeats fits everywhere, so it is not sure', async () => {
    const beat = Float32Array.from({ length: 30 * MATCH_RATE }, (_, index) => {
      const time = (index / MATCH_RATE) % 0.5;
      return Math.exp(-30 * time) * Math.sin(2 * Math.PI * 300 * time);
    });
    expect((await matchSounds(measureLoudness(beat), measureLoudness(hearFromAfar(cut(beat, 6.5, 20)))))?.isSure).toBe(false);
  });
});

test.describe('moving clips to where they fit', () => {
  test.skip(({ isMobile }) => isMobile, 'It is the same on every screen');

  const withRecorder = addMedia(createReel('landscape', [files.camera]), [files.recorder], toTicks(4)).timeline;

  test('a recording goes to its place, and the video stays', () => {
    const ids = withRecorder.clips.map(({ id }) => id);
    expect(suggestClips(withRecorder.clips, []).sort()).toEqual([...ids].sort());
    const anchor = getAnchor(withRecorder.clips)!;
    expect(anchor.mediaId).toBe('camera');
    const moved = alignClip(withRecorder, anchor.id, getClip(withRecorder, 'recorder').id, 12.5, files)!;
    expect(getClip(moved, 'camera')).toEqual(anchor);
    expect(getClip(moved, 'recorder')).toMatchObject({ start: toTicks(12.5), offset: 0, duration: toTicks(90) });
  });

  test('what was recorded before the video began is cut off', () => {
    const moved = alignClip(withRecorder, getClip(withRecorder, 'camera').id, getClip(withRecorder, 'recorder').id, -20, files)!;
    expect(getClip(moved, 'recorder')).toMatchObject({ start: 0, offset: toTicks(20), duration: toTicks(70) });
  });

  test('nothing moves when it would be outside of the video', () => {
    for (const place of [-90, 60]) {
      expect(alignClip(withRecorder, getClip(withRecorder, 'camera').id, getClip(withRecorder, 'recorder').id, place, files)).toBeNull();
    }
  });

  test('a second phone goes on top of the video, also when it came first', () => {
    const reel = createReel('landscape', [files.phone, files.camera]);
    const anchor = getAnchor(reel.clips)!;
    expect(anchor.mediaId).toBe('camera');
    const moved = alignClip(reel, anchor.id, getClip(reel, 'phone').id, 8, files)!;
    expect(getVideoClips(moved)).toHaveLength(1);
    const phone = getClip(moved, 'phone');
    expect(getTrack(moved, phone.trackId)?.kind).toBe('layer');
    expect(getZero(phone) - getZero(getClip(moved, 'camera'))).toBe(8);
  });

  test('a phone that is on top already keeps its size', () => {
    const { timeline, newId } = addLayer(createReel('landscape', [files.camera]), files.phone, toTicks(30));
    const before = getClip(timeline, 'phone');
    const moved = alignClip(timeline, getClip(timeline, 'camera').id, newId, 3, files)!;
    expect(getClip(moved, 'phone')).toMatchObject({ start: toTicks(3), place: before.place });
  });

  test('only the sound that plays twice is turned off', () => {
    const recorder = getClip(withRecorder, 'recorder');
    const camera = getClip(withRecorder, 'camera');
    const doubled = getDoubled(withRecorder, [camera.id, recorder.id], recorder.id);
    expect(doubled.map(({ id }) => id)).toEqual([camera.id]);
    const quiet = muteClips(withRecorder, doubled);
    expect(getClip(quiet, 'camera').volume).toBe(0);
    expect(getClip(quiet, 'recorder').volume).toBeUndefined();
  });
});

const getClips = (page: Page, name: string) => page.getByRole('region', { name: 'Timeline' }).locator(`[aria-label^="${name},"]:not([data-leaving])`);

const openAlign = async (page: Page, sounds: ReturnType<typeof makeSoundFile>[]) => {
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
  for (const sound of sounds) {
    await page.locator('.video-layout input[type="file"]').first().setInputFiles(sound);
    await expect(getClips(page, sound.name)).toHaveCount(1);
  }
  await page.getByRole('button', { name: 'Pro', exact: true }).click();
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await getClips(page, sounds[1].name).click({ position: { x: 20, y: 20 } });
  await page.getByRole('button', { name: 'Auto align', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Auto align' });
  await expect(dialog).toBeVisible();
  for (const [name, isWanted] of [['clip', false], ...sounds.map((sound) => [sound.name.replace('.wav', ''), true])] as [string, boolean][]) {
    const choice = dialog.getByRole('checkbox', { name: new RegExp(`^${name}`) });
    if ((await choice.getAttribute('aria-checked')) !== String(isWanted)) {
      await choice.click();
    }
  }
  return dialog;
};

test.describe('the window', () => {
  test.skip(({ viewport, isMobile }) => isMobile && viewport !== null && viewport.height > viewport.width, 'Pro needs a phone or tablet held sideways');

  test('two recordings of the same moment line up, and one of them can be turned off', async ({ page }) => {
    const party = talk(20, 1);
    const dialog = await openAlign(page, [makeSoundFile('camera.wav', party), makeSoundFile('recorder.wav', hearFromAfar(cut(party, 1.5, 14)))]);
    await expect(dialog.getByRole('checkbox', { name: /^camera.*stays where it is/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Align 2 clips' }).click();
    const result = page.getByRole('dialog', { name: 'Your clips line up now' });
    await expect(result).toBeVisible({ timeout: 20_000 });
    await result.getByRole('button', { name: 'Turn off the other sound' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Auto align', exact: true }).first().click();
    await expect(page.getByRole('checkbox', { name: /^recorder.*At 0:01/ })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /^camera.*At 0:00/ })).toBeVisible();
  });

  test('recordings of different moments stay where they are', async ({ page }) => {
    const dialog = await openAlign(page, [makeSoundFile('camera.wav', talk(20, 1)), makeSoundFile('other.wav', talk(12, 2))]);
    await dialog.getByRole('button', { name: 'Align 2 clips' }).click();
    const result = page.getByRole('dialog', { name: 'Nothing was moved' });
    await expect(result).toBeVisible({ timeout: 20_000 });
    await expect(result.getByRole('alert')).toContainText('other');
    await expect(result.getByRole('button', { name: 'Turn off the other sound' })).toHaveCount(0);
  });
});
