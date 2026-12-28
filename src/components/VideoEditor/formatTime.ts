import { toSeconds } from '@/lib/videoEditor/types';

/** Rounds down, so a second only shows once it's reached. */
export const formatTime = (ticks: number, hasTenths = false): string => {
  const tenths = Math.floor(toSeconds(ticks) * 10 + 1e-6);
  const seconds = Math.floor(tenths / 10);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return hasTenths ? `${clock}.${tenths % 10}` : clock;
};

/** Minutes, seconds and then the picture in that second, like 0:04:12. */
export const formatFrames = (ticks: number, rate: number): string => {
  const seconds = Math.floor(toSeconds(ticks) + 1e-6);
  const frame = Math.min(Math.ceil(rate) - 1, Math.floor(Math.max(0, toSeconds(ticks) - seconds) * rate + 1e-3));
  return `${formatTime(ticks)}:${String(frame).padStart(2, '0')}`;
};

/** How long a clip is, like 4.2s. */
export const formatDuration = (ticks: number): string => {
  const seconds = toSeconds(ticks);
  if (seconds >= 60) {
    return formatTime(ticks);
  }
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
};
