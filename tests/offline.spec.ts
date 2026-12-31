import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

for (const { address, title, button } of [
  { address: '/editor', title: 'Photo Editor', button: 'Choose photos' },
  { address: '/video-editor', title: 'Video Editor', button: /^Make a video/ },
]) {
  test(`${title} opens without internet after one visit`, async ({ page, context }) => {
    await page.goto(address);
    const heading = page.getByRole('heading', { level: 1, name: title });
    await expect(heading).toBeVisible();
    await expect
      .poll(() => page.evaluate(async (path) => Boolean(await caches.match(location.origin + path)), address), { timeout: 30_000 })
      .toBe(true);
    await page.waitForTimeout(2000);
    await context.setOffline(true);
    await page.reload();
    await expect(heading).toBeVisible();
    // The title comes with the page, and this only once the editor itself runs
    await expect(page.getByRole('button', { name: button })).toBeVisible();
  });
}

test('a video can be made without internet after one visit', async ({ page, context }) => {
  await page.goto('/video-editor');
  await expect(page.getByRole('button', { name: /^Make a video/ })).toBeVisible();
  await expect
    .poll(() => page.evaluate(async () => Boolean(await caches.match(`${location.origin}/video-editor`))), { timeout: 30_000 })
    .toBe(true);
  await page.waitForTimeout(2000);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await expect(page.getByRole('button', { name: 'All projects', exact: true })).toBeVisible();
});

test('saved album photos are gone from the device after 24 hours', async ({ page }) => {
  await page.goto('/editor');
  const getSaved = () =>
    page.evaluate(async () => (await (await caches.open('everspass-photos')).keys()).map(({ url }) => new URL(url).pathname));
  await page.evaluate(async () => {
    const hour = 60 * 60 * 1000;
    const photos = await caches.open('everspass-photos');
    const save = (path: string, savedAt: number) =>
      photos.put(path, new Response('photo', { headers: { 'x-saved-at': String(savedAt) } }));
    await save('/old-photo', Date.now() - 25 * hour);
    await save('/new-photo', Date.now() - hour);
  });
  expect(await getSaved()).toEqual(['/old-photo', '/new-photo']);
  await page.reload();
  await expect.poll(getSaved, { timeout: 30_000 }).toEqual(['/new-photo']);
});

const FIRST_TIME = 'This needs internet the first time. After that it works offline.';

/** Everything the page needs by itself is there, and only then the internet goes. */
const waitUntilKept = async (page: Page, address: string): Promise<void> => {
  await expect
    .poll(() => page.evaluate(async (path) => Boolean(await caches.match(location.origin + path)), address), { timeout: 30_000 })
    .toBe(true);
  await page.waitForTimeout(2000);
};

test('captions say that they need internet the first time, and work once they are kept', async ({ page, context }) => {
  await page.goto('/video-editor');
  await waitUntilKept(page, '/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Portrait' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('clip.mp4'));
  await expect(page.getByRole('region', { name: 'Timeline' }).locator('[aria-label^="clip.mp4,"]')).toHaveCount(1);
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const captions = page.getByRole('button', { name: /^Captions/ }).first();
  await expect(captions).toBeHidden();

  // The part both share used to be enough to make them look ready
  await page.evaluate(async () => {
    const kept = await caches.open('transformers-cache');
    await kept.put('https://media.everspass.com/captions/v1/models/voice/onnx/model.onnx', new Response('voice'));
  });
  await context.setOffline(true);
  await expect(captions).toHaveAttribute('aria-disabled', 'true');
  await captions.click({ force: true });
  // The editor's own message about the shape of the clip is there too
  await expect(page.getByText('Your clips are landscape.')).toBeVisible();
  await expect(page.getByText(FIRST_TIME)).toBeVisible();
  await expect(page.getByText(FIRST_TIME)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await context.setOffline(false);
  await expect(captions).toBeHidden();
  await page.evaluate(async () => {
    const files = 'https://media.everspass.com/captions/v1/';
    const kept = await caches.open('transformers-cache');
    await kept.put(`${files}models/speech/onnx/encoder_model_int8.onnx`, new Response('encoder'));
    await kept.put(`${files}models/speech/onnx/decoder_model_merged_int8.onnx`, new Response('decoder'));
    const engine = await caches.open('everspass-engine');
    for (const name of ['engine.js', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
      await engine.put(files + name, new Response('engine'));
    }
  });
  await context.setOffline(true);
  await expect(captions).toBeVisible();
  await expect(captions).not.toHaveAttribute('aria-disabled');
});

test('sending and RAW photos say that they need internet, and other photos still open', async ({ page, context }) => {
  await page.goto('/editor');
  await waitUntilKept(page, '/editor');
  await context.setOffline(true);
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles(getFile('raw-photo.dng'));
  await expect(page.getByText('RAW photos need internet the first time. After that they open offline too.')).toBeInViewport({ ratio: 1 });
  await input.setInputFiles(getFile('photo.jpg'));
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  const more = page.getByRole('button', { name: 'More', exact: true });
  if (await more.isVisible()) {
    await more.click();
  }
  const send = page.getByRole('button', { name: 'Send to album' }).or(page.getByRole('menuitem', { name: 'Send to album' })).filter({ visible: true }).first();
  await expect(send).toBeInViewport({ ratio: 1 });
  await send.click({ force: true });
  await expect(page.getByText('Sending to an album needs internet.')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a RAW photo opens without internet once one was opened before', async ({ page, context }) => {
  await page.goto('/editor');
  await waitUntilKept(page, '/editor');
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles(getFile('raw-photo.dng'));
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.locator('input[type="file"]').first().setInputFiles(getFile('raw-photo.dng'));
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible({ timeout: 20_000 });
});
