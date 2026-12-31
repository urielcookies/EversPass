import type { Page } from '@playwright/test';
import CryptoJS from 'crypto-js';
import { expect, getFile, LINK_KEY, test } from './site';

const ALBUM = 'testalbum000001';
const TOMORROW = new Date(Date.now() + 86_400_000).toISOString();

const makePhoto = (id: string, originalFilename: string, hasPicture: boolean): object => {
  const original = `/test-api/${id}/original`;
  const thumbnail = hasPicture ? '/test-api/picture.jpg' : original;
  return {
    id, originalFilename, media_type: 'photo', likes: 0, created: new Date().toISOString(), session_id: ALBUM, size: 1000, image_url: original,
    thumbnail_420_url: thumbnail, thumbnail_800_url: thumbnail, thumbnail_1200_url: thumbnail, width: 1200, height: 800,
  };
};

const PHOTOS = [makePhoto('shown', 'IMG_1.DNG', true), makePhoto('plain', 'IMG_2.cr3', false), makePhoto('jpeg', 'IMG_3.jpg', true)];

/** Returns what was asked for, to see that no browser tries to show the RAW photo itself. */
const openAlbum = async (page: Page): Promise<string[]> => {
  const asked: string[] = [];
  const record = {
    id: ALBUM, created: new Date().toISOString(), updated: new Date().toISOString(), name: 'Wedding', expires_at: TOMORROW, total_photos: PHOTOS.length,
    total_photos_bytes: 3000, access: 'EDITOR', is_mine: false, editor_key: 'editor', owner_key: null, pass_until: null, device_id: null,
  };
  await page.context().route(({ pathname }) => pathname.startsWith('/test-api/'), (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    if (pathname.includes('/find-session/')) {
      return route.fulfill({ json: { exists: true, record } });
    }
    if (pathname.endsWith('/photos')) {
      return route.fulfill({ json: { page: 1, perPage: 50, totalPages: 1, totalItems: PHOTOS.length, items: PHOTOS, sessionSize: 3000, totalDeviceSessionsSize: 3000 } });
    }
    return pathname.endsWith('.jpg') ? route.fulfill({ path: getFile('photo.jpg') }) : route.fulfill({ status: 404, json: {} });
  });
  const link = { sessionId: ALBUM, sessionName: 'Wedding', roleId: 'EDITOR', albumKey: 'editor', expire_at: TOMORROW };
  await page.goto(`/albums/photos?data=${encodeURIComponent(CryptoJS.AES.encrypt(JSON.stringify(link), LINK_KEY).toString())}`);
  await expect(page.locator('[data-photo-id="shown"]').first()).toBeVisible();
  return asked;
};

test.use({ serviceWorkers: 'block' });

test('RAW photos have a tag, and a plain picture when the camera left none', async ({ page }) => {
  const asked = await openAlbum(page);
  const getTile = (id: string) => page.locator(`[data-photo-id="${id}"]`).first();
  await expect(getTile('shown').getByText('RAW', { exact: true })).toBeVisible();
  await expect(getTile('plain').getByText('RAW', { exact: true })).toBeVisible();
  await expect(getTile('jpeg').getByText('RAW', { exact: true })).toHaveCount(0);
  await expect(getTile('plain').locator('img').first()).toHaveAttribute('src', '/raw-photo.svg');
  await getTile('shown').getByRole('button').first().click();
  await expect(page.locator('img[src="/test-api/picture.jpg"]').first()).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked.filter((path) => /(shown|plain)\/original/.test(path))).toEqual([]);
});

test('RAW photos can be added, also when the browser does not know what they are', async ({ page, isMobile }) => {
  await openAlbum(page);
  const picker = page.locator('input[type="file"][multiple]').first();
  // Phones would open a list of files instead of the photos
  expect((await picker.getAttribute('accept'))?.includes('.dng')).toBe(!isMobile);
  await picker.setInputFiles([
    { name: 'IMG_9.NEF', mimeType: '', buffer: Buffer.from('II*\0') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
  ]);
  await expect(page.getByText('Only photos and videos can be added.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(1);
});
