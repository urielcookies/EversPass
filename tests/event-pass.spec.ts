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
  /** How many photos of the owner are in the album, besides the first two. */
  morePhotos?: number;
  pinned?: string[];
  canPin?: boolean;
  /** The account it belongs to, instead of this browser. */
  account?: string;
  /** What the server answers when someone wants to keep it longer. */
  keepStatus?: number;
  /** Before the server knows about the Event Pass, or who added each photo. */
  isOldServer?: boolean;
  /** The photo someone else added is a video. */
  hasVideo?: boolean;
  /** Can look, but not add anything. */
  isViewer?: boolean;
}

const fromNow = (days: number): string => new Date(Date.now() + days * DAY).toISOString();
const toDay = (iso: string): string => new Date(iso).toLocaleDateString('en-CA');

/** Stands in for the server, and keeps what the page asked it to change. */
const openAlbum = async (page: Page, album: Album = {}, language = '') => {
  const { isMine = true, daysLeft = 1, passDays, usedBytes = 2000, storageLimit, canBuy = true, isOldServer = false, isViewer = false, morePhotos = 0, canPin = true, account, keepStatus = 200, hasVideo = false } = album;
  const asked: { end?: string; keptBy?: string; deleted: string[]; pinned: string[]; added: string[] } = { deleted: [], added: [], pinned: album.pinned ?? [] };
  const access = isViewer ? 'VIEWER' : isMine ? 'OWNER' : 'EDITOR';
  const record = {
    id: ALBUM, created: fromNow(0), updated: fromNow(0), device_id: isMine ? account ?? GUEST_ID : null, name: 'Wedding',
    expires_at: fromNow(daysLeft), total_photos: 2, total_photos_bytes: 2000, access, is_mine: isMine,
    editor_key: 'editor', owner_key: isMine ? 'owner' : null, pass_until: passDays ? fromNow(passDays) : null,
  };
  const items = [{ id: 'mine', uploader_tag: MY_TAG }, { id: 'theirs', uploader_tag: SOMEONE_ELSE }, ...Array.from({ length: morePhotos }, (_, index) => ({ id: `more${index}`, uploader_tag: MY_TAG }))].map(({ id, uploader_tag }) => ({
    id, ...(isOldServer ? {} : { uploader_tag }), media_type: 'photo', session_id: ALBUM, originalFilename: `${id}.jpg`, size: 1000, width: 1200, height: 800,
    likes: id === 'mine' ? 2 : 0, created: fromNow(0), image_url: `/test-api/${id}/photo.jpg`, thumbnail_420_url: `/test-api/${id}/photo.jpg`,
    thumbnail_800_url: `/test-api/${id}/photo.jpg`, thumbnail_1200_url: `/test-api/${id}/photo.jpg`, video_thumbnail_url: null,
    ...(hasVideo && id === 'theirs' && { media_type: 'video', originalFilename: 'theirs.mp4', image_url: `/test-api/${id}/clip.mp4`, video_thumbnail_url: `/test-api/${id}/photo.jpg` }),
  }));
  const answers: [RegExp, (route: Route, path: string) => Promise<void>][] = [
    [/\/photo\.jpg$/, (route) => route.fulfill({ contentType: 'image/jpeg', body: readFileSync(getFile('photo.jpg')) })],
    [/\/clip\.mp4$/, (route) => route.fulfill({ contentType: 'video/mp4', body: readFileSync(getFile('clip.mp4')) })],
    [/\/upload-photos\//, (route) => {
      const [, name] = /filename="([^"]+)"/.exec(route.request().postDataBuffer()?.toString('latin1') ?? '') ?? [];
      asked.added.push(name);
      return route.fulfill({ json: { successful_uploads: [{ filename: name }], skipped_uploads: [], failed_uploads: [] } });
    }],
    [/\/event-pass$/, (route) => isOldServer ? route.fulfill({ status: 404, json: {} }) : route.fulfill({ json: { is_available: canBuy, price_cents: 2500, days: 90, storage_bytes: 50 * GB } })],
    [/\/end$/, (route) => {
      asked.end = (route.request().postDataJSON() as { expires_at: string }).expires_at;
      return route.fulfill({ json: { expires_at: asked.end } });
    }],
    [/\/keep$/, (route) => {
      asked.keptBy = route.request().headers().authorization;
      return route.fulfill({ status: keepStatus, json: keepStatus === 200 ? { expires_at: fromNow(1) } : {} });
    }],
    [/\/load-session$/, (route) => route.fulfill({ json: { page: 1, per_page: 500, total_pages: 1, total_items: 1, items: [record] } })],
    [/\/find-session\//, (route) => route.fulfill({ json: { exists: true, record } })],
    [/\/photos$/, (route) => {
      const left = items.filter(({ id }) => !asked.deleted.includes(id));
      return route.fulfill({
        json: { page: 1, perPage: 50, totalPages: 1, totalItems: left.length, items: left, sessionSize: 2000, totalDeviceSessionsSize: usedBytes, storageLimit,
          ...(isOldServer ? {} : { pinned: asked.pinned.flatMap((id) => left.filter((photo) => photo.id === id)) }) },
      });
    }],
    [/\/toggle-pin\//, (route, path) => {
      const id = path.split('/').at(-1) ?? '';
      const { action } = route.request().postDataJSON() as { action: string };
      if (!canPin) {
        return route.fulfill({ status: 409, json: {} });
      }
      asked.pinned = [...asked.pinned.filter((other) => other !== id), ...(action === 'pin' ? [id] : [])];
      return route.fulfill({ json: {} });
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

const getCover = (page: Page) => page.locator('.cover-photo img');

/** The options of a photo: full screen on a computer, and in the large view on a phone. */
const openOptions = async (page: Page, id: string) => {
  await selectPhoto(page, id);
  const largeView = page.locator('article', { has: page.locator(`img[src*="/${id}/"]`) });
  await page.getByRole('dialog').or(largeView).getByRole('button', { name: /^Options/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Open original' })).toBeVisible();
};

const chooseOption = async (page: Page, id: string, option: string) => {
  await openOptions(page, id);
  await page.getByRole('menuitem', { name: option }).click();
};

test('the owner pins a photo to the cover, and takes it off again', async ({ page }) => {
  const asked = await openAlbum(page);
  await expect(getCover(page)).toHaveAttribute('src', /\/mine\//);
  await chooseOption(page, 'theirs', 'Pin to cover');
  await expect.poll(() => asked.pinned).toEqual(['theirs']);
  await expect(getCover(page)).toHaveAttribute('src', /\/theirs\//);
  await page.reload();
  await expect(getCover(page)).toHaveAttribute('src', /\/theirs\//);
  await chooseOption(page, 'theirs', 'Unpin from cover');
  await expect(getCover(page)).toHaveAttribute('src', /\/mine\//);
  await expect.poll(() => asked.pinned).toEqual([]);
});

test('pinned photos have a sign for the owner, and no more than three fit', async ({ page }) => {
  const asked = await openAlbum(page, { morePhotos: 3, pinned: ['theirs', 'more0', 'more1'] });
  await expect(getCover(page)).toHaveAttribute('src', /\/theirs\//);
  await expect(page.getByText('Pinned to the cover')).toHaveCount(3);
  await chooseOption(page, 'more2', 'Pin to cover');
  await expect(page.getByText('You can pin 3 photos. Unpin one first.')).toBeVisible();
  expect(asked.pinned).toEqual(['theirs', 'more0', 'more1']);
});

test('a pin that cannot be saved goes back', async ({ page }) => {
  await openAlbum(page, { canPin: false });
  await chooseOption(page, 'theirs', 'Pin to cover');
  await expect(page.getByText("The cover couldn't be changed.")).toBeVisible();
  await expect(getCover(page)).toHaveAttribute('src', /\/mine\//);
});

test('guests see the pinned cover, but cannot pin', async ({ page }) => {
  await openAlbum(page, { isMine: false, pinned: ['theirs'] });
  await expect(getCover(page)).toHaveAttribute('src', /\/theirs\//);
  await expect(page.getByText('Pinned to the cover')).toHaveCount(0);
  await openOptions(page, 'mine');
  await expect(page.getByRole('menuitem', { name: 'Pin to cover' })).toHaveCount(0);
});

test('with a server that does not know pins, owners cannot pin', async ({ page }) => {
  await openAlbum(page, { isOldServer: true });
  await openOptions(page, 'mine');
  await expect(page.getByRole('menuitem', { name: 'Pin to cover' })).toHaveCount(0);
});

test('the album list shows the pinned photo first, and what a guest can store', async ({ page }) => {
  await openAlbum(page, { morePhotos: 3, pinned: ['theirs', 'more0'] });
  // The list only shows in a browser that made an album before
  const known = encodeURIComponent(CryptoJS.AES.encrypt(JSON.stringify({ hasCreatedSessionBefore: true }), LINK_KEY).toString());
  await page.evaluate((data) => localStorage.setItem('data', data), known);
  await page.goto('/albums');
  await expect(page.getByText('of 3 GB')).toBeVisible();
  const pictures = page.locator('[data-album-pictures] img');
  await expect(pictures).toHaveCount(3);
  const sources = await pictures.evaluateAll((images) => images.map((image) => image.getAttribute('src')?.split('/').at(-2)));
  expect(sources).toEqual(['theirs', 'more0', 'mine']);
});

const HALF_HOUR = 0.5 / 24;
/** After the album opened, because this page waits for the account of someone who is logged in. */
const logIn = (page: Page) => page.evaluate(() => {
  const { Clerk } = window as unknown as { Clerk: { session: object } };
  Clerk.session = { getToken: async () => 'test-token' };
});

test('an account keeps its album for 24 more hours', async ({ page }) => {
  const asked = await openAlbum(page, { account: 'user_test', daysLeft: HALF_HOUR, canBuy: false });
  await logIn(page);
  await expect(page.getByText('This album and all of its photos are about to be deleted.')).toBeVisible();
  expect(asked.keptBy).toBeUndefined();
  await page.getByRole('button', { name: 'Keep it 24 more hours' }).click();
  await expect(page.getByText('Your album stays for 24 more hours')).toBeVisible();
  await expect(page.getByText('Gone in 24 hours').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keep it 24 more hours' })).toBeHidden();
  expect(asked.keptBy).toBe('Bearer test-token');
});

test('an album that could not be kept says so', async ({ page }) => {
  await openAlbum(page, { account: 'user_test', daysLeft: HALF_HOUR, canBuy: false, keepStatus: 404 });
  await logIn(page);
  await page.getByRole('button', { name: 'Keep it 24 more hours' }).click();
  await expect(page.getByText("The album couldn't be kept.")).toBeVisible();
});

const CANNOT_KEEP: [string, Album][] = [
  ['a guest', { daysLeft: HALF_HOUR }],
  ['someone who only has the link', { daysLeft: HALF_HOUR, isMine: false }],
  ['an account before the last hour', { account: 'user_test', daysLeft: 0.5 }],
];

for (const [who, album] of CANNOT_KEEP) {
  test(`${who} is not offered to keep the album longer`, async ({ page }) => {
    await openAlbum(page, { ...album, canBuy: false });
    await expect(page.getByText('Gone in').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keep it 24 more hours' })).toBeHidden();
  });
}

for (const [language, albums] of [['en', '/albums'], ['es', '/es/albums']]) {
  test(`a link to an album asks to log in first, and then opens that album (${language})`, async ({ page }) => {
    await page.context().addCookies([{ name: 'everspass-lang', value: language, url: 'http://localhost' }]);
    await page.goto(`/app/albums/photos/${ALBUM}`);
    // The real login code answers that nobody is logged in, and its stand-in doesn't know yet
    await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded: boolean } }).Clerk?.loaded);
    await page.evaluate(() => {
      const site = window as unknown as { Clerk: object };
      site.Clerk = new Proxy(site.Clerk, { get: (all, name) => (name === 'user' ? null : Reflect.get(all, name)) });
    });
    await expect.poll(() => page.evaluate(() => (window as unknown as { askedToSignIn?: object }).askedToSignIn))
      .toMatchObject({ fallbackRedirectUrl: `/app/albums/photos/${ALBUM}`, signUpFallbackRedirectUrl: `/app/albums/photos/${ALBUM}` });
    const { pathname, search } = new URL(page.url());
    expect([pathname, search]).toEqual([albums, '']);
  });
}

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

/** The menu of a held picture, or the one of an open photo. */
const chooseEdit = async (page: Page, id: string, { isHeld = false, isFeed = false }): Promise<void> => {
  if (isHeld) {
    const { x, y, width, height } = (await page.locator(`[data-photo-id="${id}"]`).first().boundingBox())!;
    const fingers = await page.context().newCDPSession(page);
    await fingers.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    await expect(page.getByRole('menuitem', { name: 'Edit', exact: true })).toBeVisible();
    await fingers.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    return;
  }
  await selectPhoto(page, id);
  await page.getByRole('button', { name: isFeed ? 'Options for photo 2' : 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
};

test('Edit opens a photo of an album in the photo editor, and saves it back as a new one', async ({ page }, { project }) => {
  const asked = await openAlbum(page, { isMine: false });
  const album = page.url();
  await chooseEdit(page, 'mine', { isHeld: project.name === 'phone' });
  await expect(page).toHaveURL(/\/editor$/);
  await expect(page.getByRole('button', { name: 'Save to album' }).filter({ visible: true })).toBeEnabled();
  await page.reload();
  await page.getByRole('button', { name: 'Save to album' }).filter({ visible: true }).click({ timeout: 15_000 });
  await expect(page).toHaveURL(album);
  await expect(page.locator('[data-photo-id]').first()).toBeVisible();
  expect(asked.added).toEqual([expect.stringMatching(/^mine-edited-\w+\.jpg$/)]);
  expect(asked.deleted).toEqual([]);
});

test('Edit opens a video of an album in the video editor, and saves it back as a new one', async ({ page }, { project }) => {
  test.setTimeout(60_000);
  const asked = await openAlbum(page, { hasVideo: true });
  const album = page.url();
  await chooseEdit(page, 'theirs', { isFeed: project.name === 'phone' });
  await expect(page).toHaveURL(/\/video-editor$/);
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Export', exact: true }).click({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Make video' }).click();
  await page.getByRole('button', { name: 'Save to Wedding' }).click({ timeout: 40_000 });
  await expect(page).toHaveURL(album);
  await expect(page.locator('[data-photo-id]').first()).toBeVisible();
  expect(asked.added).toEqual([expect.stringMatching(/-\w+\.mp4$/)]);
});

test('someone who can only look at an album has no Edit', async ({ page }, { project }) => {
  await openAlbum(page, { isMine: false, isViewer: true });
  await selectPhoto(page, 'theirs');
  await page.getByRole('button', { name: project.name === 'phone' ? 'Options for photo 2' : 'Options', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Open original' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Edit', exact: true })).toHaveCount(0);
});

test('the buttons of an album stay above the tabs, which guests never see', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only phones have tabs');
  await openAlbum(page, { isMine: false });
  await expect(page.locator('#app-tabs')).toBeHidden();
  await page.evaluate(() => localStorage.setItem('everspass-had-account', '1'));
  await page.reload();
  const tabs = page.locator('#app-tabs');
  await expect(tabs).toBeVisible();
  const add = page.getByRole('button', { name: 'Add your photos' }).filter({ visible: true });
  await expect(add).toBeVisible();
  expect((await add.boundingBox())!.y + (await add.boundingBox())!.height).toBeLessThanOrEqual((await tabs.boundingBox())!.y);
});
