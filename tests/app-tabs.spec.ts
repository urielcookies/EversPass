import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

const PUBLIC_PAGES = ['/', '/how-to-use', '/pricing'];

type Visitor = 'new' | 'logged in' | 'logged in before' | 'installed';

const visitAs = (page: Page, visitor: Visitor) =>
  page.addInitScript((who) => {
    // Set in the page, since the server would ask the real login about it
    if (who === 'logged in') {
      document.cookie = '__client_uat=1';
    } else if (who === 'logged in before') {
      localStorage.setItem('everspass-had-account', '1');
    } else if (who === 'installed') {
      Object.defineProperty(navigator, 'standalone', { value: true });
    }
  }, visitor);

const getTabs = (page: Page) => page.locator('#app-tabs');
const getMenuButton = (page: Page) => page.getByRole('button', { name: 'Open main menu' });

test.use({ serviceWorkers: 'block' });

test('someone new keeps the menu, and gets no tabs', async ({ page }, { project }) => {
  await visitAs(page, 'new');
  for (const path of [...PUBLIC_PAGES, '/albums', '/editor', '/settings']) {
    await page.goto(path);
    await expect(getTabs(page)).toBeHidden();
    await expect(getMenuButton(page)).toBeVisible({ visible: project.name !== 'desktop' });
  }
});

for (const visitor of ['logged in', 'logged in before', 'installed'] as const) {
  test(`tabs replace the menu on phones: ${visitor}`, async ({ page }, { project }) => {
    const isPhone = project.name === 'phone';
    await visitAs(page, visitor);
    for (const path of ['/', '/albums', '/settings']) {
      await page.goto(path);
      await expect(getTabs(page)).toBeVisible({ visible: isPhone });
      await expect(getMenuButton(page)).toBeVisible({ visible: !isPhone && project.name !== 'desktop' });
    }
    if (isPhone) {
      await expect(getTabs(page).getByRole('link')).toHaveText(['Albums', 'Photo', 'Video', 'Settings']);
      await expect(getTabs(page).locator('[aria-current="page"]:visible')).toHaveText('Settings');
      await expect(page.locator('main').getByRole('link', { name: 'Pricing', exact: true })).toBeVisible();
    }
  });
}

test('someone logged in before still has the tabs after logging out', async ({ page }, { project }) => {
  await page.goto('/pricing');
  await page.evaluate(() => {
    document.cookie = '__client_uat=1; path=/';
  });
  await page.goto('/how-to-use');
  await page.evaluate(() => {
    document.cookie = '__client_uat=0; path=/';
  });
  await page.goto('/pricing');
  await expect(getTabs(page)).toBeVisible({ visible: project.name === 'phone' });
});

test('the tabs open their pages and mark the open one', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only phones have tabs');
  await visitAs(page, 'logged in before');
  await page.goto('/es/albums');
  for (const [name, path] of [['Foto', '/es/editor'], ['Video', '/es/video-editor'], ['Ajustes', '/es/settings'], ['Álbumes', '/es/albums']]) {
    await getTabs(page).getByRole('link', { name }).click();
    await expect(page).toHaveURL(path);
    await expect(getTabs(page).locator('[aria-current="page"]:visible')).toHaveText(name);
  }
});

test('nothing at the end of a page is under the tabs', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only phones have tabs');
  await visitAs(page, 'installed');
  for (const path of [...PUBLIC_PAGES, '/albums', '/editor', '/video-editor', '/settings']) {
    await page.goto(path);
    await expect(getTabs(page)).toBeVisible();
    const covered = await page.evaluate(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      const { top } = document.getElementById('app-tabs')!.getBoundingClientRect();
      return [...document.querySelectorAll('main a, main button, main p, footer a, footer p')]
        .filter((item) => item.checkVisibility({ visibilityProperty: true }) && item.getBoundingClientRect().height > 0)
        .filter((item) => item.getBoundingClientRect().bottom > top + 1)
        .map((item) => item.textContent);
    });
    expect(covered, path).toEqual([]);
  }
});

test('an open photo has the whole screen, and the tabs come back after', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Only phones have tabs');
  await visitAs(page, 'installed');
  await page.goto('/editor');
  await expect(page.getByRole('button', { name: 'Choose photos' })).toBeEnabled();
  await page.locator('input[type=file]').first().setInputFiles(getFile('photo.jpg'));
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await expect(getTabs(page)).toBeHidden();
  await page.getByRole('button', { name: 'All photos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  await expect(getTabs(page)).toBeVisible();
});

test('both editors are in the menu of the public pages', async ({ page }, { project }) => {
  for (const path of PUBLIC_PAGES) {
    const html = await (await page.request.get(path)).text();
    expect(html).toContain('href="/editor"');
    expect(html).toContain('href="/video-editor"');
    await page.goto(path);
    if (project.name !== 'desktop') {
      await getMenuButton(page).click();
    }
    for (const name of ['How to Use', 'Pricing', 'Photo Editor', 'Video Editor']) {
      await expect(page.locator('#main-nav').getByRole('link', { name, exact: true }).filter({ visible: true })).toHaveCount(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});
