import { createServer } from 'node:http';

const MAIN_SITE = 'https://everspass.com';

/** Pages that only the old app address had. */
const OLD_APP_PAGES = ['/signin', '/signup', '/dashboard'];

// Browsers don't follow a redirect for this file, so whoever visited the old address
// would keep seeing the copy saved for offline use. This one deletes it and steps aside.
const CLEANUP_WORKER = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
    await self.registration.unregister();
    const pages = await self.clients.matchAll({ type: 'window' });
    await Promise.all(pages.map((page) => page.navigate(page.url)));
  })());
});
`;

const getAddress = (path) => {
  if (!URL.canParse(path, MAIN_SITE)) {
    return MAIN_SITE;
  }
  // Only the path is kept, so a crafted link can't send people to another site.
  const { pathname, search } = new URL(path, MAIN_SITE);
  const page = OLD_APP_PAGES.includes(pathname.replace(/(.)\/+$/, '$1')) ? '/app' : pathname;
  return `${MAIN_SITE}${page}${search}`;
};

const server = createServer((request, response) => {
  if (request.url.split('?')[0] === '/sw.js') {
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    response.end(CLEANUP_WORKER);
    return;
  }
  // An hour, so a mistake here isn't remembered by browsers for good.
  response.writeHead(301, { location: getAddress(request.url), 'cache-control': 'public, max-age=3600' });
  response.end();
});

server.listen(Number(process.env.PORT) || 3000);

// Without this, Railway waits before it can stop the old version on each deploy.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
