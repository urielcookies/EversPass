import { prefersLessMotion } from '@/lib/preferences';

let themeFade: ViewTransition | undefined;

/** Fades the whole screen at once, instead of every button changing at its own speed. */
export const fadeTheme = (apply: () => void): void => {
  const root = document.documentElement;
  if (typeof document.startViewTransition !== 'function' || prefersLessMotion()) {
    apply();
    return;
  }
  root.setAttribute('data-theme-changing', '');
  const transition = document.startViewTransition(apply);
  const finish = () => {
    // A second tap starts another fade, which still needs this
    if (themeFade === transition) {
      root.removeAttribute('data-theme-changing');
    }
  };
  themeFade = transition;
  transition.finished.then(finish, finish);
  // Tapping again skips the fade, which isn't a problem
  transition.ready.catch(() => {});
};
