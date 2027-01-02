import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const KINDS = ['Object', 'Brush', 'Gradient', 'Circle', 'Color', 'Brightness'];
const WAYS_OUT = ['back', 'another tool', 'Crop', 'another photo', 'closing'] as const;
type WayOut = (typeof WAYS_OUT)[number];

const openPhoto = async (page: Page, ...names: string[]): Promise<void> => {
  await page.goto('/editor');
  await page.locator('input[type="file"]').first().setInputFiles(names.map(getFile));
  await expectOpen(page);
};

const expectOpen = async (page: Page): Promise<void> => {
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
};

// Tools with changes say so in their name
const openTool = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();

const getButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).locator('visible=true');

const getUndo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const getRedo = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true });

const add = (page: Page, kind: string) => page.locator('[data-editor-panel]').getByRole('button', { name: kind, exact: true }).locator('visible=true').click();

/** Phones and tablets have a button for it, computers close the one that is pressed. */
const goBack = async (page: Page): Promise<void> => {
  const back = getButton(page, 'All masks');
  await ((await back.count()) ? back : page.getByRole('list', { name: 'Masks' }).locator('button[aria-pressed=true]')).click();
};

const getNames = (page: Page) => page.getByRole('list', { name: 'Masks' }).locator('visible=true').getByRole('button', { name: /^(Object|Brush|Gradient|Circle|Color|Brightness) \d$/ });

/** What is really saved on the device for the first photo. */
const readSaved = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('everspass-editor');
      request.onsuccess = () => resolve(request.result);
    });
    const projects = await new Promise<{ name: string; masks?: { kind: string }[] }[]>((resolve) => {
      const request = database.transaction('projects').objectStore('projects').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    database.close();
    return projects.find(({ name }) => name === 'photo.jpg')?.masks?.map(({ kind }) => kind) ?? [];
  });

const reopen = async (page: Page): Promise<void> => {
  await page.reload();
  const preview = page.getByRole('img', { name: 'Photo preview' });
  const saved = page.getByRole('button', { name: 'Edit photo.jpg' });
  await expect(preview.or(saved).first()).toBeVisible();
  if (!(await preview.isVisible())) {
    await saved.click();
  }
  await expectOpen(page);
};

const leave = async (page: Page, way: WayOut): Promise<void> => {
  if (way === 'back') {
    await goBack(page);
  } else if (way === 'another tool') {
    await openTool(page, 'Light');
    await openTool(page, 'Masks');
  } else if (way === 'Crop') {
    await openTool(page, 'Crop');
    await getButton(page, 'Cancel').click();
  } else if (way === 'another photo') {
    await page.goBack();
    await page.getByRole('button', { name: 'Edit photo.jpg' }).click();
    await expectOpen(page);
    await openTool(page, 'Masks');
  } else {
    await reopen(page);
    await openTool(page, 'Masks');
  }
};

const draw = async (page: Page, points: [number, number][]): Promise<void> => {
  const box = (await page.locator('canvas[role=img]').first().boundingBox())!;
  const go = ([x, y]: [number, number]) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 5 });
  await go(points[0]);
  await page.mouse.down();
  for (const point of points.slice(1)) {
    await go(point);
  }
  await page.mouse.up();
};

const paint = async (page: Page): Promise<void> => {
  await add(page, 'Brush');
  await draw(page, [[0.4, 0.4], [0.6, 0.6]]);
};

/** Selects something the way a person would, without moving any slider. */
const SELECT: Record<string, (page: Page) => Promise<void>> = {
  Object: async (page) => {
    await draw(page, [[0.3, 0.25], [0.7, 0.25], [0.7, 0.75], [0.3, 0.75], [0.3, 0.27]]);
    await expect(page.getByText('Draw around more to add it.').locator('visible=true')).toBeVisible({ timeout: 15_000 });
  },
  Brush: (page) => draw(page, [[0.4, 0.4], [0.6, 0.6]]),
  // Turns it around
  Gradient: async (page) => {
    const area = getButton(page, 'Area');
    if (await area.count()) {
      await area.click();
    }
    await getButton(page, 'Invert').click();
  },
  Circle: (page) => draw(page, [[0.5, 0.5], [0.6, 0.55]]),
  Color: (page) => draw(page, [[0.5, 0.5]]),
  Brightness: (page) => page.getByRole('slider', { name: 'Darkest', exact: true }).locator('visible=true').fill('40'),
};

