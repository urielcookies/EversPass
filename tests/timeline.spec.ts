import { hasFade, pointFades, toggleFade } from '../src/lib/videoEditor/fades';
import { addKey, dropKey, followValue, getKeyTimes, holdKeys, moveKeys } from '../src/lib/videoEditor/keyPoints';
import { addTitle, createReel, freezeFrame, getEnd, getLength, getMediaTime, getSpan, getVideoClips, MIN_DURATION, moveVideoClips, removeClips, setRamp, setReversed, setSpeed, splitClip, trimEnd, trimStart } from '../src/lib/videoEditor/timeline';
import { toTicks, type Clip, type Timeline } from '../src/lib/videoEditor/types';
import { expect, test } from './site';

const FILE = toTicks(10);

/** Three clips of 10 seconds. */
const makeReel = (): { timeline: Timeline; ids: string[] } => {
  const timeline = createReel('landscape', ['a', 'b', 'c'].map((id) => ({ id, kind: 'video' as const, duration: FILE })));
  return { timeline, ids: getVideoClips(timeline).map(({ id }) => id) };
};

const getClip = (timeline: Timeline, id: string): Clip => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    throw new Error(`There is no clip ${id}`);
  }
  return clip;
};

/** Video clips have to touch, whatever was done to them. */
const expectNoGaps = (timeline: Timeline): void => {
  const clips = getVideoClips(timeline);
  expect(clips.map(({ start }) => start)).toEqual([0, ...clips.slice(0, -1).map(getEnd)]);
};

