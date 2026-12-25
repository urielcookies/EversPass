/** Below this nothing changes. Above it, loud moments are rounded off instead of crackling. */
const CLEAN_UP_TO = 0.8;
/** How far past full volume the mix can go, for music and clips that are loud together. */
const MOST = 3;
const CURVE_POINTS = 4097;

const soften = (level: number): number => {
  const loudness = Math.abs(level);
  if (loudness <= CLEAN_UP_TO) {
    return level;
  }
  const room = 1 - CLEAN_UP_TO;
  return Math.sign(level) * (CLEAN_UP_TO + room * Math.tanh((loudness - CLEAN_UP_TO) / room));
};

const curve = Float32Array.from({ length: CURVE_POINTS }, (_, index) => soften(((index / (CURVE_POINTS - 1)) * 2 - 1) * MOST));

/** Where every sound comes together, the same for playing and exporting. */
export const createMix = (context: BaseAudioContext): GainNode => {
  const input = context.createGain();
  input.gain.value = 1 / MOST;
  const shaper = context.createWaveShaper();
  shaper.curve = curve;
  input.connect(shaper);
  shaper.connect(context.destination);
  return input;
};

/** Short enough to not hear, and stops clicks at cuts. */
const EDGE_FADE = 0.004;

/** Plays one clip's sound between two times on the context's clock. */
export const createClipVolume = (context: BaseAudioContext, output: AudioNode, from: number, to: number): GainNode => {
  const volume = context.createGain();
  volume.connect(output);
  const start = Math.max(0, from);
  // A clip that already began keeps its volume, since only its real edges fade
  volume.gain.setValueAtTime(from < 0 ? 1 : 0, start);
  volume.gain.linearRampToValueAtTime(1, start + EDGE_FADE);
  volume.gain.setValueAtTime(1, Math.max(start + EDGE_FADE, to - EDGE_FADE));
  volume.gain.linearRampToValueAtTime(0, Math.max(start + EDGE_FADE * 2, to));
  return volume;
};
