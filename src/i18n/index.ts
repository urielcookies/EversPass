import { es } from './es';

export type Lang = 'en' | 'es';

const TRANSLATED_PATHS = ['/', '/pricing', '/how-to-use', '/faq', '/albums', '/albums/photos', '/albums/gone', '/editor', '/video-editor', '/settings'];

/** Remembers the language for pages that keep one address in both languages. */
export const LANG_COOKIE = 'everspass-lang';

const trimSlash = (path: string): string => path.replace(/\/+$/, '') || '/';

export const getLang = (pathname: string): Lang => (/^\/es(\/|$)/.test(pathname) ? 'es' : 'en');

/** The English address of a page, whichever language it is shown in. */
export const getBasePath = (pathname: string): string => trimSlash(pathname.replace(/^\/es(?=\/|$)/, ''));

/** Logged-in pages are private and built on each visit, so a cookie picks their language instead of the address. */
export const isAccountPath = (pathname: string): boolean => /^\/app(\/|$)/.test(pathname);

/** The language of a logged-in page. Without a cookie yet, it follows the browser's own language. */
export const getAccountLang = (cookie: string | undefined, acceptLanguage: string | null): Lang => {
  if (cookie === 'es' || cookie === 'en') {
    return cookie;
  }
  return /^es\b/i.test(acceptLanguage ?? '') ? 'es' : 'en';
};

export const isTranslated = (pathname: string): boolean => TRANSLATED_PATHS.includes(getBasePath(pathname));

/** Pages without a Spanish version keep their English address. */
export const localizePath = (path: string, lang: Lang): string => {
  if (lang === 'en' || !isTranslated(path)) {
    return path;
  }
  return path === '/' ? '/es' : `/es${path}`;
};

/** Looks up text by its English wording. Context separates words that translate differently per place. */
export const useTranslations = (lang: Lang) => (text: string, context?: string): string => {
  if (lang === 'en') {
    return text;
  }
  return (context && es[`${text}|${context}`]) || es[text] || text;
};
