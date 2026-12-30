import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const start = async (page: Page, address = '/video-editor', title = 'Video Editor'): Promise<void> => {
  await page.goto(address);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
};

const getClips = (page: Page, name: string) => page.getByRole('region', { name: 'Timeline' }).locator(`[aria-label^="${name},"]`);

const openTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true }).click();

const makeVideo = async (page: Page, ...names: string[]): Promise<void> => {
  await start(page);
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(names.map(getFile));
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
};

const playForAMoment = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
};

const splitClip = async (page: Page): Promise<void> => {
  await playForAMoment(page);
  await page.getByRole('button', { name: 'Split', exact: true }).first().click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(2);
};

const exportVideo = async (page: Page): Promise<void> => {
  await openTab(page, 'Export');
  await page.getByRole('button', { name: 'Make video' }).click();
  await expect(page.getByRole('dialog', { name: 'Your video is ready' })).toBeVisible({ timeout: 40_000 });
};

test('the start screen says what it is and lets someone make a video', async ({ page }) => {
  await start(page);
  await expect(page).toHaveTitle('Free Video Editor With No Watermark | EversPass');
  await expect(page.getByRole('button', { name: /^Make a video/ })).toBeInViewport();
});

test('the start screen is in Spanish', async ({ page }) => {
  await start(page, '/es/video-editor', 'Editor de video');
  await expect(page).toHaveTitle('Editor de video gratis sin marca de agua | EversPass');
});

test('clips and songs go on the timeline, and nothing is outside the screen', async ({ page }) => {
  await makeVideo(page, 'clip.mp4', 'song.m4a');
  await expect(getClips(page, 'song.m4a')).toHaveCount(1);
  for (const name of ['Media', 'Edit', 'Color', 'Export']) {
    await expect(page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

for (const { device, isApple, accepted } of [
  { device: 'an iPhone or iPad', isApple: true, accepted: '.mp3,.m4a,.wav,.aac,.flac,.ogg' },
  { device: 'other devices', isApple: false, accepted: 'audio/*' },
]) {
  test(`the song button only asks for songs on ${device}`, async ({ page }) => {
    await page.addInitScript((isAppleDevice) => {
      // Not in Safari, and tests can't see the window it opens
      Reflect.deleteProperty(window, 'showOpenFilePicker');
      if (isAppleDevice) {
        Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' });
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      }
    }, isApple);
    await start(page);
    await page.locator('input[type="file"][multiple]').first().setInputFiles(getFile('clip.mp4'));
    await page.getByRole('button', { name: /^Blank/ }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /^Choose a song/ }).click();
    const chooser = await choosing;
    expect(await chooser.element().getAttribute('accept')).toBe(accepted);
    await chooser.setFiles(getFile('song.m4a'));
    await expect(page.getByRole('button', { name: /^song/ })).toBeVisible();
  });
}

test('a clip can be split, and put back with undo', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await splitClip(page);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
});

test('a title can be added', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await openTab(page, 'Edit');
  await page.getByRole('button', { name: /^Title/ }).first().click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Title', exact: true }).fill('Our day');
  await page.getByRole('dialog').getByRole('button', { name: 'Add it' }).click();
  await expect(getClips(page, 'Our day')).toHaveCount(1);
});

test('the video downloads as an MP4 that plays', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await exportVideo(page);
  const waiting = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Download' }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(/\.mp4$/);
  const data = (await readFile(await file.path())).toString('base64');
  const video = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    const element = document.createElement('video');
    element.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    await new Promise((resolve, reject) => {
      element.onloadeddata = resolve;
      element.onerror = () => reject(new Error('The video does not play'));
    });
    return { width: element.videoWidth, height: element.videoHeight, seconds: element.duration };
  }, data);
  expect(video.width / video.height).toBeCloseTo(16 / 9, 1);
  expect(video.seconds).toBeCloseTo(4, 0);
});

test('the video and its edits are still there after a reload', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await splitClip(page);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(2);
});

test('the back button of the browser goes to all videos, where it can be opened and deleted', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await page.goBack();
  await expect(page).toHaveURL(/\/video-editor$/);
  await page.getByRole('button', { name: 'Open My video' }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
  await page.getByRole('button', { name: 'All videos', exact: true }).click();
  await page.getByRole('button', { name: 'More options for My video' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: 'Open My video' })).toHaveCount(0);
});

