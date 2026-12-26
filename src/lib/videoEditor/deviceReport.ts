import { countBy, uniq } from 'lodash-es';
import { describeVersion } from '@/lib/appVersion';
import { savesPower } from './powerSaving';
import { getFreeSpace } from './storage';
import type { OpenMedia } from './media';

const MEGABYTE = 2 ** 20;

/** The last thing that went wrong, in the browser's own words. It's only read when someone sends a report. */
let lastError: string | null = null;

export const rememberError = (error: unknown): void => {
  lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
};

/** What kind of clips these are, without their names. */
export const describeClips = async (clips: readonly OpenMedia[]): Promise<string[]> => {
  const kinds = await Promise.all(
    clips.map(async ({ video, audio, picture, log }) => {
      if (picture) {
        return `photo ${picture.width}x${picture.height}`;
      }
      if (!video) {
        return `sound ${(await audio?.getCodec()) ?? 'unknown'}`;
      }
      const [config, stats] = await Promise.all([video.getDecoderConfig(), video.computePacketStats(60).catch(() => null)]);
      return `${config?.codec} ${config?.codedWidth}x${config?.codedHeight} ${stats?.averagePacketRate.toFixed(0) ?? '?'} fps${log ? ` ${log}` : ''}`;
    }),
  );
  return Object.entries(countBy(kinds)).map(([kind, count]) => `${count} x ${kind}`);
};

/** What helps to find a problem. People can read it before they send it, and leave it out. */
export const describeDevice = async (details: string[] = []): Promise<string> => {
  const { userAgent, platform, hardwareConcurrency, language, maxTouchPoints } = navigator;
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  const [free, isSaving] = await Promise.all([getFreeSpace(), savesPower()]);
  return uniq([
    describeVersion(),
    userAgent,
    `${platform}, ${hardwareConcurrency} cores, ${deviceMemory ? `${deviceMemory} GB or more memory` : 'memory unknown'}, ${maxTouchPoints} touch points`,
    `Screen ${window.screen.width}x${window.screen.height} at ${window.devicePixelRatio}, window ${window.innerWidth}x${window.innerHeight}`,
    `Language ${language}`,
    ...(isSaving ? ['Saving power, so the screen refreshes 30 times a second'] : []),
    ...(free === null ? [] : [`${Math.round(free / MEGABYTE)} MB free`]),
    ...details,
    ...(lastError ? [`Last error: ${lastError}`] : []),
  ]).join('\n');
};
