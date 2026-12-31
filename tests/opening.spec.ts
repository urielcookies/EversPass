import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import CryptoJS from 'crypto-js';
import { expect, getFile, LINK_KEY, test } from './site';

const ALBUM = 'testalbum000001';
const PHOTOS = ['first', 'second', 'third'];

test.use({ serviceWorkers: 'block' });

/** Remembers every picture that flew over the page, because it's gone again so quickly. */
const watchFlights = (page: Page) =>
  page.addInitScript(() => {
    const seen = { count: 0 };
    Object.assign(window, { flights: seen });
    new MutationObserver((changes) =>
      changes.forEach(({ addedNodes }) => addedNodes.forEach((node) => (seen.count += node instanceof HTMLElement && node.matches('[data-flight]') ? 1 : 0))),
    ).observe(document, { childList: true, subtree: true });
  });
const countFlights = (page: Page) => page.evaluate(() => (window as unknown as { flights: { count: number } }).flights.count);

const expectLanded = (page: Page) => expect(page.locator('[data-flight]')).toHaveCount(0);

const openAlbum = async (page: Page, ids = PHOTOS, height = 800): Promise<void> => {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();
  const record = {
    id: ALBUM, created: now, updated: now, device_id: null, name: 'Wedding', expires_at: tomorrow, total_photos: ids.length, total_photos_bytes: 2000,
    access: 'EDITOR', is_mine: false, editor_key: 'editor', owner_key: null, pass_until: null,
  };
  const url = '/test-api/photo.jpg';
  const items = ids.map((id) => ({
    id, media_type: 'photo', session_id: ALBUM, originalFilename: `${id}.jpg`, size: 1000, width: 1200, height, likes: 0, created: now,
    image_url: url, thumbnail_420_url: url, thumbnail_800_url: url, thumbnail_1200_url: url, video_thumbnail_url: null,
  }));
  await page.context().route(({ pathname }) => pathname.startsWith('/test-api/'), (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === url) {
      return route.fulfill({ contentType: 'image/jpeg', body: readFileSync(getFile('photo.jpg')) });
    }
    if (path.includes('/find-session/')) {
      return route.fulfill({ json: { exists: true, record } });
    }
    return path.endsWith('/photos')
      ? route.fulfill({ json: { page: 1, perPage: 50, totalPages: 1, totalItems: items.length, items, sessionSize: 2000, totalDeviceSessionsSize: 2000 } })
      : route.fulfill({ status: 404, json: {} });
  });
  const link = { sessionId: ALBUM, sessionName: 'Wedding', roleId: 'EDITOR', albumKey: 'editor', expire_at: tomorrow };
  const data = encodeURIComponent(CryptoJS.AES.encrypt(JSON.stringify(link), LINK_KEY).toString());
  await page.goto(`/albums/photos?data=${encodeURIComponent(data)}`);
  await expect(page.locator(`[data-photo-id="${ids[0]}"] img`)).toBeVisible();
};

/** The photos that move when the grid comes back, since the picture is gone again so quickly. */
const watchMoving = (page: Page) =>
  page.evaluate(() => {
    const moved = new Set<string>();
    Object.assign(window, { moved });
    new MutationObserver((changes) =>
      changes.forEach(({ target }) => {
        if (target instanceof HTMLElement && target.style.getPropertyValue('view-transition-name')) {
          moved.add(target.closest<HTMLElement>('[data-photo-id]')?.dataset.photoId ?? 'another');
        }
      }),
    ).observe(document, { attributes: true, attributeFilter: ['style'], subtree: true });
  });
const getMoved = (page: Page) => page.evaluate(() => [...(window as unknown as { moved: Set<string> }).moved]);
const expectStill = (page: Page) => expect(page.locator('html')).not.toHaveAttribute('data-album-moving');
const openInFeed = async (page: Page, id: string): Promise<void> => {
  await page.locator(`[data-photo-id="${id}"] button`).first().click();
  await expect(page.locator(`article[data-photo-id="${id}"]`)).toBeInViewport();
  await expectStill(page);
  // Pictures that finish loading also move things around
  await page.waitForTimeout(300);
};

