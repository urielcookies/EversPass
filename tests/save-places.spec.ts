import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const CUBE = ['LUT_3D_SIZE 2', '0 0 0', '1 0.1 0', '0 0.9 0', '1 0.9 0', '0 0 0.7', '1 0 0.7', '0 0.9 0.7', '1 0.9 0.7'].join('\n');
const openTab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

const makeVideo = async (page: Page) => {
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.locator('[data-clip][aria-label^="clip.mp4,"]')).toHaveCount(1);
  await openTab(page, 'Edit');
  await page.keyboard.press('Escape');
};

const saveTemplate = async (page: Page, name: string) => {
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('dialog', { name: 'Add a title' }).getByRole('textbox', { name: /^(Title|Write your title)$/ }).fill(name);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save as text template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as text template' });
  await dialog.getByRole('textbox', { name: 'Name of the text template' }).fill(name);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Escape');
};

const addCube = async (page: Page, name: string, blue: string) => {
  const waiting = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Add (a LUT|LUTs)/ }).first().click();
  await (await waiting).setFiles({ name: `${name}.cube`, mimeType: 'text/plain', buffer: Buffer.from(CUBE.replace('0.1', blue)) });
};

test('what someone saves is only for its project, unless Settings say something else', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'The same everywhere');
  await page.goto('/video-editor');
  await makeVideo(page);
  await saveTemplate(page, 'Here');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('region', { name: 'Where to save' });
  for (const name of ['New text templates', 'New base LUTs', 'New creative LUTs']) {
    await expect(settings.getByRole('group', { name }).getByRole('button', { name: 'Only this project' })).toHaveAttribute('aria-pressed', 'true');
  }
  await settings.getByRole('group', { name: 'New text templates' }).getByRole('button', { name: 'All projects' }).click();
  await settings.getByRole('group', { name: 'New base LUTs' }).getByRole('button', { name: 'All projects' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('End');
  await saveTemplate(page, 'Everywhere');

  await openTab(page, 'Color');
  await page.locator('[data-clip][aria-label^="clip.mp4,"]').click();
  const steps = page.locator('[data-part="steps"]');
  await steps.getByRole('button', { name: /^Base LUT/ }).last().click();
  await addCube(page, 'MyCamera', '0.2');
  await expect(steps.getByRole('button', { name: 'MyCamera' }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'All projects', exact: true }).click();

  await makeVideo(page);
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await expect(page.getByRole('button', { name: 'Add Everywhere' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Here' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();
  const saved = await page.evaluate(
    () =>
      new Promise<{ name: string; projectIds?: string[] }[]>((resolve) => {
        const request = indexedDB.open('everspass-video-editor');
        request.onsuccess = () => {
          const all = request.result.transaction('luts').objectStore('luts').getAll();
          all.onsuccess = () => resolve(all.result.map(({ name, projectIds }) => ({ name, projectIds })));
        };
      }),
  );
  expect(saved).toEqual([{ name: 'MyCamera', projectIds: undefined }]);
});

/** A clip whose camera says that it filmed in S-Log3. */
const addLogClip = async (page: Page, name: string) => {
  const note = Buffer.from('<Item name="CaptureGammaEquation" value="s-log3-cine"/>');
  const head = Buffer.alloc(8);
  head.writeUInt32BE(note.length + 8);
  head.write('free', 4);
  const buffer = Buffer.concat([await readFile(getFile('clip.mp4')), head, note]);
  await page.locator('.video-layout input[type="file"]').first().setInputFiles({ name, mimeType: 'video/mp4', buffer });
  await expect(page.locator(`[data-clip][aria-label^="${name},"]`)).toHaveCount(1);
};

test('new log clips stay gray until someone chooses a base LUT for them in Settings', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'The same everywhere');
  /** The base LUT of every clip on the timeline, as it is saved. */
  const readCameras = () =>
    page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const request = indexedDB.open('everspass-video-editor');
          request.onsuccess = () => {
            const all = request.result.transaction('projects').objectStore('projects').getAll();
            all.onsuccess = () => resolve(all.result.flatMap(({ timeline }) => timeline?.clips ?? []).map(({ camera }) => camera?.id ?? 'gray'));
          };
        }),
    );
  const start = async () => {
    await page.getByRole('button', { name: /^Make a video/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  };
  await page.goto('/video-editor');
  await start();
  await addLogClip(page, 'one.mp4');
  await expect.poll(readCameras).toEqual(['gray']);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('group', { name: 'New base LUTs' }).getByRole('button', { name: 'All projects' }).click();
  const choice = page.getByRole('group', { name: 'Base LUT for new S-Log3 clips' });
  await expect(choice.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
  await choice.getByRole('button', { name: 'Automatic' }).click();
  await page.keyboard.press('Escape');
  await addLogClip(page, 'two.mp4');
  await expect.poll(readCameras).toEqual(['gray', 'standard']);

  // Someone's own LUT, in the next project
  await openTab(page, 'Color');
  await page.locator('[data-clip][aria-label^="two.mp4,"]').click();
  await page.locator('[data-part="steps"]').getByRole('button', { name: /^Base LUT/ }).first().click();
  await addCube(page, 'MyCamera', '0.2');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await choice.getByRole('button', { name: 'MyCamera' }).click();
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/auto-lut.png` });
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await start();
  await addLogClip(page, 'three.mp4');
  await expect.poll(async () => (await readCameras()).filter((camera) => camera.startsWith('lut:')).length).toBe(2);
});
