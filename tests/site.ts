import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';

/** Made up, to write share links the way the site does. */
export const LINK_KEY = 'made-up-for-tests';

export const getFile = (name: string): string => fileURLToPath(new URL(`./files/${name}`, import.meta.url));

/** Every React part of a page waits for the login code, so this stands in for it. Only the login cookie makes someone signed in. */
const LOGIN_CODE = `(() => {
  const isSignedIn = /__client_uat=[1-9]/.test(document.cookie);
  const user = isSignedIn ? { id: 'test-user' } : null;
  const session = isSignedIn ? { id: 'test-session', user, getToken: async () => window.testLogin ?? 'test-login' } : null;
  const state = { client: { sessions: [], signIn: {}, signUp: {} }, session, user, organization: null };
  const known = {
    ...state, loaded: false, status: 'loading', version: 'test', instanceType: 'production', isSignedIn,
    load: async () => { known.loaded = true; known.status = 'ready'; },
    addListener: (listener) => { listeners.push(listener); listener(state); return () => {}; },
    openSignIn: (options) => { window.askedToSignIn = options; },
  };
  const listeners = [];
  const change = (next) => {
    Object.assign(state, { user: next, session: next && { ...session, user: next } });
    Object.assign(known, state, { isSignedIn: next !== null });
    document.cookie = '__client_uat=' + (next ? 2 : 0) + '; path=/';
    listeners.forEach((listener) => listener({ ...state }));
  };
  window.testLogIn = (id) => change({ id });
  window.testLogOut = () => change(null);
  const isAction = (name) => typeof name === 'string' && /^(__|mount|unmount|open|close)/.test(name);
  window.Clerk = new Proxy(known, { get: (all, name) => all[name] ?? (isAction(name) ? () => {} : undefined) });
})();`;

declare global {
  interface Window {
    /** What the login is proven with. Empty when it ran out. */
    testLogin?: string;
    testLogIn?: (userId: string) => void;
    testLogOut?: () => void;
  }
}

/** Keeps the tests away from the real login, albums and accounts. */
const stayInside = async (page: Page): Promise<void> => {
  await page.context().route(({ hostname }) => hostname !== 'localhost', (route) =>
    route.request().url().endsWith('/clerk.browser.js')
      ? route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: LOGIN_CODE })
      : route.abort(),
  );
};

export const AI_KEY = '**/test-api/ai-key';
export const AI_CHAT = '**/test-api/ai-chat';

/** Stands in for our server, which only ever tells the end of a saved key. Returns what was sent to it. */
export const pretendToKeepKey = async (page: Page, end: string | null = null): Promise<{ method: string; login?: string; key?: string }[]> => {
  const asked: { method: string; login?: string; key?: string }[] = [];
  let saved = end;
  await page.context().route(AI_KEY, async (route) => {
    const request = route.request();
    const key: string | undefined = request.postDataJSON()?.key;
    asked.push({ method: request.method(), login: request.headers().authorization, key });
    if (request.method() !== 'GET') {
      saved = key?.slice(-4) ?? null;
    }
    await route.fulfill({ json: { key: saved && { end: saved, company: 'deepseek', model: 'deepseek-flash' } } });
  });
  return asked;
};

/** A test also fails when the page breaks somewhere nobody looked. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', ({ message }) => problems.push(message));
    await stayInside(page);
    await use(page);
    expect(problems).toEqual([]);
  },
});

export { expect };

/** The tools of the pro mode are in groups. On a computer all of them show, and elsewhere only one. */
export const openGroup = async (page: Page, name: string) => {
  const panel = page.locator('[data-tool-panel]');
  const isStacked = await panel.locator('[data-work-tools]').getAttribute('data-stacked');
  if (!isStacked) {
    await panel.getByRole('group', { name: 'Tools', exact: true }).getByRole('button', { name, exact: true }).click();
  }
};
