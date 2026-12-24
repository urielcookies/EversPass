import { clamp, countBy, sortBy } from 'lodash-es';
import type { Dimensions } from './crop';
import { createLensReader, type LensFix } from './lens';

/** Turns sensor colors into the ones the camera showed on its own picture. */
export interface CameraLook {
  /** Applied to linear red, green and blue. Columns first, as the GPU expects. */
  matrix: number[];
  /** Applied to brightness after the normal RAW tone curve, in even steps from black to white. */
  tone: number[];
}

/** Must match the array in the shader. */
export const LOOK_STEPS = 33;

const GRID_EDGE = 144;
/** Reading every pixel of each area would be slow and change nothing. */
const AREA_SAMPLES = 6;
const MIN_LIKENESS = 0.8;
const MIN_SAMPLES = 400;
const FIT_ROUNDS = 8;
/** Pulls colors a photo doesn't have towards staying as they are. */
const HOLD = 0.01;
const TONE_BINS = LOOK_STEPS - 1;
/** Steeper than this would make noise and banding visible. */
const MAX_TONE_RISE = 4;

type Color = [red: number, green: number, blue: number];

interface SensorData extends Dimensions {
  data: Uint16Array;
  gain: number;
}

interface Sample {
  sensor: Color;
  picture: Color;
  weight: number;
}

const LUMA: Color = [0.2126, 0.7152, 0.0722];

const dot = (a: Color, b: Color): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const toLinear = (value: number): number =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

const encode = (value: number): number => Math.max(value, 0) ** (1 / 2.2);

/** The same curve the shader draws RAW photos with when every slider is at zero. */
const getBaseTone = (value: number): number => {
  const over = Math.max(value - 0.5, 0);
  const pulled = Math.min(value, 0.5) + over;
  const soft = pulled <= 0.8 ? pulled : 0.8 + 0.2 * (1 - Math.exp(-(pulled - 0.8) / 0.2));
  return soft + (soft * soft * (3 - 2 * soft) - soft) * 0.3;
};

const applyRows = (rows: Color[], color: Color): Color => [
  dot(rows[0], color),
  dot(rows[1], color),
  dot(rows[2], color),
];

/** Average sensor color of each area, seen through the lens fix, because the camera fixed its picture too. */
const readSensorGrid = (
  { data, width, height, gain }: SensorData,
  fix: LensFix | null,
  grid: Dimensions,
  area: { left: number; top: number; width: number; height: number },
): Color[] => {
  const reader = fix && createLensReader(fix, { width, height });
  const cellWidth = area.width / grid.width;
  const cellHeight = area.height / grid.height;
  const colors: Color[] = [];
  for (let row = 0; row < grid.height; row += 1) {
    for (let column = 0; column < grid.width; column += 1) {
      const sum: Color = [0, 0, 0];
      for (let index = 0; index < AREA_SAMPLES * AREA_SAMPLES; index += 1) {
        const shareX = ((index % AREA_SAMPLES) + 0.5) / AREA_SAMPLES;
        const shareY = (Math.floor(index / AREA_SAMPLES) + 0.5) / AREA_SAMPLES;
        const x = area.left + (column + shareX) * cellWidth - 0.5;
        const y = area.top + (row + shareY) * cellHeight - 0.5;
        const bend = reader?.getBend(x, y) ?? 1;
        const light = ((reader?.getLight(x, y) ?? 1) * gain) / 65535;
        const sourceX = reader ? reader.centerX + (x - reader.centerX) * bend : x;
        const sourceY = reader ? reader.centerY + (y - reader.centerY) * bend : y;
        const position =
          (clamp(Math.round(sourceY), 0, height - 1) * width + clamp(Math.round(sourceX), 0, width - 1)) * 3;
        sum[0] += data[position] * light;
        sum[1] += data[position + 1] * light;
        sum[2] += data[position + 2] * light;
      }
      const count = AREA_SAMPLES * AREA_SAMPLES;
      colors.push([sum[0] / count, sum[1] / count, sum[2] / count]);
    }
  }
  return colors;
};

const readPictureGrid = (picture: ImageBitmap, grid: Dimensions, turns: number): Color[] => {
  const canvas = document.createElement('canvas');
  canvas.width = grid.width;
  canvas.height = grid.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return [];
  }
  const isSideways = turns % 2 === 1;
  context.imageSmoothingQuality = 'high';
  context.translate(grid.width / 2, grid.height / 2);
  context.rotate((turns * Math.PI) / 2);
  const width = isSideways ? grid.height : grid.width;
  const height = isSideways ? grid.width : grid.height;
  context.drawImage(picture, -width / 2, -height / 2, width, height);
  const { data } = context.getImageData(0, 0, grid.width, grid.height);
  return Array.from({ length: grid.width * grid.height }, (_, index): Color => [
    toLinear(data[index * 4] / 255),
    toLinear(data[index * 4 + 1] / 255),
    toLinear(data[index * 4 + 2] / 255),
  ]);
};

