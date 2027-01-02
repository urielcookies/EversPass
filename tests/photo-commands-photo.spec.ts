import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

/** What an AI gets back, with pictures as their size and the color in each corner. */
interface Answer {
  ok: boolean;
  step?: number;
  error?: string;
  results?: { data?: any; picture?: { width: number; height: number; corners: string[] } }[];
}

type Call = [name: string, input?: object];

/** Every corner has its own color: red, green, blue and yellow. It is saved on its side. */
const CORNERS = 'sideways-photo.jpg';

test.beforeEach(({}, { project }) => {
  // Nothing here depends on the size of the screen
  test.skip(project.name !== 'desktop');
});

const openPhoto = async (page: Page, name = 'photo.jpg'): Promise<void> => {
  await page.goto('/editor');
  await page.locator('input[type="file"]').first().setInputFiles(getFile(name));
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await page.waitForFunction(() => window.photoCommands);
};

const run = async (page: Page, calls: Call[], second?: string): Promise<Answer> => {
  const reference = second ? (await readFile(getFile(second))).toString('base64') : undefined;
  return page.evaluate(
    async ({ list, base64 }) => {
      const file = base64 ? new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type: 'image/jpeg' }) : undefined;
      const answer = await window.photoCommands!.run(list.map(([name, input]) => ({ name, input })), file);
      if (!answer.ok) {
        return answer;
      }
      const results = await Promise.all(
        answer.results.map(async ({ data, picture }) => {
          if (!picture) {
            return { data };
          }
          const bitmap = await createImageBitmap(picture);
          const context = new OffscreenCanvas(1, 1).getContext('2d')!;
          const corners = [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([x, y]) => {
            context.drawImage(bitmap, x * bitmap.width, y * bitmap.height, 1, 1, 0, 0, 1, 1);
            const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
            const name = [red, green, blue].map((value) => (value > 120 ? 1 : 0)).join('');
            return { 100: 'red', '010': 'green', '001': 'blue', 110: 'yellow' }[name] ?? `${red},${green},${blue}`;
          });
          return { data, picture: { width: bitmap.width, height: bitmap.height, corners } };
        }),
      );
      return { ok: true, results };
    },
    { list: calls, base64: reference },
  );
};

const getSettings = async (page: Page) => (await run(page, [['get_settings']])).results![0].data;

const look = async (page: Page, input = {}) => (await run(page, [['look_at_photo', input]])).results![0].picture!;

const openTool = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

const expectSlider = (page: Page, name: string, value: number) =>
  expect(page.getByRole('slider', { name, exact: true }).first()).toHaveValue(String(value));

const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).click();

test('light, color and detail move the sliders, and one undo takes each back', async ({ page }) => {
  await openPhoto(page);
  const cases = [
    { name: 'set_light', tool: 'Light', input: { exposure: 0.5, contrast: 10, highlights: -30, shadows: 20, whites: 5, blacks: -5 }, sliders: ['Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks'] },
    { name: 'set_color', tool: 'Color', input: { temperature: 15, tint: -5, vibrance: 20, saturation: -10 }, sliders: ['Temperature', 'Tint', 'Vibrance', 'Saturation'] },
    { name: 'set_detail', tool: 'Detail', input: { clarity: 20, texture: -10, dehaze: 5, vignette: -25, glow: 10 }, sliders: ['Clarity', 'Texture', 'Dehaze', 'Vignette', 'Glow'] },
  ];
  for (const { name, tool, input, sliders } of cases) {
    await openTool(page, tool);
    expect(await run(page, [[name, input]])).toMatchObject({ ok: true, results: [{ data: { now: input } }] });
    for (const [index, value] of Object.values(input).entries()) {
      await expectSlider(page, sliders[index], value);
    }
    await undo(page);
    for (const slider of sliders) {
      await expectSlider(page, slider, 0);
    }
  }
});

test('what is left out stays, and values land on the steps of the slider', async ({ page }) => {
  await openPhoto(page);
  await run(page, [['set_light', { exposure: 0.5, shadows: 20 }]]);
  await run(page, [['set_light', { exposure: 0.333, contrast: 9.6 }]]);
  expect((await getSettings(page)).light).toEqual({ exposure: 0.35, contrast: 10, shadows: 20 });
});