for (const way of WAYS_OUT) {
  test(`empty selections are gone after leaving them: ${way}`, async ({ page }) => {
    await openPhoto(page, 'photo.jpg');
    await openTool(page, 'Masks');
    for (const kind of KINDS) {
      await add(page, kind);
      await leave(page, way);
      await expect(getNames(page)).toHaveCount(0);
      await expect(getUndo(page)).toBeDisabled();
      await expect(getRedo(page)).toBeDisabled();
    }
    expect(await readSaved(page)).toEqual([]);
  });

  test(`real selections always stay, even without moving a slider: ${way}`, async ({ page }) => {
    await openPhoto(page, 'photo.jpg');
    await openTool(page, 'Masks');
    for (const [index, kind] of KINDS.entries()) {
      await add(page, kind);
      await SELECT[kind](page);
      await expect(getUndo(page)).toBeEnabled();
      await leave(page, way);
      const back = getButton(page, 'All masks');
      if (await back.count()) {
        await back.click();
      }
      await expect(getNames(page)).toHaveText(KINDS.slice(0, index + 1).map((name) => `${name} 1`));
    }
    await expect.poll(() => readSaved(page)).toEqual(['object', 'brush', 'linear', 'radial', 'color', 'brightness']);
  });
}

test('undo and redo bring a selection back whole, and never an empty one', async ({ page }) => {
  await openPhoto(page, 'photo.jpg');
  await openTool(page, 'Masks');
  await paint(page);
  await goBack(page);
  await add(page, 'Circle');
  await goBack(page);
  await expect(getNames(page)).toHaveText(['Brush 1']);
  // One step for the whole selection, and none for the empty circle
  await getUndo(page).click();
  await expect(getNames(page)).toHaveCount(0);
  await expect(getUndo(page)).toBeDisabled();
  // Looking at a tool doesn't take away what can be done again
  await add(page, 'Object');
  await goBack(page);
  await expect(getRedo(page)).toBeEnabled();
  await getRedo(page).click();
  await expect(getNames(page)).toHaveText(['Brush 1']);
  await expect(getRedo(page)).toBeDisabled();
});

test('undoing the first stroke keeps the brush open for another try', async ({ page }) => {
  await openPhoto(page, 'photo.jpg');
  await openTool(page, 'Masks');
  await paint(page);
  await getUndo(page).click();
  await expect(getButton(page, 'Paint')).toBeVisible();
  await draw(page, [[0.3, 0.3], [0.5, 0.3]]);
  await draw(page, [[0.3, 0.6], [0.5, 0.6]]);
  await getUndo(page).click();
  await goBack(page);
  await expect(getNames(page)).toHaveText(['Brush 1']);
});

test('sliders set before painting count once something is painted', async ({ page }) => {
  await openPhoto(page, 'photo.jpg');
  await openTool(page, 'Masks');
  await add(page, 'Brush');
  const sliders = getButton(page, 'Sliders');
  const isPhone = (await sliders.count()) > 0;
  if (isPhone) {
    await sliders.click();
    await getButton(page, 'Blur').click();
  }
  const blur = page.getByRole('slider', { name: 'Blur', exact: true }).locator('visible=true');
  await blur.fill('60');
  await expect(blur).toHaveValue('60');
  await draw(page, [[0.4, 0.4], [0.6, 0.6]]);
  await expect(blur).toHaveValue('60');
  await goBack(page);
  await expect(getNames(page)).toHaveText(['Brush 1']);
});

