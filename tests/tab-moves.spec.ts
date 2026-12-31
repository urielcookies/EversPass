import type { Page } from '@playwright/test';
import { expect, getFile, test } from './site';

type Marked = Window & { isSamePage?: boolean };

const start = async (page: Page, path: string): Promise<void> => {
  await page.addInitScript(() => localStorage.setItem('everspass-had-account', '1'));
  await page.goto(path);
  await page.evaluate(() => {
    (window as Marked).isSamePage = true;
  });
};

const isSamePage = (page: Page) => page.evaluate(() => (window as Marked).isSamePage === true);
const getTab = (page: Page, name: string) => page.locator('#app-tabs').getByRole('link', { name });
const getOpenTab = (page: Page) => page.locator('#app-tabs [aria-current="page"]:visible');
const goTo = async (page: Page, name: string, path: string): Promise<void> => {
  await getTab(page, name).click();
  await expect(page).toHaveURL(path);
  await expect(getOpenTab(page)).toHaveText(name);
  await expect(page.locator('html[data-tab-moving]')).toHaveCount(0);
};
const chooseButton = (page: Page) => page.getByRole('button', { name: 'Choose photos' });
const addPhotos = async (page: Page, names: string[]): Promise<void> => {
  await expect(chooseButton(page)).toBeEnabled();
  await page.locator('input[type=file]').first().setInputFiles(names.map(getFile));
};

test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile, viewport }) => !isMobile || (viewport?.width ?? 0) > 767, 'Only phones have tabs');

test('changing tabs keeps the page open, and both editors work after it', async ({ page }) => {
  await start(page, '/albums');
  await goTo(page, 'Photo', '/editor');
  await expect(chooseButton(page)).toBeEnabled();
  await goTo(page, 'Video', '/video-editor');
  await expect(page.locator('[data-make-video]')).toBeVisible();
  await goTo(page, 'Settings', '/settings');
  await goTo(page, 'Albums', '/albums');
  await expect(page.getByRole('heading', { name: 'What are you celebrating?' })).toBeVisible();
  expect(await isSamePage(page)).toBe(true);
});

test('the mark moves on the tap, and the bar does not slide with the page', async ({ page }) => {
  await start(page, '/settings');
  const seen = await page.evaluate(async () => {
    const link = [...document.querySelectorAll<HTMLAnchorElement>('#app-tabs a')].find(({ textContent }) => textContent?.includes('Photo'));
    link?.click();
    const marked = document.querySelector('#app-tabs [aria-current]')?.textContent?.trim();
    const moved = new Set<string>();
    let side: string | null = null;
    const end = Date.now() + 1500;
    while (Date.now() < end) {
      side ??= document.documentElement.getAttribute('data-tab-moving');
      document.getAnimations().forEach(({ effect }) => {
        if (effect instanceof KeyframeEffect && effect.pseudoElement?.startsWith('::view-transition')) {
          moved.add(effect.pseudoElement.replace(/^::view-transition-(group|old|new)/, ''));
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return { marked, side, moved: [...moved].sort() };
  });
  expect(seen).toEqual({ marked: 'Photo', side: 'back', moved: ['(root)'] });
});

/** Where both pages are at each moment, in parts of the width of the screen. */
const watchPages = (page: Page) =>
  page.evaluate(() => {
    const places: { out: number; in: number; opacity: number }[] = [];
    Object.assign(window, { places });
    const read = (part: string) => {
      const { transform, opacity } = getComputedStyle(document.documentElement, `::view-transition-${part}(root)`);
      return { x: new DOMMatrix(transform === 'none' ? '' : transform).e / window.innerWidth, opacity: Number(opacity) };
    };
    const look = () => {
      const isMoving = document.getAnimations().some(({ animationName }: Animation & { animationName?: string }) => animationName === 'tab-page-in');
      if (isMoving) {
        const [left, entered] = [read('old'), read('new')];
        places.push({ out: left.x, in: entered.x, opacity: Math.min(left.opacity, entered.opacity) });
      }
      requestAnimationFrame(look);
    };
    look();
  });
type Places = { out: number; in: number; opacity: number }[];
const getPlaces = (page: Page) => page.evaluate(() => (window as unknown as { places: Places }).places);

for (const [from, path, to, direction] of [['Video', '/video-editor', 'Photo', 1], ['Photo', '/editor', 'Video', -1]] as const) {
  test(`from ${from} to ${to}, both pages move together across the whole screen`, async ({ page }) => {
    await start(page, path);
    await page.waitForTimeout(1500);
    await watchPages(page);
    await goTo(page, to, to === 'Photo' ? '/editor' : '/video-editor');
    const places = await getPlaces(page);
    expect(places.length).toBeGreaterThan(3);
    for (const place of places) {
      expect(place.opacity).toBe(1);
      // Edge to edge, so nothing shows between them
      expect(place.out - place.in).toBeCloseTo(direction, 1);
      expect(place.out * direction).toBeGreaterThanOrEqual(0);
    }
    expect(Math.abs(places[0].out)).toBeLessThan(0.5);
    expect(Math.abs(places.at(-1)!.out)).toBeGreaterThan(0.8);
  });
}

test('a second tap while the pages still move goes there', async ({ page }) => {
  await start(page, '/settings');
  await page.waitForTimeout(1500);
  const { x, y, width, height } = (await getTab(page, 'Photo').boundingBox())!;
  await getTab(page, 'Video').click();
  await page.locator('html[data-tab-moving]').waitFor();
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(page).toHaveURL('/editor');
  await expect(getOpenTab(page)).toHaveText('Photo');
  await expect(page.locator('html[data-tab-moving]')).toHaveCount(0);
  await expect(chooseButton(page)).toBeEnabled();
  await goTo(page, 'Settings', '/settings');
  expect(await isSamePage(page)).toBe(true);
});

test('nothing moves for people who turned movement off', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('everspass-motion', 'less'));
  await start(page, '/settings');
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.documentElement.hasAttribute('data-tab-moving')) {
        document.title = 'moved';
      }
    }).observe(document.documentElement, { attributes: true });
  });
  await goTo(page, 'Photo', '/editor');
  await expect(chooseButton(page)).toBeEnabled();
  expect(await page.title()).not.toBe('moved');
});

