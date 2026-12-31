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

/** What cameras write about themselves near the end of a file. */
const NOTES = {
  sony: '<Item name="CaptureGammaEquation" value="s-log3-cine"/><Device manufacturer="Sony" modelName="ILCE-7SM3"/>',
  canon: 'Canon EOS R5',
  dji: 'DJI OsmoAction4',
};
const addClipFrom = async (page: Page, camera: keyof typeof NOTES, name: string) => {
  const note = Buffer.from(NOTES[camera]);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(note.length + 8);
  head.write('free', 4);
  const buffer = Buffer.concat([await readFile(getFile('clip.mp4')), head, note]);
  await page.locator('.video-layout input[type="file"]').first().setInputFiles({ name, mimeType: 'video/mp4', buffer });
  await expect(page.locator(`[data-clip][aria-label^="${name},"]`)).toHaveCount(1);
};

for (const [camera, label] of [['canon', 'Canon EOS R5'], ['dji', 'DJI Osmo Action 4'], ['sony', 'Sony ILCE-7SM3']] as const) {
  test(`new clips from a ${camera} get a base LUT only once someone chose one for that camera`, async ({ page }, { project }) => {
    test.skip(project.name !== 'desktop', 'The same everywhere');
    /** The clips of the newest project with their base LUTs, as they are saved. */
    const readCameras = () =>
      page.evaluate(
        () =>
          new Promise<Record<string, boolean>>((resolve) => {
            const request = indexedDB.open('everspass-video-editor');
            request.onsuccess = () => {
              const read = (store: string) => new Promise<{ id: string; name: string; timeline: { clips: { mediaId: string; camera?: { id: string } }[] } }[]>((done) => {
                const all = request.result.transaction(store).objectStore(store).getAll();
                all.onsuccess = () => done(all.result);
              });
              void Promise.all([read('projects'), read('media')]).then(([projects, media]) =>
                resolve(Object.fromEntries(projects.flatMap(({ timeline }) => timeline.clips).map(({ mediaId, camera: used }) => [media.find(({ id }) => id === mediaId)?.name, Boolean(used?.id)]))),
              );
            };
          }),
      );
    const start = async () => {
      await page.getByRole('button', { name: /^Make a video/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
    };
    const other = camera === 'canon' ? 'dji' : 'canon';
    await page.goto('/video-editor');
    await start();
    await addClipFrom(page, camera, 'one.mp4');
    await expect.poll(readCameras).toEqual({ 'one.mp4': false });

    await openTab(page, 'Color');
    await page.locator('[data-clip][aria-label^="one.mp4,"]').click();
    const steps = page.locator('[data-part="steps"]');
    await steps.getByRole('button', { name: /^Base LUT/ }).first().click();
    await addCube(page, 'MyCamera', '0.2');
    const always = steps.getByRole('switch', { name: `Always for ${label}` });
    await expect(always).toHaveAttribute('aria-checked', 'false');
    await always.click();
    await expect(always).toHaveAttribute('aria-checked', 'true');
    if (process.env.LOOK) {
      await page.screenshot({ path: `${process.env.LOOK}/always-${camera}.png` });
    }

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'All projects', exact: true }).click();
    await start();
    await addClipFrom(page, camera, 'two.mp4');
    await addClipFrom(page, other, 'three.mp4');
    await expect.poll(readCameras).toEqual({ 'one.mp4': true, 'two.mp4': true, 'three.mp4': false });

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const list = page.getByRole('region', { name: 'Base LUT for each camera' });
    await expect(list.getByText('MyCamera')).toBeVisible();
    if (process.env.LOOK) {
      await page.screenshot({ path: `${process.env.LOOK}/cameras-${camera}.png` });
    }
    await list.getByRole('button', { name: `Remove the LUT of ${label}` }).click();
    await expect(list.getByText('MyCamera')).toHaveCount(0);
  });
}