test('a photo that was saved with empty selections opens without them, and keeps every real one', async ({ page }) => {
  await openPhoto(page, 'photo.jpg');
  await openTool(page, 'Masks');
  await paint(page);
  await expect.poll(() => readSaved(page)).toEqual(['brush']);
  await page.goBack();
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('everspass-editor');
      request.onsuccess = () => resolve(request.result);
    });
    const store = database.transaction('projects', 'readwrite').objectStore('projects');
    await new Promise<void>((resolve) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const [project] = request.result;
        const [brush] = project.masks;
        const base = { isInverted: false, adjustments: Object.fromEntries(Object.keys(brush.adjustments).map((key) => [key, 0])) };
        const color = { ...base, kind: 'color', color: null, range: 40, softness: 60 };
        project.masks = [
          { ...base, id: 'empty-object', kind: 'object', strokes: [] },
          brush,
          { ...color, id: 'empty-color' },
          { ...base, id: 'empty-brightness', kind: 'brightness', darkest: 70, brightest: 100, softness: 40 },
          { ...base, id: 'bright', kind: 'brightness', darkest: 70, brightest: 100, softness: 40, adjustments: { ...base.adjustments, exposure: 1 } },
          { ...base, id: 'moved', kind: 'radial', center: { x: 0.3, y: 0.3 }, radiusX: 0.2, radiusY: 0.2, softness: 60 },
          // Turned around it's the whole photo
          { ...color, id: 'whole', isInverted: true },
        ];
        store.put(project).onsuccess = () => resolve();
      };
    });
    database.close();
  });
  await reopen(page);
  await openTool(page, 'Masks');
  await expect(getNames(page)).toHaveText(['Brush 1', 'Brightness 1', 'Circle 1', 'Color 1']);
  await expect(getUndo(page)).toBeDisabled();
});

test('a new selection lights up once in the list, and only then', async ({ page }) => {
  await openPhoto(page, 'photo.jpg');
  await openTool(page, 'Masks');
  test.skip((await page.viewportSize())!.width >= 1024, 'Computers always show the list');
  const lit = page.locator('.mask-new');
  await paint(page);
  await goBack(page);
  await expect(lit).toHaveText('Brush 1');
  expect(await lit.evaluate((element) => getComputedStyle(element).animationName)).toBe('mask-new');

  await getNames(page).click();
  await goBack(page);
  await expect(getNames(page)).toHaveText(['Brush 1']);
  await expect(lit).toHaveCount(0);

  await paint(page);
  await goBack(page);
  await expect(lit).toHaveText('Brush 2');
  await getUndo(page).click();
  await getRedo(page).click();
  await expect(getNames(page)).toHaveCount(2);
  await expect(lit).toHaveCount(0);

  await paint(page);
  await goBack(page);
  await openTool(page, 'Light');
  await openTool(page, 'Masks');
  await expect(getNames(page)).toHaveCount(3);
  await expect(lit).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await paint(page);
  await goBack(page);
  await expect(lit).toHaveText('Brush 4');
  expect(await lit.evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
});

test('on a narrow phone in Spanish the trash can and the button to edit are easy to reach', async ({ page }) => {
  test.skip((await page.viewportSize())!.width >= 640, 'Only for phones held upright');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/es/editor');
  await page.locator('input[type="file"]').first().setInputFiles(getFile('photo.jpg'));
  await expect(page.getByRole('button', { name: 'Descargar', exact: true })).toBeEnabled();
  await page.getByRole('navigation').getByRole('button', { name: /^Máscara/ }).click();
  for (const kind of ['Pincel', 'Objeto']) {
    await add(page, kind);
    await expect(getButton(page, `Borrar ${kind} 1`)).toBeInViewport({ ratio: 1 });
    if (kind === 'Pincel') {
      await getButton(page, 'Todas las máscaras').click();
    }
  }
  await getButton(page, 'Pintar').click();
  await draw(page, [[0.4, 0.4], [0.6, 0.6]]);
  await getButton(page, 'Elegir').click();
  const edit = getButton(page, 'Editar esta parte');
  await expect(edit).toBeInViewport({ ratio: 1 });
  await expect(edit).toHaveText('Editar');
  expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
