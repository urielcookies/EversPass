import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import CryptoJS from 'crypto-js';
import { expect, getFile, LINK_KEY, test } from './site';

const DAY = 24 * 60 * 60 * 1000;
const GB = 1024 ** 3;
const ALBUM = 'testalbum000001';
const GUEST_KEY = 'a'.repeat(64);
const GUEST_ID = `guest_${createHash('sha256').update(GUEST_KEY).digest('hex')}`;
const MY_TAG = createHash('sha256').update(`${ALBUM}:${GUEST_ID}`).digest('hex');
const SOMEONE_ELSE = 'b'.repeat(64);

interface Album {
  isMine?: boolean;
  daysLeft?: number;
  passDays?: number;
  usedBytes?: number;
  storageLimit?: number;
  canBuy?: boolean;
  /** Before the server knows about the Event Pass, or who added each photo. */
  isOldServer?: boolean;
}

const fromNow = (days: number): string => new Date(Date.now() + days * DAY).toISOString();
const toDay = (iso: string): string => new Date(iso).toLocaleDateString('en-CA');

/** Stands in for the server, and keeps what the page asked it to change. */
const openAlbum = async (page: Page, album: Album = {}, language = '') => {
  const { isMine = true, daysLeft = 1, passDays, usedBytes = 2000, storageLimit, canBuy = true, isOldServer = false } = album;
  const asked: { end?: string; deleted: string[] } = { deleted: [] };
  const access = isMine ? 'OWNER' : 'EDITOR';
  const record = {
    id: ALBUM, created: fromNow(0), updated: fromNow(0), device_id: isMine ? GUEST_ID : null, name: 'Wedding',
    expires_at: fromNow(daysLeft), total_photos: 2, total_photos_bytes: 2000, access, is_mine: isMine,
    editor_key: 'editor', owner_key: isMine ? 'owner' : null, pass_until: passDays ? fromNow(passDays) : null,
  };
  const items = [{ id: 'mine', uploader_tag: MY_TAG }, { id: 'theirs', uploader_tag: SOMEONE_ELSE }].map(({ id, uploader_tag }) => ({
    id, ...(isOldServer ? {} : { uploader_tag }), media_type: 'photo', session_id: ALBUM, originalFilename: `${id}.jpg`, size: 1000, width: 1200, height: 800,
    likes: 0, created: fromNow(0), image_url: '/test-api/photo.jpg', thumbnail_420_url: '/test-api/photo.jpg',
    thumbnail_800_url: '/test-api/photo.jpg', thumbnail_1200_url: '/test-api/photo.jpg', video_thumbnail_url: null,
  }));
  const answers: [RegExp, (route: Route, path: string) => Promise<void>][] = [
    [/\/photo\.jpg$/, (route) => route.fulfill({ contentType: 'image/jpeg', body: readFileSync(getFile('photo.jpg')) })],
    [/\/event-pass$/, (route) => isOldServer ? route.fulfill({ status: 404, json: {} }) : route.fulfill({ json: { is_available: canBuy, price_cents: 2500, days: 90, storage_bytes: 50 * GB } })],
    [/\/end$/, (route) => {
      asked.end = (route.request().postDataJSON() as { expires_at: string }).expires_at;
      return route.fulfill({ json: { expires_at: asked.end } });
    }],
    [/\/find-session\//, (route) => route.fulfill({ json: { exists: true, record } })],
    [/\/photos$/, (route) => {
      const left = items.filter(({ id }) => !asked.deleted.includes(id));
      return route.fulfill({
        json: { page: 1, perPage: 50, totalPages: 1, totalItems: left.length, items: left, sessionSize: 2000, totalDeviceSessionsSize: usedBytes, storageLimit },
      });
    }],
    [/\/delete-photo\//, (route, path) => {
      asked.deleted.push(path.split('/').at(-1) ?? '');
      return route.fulfill({ json: {} });
    }],
  ];
  await page.context().route(({ pathname }) => pathname.startsWith('/test-api/'), (route) => {
    const path = new URL(route.request().url()).pathname;
    const answer = answers.find(([pattern]) => pattern.test(path));
    return answer ? answer[1](route, path) : route.fulfill({ status: 404, json: {} });
  });
  await page.addInitScript((key) => localStorage.setItem('everspass-guest-key', key), GUEST_KEY);
  const link = { sessionId: ALBUM, sessionName: 'Wedding', roleId: access, albumKey: isMine ? 'owner' : 'editor', expire_at: fromNow(1) };
  const data = encodeURIComponent(CryptoJS.AES.encrypt(JSON.stringify(link), LINK_KEY).toString());
  await page.goto(`${language}/albums/photos?data=${encodeURIComponent(data)}`);
  await expect(page.locator('[data-photo-id]').first()).toBeVisible();
  return asked;
};

const selectPhoto = (page: Page, id: string) => page.locator(`[data-photo-id="${id}"] button`).first().click();

test.use({ serviceWorkers: 'block' });

