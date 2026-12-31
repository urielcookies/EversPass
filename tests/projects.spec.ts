import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import { convertProject, getVersion, STEPS } from '../src/lib/videoEditor/convertProject';
import type * as Storage from '../src/lib/videoEditor/storage';
import type { Media, Timeline, VideoProject } from '../src/lib/videoEditor/types';
import { expect, getFile, test } from './site';

/** Made-up projects, exactly like this version of the format was saved. They never change, because the ones people have don't either. */
const SAMPLES = ['titles', 'colors', 'points', 'captions', 'sound'];

interface Sample {
  version: number;
  /** In seconds, for the pictures to compare. */
  moments: number[];
  project: { name: string; timeline: object };
  media: { id: string; name: string }[];
}

const getSample = (name: string): string => fileURLToPath(new URL(`./samples/${name}`, import.meta.url));
const readSample = async (name: string): Promise<Sample> => JSON.parse(await readFile(getSample(`${name}.json`), 'utf8'));

/** The same file that "Save as a project file" makes, with its clips in it. */
const makeFile = async ({ version, project, media }: Sample): Promise<Buffer> => {
  const clips = await Promise.all(media.map(({ name }) => readFile(getFile(name))));
  const files = Object.fromEntries(media.map(({ id }, index) => [id, { $part: index }]));
  const parts = media.map(({ name }, index) => ({ is: 'file', size: clips[index].length, type: '', name, changedAt: 0 }));
  const notes = Buffer.from(JSON.stringify({ version, project, media, luts: [], files, parts }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(notes.length);
  return Buffer.concat([Buffer.from('EVERSPASS VIDEO\n'), length, notes, ...clips]);
};

const openFile = async (page: Page, sample: Sample): Promise<void> => {
  await page.getByLabel('Open a project file').and(page.locator('input')).setInputFiles({
    name: `${sample.project.name}.everspass`,
    mimeType: 'application/octet-stream',
    buffer: await makeFile(sample),
  });
};

/** So small that another graphics card or browser version makes no difference, but a changed title, color or place does. */
const WIDTH = 160;
const LARGEST_DIFFERENCE = 0.007;
/** For one color of a pixel, from 0 to 255. */
const VISIBLE_CHANGE = 10;

const takePicture = async (page: Page): Promise<string> => {
  const picture = (await page.getByLabel('Video preview').first().screenshot()).toString('base64');
  return page.evaluate(
    async ([base64, width]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = new OffscreenCanvas(width, Math.round((width * image.height) / image.width));
      const context = canvas.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    },
    [picture, WIDTH] as const,
  );
};

/**
 * Which part of the pixels looks different, from 0 to 1.
 * Every system draws thin edges a little differently, so a color also counts when it fits in between the pixels right around it.
 */
const compare = (page: Page, pictures: [string, string]): Promise<number> =>
  page.evaluate(async ({ both, VISIBLE_CHANGE }) => {
    const [first, second] = await Promise.all(
      both.map(async (base64) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      }),
    );
    if (first.width !== second.width || first.height !== second.height) {
      return 1;
    }
    const { width, height } = first;
    const fits = (one: ImageData, other: ImageData, x: number, y: number): boolean => {
      const around = [-1, 0, 1].flatMap((down) => [-1, 0, 1].map((across) => [x + across, y + down])).filter(([left, top]) => left >= 0 && left < width && top >= 0 && top < height);
      return [0, 1, 2].every((color) => {
        const value = one.data[(y * width + x) * 4 + color];
        const near = around.map(([left, top]) => other.data[(top * width + left) * 4 + color]);
        return value >= Math.min(...near) - VISIBLE_CHANGE && value <= Math.max(...near) + VISIBLE_CHANGE;
      });
    };
    let different = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        different += fits(first, second, x, y) && fits(second, first, x, y) ? 0 : 1;
      }
    }
    return different / (width * height);
  }, { both: pictures, VISIBLE_CHANGE });

const goTo = async (page: Page, seconds: number): Promise<void> => {
  await page.keyboard.press('Home');
  for (let second = 0; second < seconds; second += 1) {
    await page.keyboard.press('Shift+ArrowRight');
  }
};

