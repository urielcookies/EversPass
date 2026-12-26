/** Quick pages open before it shows. */
const SHOW_AFTER_MS = 350;

let timer: number | undefined;
let bar: HTMLElement | null = null;

/** A line at the top that says a tap was noticed, while the next page is still on its way. */
export const showProgress = (): void => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'page-progress';
      bar.setAttribute('aria-hidden', 'true');
      // Outside the body, which is replaced with the page
      document.documentElement.append(bar);
    }
  }, SHOW_AFTER_MS);
};

export const hideProgress = (): void => {
  window.clearTimeout(timer);
  bar?.remove();
  bar = null;
};

export const initPageProgress = (): void => {
  document.addEventListener('astro:before-preparation', showProgress);
  document.addEventListener('astro:after-preparation', hideProgress);
  document.addEventListener('astro:page-load', hideProgress);
  // Coming back to a page the browser kept
  window.addEventListener('pageshow', hideProgress);
};
