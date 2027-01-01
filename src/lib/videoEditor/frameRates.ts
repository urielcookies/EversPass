import { maxBy, minBy, range, sortBy, sumBy, uniq } from 'lodash-es';
import type { OpenMedia } from './media';
import { getVideoClips } from './timeline';
import { TICKS_PER_SECOND, type Timeline, type VideoRate } from './types';

export const VIDEO_RATES: readonly VideoRate[] = [24, 25, 30, 50, 60];

/** Frame lengths, in ticks, of the rates cameras really use. */
const FRAME_LENGTHS = [24_000 / 1001, 24, 25, 30_000 / 1001, 30, 50, 60_000 / 1001, 60, 120_000 / 1001, 120, 240].map((rate) => Math.round(TICKS_PER_SECOND / rate));
const USUAL_LENGTH = TICKS_PER_SECOND / 30;
/** Videos with more pictures than that are only for playing them slowly. */
const SHORTEST_LENGTH = TICKS_PER_SECOND / 60;

const known = new WeakMap<object, Promise<number>>();

const findLength = (media: OpenMedia | undefined): Promise<number> => {
  // Copies can have fewer pictures than what was filmed
  const track = media?.original?.track ?? media?.video;
  if (!track) {
    return Promise.resolve(USUAL_LENGTH);
  }
  const length =
    known.get(track) ??
    track.computePacketStats(120).then(
      (stats) => {
        const frame = TICKS_PER_SECOND / (stats.averagePacketRate || 30);
        return minBy(FRAME_LENGTHS, (item) => Math.abs(item - frame)) ?? USUAL_LENGTH;
      },
      () => USUAL_LENGTH,
    );
  known.set(track, length);
  return length;
};

/** How many pictures a second a file has. */
export const findFileRate = async (media: OpenMedia | undefined): Promise<number> => TICKS_PER_SECOND / (await findLength(media));

/** The rate most of the video was filmed at. */
export const findClipsRate = async (timeline: Timeline, getMedia: (id: string) => OpenMedia | undefined): Promise<number> => {
  const clips = getVideoClips(timeline).filter(({ mediaId }) => getMedia(mediaId)?.video);
  const rates = await Promise.all(
    uniq(clips.map(({ mediaId }) => mediaId)).map(async (mediaId) => ({
      length: Math.max(SHORTEST_LENGTH, await findLength(getMedia(mediaId))),
      time: sumBy(clips.filter((clip) => clip.mediaId === mediaId), 'duration'),
    })),
  );
  const lengths = uniq(rates.map(({ length }) => length));
  const best = maxBy(lengths, (length) => sumBy(rates.filter((rate) => rate.length === length), 'time'));
  return TICKS_PER_SECOND / (best ?? USUAL_LENGTH);
};

/** Every rate the clips were filmed at, from low to high. */
export const findFilmedRates = async (timeline: Timeline, getMedia: (id: string) => OpenMedia | undefined): Promise<number[]> => {
  const files = uniq(getVideoClips(timeline).map(({ mediaId }) => getMedia(mediaId)).filter((media) => media?.video));
  return sortBy(uniq((await Promise.all(files.map(findFileRate))).map(Math.round)));
};

/** The one someone chose, or else the one of the clips. */
export const findFrameRate = async (timeline: Timeline, getMedia: (id: string) => OpenMedia | undefined): Promise<number> =>
  timeline.frameRate ?? findClipsRate(timeline, getMedia);

/** More pictures than this for each one of the video would take too long to put together. */
const MOST_PICTURES = 5;

/** How many filmed pictures there are for each one of the video, when leaving some out would look uneven. */
export const getUneven = (filmed: number, speed: number, video: number): number | null => {
  const count = (filmed * speed) / video;
  // Two to one and three to one leave out the same number every time, so they're even already
  return count > 1.1 && count <= MOST_PICTURES && Math.abs(count - Math.round(count)) > 0.03 ? count : null;
};

/** The pictures around a moment, with how much each one counts. It's what a camera at the lower rate would have seen. */
export const getMixture = (seconds: number, filmed: number, count: number): { time: number; weight: number }[] => {
  const middle = seconds * filmed;
  // Cameras usually keep the shutter open for half of the time
  const reach = Math.max(1, count / 2) / 2;
  const parts = range(Math.floor(middle - reach), Math.ceil(middle + reach)).map((index) => ({
    time: Math.max(0, (index + 0.5) / filmed),
    weight: Math.min(middle + reach, index + 1) - Math.max(middle - reach, index),
  }));
  const seen = parts.filter(({ weight }) => weight > 0.04);
  const total = sumBy(seen, 'weight');
  return seen.map(({ time, weight }) => ({ time, weight: weight / total }));
};