test('a tab is where someone left it, and a tap on the open one goes to the top', async ({ page }) => {
  await start(page, '/settings');
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: 'instant' }));
  await goTo(page, 'Photo', '/editor');
  await addPhotos(page, ['photo.jpg']);
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await page.getByRole('button', { name: 'All photos', exact: true }).click();
  await expect(getOpenTab(page)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 500 });
  const list = page.locator('main [data-photo-scroll]');
  await list.evaluate((element) => element.scrollTo({ top: 150, behavior: 'instant' }));
  const left = await list.evaluate(({ scrollTop }) => scrollTop);
  expect(left).toBeGreaterThan(50);
  await goTo(page, 'Settings', '/settings');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);
  await goTo(page, 'Photo', '/editor');
  await expect.poll(() => list.evaluate(({ scrollTop }) => scrollTop)).toBe(left);
  await getTab(page, 'Photo').click();
  await expect.poll(() => list.evaluate(({ scrollTop }) => scrollTop)).toBe(0);
  expect(await isSamePage(page)).toBe(true);
});

test('the settings show what was chosen each time they open', async ({ page }) => {
  await start(page, '/settings');
  await page.getByRole('radio', { name: 'PNG' }).check({ force: true });
  for (let time = 0; time < 2; time += 1) {
    await goTo(page, 'Albums', '/albums');
    await goTo(page, 'Settings', '/settings');
    await expect(page.getByRole('radio', { name: 'PNG' })).toBeChecked();
  }
});

test('an edit made right before leaving with the back button is saved', async ({ page }) => {
  await start(page, '/albums');
  await goTo(page, 'Photo', '/editor');
  await addPhotos(page, ['photo.jpg']);
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('slider', { name: 'Exposure' }).fill('1');
  // The first one closes the photo, and the second one goes back to the albums
  await page.evaluate(() => window.history.back());
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL('/albums');
  await expect(getOpenTab(page)).toHaveText('Albums');
  await goTo(page, 'Photo', '/editor');
  await page.getByRole('button', { name: 'Edit photo.jpg' }).click();
  await page.getByRole('button', { name: /^Light/ }).click();
  await expect(page.getByRole('slider', { name: 'Exposure' })).toHaveValue('1');
});

test('the back button asks before it stops something unfinished', async ({ page }) => {
  await start(page, '/albums');
  await goTo(page, 'Photo', '/editor');
  await expect(chooseButton(page)).toBeEnabled();
  // A page only asks after someone used it
  await page.locator('h1:visible').first().click();
  await page.evaluate(() => {
    window.addEventListener('beforeunload', (event) => event.preventDefault());
  });
  let answer: 'accept' | 'dismiss' = 'dismiss';
  let asked = 0;
  page.on('dialog', (dialog) => {
    asked += 1;
    void dialog[answer]();
  });
  await page.evaluate(() => window.history.back());
  await expect.poll(() => asked).toBe(1);
  await expect(page).toHaveURL('/editor');
  await expect(chooseButton(page)).toBeVisible();
  answer = 'accept';
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL('/albums');
  expect(asked).toBe(2);
});

