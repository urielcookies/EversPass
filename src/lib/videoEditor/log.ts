import type { Lut } from './cube';
import type { LogKind } from './types';

/** Cameras write how they filmed near the end of the file, and some near the start too. */
const START_BYTES = 256 * 1024;
const END_BYTES = 128 * 1024;

const readText = async (part: Blob): Promise<string> => new TextDecoder('latin1').decode(await part.arrayBuffer());

/** Whether a camera says it filmed this in log, and which one. */
export const findLog = async (file: Blob): Promise<LogKind | null> => {
  const text = (await readText(file.slice(Math.max(0, file.size - END_BYTES)))) + (await readText(file.slice(0, START_BYTES)));
  if (!/CaptureGammaEquation"\s+value="s-log3|S-Log3\/S-Gamut3/i.test(text)) {
    return null;
  }
  return /CaptureGammaEquation"\s+value="s-log3-cine|S-Log3\/S-Gamut3\.Cine/i.test(text) ? 'slog3-cine' : 'slog3';
};

/** Sony's published formula, from what is in the file to the light in the scene, where 0.18 is a gray card. */
export const fromSLog3 = (value: number): number =>
  value >= 171.2102946929 / 1023 ? 10 ** ((value * 1023 - 420) / 261.5) * 0.19 - 0.01 : ((value * 1023 - 95) * 0.01125) / (171.2102946929 - 95);

/** From the camera's colors to a screen's, row by row. */
const TO_SCREEN: Record<LogKind, readonly (readonly [number, number, number])[]> = {
  'slog3-cine': [
    [1.6269474, -0.5401385, -0.0868089],
    [-0.1785155, 1.4179409, -0.2394254],
    [-0.0444361, -0.19592, 1.2403561],
  ],
  slog3: [
    [1.8779151, -0.7941688, -0.0837464],
    [-0.176807, 1.3509996, -0.1741926],
    [-0.0262011, -0.1484223, 1.1746234],
  ],
};

const STEPS = 48;
/** How steep the middle is, and how much light a screen's white stands for. */
const STEEPNESS = 1.25;
const WHITE = 18;
const GRAY_ON_SCREEN = 0.117;

/** Chosen so that a gray card and white land where they should. */
const SHOULDER = (() => {
  const [gray, white] = [0.18 ** STEEPNESS, WHITE ** STEEPNESS];
  const spread = (gray * (1 - GRAY_ON_SCREEN)) / (GRAY_ON_SCREEN - gray / white);
  return { spread, top: 1 + spread / white };
})();

/** Bright parts roll off softly, like on film, instead of being cut off. */
const toScreenLight = (light: number): number => {
  const steep = Math.max(0, light) ** STEEPNESS;
  return Math.min(1, (SHOULDER.top * steep) / (steep + SHOULDER.spread));
};

const develop = (kind: LogKind, camera: readonly number[]): number[] => {
  const light = camera.map(fromSLog3);
  const screen = TO_SCREEN[kind].map((row) => row[0] * light[0] + row[1] * light[1] + row[2] * light[2]);
  const brightness = Math.max(1e-5, 0.2126 * screen[0] + 0.7152 * screen[1] + 0.0722 * screen[2]);
  const lowest = Math.min(...screen);
  // Colors a screen can't show move toward gray, just enough
  const keep = lowest < 0 ? brightness / (brightness - lowest) : 1;
  return screen.map((value) => toScreenLight(brightness + (value - brightness) * keep) ** (1 / 2.4));
};

const known = new Map<LogKind, Lut>();

/** Develops log for a screen, for everyone who has no table from their camera's maker. */
export const getStandardLut = (kind: LogKind): Lut => {
  const ready = known.get(kind);
  if (ready) {
    return ready;
  }
  const values = new Float32Array(STEPS ** 3 * 3);
  for (let index = 0; index < STEPS ** 3; index += 1) {
    const steps = [index % STEPS, Math.floor(index / STEPS) % STEPS, Math.floor(index / STEPS ** 2)];
    values.set(develop(kind, steps.map((step) => step / (STEPS - 1))), index * 3);
  }
  const lut: Lut = { id: `standard-${kind}`, name: 'S-Log3', size: STEPS, values, from: [0, 0, 0], to: [1, 1, 1] };
  known.set(kind, lut);
  return lut;
};
