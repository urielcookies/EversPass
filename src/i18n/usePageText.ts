import { useMemo } from 'react';
import { getLang, localizePath, useTranslations, type Lang } from '@/i18n';

interface PageText {
  lang: Lang;
  /** Looks up text by its English wording, filling in {names} from the values. */
  t: (text: string, values?: Record<string, string | number>) => string;
  localize: (path: string) => string;
}

/** The language of the page a component is on, for components that only run in the browser. */
export const usePageText = (): PageText => {
  const lang = getLang(window.location.pathname);
  return useMemo(() => {
    const translate = useTranslations(lang);
    return {
      lang,
      t: (text, values = {}) =>
        translate(text).replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match)),
      localize: (path) => localizePath(path, lang),
    };
  }, [lang]);
};
