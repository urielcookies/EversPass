// Keeps EversPass working without internet. With internet, pages always come from the server first.

const APP = 'everspass-app-';
const PHOTOS = 'everspass-photos';
const FONTS = 'everspass-fonts';
const SETTINGS = 'everspass-settings';
const ENGINE = 'everspass-engine';
/** Captions and following an object run on these. Their models are kept by the engine itself. */
const ENGINE_FILE = /^\/captions\/v\d+\/[^/]+\.(?:js|mjs|wasm)$/;
/** Then the saved page is better than waiting. */
const PAGE_LIMIT_MS = 10000;
/** Albums live this long, so no copy of a photo should outlive it. */
const PHOTO_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MOST_PHOTOS = 1500;
const SAVED_AT = 'x-saved-at';
const OFFLINE_PAGES = { en: '/offline', es: '/es/offline' };
/** What the whole app needs. Kept only once it's installed. */
const MAIN_PAGES = ['/albums', '/albums/photos', '/editor', '/video-editor', '/settings'];
/** The page of every album of an account is the same, apart from the album's ID. */
const ANY_ALBUM = 'saved-album';
const ACCOUNT_PAGES = ['/albums', '/app', `/app/albums/photos/${ANY_ALBUM}`, '/app/albums/invited', '/editor', '/video-editor', '/settings'];
const ACCOUNT_ALBUM = /^\/app\/albums\/photos\/([\w-]+)\/?$/;
/** Shown for a moment while an album is being created, so it can't be opened later. */
const NOT_SAVED = /\/albums\/gone\/?$|\/offline\/?$|^\/app\/albums\/photos\/new\/?$|^\/share-photos\/?$/;
/** Big files that are only kept once someone used them. */
const ONLY_WHEN_USED = /\.wasm$|libraw|aac|softDecoder|\/worker-/i;
const ASSET = /\/_astro\/(?:[\w-]+\/)?[\w.@~-]+\.(?:js|css|woff2|wasm)/g;
const ASSET_IN_CODE = /["'`(](?:\.\/|\/?_astro\/)?([\w@~-][\w.@~-]*\.(?:js|css|woff2|wasm))["'`)?]/g;
/** Files that code can't start without, unlike the ones it loads later. */
const NEEDED_IN_CODE = /(?:\bfrom|\bimport)\s*["']\.{1,2}\/([\w.@~-]+\.js)["']/g;

const isPage = ({ pathname }) => !/\.[a-z0-9]+$/i.test(pathname) && !/^\/(?:_|api\/|s\/)/.test(pathname);
const canSavePage = (url) => isPage(url) && !NOT_SAVED.test(url.pathname);
/** What follows the address only matters to the code in the page, and can hold the key of an album. */
const getPageKey = (address) => {
  const { origin, pathname } = new URL(address, self.location.origin);
  const path = ACCOUNT_ALBUM.test(pathname) ? `/app/albums/photos/${ANY_ALBUM}` : pathname.replace(/\/+$/, '') || '/';
  return origin + path;
};

const getAppCaches = async () => (await caches.keys()).filter((name) => name.startsWith(APP));
/** The version made last, since their names count up with time. */
const getNewestApp = async () => (await getAppCaches()).sort().at(-1);
const findInApp = async (key) => {
  for (const name of (await getAppCaches()).sort().reverse()) {
    const found = await (await caches.open(name)).match(key);
    if (found) {
      return found;
    }
  }
  return undefined;
};

const readVersion = (html) => html.match(/<html[^>]*data-app-version="([a-z0-9]+)"/)?.[1];

/** The name without the part that changes with every version. */
const getBaseName = (address) => address.split('/').pop().replace(/[.-][\w-]{8}(\.\w+)$/, '$1');

/** Saves files with the ones they need to start, and the ones their code can ask for later when wanted. */
const saveAssets = async (cache, addresses, isWanted) => {
  const seen = new Set();
  let queue = [...new Set(addresses)];
  while (queue.length > 0) {
    const found = [];
    for (const address of queue) {
      if (seen.has(address)) {
        continue;
      }
      seen.add(address);
      let response = await cache.match(address);
      if (!response) {
        response = await fetch(address);
        if (!response.ok) {
          throw new Error(`Could not save ${address}`);
        }
        await cache.put(address, response.clone());
      }
      if (address.endsWith('.js')) {
        const code = await response.text();
        const needed = [...code.matchAll(NEEDED_IN_CODE)].map(([, name]) => `/_astro/${name}`);
        const later = [...code.matchAll(ASSET_IN_CODE)].map(([, name]) => `/_astro/${name}`).filter(isWanted);
        found.push(...needed, ...later);
      } else if (address.endsWith('.css')) {
        const code = await response.text();
        // The other alphabets are saved if someone's words use them
        found.push(...[...code.matchAll(ASSET_IN_CODE)].map(([, name]) => `/_astro/${name}`).filter((next) => /archivo-latin\./.test(next)));
      }
    }
    queue = found;
  }
};

const savePage = async (address, html, response, isWanted) => {
  const version = readVersion(html);
  const url = new URL(address, self.location.origin);
  if (!version || !(canSavePage(url) || Object.values(OFFLINE_PAGES).includes(url.pathname))) {
    return;
  }
  const cache = await caches.open(APP + version);
  await saveAssets(cache, html.match(ASSET) ?? [], isWanted);
  const albumId = url.pathname.match(ACCOUNT_ALBUM)?.[1];
  const page = albumId ? html.replaceAll(albumId, ANY_ALBUM) : html;
  // Last, so a saved page always has what it needs
  await cache.put(getPageKey(address), new Response(page, { headers: { 'content-type': response.headers.get('content-type') ?? 'text/html; charset=utf-8' } }));
};

/** Gives back the version the page belongs to, or nothing when there is no such page for this person. */
const loadAndSavePage = async (address, isWanted) => {
  const response = await fetch(address, { cache: 'no-store', credentials: 'same-origin' });
  if (response.status === 404 || (response.ok && response.redirected)) {
    // Someone who is logged out gets sent to another page
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`Could not save ${address}`);
  }
  const html = await response.text();
  await savePage(address, html, response, isWanted);
  return readVersion(html);
};

const never = () => false;

const rememberLang = async (lang) => (await caches.open(SETTINGS)).put('/lang', new Response(lang === 'es' ? 'es' : 'en'));

const getLang = async () => {
  const saved = await (await caches.open(SETTINGS)).match('/lang');
  return saved ? saved.text() : 'en';
};

/** The page then knows it can't count on the internet. */
const markAsSaved = async (response, address) => {
  const albumId = address && new URL(address, self.location.origin).pathname.match(ACCOUNT_ALBUM)?.[1];
  const html = (await response.text()).replace('<html', '<html data-saved-copy');
  return new Response(albumId ? html.replaceAll(ANY_ALBUM, albumId) : html, { headers: response.headers });
};

const getOfflinePage = async (pathname) => {
  const lang = /^\/es(?:\/|$)/.test(pathname) ? 'es' : /^\/(?:app|s)(?:\/|$)/.test(pathname) ? await getLang() : 'en';
  const page = (await findInApp(self.location.origin + OFFLINE_PAGES[lang])) ?? (await findInApp(self.location.origin + OFFLINE_PAGES.en));
  if (!page) {
    return Response.error();
  }
  const copy = await markAsSaved(page);
  return new Response(copy.body, { status: 503, headers: copy.headers });
};

const answerPage = async (event) => {
  const { request } = event;
  const { pathname } = new URL(request.url);
  const canSave = canSavePage(new URL(request.url));
  const loading = fetch(request);
  try {
    const saved = canSave ? await findInApp(getPageKey(request.url)) : undefined;
    const limit = saved && new Promise((_, reject) => setTimeout(() => reject(new Error('Too slow')), PAGE_LIMIT_MS));
    const response = await (limit ? Promise.race([loading, limit]) : loading);
    if (canSave && response.ok && !response.redirected && (response.headers.get('content-type') ?? '').includes('text/html')) {
      const copy = response.clone();
      event.waitUntil(copy.text().then((html) => savePage(request.url, html, copy, never)).catch(() => {}));
    }
    // The site is restarting after an update, or down
    if (response.status >= 502 && saved) {
      return await markAsSaved(saved, request.url);
    }
    return response;
  } catch {
    loading.catch(() => {});
    const saved = canSave ? await findInApp(getPageKey(request.url)) : undefined;
    return saved ? markAsSaved(saved, request.url) : getOfflinePage(pathname);
  }
};

/** Files whose name changes with their content never have to be asked for twice. */
const answerAsset = async (event) => {
  const { pathname } = new URL(event.request.url);
  const saved = await findInApp(pathname);
  if (saved) {
    return saved;
  }
  const response = await fetch(event.request);
  const newest = await getNewestApp();
  if (response.ok && newest) {
    const copy = response.clone();
    event.waitUntil(caches.open(newest).then((cache) => cache.put(pathname, copy)).catch(() => {}));
  }
  return response;
};

/** Icons, pictures and lens data. */
const answerFile = async (event) => {
  const { pathname } = new URL(event.request.url);
  try {
    const response = await fetch(event.request);
    const newest = await getNewestApp();
    if (response.status === 200 && newest) {
      const copy = response.clone();
      event.waitUntil(caches.open(newest).then((cache) => cache.put(pathname, copy)).catch(() => {}));
    }
    return response;
  } catch (error) {
    const saved = await findInApp(pathname);
    if (saved) {
      return saved;
    }
    throw error;
  }
};

/** For files of other addresses, which change with their content too. */
const answerKept = async (event, name) => {
  const { url } = event.request;
  const cache = await caches.open(name);
  const saved = await cache.match(url);
  if (saved) {
    return saved;
  }
  const response = await fetch(event.request);
  if (response.ok) {
    event.waitUntil(cache.put(url, response.clone()).catch(() => {}));
  }
  return response;
};

/** The fonts for video titles. Their address changes with their content too. */
const answerFont = (event) => answerKept(event, FONTS);

const PICTURE = /\/(?:(?:420|800|1200)_[^/]+|poster\.jpg)$/;

const findPicture = async (cache, address) => {
  const exact = await cache.match(address);
  if (exact || !/\/(?:420|800|1200)_[^/]+$/.test(address)) {
    return { exact };
  }
  for (const size of ['1200', '800', '420']) {
    const other = await cache.match(address.replace(/\/(?:420|800|1200)_([^/]+)$/, `/${size}_$1`));
    if (other) {
      return { other };
    }
  }
  return {};
};

const loadPicture = async (address) => {
  const load = (cacheMode) => fetch(new Request(address, { mode: 'cors', credentials: 'omit', cache: cacheMode }));
  // The browser's own copy can be one that can't be read here
  return load('default').catch(() => load('reload'));
};

const keepPicture = async (cache, address, response) => {
  const headers = new Headers(response.headers);
  headers.set(SAVED_AT, String(Date.now()));
  await cache.put(address, new Response(response.body, { headers }));
};

/** Set when pictures can only be shown, not read, so each isn't asked for three times. */
let canReadPictures = true;

const answerPicture = async (event) => {
  const { url } = event.request;
  const cache = await caches.open(PHOTOS);
  const { exact, other } = await findPicture(cache, url);
  if (exact) {
    return exact;
  }
  if (other && !navigator.onLine) {
    return other;
  }
  if (!canReadPictures) {
    return fetch(event.request);
  }
  let response;
  try {
    response = await loadPicture(url);
  } catch {
    if (other) {
      return other;
    }
    const shown = await fetch(event.request);
    canReadPictures = false;
    return shown;
  }
  if (response.ok) {
    event.waitUntil(keepPicture(cache, url, response.clone()).catch(() => {}));
  }
  return response;
};

const cleanPictures = async () => {
  const cache = await caches.open(PHOTOS);
  const saved = await cache.keys();
  const tooMany = saved.length - MOST_PHOTOS;
  for (const [index, request] of saved.entries()) {
    const savedAt = Number((await cache.match(request))?.headers.get(SAVED_AT));
    if (index < tooMany || !(savedAt > Date.now() - PHOTO_LIFETIME_MS)) {
      await cache.delete(request);
    }
  }
};

/** Loads every saved page again after an update, and only then lets go of the old version. */
const moveToVersion = async (version) => {
  const old = (await getAppCaches()).filter((name) => name < APP + version);
  if (old.length === 0) {
    return;
  }
  const current = await caches.open(APP + version);
  for (const name of old) {
    const cache = await caches.open(name);
    const saved = (await cache.keys()).map(({ url }) => url);
    const used = new Set(saved.filter((url) => url.includes('/_astro/')).map(getBaseName));
    for (const address of saved.filter((url) => isPage(new URL(url)))) {
      if (!(await current.match(address))) {
        const loaded = await loadAndSavePage(address, (next) => used.has(getBaseName(next)));
        if (loaded && loaded !== version) {
          throw new Error('The update is not everywhere yet');
        }
      }
    }
    for (const address of saved.filter((url) => !isPage(new URL(url)) && !url.includes('/_astro/'))) {
      const { pathname } = new URL(address);
      if (!(await current.match(pathname))) {
        await current.put(pathname, await cache.match(address));
      }
    }
    await caches.delete(name);
  }
};

/** Saves a page, and on a good connection also what its code only loads later. */
const keepPage = async (version, address, isWhole) => {
  const key = getPageKey(address);
  const cache = await caches.open(APP + version);
  if (!(await cache.match(key))) {
    await loadAndSavePage(address, never);
  }
  const settings = await caches.open(SETTINGS);
  const mark = `/whole/${version}${new URL(key).pathname}`;
  if (isWhole && !(await settings.match(mark))) {
    const saved = await cache.match(key);
    if (saved) {
      await saveAssets(cache, (await saved.text()).match(ASSET) ?? [], (next) => !ONLY_WHEN_USED.test(next));
      await settings.put(mark, new Response(''));
    }
  }
};

/** Sent by every page once it has loaded. */
const keep = async ({ version, pages, files, lang, isInstalled, isWhole, isSignedIn }) => {
  await rememberLang(lang);
  for (const page of pages.filter((address) => canSavePage(new URL(address)))) {
    await keepPage(version, page, isWhole);
  }
  const cache = await caches.open(APP + version);
  for (const file of files) {
    // Right after an update, the page can still have files that are gone
    await saveAssets(cache, [file], never).catch(() => {});
  }
  await moveToVersion(version);
  for (const address of Object.values(OFFLINE_PAGES)) {
    await keepPage(version, address, false);
  }
  if (isInstalled && isWhole) {
    for (const address of isSignedIn ? ACCOUNT_PAGES : MAIN_PAGES) {
      await keepPage(version, lang === 'es' && !address.startsWith('/app') ? `/es${address}` : address, true);
    }
    // Where the installed app starts, in any language
    await keepPage(version, '/albums', false);
  }
  const settings = await caches.open(SETTINGS);
  const marks = (await settings.keys()).filter(({ url }) => url.includes('/whole/') && !url.includes(`/whole/${version}/`));
  await Promise.all(marks.map((request) => settings.delete(request)));
  await cleanPictures();
};

/** Small copies of an album's photos that weren't on screen yet. */
const keepPictures = async (addresses) => {
  const cache = await caches.open(PHOTOS);
  for (const address of canReadPictures ? addresses : []) {
    const { exact, other } = await findPicture(cache, address);
    if (!exact && !other) {
      const response = await loadPicture(address);
      if (response.ok) {
        await keepPicture(cache, address, response);
      }
    }
  }
};

const forgetPictures = async (addresses) => {
  const cache = await caches.open(PHOTOS);
  await Promise.all(addresses.map((address) => cache.delete(address)));
};

const forgetPages = async (addresses) => {
  for (const name of await getAppCaches()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const { pathname } = new URL(request.url);
      if (addresses.some((address) => pathname === address || pathname.startsWith(`${address}/`))) {
        await cache.delete(request);
      }
    }
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all(Object.values(OFFLINE_PAGES).map((address) => loadAndSavePage(address, never)))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** One at a time, so two open pages don't undo each other's work. Pictures don't hold up the app itself. */
const lines = { app: Promise.resolve(), pictures: Promise.resolve() };

self.addEventListener('message', (event) => {
  const { type, ...message } = event.data ?? {};
  // Doesn't wait in line, since it can be needed right away
  if (type === 'language') {
    event.waitUntil(rememberLang(message.lang));
    return;
  }
  const jobs = {
    keep: ['app', () => keep(message)],
    'keep-pictures': ['pictures', () => keepPictures(message.addresses)],
    'forget-pictures': ['pictures', () => forgetPictures(message.addresses)],
    'forget-pages': ['app', () => forgetPages(message.addresses)],
  };
  if (jobs[type]) {
    const [line, job] = jobs[type];
    lines[line] = lines[line].then(job).catch((error) => console.warn('EversPass could not save something for offline use:', error));
    event.waitUntil(lines[line]);
  }
});

/** Photos sent here from the phone's Share menu. src/lib/sharedFiles.ts takes them out again. */
const receiveSharedFiles = async (request) => {
  try {
    const files = (await request.formData()).getAll('photos').filter((file) => file instanceof File && file.size > 0);
    const database = await new Promise((resolve, reject) => {
      const opening = indexedDB.open('everspass-shared', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('files');
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = database.transaction('files', 'readwrite');
      transaction.objectStore('files').put({ files, sharedAt: Date.now() }, 'pending');
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  } catch (error) {
    console.warn('EversPass could not take the shared photos:', error);
  }
  return Response.redirect((await getLang()) === 'es' ? '/es/albums' : '/albums', 303);
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'POST' && new URL(request.url).pathname === '/share-photos') {
    event.respondWith(receiveSharedFiles(request));
    return;
  }
  if (request.method !== 'GET' || request.headers.has('range')) {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (url.hostname === 'fonts.gstatic.com') {
      event.respondWith(answerFont(event));
    } else if (url.hostname === 'media.everspass.com' && ENGINE_FILE.test(url.pathname)) {
      event.respondWith(answerKept(event, ENGINE));
    } else if (request.destination === 'image' && PICTURE.test(url.pathname)) {
      event.respondWith(answerPicture(event));
    }
    return;
  }
  if (url.pathname.startsWith('/_astro/')) {
    event.respondWith(answerAsset(event));
  } else if (url.pathname === '/version.json' || url.pathname === '/sw.js') {
    return;
  } else if (url.pathname.startsWith('/decoder/')) {
    // One of these is a page, and only works with the header it came with
    event.respondWith(answerFile(event));
  } else if (request.mode === 'navigate' || isPage(url)) {
    event.respondWith(answerPage(event));
  } else if (!url.pathname.startsWith('/api/')) {
    event.respondWith(answerFile(event));
  }
});