test.describe('projects from before', () => {
  test.skip(({ isMobile }) => isMobile, 'The format is the same on every screen');

  for (const name of SAMPLES) {
    test(`the sample with ${name} still looks the same`, async ({ page }) => {
      // Titles have their own fonts, and without them every computer would use another one
      await page.context().route('https://fonts.gstatic.com/**', (route) => route.continue());
      const sample = await readSample(name);
      await page.goto('/video-editor');
      await openFile(page, sample);
      await expect(page.getByLabel('Video preview').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const moment of sample.moments) {
        await goTo(page, moment);
        const path = getSample(`${name}-${moment}.png`);
        if (process.env.MAKE_PICTURES && !existsSync(path)) {
          await page.waitForTimeout(2500);
          await writeFile(path, Buffer.from(await takePicture(page), 'base64'));
        }
        const before = (await readFile(path)).toString('base64');
        await expect
          .poll(async () => compare(page, [before, await takePicture(page)]), { message: `${name} at ${moment} seconds` })
          .toBeLessThan(LARGEST_DIFFERENCE);
      }
    });
  }

  const TIMELINE: Timeline = {
    shape: 'landscape',
    tracks: [{ id: 'video', kind: 'video' }],
    clips: [{ id: 'first', trackId: 'video', mediaId: 'old-clip', start: 0, duration: 240_000, offset: 0, fit: 'fill', behind: ['old-cutout'] }],
  };

  test.describe('converting', () => {
    const real = [...STEPS];
    test.afterEach(() => void STEPS.splice(0, STEPS.length, ...real));

    test('steps that matched two cameras become looks when they have a LUT, and go away when they do not', () => {
      const look = { id: 'lut:one', strength: 0.5 };
      const steps = [{ id: 'match', kind: 'match' }, { id: 'a', kind: 'match', look }, { id: 'adjust', kind: 'adjust' }];
      const old = { ...TIMELINE, clips: [{ id: 'one', match: { to: null, factors: [] }, steps }] } as unknown as Timeline;
      const { clips } = convertProject({ version: 8, timeline: old }).timeline;
      expect(clips).toEqual([{ id: 'one', steps: [{ id: 'a', kind: 'look', look }, { id: 'adjust', kind: 'adjust' }] }]);
    });

    test('a video without a version is the first one, and goes through every step in order', () => {
      STEPS.splice(
        0,
        STEPS.length,
        (timeline) => ({ ...timeline, songUnder: 1 }),
        (timeline) => ({ ...timeline, songUnder: (timeline.songUnder ?? 0) * 10 + 2 }),
      );
      expect(convertProject({ timeline: TIMELINE })).toMatchObject({ version: 3, timeline: { songUnder: 12 } });
      expect(convertProject({ version: 2, timeline: TIMELINE })).toMatchObject({ version: 3, timeline: { songUnder: 2 } });
      expect(convertProject({ version: 3, timeline: TIMELINE }).timeline).toBe(TIMELINE);
    });

    test('a step cannot change the video it began with', () => {
      const before = structuredClone(TIMELINE);
      STEPS.push((timeline) => {
        timeline.clips.length = 0;
        return timeline;
      });
      expect(convertProject({ version: getVersion() - 1, timeline: before }).timeline.clips).toEqual([]);
      expect(before).toEqual(TIMELINE);
    });

    test('what cannot be converted says why', () => {
      expect(() => convertProject({ version: getVersion() + 1, timeline: TIMELINE })).toThrow('newer');
      expect(() => convertProject({ version: 0, timeline: TIMELINE })).toThrow('broken');
      STEPS.push(() => ({}) as Timeline);
      expect(() => convertProject({ version: getVersion() - 1, timeline: TIMELINE })).toThrow('broken');
    });
  });

  test.describe('saving', () => {
    type Editor = typeof Storage & { STEPS: typeof STEPS };
    let code = '';

    test.beforeAll(async () => {
      const { outputFiles } = await build({
        stdin: { contents: "export * from './storage'; export { STEPS } from './convertProject';", resolveDir: fileURLToPath(new URL('../src/lib/videoEditor', import.meta.url)) },
        bundle: true,
        write: false,
        globalName: 'editor',
      });
      code = outputFiles[0].text;
    });

    /** The real code for saving, in a page where nothing else saves. */
    const openStorage = async (page: Page): Promise<void> => {
      await page.route('**/empty', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
      await page.goto('/empty');
      await page.evaluate(`${code}; window.editor = editor;`);
      await page.evaluate(async (timeline) => {
        const { saveProject, saveMedia, saveFile, saveCutout } = (window as unknown as { editor: Editor }).editor;
        await saveProject({ id: 'video', name: 'My video', timeline, updatedAt: 1 });
        for (const id of ['old-clip', 'unused-clip']) {
          await saveMedia({ id, projectId: 'video', name: id, size: 1, kind: 'video', duration: 240_000, width: 1, height: 1, hasSound: false, isRemoved: true } as Media);
          await saveFile(id, new Blob(['x']));
        }
        for (const id of ['old-cutout', 'unused-cutout']) {
          await saveCutout('video', { id, mediaId: 'old-clip', width: 1, height: 1, times: [], starts: [0], masks: new Uint8Array(1) });
        }
      }, TIMELINE);
    };

    const getSaved = (page: Page): Promise<VideoProject> =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const opening = indexedDB.open('everspass-video-editor');
            opening.onsuccess = () => {
              const reading = opening.result.transaction('projects').objectStore('projects').get('video');
              reading.onsuccess = () => {
                opening.result.close();
                resolve(reading.result);
              };
            };
          }),
      );

    /** Takes the clip and the cutout out of the video, after the format changed. */
    const changeAfterUpdate = (page: Page): Promise<void> =>
      page.evaluate(async () => {
        const { STEPS: steps, listProjects, updateProject, deleteCutouts } = (window as unknown as { editor: Editor }).editor;
        steps.push((timeline) => ({ ...timeline, songUnder: 0.5 }));
        const [project] = await listProjects();
        await deleteCutouts('video', ['old-cutout', 'unused-cutout']);
        await updateProject('video', { timeline: { ...project.timeline, clips: [] } });
      });

    const clearAndList = (page: Page): Promise<{ media: string[]; files: string[]; cutouts: string[] }> =>
      page.evaluate(async () => {
        const { clearRemoved, listMedia, loadFile, listCutouts } = (window as unknown as { editor: Editor }).editor;
        await clearRemoved('video');
        const files = await Promise.all(['old-clip', 'unused-clip'].map(loadFile));
        return {
          media: (await listMedia('video')).map(({ id }) => id),
          files: files.flatMap((file) => (file ? [file.id] : [])),
          cutouts: (await listCutouts('video')).map(({ id }) => id),
        };
      });

    test('the first save after a new format is in the new one, and what was removed still goes', async ({ page }) => {
      await openStorage(page);
      expect(await getSaved(page)).toMatchObject({ version: 1 });
      await changeAfterUpdate(page);
      expect(await getSaved(page)).toMatchObject({ version: getVersion() + 1, timeline: { clips: [], songUnder: 0.5 } });
      expect(await clearAndList(page)).toEqual({ media: [], files: [], cutouts: [] });
    });

    test('when a step fails, nothing is changed and the other videos still open', async ({ page }) => {
      await openStorage(page);
      const before = await getSaved(page);
      const { listed, problem } = await page.evaluate(async (timeline) => {
        const { STEPS: steps, listProjects, saveProject, updateProject } = (window as unknown as { editor: Editor }).editor;
        steps.push((old) => {
          if (old.clips.length > 0) {
            throw new Error('A mistake in this step');
          }
          return old;
        });
        await saveProject({ id: 'other', name: 'Other', timeline, updatedAt: 2 });
        return {
          listed: (await listProjects()).map((item) => [item.id, item.problem]),
          problem: await updateProject('video', { name: 'New' }).catch((error: Error) => error.message),
        };
      }, TIMELINE);
      expect(listed).toEqual([
        ['other', undefined],
        ['video', 'broken'],
      ]);
      expect(problem).toBe('broken');
      expect(await getSaved(page)).toEqual(before);
      expect(await clearAndList(page)).toEqual({ media: ['old-clip', 'unused-clip'], files: ['old-clip', 'unused-clip'], cutouts: ['old-cutout', 'unused-cutout'] });
    });
  });

  /** What a newer version of the page would do in another tab. */
  const saveNewer = (page: Page): Promise<string> =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const opening = indexedDB.open('everspass-video-editor');
          opening.onsuccess = () => {
            const transaction = opening.result.transaction('projects', 'readwrite');
            const store = transaction.objectStore('projects');
            const reading = store.getAll();
            let saved = {};
            reading.onsuccess = () => {
              saved = { ...reading.result[0], version: 999, name: 'Saved by the new version' };
              store.put(saved);
            };
            transaction.oncomplete = () => {
              opening.result.close();
              resolve(JSON.stringify(saved));
            };
          };
        }),
    );

  const readAll = (page: Page): Promise<string[]> =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const opening = indexedDB.open('everspass-video-editor');
          opening.onsuccess = () => {
            const reading = opening.result.transaction('projects').objectStore('projects').getAll();
            reading.onsuccess = () => {
              opening.result.close();
              resolve(reading.result.map((item) => JSON.stringify(item)));
            };
          };
        }),
    );

  test('an old tab cannot replace what a newer version saved, and asks to reload', async ({ page }) => {
    await page.goto('/video-editor');
    await openFile(page, await readSample('captions'));
    const clip = page.getByRole('region', { name: 'Timeline' }).locator('[aria-label^="clip.mp4,"]');
    await expect(clip).toHaveCount(1);
    await page.waitForTimeout(1500);
    const newer = await saveNewer(page);

    await goTo(page, 1);
    await page.getByRole('button', { name: 'Split', exact: true }).first().click();
    await expect(clip).toHaveCount(2);
    await expect(page.getByText(/^This project was changed in another tab with a newer version/)).toBeVisible();
    expect(await readAll(page)).toEqual([newer]);

    await page.reload();
    const dialog = page.getByRole('dialog', { name: 'Reload the page to open this project' });
    await expect(dialog.getByRole('button', { name: 'Reload the page' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Open Saved by the new version' }).click();
    await expect(dialog).toBeVisible();
    expect(await readAll(page)).toEqual([newer]);
  });

  test('a page from before the storage changed cannot open it, and asks to reload', async ({ page }) => {
    await page.goto('/video-editor');
    await openFile(page, await readSample('captions'));
    const clip = page.getByRole('region', { name: 'Timeline' }).locator('[aria-label^="clip.mp4,"]');
    await expect(clip).toHaveCount(1);
    await page.waitForTimeout(1500);
    const before = await readAll(page);
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const raising = indexedDB.open('everspass-video-editor', 999);
          raising.onsuccess = () => {
            raising.result.close();
            resolve();
          };
          raising.onerror = () => reject(raising.error);
        }),
    );

    await goTo(page, 1);
    await page.getByRole('button', { name: 'Split', exact: true }).first().click();
    await expect(page.getByText(/^This project was changed in another tab with a newer version/)).toBeVisible();

    await page.reload();
    const alert = page.getByRole('alert').filter({ hasText: 'Your projects were saved with a newer version of EversPass' });
    await expect(alert.getByRole('button', { name: 'Reload the page' })).toBeVisible();
    await page.locator('input[type="file"][multiple]').first().setInputFiles(getFile('clip.mp4'));
    await page.waitForTimeout(1500);
    await expect(alert).toBeVisible();
    expect(await readAll(page)).toEqual(before);
  });

  test('a project file from a newer version is not opened', async ({ page }) => {
    await page.goto('/video-editor');
    await openFile(page, { ...(await readSample('captions')), version: 999 });
    await expect(page.getByText(/^This file was made with a newer version of EversPass/)).toBeVisible();
    expect(await readAll(page)).toEqual([]);
  });
});