test('wrong input says what to do, and changes nothing', async ({ page }) => {
  await openPhoto(page);
  await run(page, [['set_light', { exposure: 0.5 }]]);
  const before = await getSettings(page);
  const wrong: [Call, RegExp][] = [
    [['set_light', { exposure: 9 }], /"exposure" must be a number from -5 to 5\. Got 9/],
    [['set_light', { brightness: 9 }], /"brightness" does not exist\. Use only: exposure/],
    [['set_light', {}], /Give at least one of: exposure/],
    [['set_color', { tint: 'pink' }], /"tint" must be a number/],
    [['set_detail', { glow: -5 }], /from 0 to 100/],
    [['set_curve', { channel: 'all', points: [{ from: 10, to: 0 }, { from: 100, to: 100 }] }], /needs a point with "from" 0/],
    [['set_curve', { channel: 'all', points: [{ from: 0, to: 0 }, { from: 1, to: 50 }, { from: 100, to: 100 }] }], /too close/],
    [['set_color_mixer', { color: 'pink', hue: 5 }], /one of: red, orange/],
    [['set_color_mixer', { color: 'blue' }], /at least one of: hue/],
    [['set_color_grade', { part: 'shadows', hue: 200 }], /"strength" is missing/],
    [['apply_preset', { name: 'Sunny' }], /no preset "Sunny"\. Use one of: Original, Vivid/],
    [['crop_photo', {}], /either "part" or "shape"/],
    [['crop_photo', { shape: '1:1', part: { left: 0, top: 0, right: 1, bottom: 1 } }], /either "part" or "shape"/],
    [['crop_photo', { part: { left: 0.8, top: 0, right: 0.2, bottom: 1 } }], /turned around/],
    [['straighten_photo', { angle: 90 }], /from -45 to 45/],
    [['straighten_photo', {}], /at least one of: turn/],
    [['look_at_photo', { photo: 'second' }], /no second picture/],
    [['measure_photo', { part: { left: 0, top: 0, right: 0.01, bottom: 1 } }], /too small/],
    [['reset', { what: 'sky' }], /one of: everything, light/],
  ];
  for (const [call, message] of wrong) {
    const answer = await run(page, [call]);
    expect(answer.ok, JSON.stringify(call)).toBe(false);
    expect(answer.error).toMatch(message);
  }
  expect(await getSettings(page)).toEqual(before);
});

test('several commands are one undo, and one mistake stops all of them', async ({ page }) => {
  await openPhoto(page);
  const failed = await run(page, [['set_light', { exposure: 1 }], ['set_color', { tint: 500 }]]);
  expect(failed).toMatchObject({ ok: false, step: 2 });
  expect((await getSettings(page)).light).toEqual({});
  await run(page, [['set_light', { exposure: 1 }], ['set_color', { tint: 50 }], ['crop_photo', { shape: '1:1' }]]);
  expect(await getSettings(page)).toMatchObject({ light: { exposure: 1 }, color: { tint: 50 }, crop: { isCropped: true } });
  await undo(page);
  expect(await getSettings(page)).toMatchObject({ light: {}, color: {}, crop: { isCropped: false } });
});

test('curves, the color mixer and the color grade change what the editor shows', async ({ page }) => {
  await openPhoto(page);
  const before = await look(page);
  const points = [{ from: 0, to: 10 }, { from: 50, to: 40 }, { from: 100, to: 90 }];
  await run(page, [
    ['set_curve', { channel: 'all', points }],
    ['set_curve', { channel: 'blue', points: [{ from: 0, to: 20 }, { from: 100, to: 100 }] }],
    ['set_color_mixer', { color: 'orange', hue: 30, saturation: -40, brightness: 10 }],
    ['set_color_grade', { part: 'shadows', hue: 195, strength: 20 }],
  ]);
  expect(await getSettings(page)).toMatchObject({
    curves: { all: points, blue: [{ from: 0, to: 20 }, { from: 100, to: 100 }] },
    colorMixer: { orange: { hue: 30, saturation: -40, brightness: 10 } },
    colorGrade: { shadows: { hue: 195, strength: 20 } },
  });
  expect((await look(page)).corners).not.toEqual(before.corners);
  await undo(page);
  expect(await getSettings(page)).toMatchObject({ curves: {}, colorMixer: {}, colorGrade: {} });
  expect((await look(page)).corners).toEqual(before.corners);
});