test('a new version comes in with the next tab', async ({ page }) => {
  await page.route('**/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/data-app-version="[^"]*"/, 'data-app-version="newer"') });
  });
  await start(page, '/albums');
  await getTab(page, 'Settings').click();
  await expect(page).toHaveURL('/settings');
  await expect.poll(() => isSamePage(page)).toBe(false);
});

test('the Albums tab follows the login', async ({ page }) => {
  await page.route('**/app', async (route) => route.fulfill({ response: await route.fetch({ url: new URL('/albums', route.request().url()).href }) }));
  await start(page, '/settings');
  await expect(getTab(page, 'Albums')).toHaveAttribute('href', '/albums');
  await page.evaluate(() => {
    document.cookie = '__client_uat=1; path=/';
  });
  await page.reload();
  await expect(getTab(page, 'Albums')).toHaveAttribute('href', '/app');
  await goTo(page, 'Albums', '/app');
  await goTo(page, 'Video', '/video-editor');
  await expect(getTab(page, 'Albums')).toHaveAttribute('href', '/app');
});

test.describe('logged in', () => {
  /** The server only shows this page to an account, so the page for guests stands in for it with someone's name on it. */
  const logIn = async (page: Page) => {
    const opened: string[] = [];
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    const album = {
      id: 'testalbum000001', created: now, updated: now, device_id: 'test-user', name: 'Wedding', expires_at: tomorrow, total_photos: 0,
      total_photos_bytes: 0, access: 'OWNER', is_mine: true, editor_key: 'editor', owner_key: 'owner', pass_until: null,
    };
    await page.route(({ pathname }) => pathname === '/app', async (route) => {
      if (route.request().resourceType() === 'document') {
        opened.push('/app');
      }
      const response = await route.fetch({ url: new URL('/albums', route.request().url()).href });
      const body = (await response.text()).replace(/(<astro-island[^>]*SessionContent[^>]*props=")[^"]*"/, '$1{&quot;user&quot;:[0,{&quot;id&quot;:[0,&quot;test-user&quot;]}]}"');
      await route.fulfill({ response, body });
    });
    await page.route(({ pathname }) => pathname.startsWith('/test-api/'), (route) =>
      route.request().url().includes('/load-session')
        ? route.fulfill({ json: { items: [album], page: 1, per_page: 10, total_pages: 1, total_items: 1 } })
        : route.fulfill({ status: 404, json: {} }),
    );
    await page.context().addCookies([{ name: '__client_uat', value: '1', url: 'http://localhost:4330' }]);
    return opened;
  };
  const getAlbum = (page: Page) => page.locator('[data-slide="testalbum000001"]');

  test('the Albums tab opens the albums without loading the page again, and without a blink', async ({ page }) => {
    const opened = await logIn(page);
    await start(page, '/settings');
    await goTo(page, 'Albums', '/app');
    await expect(getAlbum(page)).toBeVisible();
    // Longer than the login takes to answer
    await page.waitForTimeout(1500);
    await goTo(page, 'Video', '/video-editor');
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      const look = () => {
        if (window.location.pathname === '/app') {
          const isGhost = [...document.querySelectorAll('.page-loading-ghost')].some((ghost) => ghost.checkVisibility());
          seen.push(isGhost ? 'ghost' : document.querySelector('[data-slide="testalbum000001"]') ? 'album' : 'nothing');
        }
        requestAnimationFrame(look);
      };
      look();
    });
    await goTo(page, 'Albums', '/app');
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect(new Set(seen)).toEqual(new Set(['album']));
    expect(await isSamePage(page)).toBe(true);
    expect(opened).toEqual([]);
  });

  test('a page for guests still leads to the albums, once', async ({ page }) => {
    const opened = await logIn(page);
    await page.goto('/albums');
    await expect(page).toHaveURL('/app');
    await expect(getAlbum(page)).toBeVisible();
    await page.waitForTimeout(1500);
    expect(opened).toEqual(['/app']);
  });
});

