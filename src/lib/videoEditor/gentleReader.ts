import { EncodedPacketSink, VideoSample, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import { DecoderLine } from './decoders';

/** The library reads far ahead, which is too much for iPads and iPhones. */
const MAX_READY = 2;

/** Reads the pictures of some packets with only a few in memory. Each run of packets has to begin with a key frame. */
async function* decode(track: InputVideoTrack, packets: AsyncGenerator<EncodedPacket>, isAlone: boolean): AsyncGenerator<VideoSample, void, unknown> {
  const config = await track.getDecoderConfig();
  if (!config) {
    return;
  }
  const rotation = await track.getRotation();
  const line = new DecoderLine('gentle', config, 0);
  const ready: VideoSample[] = [];
  const job = line.start((frame, microseconds) => ready.push(new VideoSample(frame, { rotation, timestamp: microseconds / 1e6 })));
  try {
    for await (const packet of packets) {
      job.feed(packet);
      await job.waitForRoom();
      if (isAlone) {
        await job.flush();
      }
      while (ready.length > (isAlone ? 0 : MAX_READY)) {
        yield ready.shift()!;
      }
      if (line.hasFailed) {
        throw new Error('The decoder stopped.');
      }
    }
    await job.flush();
    while (ready.length > 0) {
      yield ready.shift()!;
    }
  } finally {
    ready.forEach((sample) => sample.close());
    line.close();
  }
}

/** Every picture from a time on, in seconds. */
export const readGently = (track: InputVideoTrack, from: number): AsyncGenerator<VideoSample, void, unknown> => {
  const sink = new EncodedPacketSink(track);
  const getPackets = async function* () {
    const key = (await sink.getKeyPacket(from, { verifyKeyPackets: true })) ?? (await sink.getFirstPacket());
    let packet = key;
    while (packet) {
      // Pictures from before the key frame need others that were skipped, and would stop the decoder
      if (key && packet.timestamp >= key.timestamp) {
        yield packet;
      }
      packet = await sink.getNextPacket(packet);
    }
  };
  return decode(track, getPackets(), false);
};

/** Only the key frames at some times, one after another. */
export const readKeyFrames = (track: InputVideoTrack, times: AsyncIterable<number>): AsyncGenerator<VideoSample, void, unknown> => {
  const sink = new EncodedPacketSink(track);
  const getPackets = async function* () {
    for await (const time of times) {
      const packet = (await sink.getKeyPacket(time, { verifyKeyPackets: true })) ?? (await sink.getFirstPacket());
      if (packet) {
        yield packet;
      }
    }
  };
  return decode(track, getPackets(), true);
};
