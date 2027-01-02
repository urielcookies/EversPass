import { atom } from 'nanostores';

/** Also erased by Navbar.astro when someone logs out. */
const KEY = 'everspass-ai-key';
const ALLOWED_KEY = 'everspass-ai-settings';
const LOOKS_RIGHT = /^sk-[\w-]{16,200}$/;
/** Clerk leaves the time of the last login here, or 0 after logging out. */
const LOGIN_COOKIE = /(?:^|;\s*)__client_uat(?:_[^=;]+)?=[1-9]/;

const read = (name: string): string | null => {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
};

/** Only for the request to the AI company. Never show, log or send it anywhere else. */
export const getAiKey = (): string | null => (LOGIN_COOKIE.test(document.cookie) ? read(KEY) : null);

const getEnd = (): string | null => getAiKey()?.slice(-4) ?? null;

/** The last 4 characters, or null without a key. */
export const $aiKeyEnd = atom<string | null>(getEnd());

/** Returns false for something that can't be a key, and keeps the old one then. */
export const saveAiKey = (text: string): boolean => {
  const key = text.trim();
  if (!LOOKS_RIGHT.test(key)) {
    return false;
  }
  try {
    localStorage.setItem(KEY, key);
  } catch {
    return false;
  }
  $aiKeyEnd.set(getEnd());
  return true;
};

export const forgetAiKey = (): void => {
  localStorage.removeItem(KEY);
  $aiKeyEnd.set(null);
};

/** Until everyone may see it, the row in Settings only shows on devices that opened /settings?ai=1 once. */
export const $hasAiSettings = atom(read(ALLOWED_KEY) === '1');

export const allowAiSettings = (): void => {
  localStorage.setItem(ALLOWED_KEY, '1');
  $hasAiSettings.set(true);
};

// Saved or erased in another tab. Without a name, everything was erased.
window.addEventListener('storage', ({ key }) => {
  if (key === KEY || key === null) {
    $aiKeyEnd.set(getEnd());
  }
});