test('the other tabs load ahead, without the code of the editors', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
  await start(page, '/settings');
  await expect.poll(() => ['/albums', '/editor', '/video-editor'].every((path) => loaded.includes(path))).toBe(true);
  await page.waitForTimeout(500);
  expect(loaded.filter((path) => /(PhotoEditor|VideoEditor|EditorScreen)\.[^/]+\.js$/.test(path))).toEqual([]);
});

type Watched = Window & { sounds?: AudioContext[]; encoded?: number };

const makeVideo = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles([getFile('clip.mp4')]);
  await expect(page.getByRole('region', { name: 'Timeline' }).locator('[aria-label^="clip.mp4,"]:not([data-leaving])')).toHaveCount(1);
};

test('leaving a playing video with the back button stops its sound', async ({ page }) => {
  await page.addInitScript(() => {
    const watched: Watched = window;
    const sounds: AudioContext[] = [];
    watched.sounds = sounds;
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        sounds.push(this);
      }
    };
  });
  await start(page, '/albums');
  await goTo(page, 'Video', '/video-editor');
  await makeVideo(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const getSounds = () => page.evaluate(() => ((window as Watched).sounds ?? []).map(({ state }) => state));
  await expect.poll(getSounds).toContain('running');
  await page.evaluate(() => window.history.back());
  await expect(getOpenTab(page)).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL('/albums');
  await expect.poll(getSounds).not.toContain('running');
  expect(await isSamePage(page)).toBe(true);
});

test('the back button stops a running export', async ({ page }) => {
  await page.addInitScript(() => {
    const encode = VideoEncoder.prototype.encode;
    Object.assign(window, { encoded: 0 });
    VideoEncoder.prototype.encode = function (...args) {
      (window as Watched).encoded! += 1;
      // Slow enough to still be going when the project closes
      const end = performance.now() + 40;
      while (performance.now() < end);
      return encode.apply(this, args);
    };
  });
  const getFrames = () => page.evaluate(() => (window as Watched).encoded ?? 0);
  await start(page, '/albums');
  await goTo(page, 'Video', '/video-editor');
  await makeVideo(page);
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Make video' }).click();
  await expect.poll(getFrames, { intervals: [20] }).toBeGreaterThan(0);
  await page.evaluate(() => window.history.back());
  await expect(getOpenTab(page)).toBeVisible();
  const stopped = await getFrames();
  await page.waitForTimeout(1000);
  expect(await getFrames()).toBe(stopped);
  expect(stopped).toBeLessThan(121);
});

test('twenty changes between the editors leave nothing behind', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const kept: WeakRef<RenderingContext>[] = [];
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof real>) {
      const context = real.apply(this, args);
      if (context && String(args[0]).startsWith('webgl') && !kept.some((ref) => ref.deref() === context)) {
        kept.push(new WeakRef(context));
      }
      return context;
    } as typeof real;
    Object.assign(window, {
      countContexts: () => kept.filter((ref) => (ref.deref() as WebGLRenderingContext | undefined)?.isContextLost() === false).length,
    });
  });
  const tools = await page.context().newCDPSession(page);
  const measure = async () => {
    await tools.send('HeapProfiler.collectGarbage');
    const { usedSize } = await tools.send('Runtime.getHeapUsage');
    const { nodes } = await tools.send('Memory.getDOMCounters');
    const contexts = await page.evaluate(() => (window as unknown as { countContexts: () => number }).countContexts());
    return { megabytes: usedSize / 1024 / 1024, nodes, contexts };
  };
  await start(page, '/albums');
  await goTo(page, 'Video', '/video-editor');
  await makeVideo(page);
  await page.evaluate(() => window.history.back());
  await expect(getOpenTab(page)).toBeVisible();
  await goTo(page, 'Photo', '/editor');
  await addPhotos(page, ['photo.jpg']);
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  const change = async () => {
    await goTo(page, 'Video', '/video-editor');
    await expect(page.locator('[data-make-video]')).toBeVisible();
    await goTo(page, 'Photo', '/editor');
    await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  };
  await change();
  const before = await measure();
  for (let time = 0; time < 10; time += 1) {
    await change();
  }
  const after = await measure();
  expect(after.contexts).toBeLessThanOrEqual(before.contexts);
  expect(after.megabytes - before.megabytes).toBeLessThan(10);
  await page.getByRole('button', { name: 'Edit photo.jpg' }).click();
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
  await page.evaluate(() => window.history.back());
  await goTo(page, 'Video', '/video-editor');
  await page.getByRole('button', { name: 'Open My project' }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // It only stops by itself after playing to the end
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await isSamePage(page)).toBe(true);
});