test.describe('the rules of the timeline', () => {
  test.skip(({ isMobile }) => isMobile, 'They are the same on every screen');

  test('a split clip shows the same pictures as before', () => {
    const { timeline, ids } = makeReel();
    const versions = [timeline, setSpeed(timeline, ids[1], 2), setReversed(timeline, ids[1], true), setReversed(setSpeed(timeline, ids[1], 0.5), ids[1], true)];
    for (const before of versions) {
      const whole = getClip(before, ids[1]);
      const time = whole.start + Math.round(whole.duration * 0.3);
      const split = splitClip(before, ids[1], time);
      const [first, second] = [getClip(split!.timeline, ids[1]), getClip(split!.timeline, split!.newId)];
      expect([first.start, getEnd(first), getEnd(second)]).toEqual([whole.start, time, getEnd(whole)]);
      for (const part of [0.01, 0.29, 0.31, 0.99]) {
        const at = whole.start + Math.round(whole.duration * part);
        expect(Math.abs(getMediaTime(at < time ? first : second, at) - getMediaTime(whole, at))).toBeLessThanOrEqual(2);
      }
      expectNoGaps(split!.timeline);
    }
  });

  test('a clip cannot be split right at its edge', () => {
    const { timeline, ids } = makeReel();
    expect(splitClip(timeline, ids[0], MIN_DURATION - 1)).toBeNull();
    expect(splitClip(timeline, ids[0], FILE - MIN_DURATION + 1)).toBeNull();
  });

  test('trimming stays inside the file, and what comes after moves up', () => {
    const { timeline, ids } = makeReel();
    const shorter = trimStart(trimEnd(timeline, ids[0], toTicks(8), FILE), ids[0], toTicks(3), FILE);
    expect(getClip(shorter, ids[0])).toMatchObject({ start: 0, offset: toTicks(3), duration: toTicks(5) });
    expectNoGaps(shorter);
    expect(getLength(shorter)).toBe(toTicks(25));
    const longest = trimEnd(shorter, ids[0], toTicks(100), FILE);
    expect(getClip(longest, ids[0]).duration).toBe(toTicks(7));
    expect(getClip(trimStart(longest, ids[0], toTicks(-100), FILE), ids[0])).toMatchObject({ offset: 0, duration: FILE });
    expect(getClip(trimEnd(timeline, ids[0], 0, FILE), ids[0]).duration).toBe(MIN_DURATION);
  });

  test('removing and moving clips leaves no gaps', () => {
    const { timeline, ids } = makeReel();
    const removed = removeClips(timeline, [ids[1]]);
    expect(getVideoClips(removed).map(({ id }) => id)).toEqual([ids[0], ids[2]]);
    expectNoGaps(removed);
    const moved = moveVideoClips(timeline, [ids[2]], 0);
    expect(getVideoClips(moved).map(({ id }) => id)).toEqual([ids[2], ids[0], ids[1]]);
    expectNoGaps(moved);
  });

  test('another speed keeps the same part of the file', () => {
    const { timeline, ids } = makeReel();
    const fast = setSpeed(timeline, ids[0], 2);
    expect(getClip(fast, ids[0]).duration).toBe(toTicks(5));
    expectNoGaps(fast);
    const ramp = [
      { at: 0, speed: 1 },
      { at: toTicks(5), speed: 4 },
      { at: FILE, speed: 1 },
    ];
    const ramped = setRamp(timeline, ids[0], ramp);
    expect(getClip(ramped, ids[0]).duration).toBeLessThan(FILE);
    expect(Math.abs(getSpan(getClip(ramped, ids[0])) - FILE)).toBeLessThanOrEqual(2);
    expect(getClip(setSpeed(ramped, ids[0], 1), ids[0]).duration).toBeCloseTo(FILE, -1);
  });

  test('a frozen picture is the one that was there', () => {
    const { timeline, ids } = makeReel();
    const frozen = freezeFrame(timeline, ids[1], toTicks(14), toTicks(2))!;
    expect(getClip(frozen.timeline, frozen.newId)).toMatchObject({ start: toTicks(14), duration: toTicks(2), offset: toTicks(4), isFrozen: true });
    expect(getLength(frozen.timeline)).toBe(toTicks(32));
    expectNoGaps(frozen.timeline);
  });

  test('titles at the same time get tracks of their own', () => {
    const { timeline } = makeReel();
    const text = { title: 'Our day', subtitle: '', design: 'wide' as const, color: '#ffffff' };
    const first = addTitle(timeline, text, 0);
    const second = addTitle(first.timeline, text, 0);
    expect(getClip(second.timeline, first.newId).trackId).not.toBe(getClip(second.timeline, second.newId).trackId);
    expect(getLength(second.timeline)).toBe(getLength(timeline));
  });

  test('values go from point to point, and never past them', () => {
    const points = [
      { at: 0, value: 1 },
      { at: 100, value: 3 },
      { at: 200, value: 3 },
      { at: 300, value: 0 },
    ];
    const values = Array.from({ length: 61 }, (_, index) => followValue(points, index * 5, ({ value }) => value));
    expect([values[0], values[20], values[40], values[60]]).toEqual([1, 3, 3, 0]);
    expect(Math.max(...values)).toBeLessThanOrEqual(3 + 1e-9);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(-1e-9);
    expect(followValue([{ at: 0, value: 0, ease: 'even' as const }, { at: 100, value: 10 }], 25, ({ value }) => value)).toBe(2.5);
    expect(followValue([{ at: 0, value: 0, ease: 'hold' as const }, { at: 100, value: 10 }], 99, ({ value }) => value)).toBe(0);
  });

  test('points can be added, moved and removed', () => {
    const { timeline, ids } = makeReel();
    const clip = getClip(timeline, ids[1]);
    const one = { ...clip, keys: addKey(clip, 'exposure', clip.start, 0) };
    const two = { ...one, keys: addKey(one, 'exposure', clip.start + toTicks(2), 1) };
    expect(getKeyTimes(two)).toEqual([0, toTicks(2)]);
    expect(holdKeys(two, clip.start + toTicks(1)).grade?.exposure).toBeCloseTo(0.5);
    const moved = { ...two, ...moveKeys(two, toTicks(2), toTicks(100)) };
    expect(getKeyTimes(moved)).toEqual([0, FILE]);
    const alone = { ...two, ...dropKey(two, 'exposure', clip.start) };
    const none = { ...alone, ...dropKey(alone, 'exposure', clip.start + toTicks(2)) };
    expect(none.keys).toBeUndefined();
    expect(none.grade?.exposure).toBe(1);
  });

  test('fades can be put on and taken off, and old ones look the same as points', () => {
    const { timeline, ids } = makeReel();
    const clip = getClip(timeline, ids[0]);
    const faded = { ...clip, ...toggleFade(clip, ['opacity'], 'opacity', 'in') };
    expect(hasFade(faded, 'opacity', 'in')).toBe(true);
    expect(hasFade(faded, 'opacity', 'out')).toBe(false);
    expect([0, 0.5, 1, 5].map((seconds) => holdKeys(faded, toTicks(seconds)).opacity)).toEqual([0, 0.5, 1, 1]);
    const back = { ...faded, ...toggleFade(faded, ['opacity'], 'opacity', 'in') };
    expect([back.keys, back.opacity ?? 1]).toEqual([undefined, 1]);

    const old = { ...clip, volume: 0.8, fadeOut: toTicks(2) };
    const pointed = { ...old, ...pointFades(old, ['volume']) };
    expect(pointed.fadeOut).toBeUndefined();
    expect(holdKeys(pointed, toTicks(9)).volume).toBeCloseTo(0.4);
    expect(holdKeys(pointed, FILE).volume).toBeCloseTo(0);
  });
});