/** From -1 to 1: how well bright and dark areas are in the same places. */
const getLikeness = (first: number[], second: number[]): number => {
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const firstMean = mean(first);
  const secondMean = mean(second);
  let both = 0;
  let firstSpread = 0;
  let secondSpread = 0;
  first.forEach((value, index) => {
    const a = value - firstMean;
    const b = second[index] - secondMean;
    both += a * b;
    firstSpread += a * a;
    secondSpread += b * b;
  });
  return both / Math.max(Math.sqrt(firstSpread * secondSpread), 1e-9);
};

/** Gives each kind of color a similar say, or a face would be outvoted by the sky behind it. */
const shareWeight = (samples: Sample[]): Sample[] => {
  const getKind = ({ sensor }: Sample): string => {
    const luma = dot(LUMA, sensor);
    return `${Math.round((sensor[0] / luma) * 8)},${Math.round((sensor[2] / luma) * 8)}`;
  };
  const counts = countBy(samples, getKind);
  return samples.map((sample) => ({ ...sample, weight: sample.weight / Math.max(counts[getKind(sample)], 8) ** 0.5 }));
};

/** Pairs each area of the sensor data with the same area of the camera's picture. */
const getSamples = (sensor: SensorData, picture: ImageBitmap, fix: LensFix | null): Sample[] => {
  const isSideways = sensor.width > sensor.height !== picture.width > picture.height;
  const pictureRatio = isSideways ? picture.height / picture.width : picture.width / picture.height;
  // A camera set to another shape cuts its picture out of the middle.
  const areaWidth = Math.min(sensor.width, sensor.height * pictureRatio);
  const areaHeight = areaWidth / pictureRatio;
  const scale = GRID_EDGE / Math.max(areaWidth, areaHeight);
  const grid = {
    width: Math.max(1, Math.round(areaWidth * scale)),
    height: Math.max(1, Math.round(areaHeight * scale)),
  };
  const sensorColors = readSensorGrid(sensor, fix, grid, {
    left: (sensor.width - areaWidth) / 2,
    top: (sensor.height - areaHeight) / 2,
    width: areaWidth,
    height: areaHeight,
  });
  const sensorLight = sensorColors.map((color) => encode(dot(LUMA, color)));

  // The picture inside a RAW file isn't always turned the way the photo is.
  const best = (isSideways ? [1, 3] : [0, 2])
    .map((turns) => {
      const colors = readPictureGrid(picture, grid, turns);
      return { colors, likeness: getLikeness(sensorLight, colors.map((color) => encode(dot(LUMA, color)))) };
    })
    .reduce((first, second) => (second.likeness > first.likeness ? second : first));
  if (!(best.likeness >= MIN_LIKENESS)) {
    return [];
  }

  const samples = sensorColors.flatMap((sensorColor, index): Sample[] => {
    const pictureColor = best.colors[index];
    const luma = dot(LUMA, pictureColor);
    // Pure white and black have lost their color.
    if (Math.max(...pictureColor) > 0.93 || luma < 0.002 || dot(LUMA, sensorColor) <= 0) {
      return [];
    }
    const isCutOff = Math.min(...pictureColor) < 0.0005;
    return [{ sensor: sensorColor, picture: pictureColor, weight: (isCutOff ? 0.3 : 1) / (luma + 0.02) ** 2 }];
  });
  return shareWeight(samples);
};

/** Solves three equations with three unknowns. */
const solve = (matrix: number[][], values: number[]): Color | null => {
  const rows = matrix.map((row, index) => [...row, values[index]]);
  for (let column = 0; column < 3; column += 1) {
    const pivot = [0, 1, 2]
      .slice(column)
      .reduce((best, row) => (Math.abs(rows[row][column]) > Math.abs(rows[best][column]) ? row : best), column);
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    if (Math.abs(rows[column][column]) < 1e-12) {
      return null;
    }
    for (let row = 0; row < 3; row += 1) {
      if (row !== column) {
        const factor = rows[row][column] / rows[column][column];
        rows[row] = rows[row].map((value, index) => value - factor * rows[column][index]);
      }
    }
  }
  return [rows[0][3] / rows[0][0], rows[1][3] / rows[1][1], rows[2][3] / rows[2][2]];
};