test('a preset is chosen in the list, with its strength', async ({ page }) => {
  await openPhoto(page);
  await run(page, [['apply_preset', { name: 'vivid', strength: 60 }]]);
  const presets = page.getByRole('region', { name: 'Presets' });
  await expect(presets.getByRole('button', { name: 'Vivid', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(presets.getByText('60%').filter({ visible: true })).toBeVisible();
  expect((await getSettings(page)).preset).toEqual({ name: 'Vivid', strength: 60 });
  await undo(page);
  await expect(presets.getByRole('button', { name: 'Original', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('cropping counts on the photo as it looks now, and can be taken back', async ({ page }) => {
  await openPhoto(page, CORNERS);
  await run(page, [['crop_photo', { part: { left: 0.5, top: 0, right: 1, bottom: 1 } }]]);
  expect((await look(page)).corners).toEqual(['green', 'green', 'yellow', 'yellow']);
  await run(page, [['crop_photo', { part: { left: 0, top: 0.5, right: 1, bottom: 1 } }]]);
  expect((await look(page)).corners).toEqual(['yellow', 'yellow', 'yellow', 'yellow']);
  expect((await getSettings(page)).crop).toMatchObject({ width: 1500, height: 2000, isCropped: true });
  await run(page, [['crop_photo', { shape: 'whole' }]]);
  expect((await getSettings(page)).crop).toMatchObject({ width: 3000, height: 4000, isCropped: false });
  for (const [shape, ratio] of [['1:1', 1], ['4:5', 0.8], ['5:4', 1.25], ['2:3', 2 / 3], ['3:2', 1.5], ['9:16', 9 / 16], ['16:9', 16 / 9], ['original', 0.75]] as const) {
    await run(page, [['crop_photo', { shape }]]);
    const { width, height } = (await getSettings(page)).crop;
    expect(width / height, shape).toBeCloseTo(ratio, 2);
  }
});

test('turning, mirroring and straightening go the way they say', async ({ page }) => {
  await openPhoto(page, CORNERS);
  const expectCorners = async (...corners: string[]) => expect((await look(page)).corners).toEqual(corners);
  await expectCorners('red', 'green', 'blue', 'yellow');
  await run(page, [['straighten_photo', { turn: 'right' }]]);
  await expectCorners('blue', 'red', 'yellow', 'green');
  await run(page, [['straighten_photo', { isMirrored: true }]]);
  await expectCorners('red', 'blue', 'green', 'yellow');
  await run(page, [['straighten_photo', { isMirrored: true }]]);
  await expectCorners('red', 'blue', 'green', 'yellow');
  await run(page, [['straighten_photo', { turn: 'right' }]]);
  await expectCorners('green', 'red', 'yellow', 'blue');
  await run(page, [['straighten_photo', { isMirrored: false, turn: 'upside_down' }]]);
  await run(page, [['reset', { what: 'crop' }]]);
  await run(page, [['straighten_photo', { turn: 'left' }]]);
  await expectCorners('green', 'yellow', 'red', 'blue');
});

test('tilting back gives the corners back', async ({ page }) => {
  await openPhoto(page, CORNERS);
  await run(page, [['straighten_photo', { angle: 12 }]]);
  const tilted = (await getSettings(page)).crop;
  expect(tilted).toMatchObject({ angle: 12, isCropped: false });
  expect(tilted.width).toBeLessThan(2700);
  await run(page, [['straighten_photo', { angle: 0, vertical: 10, horizontal: -5 }]]);
  expect((await getSettings(page)).crop).toMatchObject({ angle: 0, vertical: 10, horizontal: -5, width: 3000, height: 4000 });
});

test('a close-up shows the right part, sharp, also on a turned photo', async ({ page }) => {
  await openPhoto(page, CORNERS);
  await run(page, [['straighten_photo', { turn: 'right', isMirrored: true }]]);
  const whole = await look(page);
  expect([whole.width, whole.height]).toEqual([1501, 1126]);
  const [second] = (await run(page, [['look_at_photo', { photo: 'second' }]], CORNERS)).results!;
  expect([second.picture!.width, second.picture!.height]).toEqual([1126, 1501]);
  // The editor's copy has enough pixels for a medium part, and not for a smaller one
  const sizes = [0.6, 0.5].map(async (part) => {
    const { width, height } = await look(page, { part: { left: 0, top: 0, right: part, bottom: part } });
    return [width, height];
  });
  expect(await Promise.all(sizes)).toEqual([[1229, 922], [1501, 1126]]);
  // The middle, where all four meet. Never larger than the photo itself
  const middle = await look(page, { part: { left: 0.4, top: 0.4, right: 0.6, bottom: 0.6 } });
  expect(middle).toEqual({ width: 800, height: 600, corners: ['red', 'blue', 'green', 'yellow'] });
});

interface Dotted {
  size: [width: number, height: number];
  /** What the commands do before looking. */
  first?: Call[];
  /** Left out when the shape isn't a round number. */
  shown?: [width: number, height: number];
}

const DOTTED: Record<string, Dotted> = {
  wide: { size: [4000, 1600], shown: [2048, 819] },
  tall: { size: [2000, 3600], shown: [969, 1744] },
  square: { size: [3000, 3000], shown: [1300, 1300] },
  small: { size: [900, 600], shown: [900, 600] },
  'cropped, turned and tilted': {
    size: [4000, 3000],
    first: [
      ['straighten_photo', { turn: 'right', angle: 5 }],
      ['crop_photo', { part: { left: 0.2, top: 0.1, right: 0.9, bottom: 0.9 } }],
    ],
  },
};

for (const [name, { size, first = [], shown }] of Object.entries(DOTTED)) {
  test(`a place read from the picture is the same place on a photo that is ${name}`, async ({ page }) => {
    await openPhoto(page);
    const photo = await page.evaluate(async ([width, height]) => {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'rgb(120 120 120)';
      context.fillRect(0, 0, width, height);
      context.fillStyle = 'rgb(0 200 0)';
      context.arc(width * 0.62, height * 0.4, Math.min(width, height) * 0.02, 0, Math.PI * 2);
      context.fill();
      return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()));
    }, size);
    await page.goto('/editor');
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(photo) });
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
    await page.waitForFunction(() => window.photoCommands);
    if (first.length > 0) {
      expect(await run(page, first)).toMatchObject({ ok: true });
    }

    /** Where a color is in a picture, each side from 0 to 1, and how many of its pixels there are. */
    const find = (command: Call, color: 'green' | 'red') =>
      page.evaluate(
        async ([[command, input], channel]) => {
          const answer = await window.photoCommands!.run([{ name: command, input }]);
          const bitmap = await createImageBitmap((answer as { results: { picture: Blob }[] }).results[0].picture);
          const { width, height } = bitmap;
          const context = new OffscreenCanvas(width, height).getContext('2d')!;
          context.drawImage(bitmap, 0, 0);
          const { data } = context.getImageData(0, 0, width, height);
          let [count, sumX, sumY] = [0, 0, 0];
          for (let index = 0; index < width * height; index += 1) {
            const others = [0, 1, 2].filter((item) => item !== channel).map((item) => data[index * 4 + item]);
            if (data[index * 4 + channel] > Math.max(...others) + 50) {
              count += 1;
              sumX += (index % width) + 0.5;
              sumY += Math.floor(index / width) + 0.5;
            }
          }
          return { width, height, count, x: sumX / count / width, y: sumY / count / height };
        },
        [command, color === 'red' ? 0 : 1] as const,
      );

    const dot = await find(['look_at_photo'], 'green');
    expect(dot.count).toBeGreaterThan(100);
    expect(dot.width * dot.height).toBeLessThanOrEqual(1300 * 1300 * 1.001);
    if (shown) {
      expect([dot.width, dot.height]).toEqual(shown);
    } else {
      expect(dot.width * dot.height).toBeGreaterThan(1300 * 1300 * 0.5);
    }

    // Only a little larger than the dot, so it has to land exactly there
    const painted = await run(page, [['paint_mask', { points: [{ x: dot.x, y: dot.y }], size: 0.06, softness: 0 }]]);
    const { mask } = painted.results![0].data;
    const area = await find(['show_mask', { mask }], 'red');
    expect(Math.abs(area.x - dot.x) * dot.width).toBeLessThan(3);
    expect(Math.abs(area.y - dot.y) * dot.height).toBeLessThan(3);
    await run(page, [['change_mask', { mask, sliders: { saturation: -100 } }]]);
    expect((await find(['look_at_photo'], 'green')).count).toBe(0);
  });
}

test('the picture for the AI looks like the download', async ({ page }) => {
  await openPhoto(page);
  await run(page, [
    ['apply_preset', { name: 'Film' }],
    ['set_detail', { vignette: -60, glow: 30, clarity: 30 }],
    ['straighten_photo', { angle: 4 }],
    ['crop_photo', { part: { left: 0.1, top: 0.1, right: 0.9, bottom: 0.8 } }],
  ]);
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const data = (await readFile(await (await waiting).path())).toString('base64');
  const difference = await page.evaluate(async (base64) => {
    const answer = await window.photoCommands!.run([{ name: 'look_at_photo' }]);
    const shown = await createImageBitmap((answer as { results: { picture: Blob }[] }).results[0].picture);
    const saved = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]));
    const read = (image: ImageBitmap) => {
      const context = new OffscreenCanvas(64, 64).getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, 64, 64);
      return context.getImageData(0, 0, 64, 64).data;
    };
    const [a, b] = [read(shown), read(saved)];
    return a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length;
  }, data);
  expect(difference).toBeLessThan(1.5);
});

