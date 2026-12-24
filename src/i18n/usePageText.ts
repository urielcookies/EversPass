import { useMemo, useSyncExternalStore } from 'react';
import { localizePath, useTranslations, type Lang } from '@/i18n';
import { LANGUAGE_EVENT } from '@/scripts/languageSwitch';

/** Looks up text by its English wording, filling in {names} from the values. */
export type Translate = (text: string, values?: Record<string, string | number>) => string;

interface PageText {
  lang: Lang;
  t: Translate;
  localize: (path: string) => string;
}

/** The page's own language, which logged-in pages don't show in their address. */
export const getPageLang = (): Lang => (document.documentElement.lang === 'es' ? 'es' : 'en');

const watchLanguage = (onChange: () => void): (() => void) => {
  document.addEventListener(LANGUAGE_EVENT, onChange);
  return () => document.removeEventListener(LANGUAGE_EVENT, onChange);
};

/**
 * The language of the page a component is on, for components that only run in the browser.
 * Context separates words that translate differently in one part of the site.
 */
export const usePageText = (context?: string): PageText => {
  const lang = useSyncExternalStore(watchLanguage, getPageLang);
  return useMemo(() => {
    const translate = useTranslations(lang);
    return {
      lang,
      t: (text, values = {}) =>
        translate(text, context).replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match)),
      localize: (path) => localizePath(path, lang),
    };
  }, [context, lang]);
};