/** One saved photo, in the list of the photo editor. */
const showList = async (page: Page, name = 'photo.jpg'): Promise<void> => {
  await page.goto('/editor');
  await page.locator('input[type="file"]').first().setInputFiles(getFile(name));
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'All photos' }).first().click();
  await expect(page.locator('[data-photo-tile] img')).toHaveJSProperty('complete', true);
  await expect(page.locator('[data-photo-tile] img')).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('html')).not.toHaveAttribute('data-editor-closing');
};
const openFromList = (page: Page) => page.locator('button[data-photo-tile]').click();

test('a photo grows out of the list into the photo editor, and the menu makes room', async ({ page }) => {
  await watchFlights(page);
  await showList(page);
  await expect(page.locator('#main-nav')).toBeInViewport();
  expect(await countFlights(page)).toBe(0);
  await openFromList(page);
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await expectLanded(page);
  expect(await countFlights(page)).toBe(1);
  await expect(page.locator('[data-editor-frame]')).toHaveCSS('opacity', '1');
  await expect(page.locator('#main-nav')).toBeHidden();
  await page.getByRole('button', { name: 'All photos' }).first().click();
  await expect(page.locator('#main-nav')).toBeInViewport();
  await expect(page.locator('[data-photo-tile] img')).toBeVisible();
});

test('the list still has its pictures the moment a photo closes', async ({ page }) => {
  await showList(page);
  await openFromList(page);
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await expectLanded(page);
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      const picture = document.querySelector('[data-photo-tile] img');
      if (picture) {
        observer.disconnect();
        Object.assign(window, { firstPicture: picture.getAttribute('src') ?? 'empty' });
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: 'All photos' }).first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { firstPicture?: string }).firstPicture)).toMatch(/^blob:/);
});