test('measuring tells brightness, tint and colors, also of a part and of a second picture', async ({ page }) => {
  await openPhoto(page, CORNERS);
  const measure = async (input = {}, second?: string) => (await run(page, [['measure_photo', input]], second)).results![0].data;
  const corner = (left: number, top: number) => ({ part: { left, top, right: left + 0.3, bottom: top + 0.3 } });
  expect((await measure(corner(0, 0))).strongestColors[0]).toMatchObject({ color: 'red', share: 100 });
  expect((await measure(corner(0.6, 0))).strongestColors[0]).toMatchObject({ color: 'green', share: 100 });
  expect((await measure(corner(0, 0.6))).strongestColors[0]).toMatchObject({ color: 'blue', share: 100 });
  expect((await measure(corner(0.6, 0.6))).strongestColors[0]).toMatchObject({ color: 'yellow', share: 100 });

  const before = await measure();
  await run(page, [['set_light', { exposure: 1 }]]);
  expect((await measure()).brightness).toBeGreaterThan(before.brightness + 3);
  await run(page, [['reset', { what: 'everything' }], ['set_color', { saturation: -100 }]]);
  expect(await measure()).toMatchObject({ colorfulness: 0, strongestColors: [] });
  // Another picture, which the edits of this one don't change
  const second = await measure({ photo: 'second' }, 'photo.jpg');
  expect(second.colorfulness).toBeGreaterThan(5);
});

test('resetting one part leaves the others', async ({ page }) => {
  await openPhoto(page);
  const all: Call[] = [
    ['set_light', { exposure: 1 }],
    ['set_color', { tint: 10 }],
    ['set_color_mixer', { color: 'blue', hue: 10 }],
    ['set_detail', { clarity: 10 }],
    ['crop_photo', { shape: '1:1' }],
  ];
  await run(page, all);
  await run(page, [['reset', { what: 'color' }]]);
  expect(await getSettings(page)).toMatchObject({ light: { exposure: 1 }, color: {}, colorMixer: {}, detail: { clarity: 10 }, crop: { isCropped: true } });
  await run(page, [['reset', { what: 'light' }], ['reset', { what: 'detail' }]]);
  expect(await getSettings(page)).toMatchObject({ light: {}, detail: {}, crop: { isCropped: true } });
  await run(page, [['reset', { what: 'crop' }]]);
  expect((await getSettings(page)).crop.isCropped).toBe(false);
  await run(page, all);
  await run(page, [['reset', { what: 'everything' }]]);
  expect(await getSettings(page)).toMatchObject({ light: {}, color: {}, colorMixer: {}, detail: {}, crop: { isCropped: false } });
});
