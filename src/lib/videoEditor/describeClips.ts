import { countBy } from 'lodash-es';
import type { OpenMedia } from './media';

/** What kind of clips these are, for reports, without their names. */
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
