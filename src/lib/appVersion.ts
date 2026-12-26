import type { Lang } from '@/i18n';

export interface AppBuild {
  builtAt: number;
  /** Empty when the build doesn't know it. */
  commit: string;
}

/** Stamped on every build by astro.config.mjs. */
declare const __APP_BUILD__: AppBuild;

declare global {
  interface Window {
    /** What this page was opened with. After an update, other pages can bring newer code into it. */
    everspassBuild?: AppBuild;
    /** Only there when this page is out of date. */
    everspassNewerBuild?: AppBuild;
  }
}

/** Sent on the document when the site turns out to have a newer version, or no longer does. */
export const NEWER_VERSION_EVENT = 'everspass:newer-version';

export const APP_BUILD: AppBuild = __APP_BUILD__;

/** The day a version was built, in the reader's own time zone. */
export const getVersionDate = (lang: Lang, { builtAt } = APP_BUILD): string =>
  new Intl.DateTimeFormat(lang === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'long' }).format(builtAt);

/** Adds the commit, which finds the exact code behind a version. */
export const addCommit = (text: string, { commit } = APP_BUILD): string => (commit ? `${text} · ${commit}` : text);

/** For problem reports, which are always read in English. */
export const describeVersion = (): string => {
  const build = window.everspassBuild ?? APP_BUILD;
  return addCommit(`EversPass, updated ${getVersionDate('en', build)}`, build);
};
