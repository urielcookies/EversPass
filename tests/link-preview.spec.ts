import type { APIRequestContext, Page } from '@playwright/test';
import CryptoJS from 'crypto-js';
import { expect, LINK_KEY, test } from './site';

const makeData = (link: object | string): string =>
  encodeURIComponent(CryptoJS.AES.encrypt(typeof link === 'string' ? link : JSON.stringify(link), LINK_KEY).toString());

const makeLink = (sessionName: string): object => ({
  sessionId: 'testalbum000001',
  sessionName,
  roleId: 'OWNER',
  albumKey: 'owner',
  expire_at: new Date(Date.now() + 86_400_000).toISOString(),
});

/** What a chat app gets, which never runs the code of the page. */
const readPage = async (request: APIRequestContext, address: string): Promise<string> => {
  const response = await request.get(address);
  expect(response.status()).toBe(200);
  return response.text();
};

test.describe('what chat apps show for a shared link', () => {
  test.skip(({ isMobile }) => isMobile, 'The server answers the same for every screen');

  for (const { address, title } of [
    { address: '/albums/photos', title: 'Photo Album' },
    { address: '/es/albums/photos', title: 'Álbum de fotos' },
  ]) {
    test(`${address} has the name of the album and the EversPass logo`, async ({ request }) => {
      const page = await readPage(request, `${address}?data=${makeData(makeLink('Ana & Luis, José’s 50 🎉'))}`);
      expect(page).toContain('<meta property="og:title" content="Ana &#38; Luis, José’s 50 🎉">');
      expect(page).toMatch(/<meta property="og:image" content="[^"]+\/og-logo\.png">/);
      expect(page.match(/og:image"/g)).toHaveLength(1);
      expect(page).toContain(`<title>${title}</title>`);
      expect(page).toContain('<meta name="robots" content="noindex, nofollow">');
    });

    for (const { name, search } of [
      { name: 'no data', search: '' },
      { name: 'data that is not a link', search: '?data=abc' },
      { name: 'data that cannot be decoded', search: '?data=%25E0%25A4%25A' },
      { name: 'data that is not JSON', search: `?data=${makeData('hello')}` },
      { name: 'data that is empty JSON', search: `?data=${makeData('null')}` },
      { name: 'no name', search: `?data=${makeData({ sessionName: 5 })}` },
    ]) {
      test(`${address} still opens with ${name}`, async ({ request }) => {
        expect(await readPage(request, address + search)).toContain(`<meta property="og:title" content="${title}">`);
      });
    }
  }

  test('a name cannot add code to the page', async ({ page, request }) => {
    const name = '"><script>window.wasAdded = true</script>';
    const address = `/albums/photos?data=${makeData(makeLink(name))}`;
    const text = await readPage(request, address);
    await page.goto('/faq');
    const { title, scripts } = await page.evaluate((html) => {
      const read = new DOMParser().parseFromString(html, 'text/html');
      return {
        title: read.querySelector('meta[property="og:title"]')?.getAttribute('content'),
        scripts: [...read.scripts].filter(({ text: code }) => code.includes('wasAdded')).length,
      };
    }, text);
    expect(title).toBe(name);
    expect(scripts).toBe(0);
  });
});

const openShare = async (page: Page, sessionName: string, items: object[] = []): Promise<void> => {
  const record = {
    id: 'testalbum000001', created: new Date().toISOString(), updated: new Date().toISOString(), name: sessionName, expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    total_photos: items.length, total_photos_bytes: 0, access: 'OWNER', is_mine: true, editor_key: 'editor', owner_key: 'owner', pass_until: null, device_id: null,
  };
  await page.context().route(({ pathname }) => pathname.startsWith('/test-api/'), (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.includes('/find-session/')) {
      return route.fulfill({ json: { exists: true, record } });
    }
    if (pathname.endsWith('/photos')) {
      return route.fulfill({ json: { page: 1, perPage: 50, totalPages: 1, totalItems: items.length, items, sessionSize: 0, totalDeviceSessionsSize: 0 } });
    }
    if (pathname.endsWith('/get-or-create-short-code')) {
      return route.fulfill({ json: { shortCode: `${route.request().postDataJSON().role_id.toLowerCase()}1` } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(`/albums/photos?data=${makeData(makeLink(sessionName))}`);
  await page.getByRole('button', { name: /^Share/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Share this album' })).toBeVisible();
};

test.describe('the Share window', () => {
  test.use({ serviceWorkers: 'block' });

  test('can show a photo of the album instead of the logo, only when someone chooses it', async ({ page }, { project }) => {
    test.skip(project.name === 'phone-sideways', 'There is no room for the preview');
    await openShare(page, 'Wedding', [{ id: 'p1', media_type: 'photo', originalFilename: 'a.jpg', likes: 0, created: new Date().toISOString(), session_id: 'testalbum000001', size: 1, image_url: '/og-image.png', thumbnail_420_url: '/og-image.png', thumbnail_800_url: '/og-image.png', thumbnail_1200_url: '/og-image.png?1200' }]);
    const picture = page.getByRole('figure', { name: 'How the link looks in a chat' }).locator('img');
    const choice = page.getByRole('switch', { name: 'Show a photo from the album' });
    const link = page.getByRole('textbox', { name: 'Album link' });
    await expect(choice).toBeEnabled();
    await expect(choice).not.toBeChecked();
    await expect(picture).toHaveAttribute('src', '/og-logo.png');
    await expect(link).toHaveValue(/\/s\/viewer1$/);
    await choice.check();
    await expect(picture).toHaveAttribute('src', '/og-image.png?1200');
    await expect(link).toHaveValue(/\/s\/viewer1\?photo=1$/);
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: /^Share/ }).first().click();
    await expect(choice).not.toBeChecked();
    await expect(link).toHaveValue(/\/s\/viewer1$/);
  });

  test('has the address for a TV, which only lets people look whatever is chosen', async ({ page }) => {
    await openShare(page, 'Wedding');
    const line = page.getByText('open this in the TV');
    await expect(line).toContainText(/\/tv\/viewer1$/);
    await page.getByRole('radio', { name: 'Full access' }).click();
    await expect(page.getByRole('textbox', { name: 'Album link' })).toHaveValue(/\/s\/owner1$/);
    await expect(line).toContainText(/\/tv\/viewer1$/);
  });

  test('has nothing to switch on in an empty album', async ({ page }, { project }) => {
    test.skip(project.name === 'phone-sideways', 'There is no room for the preview');
    await openShare(page, 'Wedding');
    await expect(page.getByRole('switch', { name: 'Show a photo from the album' })).toBeDisabled();
  });

  test('shows how the link will look, below the QR code and the buttons', async ({ page }, { project }) => {
    await openShare(page, 'Wedding');
    if (project.name === 'phone-sideways') {
      await expect(page.getByText('How the link looks in a chat')).toBeHidden();
      return;
    }
    const card = page.getByRole('figure', { name: 'How the link looks in a chat' });
    await expect(card.getByText('Wedding', { exact: true })).toBeVisible();
    await expect(card.getByText(new URL(page.url()).host)).toBeVisible();
    expect(await card.locator('img').evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBe(1200);
  });

  test('keeps the QR code and the buttons on small phones, also with a very long name', async ({ page }, { project }) => {
    test.skip(project.name !== 'phone', 'Only for small phones');
    await page.setViewportSize({ width: 320, height: 568 });
    await openShare(page, 'The very long name of a wedding album that never seems to end, with every cousin in it');
    await expect(page.getByAltText('QR code to open this album')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: /^Copy/ })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

test('a code that does not exist leads away from the TV page', async ({ page }) => {
  await page.goto('/tv/nothing');
  await expect(page).toHaveURL(/\/albums\/gone$/);
});
