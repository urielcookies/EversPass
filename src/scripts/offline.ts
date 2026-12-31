import { isSlowConnection } from '@/lib/connection';
import { hasStartedOffline, isOffline, NOTE_EVENT } from '@/lib/offline';
import { LANGUAGE_EVENT } from '@/scripts/languageSwitch';

/** Stands in for the login while there is no internet. Made in UpdateNotice.astro, before Clerk starts. */
interface LoginStandIn {
  finish: (login: NonNullable<Window['Clerk']>) => void;
}

type OfflineWindow = Window & {
  everspassLoginStandIn?: LoginStandIn;
  showLoginState?: () => void;
  __astro_clerk_component_props?: Map<string, Map<string, object>>;
};

const page: OfflineWindow = window;
const NOTED_KEY = 'everspass-offline-noted';
const NOTE_MS = 5000;
const BACK_ONLINE_MS = 3000;
/** After what the page itself needs. */
const KEEP_AFTER_MS = 3000;
const CHECK_EVERY_MS = 10_000;
const LOGIN_COOKIE = /(?:^|;\s*)__client_uat(?:_[^=;]+)?=[1-9]/;

let noteTimer: ReturnType<typeof setTimeout> | undefined;
let isGoingOnline = false;
/** Some are left again before they could be saved. */
const visitedPages = new Set<string>();

const showNote = (text: string | undefined, duration = NOTE_MS, isAsked = false): void => {
  const note = document.querySelector<HTMLElement>('[data-offline-note]');
  if (!note || !text) {
    return;
  }
  clearTimeout(noteTimer);
  note.textContent = text;
  note.toggleAttribute('data-asked', isAsked);
  note.hidden = false;
  noteTimer = setTimeout(() => {
    note.hidden = true;
  }, duration);
};

/** Once until the internet is back, not again on every page. */
const showOfflineNote = (): void => {
  if (sessionStorage.getItem(NOTED_KEY) || document.querySelector('[data-offline-page]')) {
    return;
  }
  sessionStorage.setItem(NOTED_KEY, 'yes');
  showNote(getText('offline'));
};

const getText = (name: string): string | undefined =>
  document.querySelector<HTMLElement>('[data-offline-note]')?.dataset[name];

const loadScript = (key: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const host = atob(key.split('_')[2]).replace(/\$$/, '');
    script.src = `https://${host}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.clerkPublishableKey = key;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('The login could not be loaded.'));
    };
    document.head.append(script);
  });

/** Brings in the real login, without loading the page again. */
const loadLogin = async (): Promise<void> => {
  const standIn = page.everspassLoginStandIn;
  if (!standIn) {
    return;
  }
  const placeholder = window.Clerk;
  try {
    Reflect.deleteProperty(window, 'Clerk');
    await loadScript(import.meta.env.PUBLIC_CLERK_PUBLISHABLE_KEY);
    const login = window.Clerk as Window['Clerk'];
    if (!login) {
      throw new Error('The login could not be loaded.');
    }
    await login.load();
    standIn.finish(login);
    page.everspassLoginStandIn = undefined;
    document.querySelectorAll<HTMLDivElement>('[data-clerk-id^="clerk-user-button"]').forEach((place) => {
      login.mountUserButton(place, page.__astro_clerk_component_props?.get('user-button')?.get(place.dataset.clerkId ?? ''));
    });
  } catch (error) {
    // Everything else works again, and tapping Login loads the page fresh
    window.Clerk = placeholder;
    console.warn('The login did not come back:', error);
  }
};

const goOnline = async (): Promise<void> => {
  if (isGoingOnline) {
    return;
  }
  isGoingOnline = true;
  await loadLogin();
  window.everspassStartedOffline = false;
  isGoingOnline = false;
  page.showLoginState?.();
  // The login window then opens in the page's language
  document.dispatchEvent(new Event(LANGUAGE_EVENT));
  // Albums and uploads that couldn't go on without the login do now
  window.dispatchEvent(new Event('online'));
};

/** Browsers can say there is internet when nothing gets through, so this asks the site itself. */
const checkInternet = async (): Promise<void> => {
  if (!hasStartedOffline() || !navigator.onLine) {
    return;
  }
  try {
    if ((await fetch('/version.json', { cache: 'no-store' })).ok) {
      await goOnline();
    }
  } catch {
    // Asks again later
  }
};

const isInstalled = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Tells the worker what this page is made of, so it opens without internet next time. */
const keepPage = async (): Promise<void> => {
  const root = document.documentElement;
  if (isOffline() || root.hasAttribute('data-saved-copy') || !root.dataset.appVersion) {
    return;
  }
  const { forgetAccount, forgetExpiredAlbums, tellWorker } = await import('@/lib/savedAlbums');
  const isSignedIn = LOGIN_COOKIE.test(document.cookie);
  const files = performance
    .getEntriesByType('resource')
    .map(({ name }) => new URL(name))
    .filter(({ origin, pathname }) => origin === window.location.origin && pathname.startsWith('/_astro/'))
    .map(({ pathname }) => pathname);
  tellWorker({
    type: 'keep',
    version: root.dataset.appVersion,
    pages: [...visitedPages],
    files: [...new Set(files)],
    lang: root.lang,
    isInstalled: isInstalled(),
    isWhole: !isSlowConnection,
    isSignedIn,
  });
  if (!isSignedIn) {
    await forgetAccount();
  }
  await forgetExpiredAlbums();
};

const handleLogin = (event: MouseEvent): void => {
  const target = event.target instanceof Element ? event.target : null;
  const isMissing = isOffline() || Boolean(page.everspassLoginStandIn);
  if (isMissing && target?.closest('#main-nav [data-when="signed-out"] button')) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (isOffline()) {
      showNote(getText('login'));
    } else {
      window.location.reload();
    }
  }
};

export const initOffline = (): void => {
  window.addEventListener(NOTE_EVENT, (event) => showNote((event as CustomEvent<string>).detail, NOTE_MS, true));
  window.addEventListener('offline', showOfflineNote);
  window.addEventListener('online', () => {
    if (hasStartedOffline()) {
      void checkInternet();
    } else if (sessionStorage.getItem(NOTED_KEY)) {
      sessionStorage.removeItem(NOTED_KEY);
      showNote(getText('back'), BACK_ONLINE_MS);
    }
  });
  document.addEventListener('click', handleLogin, true);
  if (isOffline()) {
    showOfflineNote();
  } else {
    sessionStorage.removeItem(NOTED_KEY);
  }
  if (hasStartedOffline()) {
    const timer = setInterval(() => {
      if (hasStartedOffline()) {
        void checkInternet();
      } else {
        clearInterval(timer);
      }
    }, CHECK_EVERY_MS);
  }

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('EversPass will not work offline here:', error));
    let keepTimer: ReturnType<typeof setTimeout> | undefined;
    // Photos shared from the gallery open the albums in this language
    const tellLanguage = async (): Promise<void> => {
      const { active } = await navigator.serviceWorker.ready;
      active?.postMessage({ type: 'language', lang: document.documentElement.lang });
    };
    document.addEventListener(LANGUAGE_EVENT, () => void tellLanguage());
    // Also runs for the first page
    document.addEventListener('astro:page-load', () => {
      void tellLanguage();
      if (!isOffline()) {
        visitedPages.add(window.location.origin + window.location.pathname);
      }
      clearTimeout(keepTimer);
      keepTimer = setTimeout(() => void keepPage(), KEEP_AFTER_MS);
    });
  }
};
