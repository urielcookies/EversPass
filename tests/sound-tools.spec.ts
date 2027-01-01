import { isAudible } from '../src/lib/videoEditor/levels';
import { applyStyle, VIDEO_STYLES } from '../src/lib/videoEditor/styles';
import { getVideoClips, updateTrack, VIDEO_TRACK_ID } from '../src/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Media, type Timeline } from '../src/lib/videoEditor/types';
import { expect, test } from './site';

test.beforeEach(({}, { project }) => test.skip(project.name !== 'desktop', 'The same everywhere'));

const makeClip = (id: string, start: number, duration: number, more: Partial<Clip> = {}): Clip => ({ id, trackId: VIDEO_TRACK_ID, mediaId: id, start: toTicks(start), duration: toTicks(duration), offset: 0, fit: 'fill', ...more });

test('muting the clips also mutes the ones someone wanted to hear, and brings them back', () => {
  const timeline: Timeline = { shape: 'landscape', tracks: [{ id: VIDEO_TRACK_ID, kind: 'video' }], clips: [makeClip('first', 0, 4), makeClip('heard', 4, 4, { isHeard: true })] };
  const getHeard = (current: Timeline) => current.clips.filter((clip) => isAudible(current, clip)).map(({ id }) => id);
  const muted = updateTrack(timeline, VIDEO_TRACK_ID, { isMuted: true });
  expect(getHeard(muted)).toEqual([]);
  const back = updateTrack(muted, VIDEO_TRACK_ID, { isMuted: false });
  expect(getHeard(back)).toEqual(['first', 'heard']);
  expect(back.clips.map(({ isHeard }) => isHeard === true)).toEqual([false, true]);
  // Videos from before this, and styles with a song, still play the clips that were chosen
  expect(getHeard({ ...timeline, tracks: [{ id: VIDEO_TRACK_ID, kind: 'video', isMuted: true }] })).toEqual(['heard']);
});

test('no clip is a flash next to a very long one when the video has a fixed length', () => {
  const seconds = [8, 4, 6, 5, 7, 9];
  const byId = Object.fromEntries(seconds.map((length, index) => [`clip${index}`, { id: `clip${index}`, name: `clip${index}.mp4`, kind: 'video', duration: toTicks(length) } as Media]));
  byId.song = { id: 'song', name: 'song.wav', kind: 'music', duration: toTicks(40), beats: { times: Array.from({ length: 80 }, (_, index) => index / 2), firstBar: 0, perMinute: 120, isClear: true } } as Media;
  const song: Clip = { id: 'song', trackId: 'songs', mediaId: 'song', start: 0, duration: toTicks(40), offset: 0, fit: 'fill' };
  const timeline: Timeline = { shape: 'landscape', tracks: [{ id: VIDEO_TRACK_ID, kind: 'video' }, { id: 'songs', kind: 'music' }], clips: [song] };
  const sources = seconds.map((length, index) => ({ mediaId: `clip${index}`, offset: 0, duration: toTicks(length), fit: 'fill' as const }));
  for (const style of VIDEO_STYLES) {
    const styled = applyStyle(timeline, sources, byId, style, { title: '', subtitle: '', pace: 1, length: toTicks(30) });
    const lengths = getVideoClips(styled.timeline).map(({ duration }) => toSeconds(duration));
    expect(lengths).toHaveLength(6);
    expect(lengths.reduce((total, length) => total + length, 0)).toBeCloseTo(30, 1);
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeLessThanOrEqual(3);
  }
});
