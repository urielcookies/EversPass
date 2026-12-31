import { expect, test } from './site';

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