test('the owner of a free album is offered the Event Pass, and logs in first', async ({ page }) => {
  await openAlbum(page);
  await expect(page.getByText('Keep this album for up to 90 days')).toBeVisible();
  await expect(page.getByText('with 50 GB of its own. $25, one time.')).toBeVisible();
  await page.getByRole('button', { name: 'Log in to upgrade' }).click();
  expect(await page.evaluate(() => (window as unknown as { askedToSignIn: object }).askedToSignIn)).toMatchObject({ fallbackRedirectUrl: '/app' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('nothing is offered while the Event Pass cannot be bought', async ({ page }) => {
  await openAlbum(page, { canBuy: false });
  await page.waitForTimeout(500);
  await expect(page.getByText('Keep this album')).toHaveCount(0);
});

test('guests are not offered the Event Pass', async ({ page }) => {
  await openAlbum(page, { isMine: false });
  await page.waitForTimeout(500);
  await expect(page.getByText('Keep this album')).toHaveCount(0);
});

test('the owner of a paid album picks the day it deletes itself', async ({ page }) => {
  const asked = await openAlbum(page, { daysLeft: 90, passDays: 90 });
  await expect(page.getByText('Gone in 90 days').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Keep this album')).toHaveCount(0);
  await page.getByRole('button', { name: 'Change date' }).click();
  const day = page.getByLabel('Last day');
  await expect(day).toHaveValue(toDay(fromNow(90)));
  await expect(day).toHaveAttribute('max', toDay(fromNow(90)));
  await expect(day).toHaveAttribute('min', toDay(fromNow(1)));
  await day.fill(toDay(fromNow(10)));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(day).toHaveCount(0);
  expect(toDay(asked.end ?? '')).toBe(toDay(fromNow(10)));
  await expect(page.getByText(/^Gone in (10|11) days$/).filter({ visible: true }).first()).toBeVisible();
});

test('the last day never goes past what was paid for', async ({ page }) => {
  const asked = await openAlbum(page, { daysLeft: 5, passDays: 90 });
  await page.getByRole('button', { name: 'Change date' }).click();
  await page.getByLabel('Last day').fill(toDay(fromNow(90)));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => asked.end).toBeTruthy();
  expect(new Date(asked.end ?? '').getTime()).toBeLessThanOrEqual(Date.now() + 90 * DAY);
});

test('storage is measured against what the server gives when free, and 50 GB with an Event Pass', async ({ page, context }) => {
  await openAlbum(page, { usedBytes: 4.9 * GB, storageLimit: 5 * GB });
  await expect(page.getByText('of 5 GB').first()).toBeVisible();
  const old = await context.newPage();
  await openAlbum(old, { usedBytes: 2.9 * GB });
  await expect(old.getByText('of 3 GB').first()).toBeVisible();
  const shared = await context.newPage();
  await openAlbum(shared, { usedBytes: 4 * GB, storageLimit: 5 * GB, isMine: false });
  await expect(shared.getByText('of 5 GB').first()).toBeVisible();
  const paid = await context.newPage();
  await openAlbum(paid, { usedBytes: 4.9 * GB, daysLeft: 90, passDays: 90 });
  await expect(paid.getByText('Gone in 90 days').filter({ visible: true }).first()).toBeVisible();
  await expect(paid.getByText(/of 50? ?GB/i)).toHaveCount(0);
});

test('guests can only delete the photos they added', async ({ page }) => {
  const asked = await openAlbum(page, { isMine: false });
  const deleteButton = page.getByRole('button', { name: 'Delete', exact: true });
  await page.getByRole('button', { name: 'Select', exact: true }).first().click();
  await selectPhoto(page, 'theirs');
  await expect(deleteButton).toHaveCount(0);
  await selectPhoto(page, 'mine');
  await expect(deleteButton).toHaveCount(0);
  await selectPhoto(page, 'theirs');
  await deleteButton.click();
  await page.getByRole('alertdialog').getByRole('button', { name: /Delete/ }).click();
  await expect.poll(() => asked.deleted).toEqual(['mine']);
});

test('with a server that does not know the Event Pass, nothing is offered and guests delete as before', async ({ page }) => {
  await openAlbum(page, { isMine: false, isOldServer: true });
  await page.getByRole('button', { name: 'Select', exact: true }).first().click();
  await selectPhoto(page, 'theirs');
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
  await expect(page.getByText('Keep this album')).toHaveCount(0);
});

test('the owner can delete any photo', async ({ page }) => {
  await openAlbum(page);
  await page.getByRole('button', { name: 'Select', exact: true }).first().click();
  await selectPhoto(page, 'theirs');
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
});

test('the offer is in Spanish on the Spanish site', async ({ page }) => {
  await openAlbum(page, {}, '/es');
  await expect(page.getByText('Conserva este álbum hasta 90 días')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Inicia sesión para mejorarlo' })).toBeVisible();
});

for (const { address, soon, start } of [
  { address: '/pricing', soon: 'Coming Soon', start: 'Start With a Free Album' },
  { address: '/es/pricing', soon: 'Próximamente', start: 'Empieza con un álbum gratis' },
]) {
  test(`${address} says coming soon until the Event Pass can be bought`, async ({ page }) => {
    let canBuy = false;
    await page.context().route('**/test-api/event-pass', (route) =>
      route.fulfill({ json: { is_available: canBuy, price_cents: 3000, days: 90, storage_bytes: 50 * GB } }),
    );
    await page.goto(address);
    await expect(page.getByText(soon, { exact: true })).toBeVisible();
    await expect(page.getByText('$25')).toBeVisible();
    await expect(page.getByRole('link', { name: start })).toBeHidden();
    canBuy = true;
    await page.reload();
    await expect(page.getByRole('link', { name: start })).toBeVisible();
    await expect(page.getByText(soon, { exact: true })).toBeHidden();
    await expect(page.getByText('$30')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