test('the empty start page of the photo editor scrolls', async ({ page, isMobile }) => {
  await page.goto('/editor');
  await expect(page.getByRole('heading', { name: 'Your photos' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveCSS('overflow-y', 'hidden');
  if (!isMobile) {
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  }
});

test('a large photo on a slow device never disappears on its way', async ({ page }) => {
  // The editor learns its size late, like on a phone that is still busy
  await page.addInitScript((lateMs) => {
    const Original = window.ResizeObserver;
    window.ResizeObserver = class extends Original {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          const isSlow = document.querySelector('[data-flight]') !== null;
          setTimeout(() => callback(entries, observer), isSlow ? lateMs : 0);
        });
      }
    };
  }, 1800);
  await showList(page, 'sideways-photo.jpg');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    const seen = { missing: 0, ghosts: 0, frames: 0 };
    Object.assign(window, { seen });
    const look = () => {
      const flight = document.querySelector('[data-flight]');
      const frame = document.querySelector<HTMLElement>('[data-editor-frame]');
      const isPhotoThere = frame !== null && frame.offsetWidth > 0 && getComputedStyle(frame).opacity === '1';
      const ghosts = [...document.querySelectorAll('.logo-loader')].filter((ghost) => ghost.checkVisibility() && Number(getComputedStyle(ghost).opacity) > 0.02);
      if (seen.frames > 0 || flight) {
        seen.frames += 1;
        seen.missing += flight || isPhotoThere ? 0 : 1;
        seen.ghosts += ghosts.length;
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await openFromList(page);
  await expect(page.locator('[data-editor-frame]')).toHaveCSS('opacity', '1', { timeout: 15_000 });
  await expectLanded(page);
  const { frames, ...problems } = await page.evaluate(() => (window as unknown as { seen: { missing: number; ghosts: number; frames: number } }).seen);
  expect(frames).toBeGreaterThan(20);
  expect(problems).toEqual({ missing: 0, ghosts: 0 });
});

/** Holds a photo back after someone taps it, like a large RAW file on a phone. */
const holdPhotos = (page: Page, ms: number) =>
  page.evaluate((wait) => {
    const original = window.createImageBitmap.bind(window) as (...all: unknown[]) => Promise<ImageBitmap>;
    let isFirst = true;
    window.createImageBitmap = (async (...all: unknown[]) => {
      if (isFirst) {
        isFirst = false;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      return original(...all);
    }) as typeof window.createImageBitmap;
  }, ms);

/** Where the picture and the open photo are, in every frame. */
const watchPlaces = (page: Page) =>
  page.evaluate(() => {
    const seen: { time: number; flight: number[] | null; frame: number[] | null; hasSign: boolean }[] = [];
    const start = performance.now();
    Object.assign(window, { places: seen });
    const measure = (element: Element | null) => {
      const box = element?.getBoundingClientRect();
      return box && box.width > 0 ? [box.left, box.top, box.width, box.height].map(Math.round) : null;
    };
    const look = () => {
      const frame = document.querySelector('[data-editor-frame]');
      seen.push({
        time: performance.now() - start,
        flight: measure(document.querySelector('[data-flight] canvas')),
        frame: frame && getComputedStyle(frame).opacity === '1' ? measure(frame) : null,
        hasSign: document.querySelector('[data-opening-sign]') !== null,
      });
      requestAnimationFrame(look);
    };
    look();
  });
type Place = { time: number; flight: number[] | null; frame: number[] | null; hasSign: boolean };
const getPlaces = (page: Page) => page.evaluate(() => (window as unknown as { places: Place[] }).places);

test('a slow photo waits at full size in its place with a small sign, and the sharp one takes over without a jump', async ({ page }) => {
  await showList(page);
  await holdPhotos(page, 2500);
  await watchPlaces(page);
  await openFromList(page);
  await expect(page.locator('[data-opening-sign]')).toBeVisible();
  if (process.env.LOOK) {
    await page.screenshot({ path: `${process.env.LOOK}/opening-${page.viewportSize()!.width}.png` });
  }
  await expect(page.locator('[data-editor-frame]')).toHaveCSS('opacity', '1');
  await expectLanded(page);
  await expect(page.locator('[data-opening-sign]')).toHaveCount(0);
  const places = await getPlaces(page);
  const final = places.at(-1)!.frame!;
  const isThere = ({ flight }: Place) => flight !== null && flight.every((side, index) => Math.abs(side - final[index]) <= 3);
  const flying = places.filter(({ flight }) => flight !== null);
  const arrived = flying.findIndex(isThere);
  expect(arrived).toBeGreaterThan(-1);
  // It had to wait for longer than it moved, and never left again
  expect(flying.slice(arrived).every(isThere)).toBe(true);
  expect(flying[flying.length - 1].time - flying[arrived].time).toBeGreaterThan(1200);
  expect(flying[arrived].time - flying[0].time).toBeLessThan(900);
});

test('a photo that opens quickly never shows the loading sign', async ({ page }) => {
  await showList(page);
  await watchPlaces(page);
  await openFromList(page);
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await expectLanded(page);
  expect((await getPlaces(page)).some(({ hasSign }) => hasSign)).toBe(false);
});

test('a slow photo that fails goes back to the list, and its sign goes away', async ({ page }) => {
  await showList(page);
  await page.evaluate(() => {
    window.createImageBitmap = () => new Promise((_, reject) => setTimeout(() => reject(new Error('broken')), 1800));
  });
  await openFromList(page);
  await expect(page.locator('[data-opening-sign]')).toBeVisible();
  await expect(page.getByText("This browser can't open that file.", { exact: false })).toBeVisible();
  await expect(page.locator('[data-opening-sign]')).toHaveCount(0);
  await expectLanded(page);
  await expect(page.locator('#main-nav')).toBeInViewport();
});

test('a photo that cannot be opened goes back to the list', async ({ page }) => {
  await showList(page);
  await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map(({ name }) => name ?? '');
    await Promise.all(names.map((name) => new Promise<void>((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        const stores = [...request.result.objectStoreNames].filter((store) => /photo|file/i.test(store));
        if (stores.length === 0) {
          resolve();
          return;
        }
        const change = request.result.transaction(stores, 'readwrite');
        stores.forEach((store) => change.objectStore(store).clear());
        change.oncomplete = () => { request.result.close(); resolve(); };
      };
    })));
  });
  await openFromList(page);
  await expect(page.getByText('That photo is no longer saved in this browser.')).toBeVisible();
  await expectLanded(page);
  await expect(page.locator('#main-nav')).toBeInViewport();
});

