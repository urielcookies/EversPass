import type { Lang } from '@/i18n';

/** Stamped on every build by astro.config.mjs. The commit is empty when the build doesn't know it. */
declare const __APP_BUILD__: { builtAt: number; commit: string };

/** The day this version was built, in the reader's own time zone. */
export const getVersionDate = (lang: Lang): string =>
  new Intl.DateTimeFormat(lang === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'long' }).format(__APP_BUILD__.builtAt);

/** Adds the commit, which finds the exact code behind a version. */
export const addCommit = (text: string): string => (__APP_BUILD__.commit ? `${text} · ${__APP_BUILD__.commit}` : text);

/** For problem reports, which are always read in English. */
export const describeVersion = (): string => addCommit(`EversPass, updated ${getVersionDate('en')}`);