/** Finds the color change alone; brightness is left to the tone curve. */
const fitColors = (samples: Sample[]): Color[] => {
  let rows: Color[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let round = 0; round < FIT_ROUNDS; round += 1) {
    const products = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const targets = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    samples.forEach(({ sensor, picture, weight }) => {
      const luma = dot(LUMA, picture);
      const current = applyRows(rows, sensor);
      const share = luma / Math.max(dot(LUMA, current), 1e-6);
      const miss = Math.hypot(...current.map((value, index) => value * share - picture[index])) / (luma + 0.02);
      // Areas that don't line up, or that the camera treated differently, count less.
      const trust = weight / (1 + (miss / 0.4) ** 2);
      for (let row = 0; row < 3; row += 1) {
        for (let column = 0; column < 3; column += 1) {
          products[row][column] += trust * sensor[row] * share * sensor[column] * share;
          targets[column][row] += trust * sensor[row] * share * picture[column];
        }
      }
    });
    const hold = ((products[0][0] + products[1][1] + products[2][2]) / 3) * HOLD;
    products.forEach((row, index) => {
      row[index] += hold;
    });
    const next = targets.map((values, channel) =>
      solve(products, values.map((value, index) => value + (index === channel ? hold : 0))),
    );
    if (next.some((row) => row === null)) {
      return rows;
    }
    // Gray stays as bright as it was.
    const white = dot(LUMA, applyRows(next as Color[], [1, 1, 1]));
    rows = (next as Color[]).map((row): Color => [row[0] / white, row[1] / white, row[2] / white]);
  }
  return rows;
};

const fitTone = (samples: Sample[], rows: Color[]): number[] => {
  const bins: number[][] = Array.from({ length: TONE_BINS }, () => []);
  samples.forEach(({ sensor, picture }) => {
    const tone = getBaseTone(encode(dot(LUMA, applyRows(rows, sensor))));
    bins[clamp(Math.floor(tone * TONE_BINS), 0, TONE_BINS - 1)].push(encode(dot(LUMA, picture)));
  });

  // The middle value of each group ignores the few areas that don't line up.
  const groups = bins.flatMap((values, index) =>
    values.length >= 4
      ? [{ x: (index + 0.5) / TONE_BINS, y: sortBy(values)[Math.floor(values.length / 2)], count: values.length }]
      : [],
  );
  // Brighter must never become darker, so groups in the wrong order are averaged.
  const ordered: { points: number[]; y: number; count: number }[] = [];
  groups.forEach(({ x, y, count }) => {
    ordered.push({ points: [x], y, count });
    while (ordered.length > 1 && ordered[ordered.length - 1].y < ordered[ordered.length - 2].y) {
      const last = ordered.pop();
      const previous = ordered[ordered.length - 1];
      if (last) {
        previous.y = (previous.y * previous.count + last.y * last.count) / (previous.count + last.count);
        previous.count += last.count;
        previous.points.push(...last.points);
      }
    }
  });
  const points = [
    { x: 0, y: 0 },
    ...ordered.flatMap(({ points: xs, y }) => xs.map((x) => ({ x, y }))),
    { x: 1, y: 1 },
  ];

  let tone = Array.from({ length: LOOK_STEPS }, (_, step) => {
    const x = step / TONE_BINS;
    const next = Math.max(1, points.findIndex((point) => point.x >= x));
    const from = points[next - 1];
    const to = points[next];
    return from.y + ((to.y - from.y) * (x - from.x)) / (to.x - from.x);
  });
  for (let round = 0; round < 2; round += 1) {
    tone = tone.map((value, index) =>
      index === 0 || index === TONE_BINS ? value : (tone[index - 1] + value * 2 + tone[index + 1]) / 4,
    );
  }
  for (let index = 1; index < LOOK_STEPS; index += 1) {
    tone[index] = Math.min(tone[index], tone[index - 1] + MAX_TONE_RISE / TONE_BINS);
  }
  return tone;
};

const readTone = (tone: number[], value: number): number => {
  const position = clamp(value, 0, 1) * TONE_BINS;
  const index = Math.min(Math.floor(position), TONE_BINS - 1);
  return tone[index] + (tone[index + 1] - tone[index]) * (position - index);
};

/** How far the drawn colors are from the camera's, on average. */
const getMiss = (samples: Sample[], rows: Color[] | null, tone: number[] | null): number => {
  const total = samples.reduce((sum, { sensor, picture }) => {
    const color = rows ? applyRows(rows, sensor) : sensor;
    const luma = Math.max(dot(LUMA, color), 1e-6);
    const base = getBaseTone(encode(luma));
    const share = (tone ? readTone(tone, base) : base) ** 2.2 / luma;
    return sum + Math.hypot(...color.map((value, index) => encode(value * share) - encode(picture[index])));
  }, 0);
  return total / samples.length;
};

/** Works out how the camera turned this photo's sensor data into its own picture. */
export const matchCamera = (sensor: SensorData, picture: ImageBitmap, fix: LensFix | null): CameraLook | null => {
  const samples = getSamples(sensor, picture, fix);
  if (samples.length < MIN_SAMPLES) {
    return null;
  }
  const rows = fitColors(samples);
  const tone = fitTone(samples, rows);
  // Only used when it really is closer.
  if (!(getMiss(samples, rows, tone) < getMiss(samples, null, null) * 0.95)) {
    return null;
  }
  return { matrix: [0, 1, 2].flatMap((column) => rows.map((row) => row[column])), tone };
};