test('an album photo grows out of the grid and shrinks back into the place of the one that is open', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'Phones show the photos below each other instead');
  await watchFlights(page);
  await openAlbum(page);
  await page.locator('[data-photo-id="first"] button').first().click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.getByText('1 of 3', { exact: true })).toBeVisible();
  await expectLanded(page);
  expect(await countFlights(page)).toBe(1);
  const large = viewer.locator('img[data-small]');
  await expect(large).toHaveCSS('opacity', '1');
  await page.keyboard.press('ArrowRight');
  await expect(viewer.getByText('2 of 3', { exact: true })).toBeVisible();
  await expect(large).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expectLanded(page);
  expect(await countFlights(page)).toBe(2);
  for (const id of PHOTOS) {
    await expect(page.locator(`[data-photo-id="${id}"] img`)).toHaveCSS('opacity', '1');
  }
});

const MANY = Array.from({ length: 12 }, (_, index) => `photo${index}`);

// With these shapes, the photo before the last one is still in the middle of the screen
for (const { ids, tapped, height } of [{ ids: ['first', 'second'], tapped: 'second', height: 675 }, { ids: MANY, tapped: 'photo11', height: 450 }]) {
  test(`the last of ${ids.length} photos goes back to its own place`, async ({ page }, { project }) => {
    test.skip(project.name !== 'phone', 'Only phones show the photos below each other');
    await openAlbum(page, ids, height);
    await openInFeed(page, tapped);
    await watchMoving(page);
    await page.getByRole('button', { name: 'Grid View' }).last().click();
    await expect(page.locator('article[data-photo-id]')).toHaveCount(0);
    await expectStill(page);
    expect(await getMoved(page)).toEqual([tapped]);
    await expect(page.locator(`[data-photo-id="${tapped}"]`)).toBeInViewport({ ratio: 0.9 });

    await openInFeed(page, tapped);
    await page.goBack();
    await expect(page.locator('article[data-photo-id]')).toHaveCount(0);
    await expect(page.locator(`[data-photo-id="${tapped}"]`)).toBeInViewport({ ratio: 0.9 });
  });
}

test('after scrolling on, the photo on the screen goes back to its place', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only phones show the photos below each other');
  await openAlbum(page, MANY, 1500);
  await openInFeed(page, 'photo11');
  await page.evaluate(() => {
    const target = document.querySelector('[data-photo-id="photo8"]')!;
    window.dispatchEvent(new Event('touchmove'));
    window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - 120, behavior: 'instant' });
  });
  await page.waitForTimeout(200);
  await watchMoving(page);
  await page.getByRole('button', { name: 'Grid View' }).last().click();
  await expect(page.locator('article[data-photo-id]')).toHaveCount(0);
  await expectStill(page);
  expect(await getMoved(page)).toEqual(['photo8']);
});

test('a photo that is closed while it still grows leaves nothing behind', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'Phones show the photos below each other instead');
  await openAlbum(page);
  await page.locator('[data-photo-id="first"] button').first().click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectLanded(page);
  await expect(page.locator('[data-photo-id="first"] img')).toHaveCSS('opacity', '1');
});

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('photos open without flying', async ({ page }) => {
    await watchFlights(page);
    await showList(page);
    await openFromList(page);
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
    await expect(page.locator('[data-editor-frame]')).toHaveCSS('opacity', '1');
    await expect(page.locator('#main-nav')).toBeHidden();
    expect(await countFlights(page)).toBe(0);
  });
});
