import { isAudible } from '../src/lib/videoEditor/levels';
import { updateTrack, VIDEO_TRACK_ID } from '../src/lib/videoEditor/timeline';
import { toTicks, type Clip, type Timeline } from '../src/lib/videoEditor/types';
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