test('guided mode asks its questions, and gives the clip to the full editor', async ({ page }) => {
  await start(page);
  await page.locator('input[type="file"][multiple]').first().setInputFiles(getFile('clip.mp4'));
  await page.getByRole('button', { name: /^Blank/ }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Add a song?' })).toBeVisible();
  await page.getByRole('button', { name: 'Do it myself' }).click();
  await expect(getClips(page, 'clip.mp4')).toHaveCount(1);
});

test('sending a video to an album asks to sign in, and comes back to the editor', async ({ page }) => {
  await makeVideo(page, 'clip.mp4');
  await exportVideo(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Send to album' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'sign in' }).click();
  const asked = await page.evaluate(() => (window as Window & { askedToSignIn?: object }).askedToSignIn);
  expect(asked).toMatchObject({ fallbackRedirectUrl: '/video-editor', signUpFallbackRedirectUrl: '/video-editor' });
});

test('search engines can read the page before any code runs', async ({ request }) => {
  for (const { address, title, text } of [
    { address: '/video-editor', title: 'Video Editor', text: 'A free video editor in your browser' },
    { address: '/es/video-editor', title: 'Editor de video', text: 'Un editor de video gratis en tu navegador' },
  ]) {
    const html = await (await request.get(address)).text();
    expect(html).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
    expect(html).toContain(text);
    expect(html).not.toMatch(/coming soon|muy pronto/i);
  }
});

test('the text below is there on the start screen, and gone once there are videos', async ({ page }) => {
  await start(page);
  const text = page.getByRole('heading', { name: 'A free video editor in your browser' });
  await text.scrollIntoViewIfNeeded();
  await expect(text).toBeInViewport();
  await makeVideo(page, 'clip.mp4');
  await expect(text).toBeHidden();
  await page.getByRole('button', { name: 'All videos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open My video' })).toBeVisible();
  await expect(text).toBeHidden();
});

test('people with an account do not see the text below', async ({ page }) => {
  // Set in the page, since the server would ask the real login about it
  await page.addInitScript(() => {
    document.cookie = '__client_uat=1';
  });
  await start(page);
  await expect(page.getByRole('button', { name: /^Make a video/ })).toBeVisible();
  await page.waitForFunction(() => (window as Window & { Clerk?: { loaded: boolean } }).Clerk?.loaded);
  await expect(page.getByRole('heading', { name: 'A free video editor in your browser' })).toBeHidden();
});

test('the language button changes the editor and the text below without a reload', async ({ page }) => {
  await start(page);
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));
  await page.locator('a[data-lang-switch="es"]').first().evaluate((link: HTMLElement) => link.click());
  await expect(page.getByRole('heading', { level: 1, name: 'Editor de video' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Preguntas comunes' })).toBeVisible();
  expect(await page.evaluate(() => 'isSamePage' in window)).toBe(true);
});

test('the page does not load the code of the old app', async ({ page }) => {
  const code: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('.js') && response.url().includes('/_astro/')) {
      code.push(response.text());
    }
  });
  await makeVideo(page, 'clip.mp4');
  expect((await Promise.all(code)).filter((text) => text.includes('/albums/photos/$sessionId'))).toEqual([]);
});

test('a video opened before its screen has loaded waits for it, and says so when it cannot load', async ({ page }) => {
  let release = (_isLoaded: boolean): void => undefined;
  const isLoaded = new Promise<boolean>((resolve) => {
    release = resolve;
  });
  await page.route(/\/_astro\/EditorScreen\.[^/]+\.js$/, async (route) => ((await isLoaded) ? route.continue() : route.abort()));
  await start(page);
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await expect(page.locator('.page-loading-ghost')).toBeVisible();
  release(false);
  await expect(page.getByRole('alert')).toContainText("This page couldn't be loaded");
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(page.getByRole('button', { name: 'Try again' }).last()).toBeVisible();
});

test('nothing jumps when the editor takes the place of the loading ghost', async ({ page }) => {
  await page.addInitScript(() => {
    const measured = Object.assign(window, { jumped: 0 });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        measured.jumped += (entry as PerformanceEntry & { value: number }).value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await start(page);
  await expect(page.getByRole('heading', { name: 'A free video editor in your browser' })).toBeVisible();
  await page.waitForTimeout(500);
  // Google calls anything up to this good
  expect(await page.evaluate(() => (window as Window & { jumped?: number }).jumped)).toBeLessThan(0.1);
});
