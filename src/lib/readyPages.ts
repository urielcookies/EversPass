/** Older than this, the page could belong to a version that was replaced since. */
export const MAX_PAGE_AGE_MS = 5 * 60 * 1000;

export const parsePage = (html: string): Document => {
  const page = new DOMParser().parseFromString(html, 'text/html');
  page.querySelectorAll('noscript').forEach((element) => element.remove());
  return page;
};

/** Styles this page doesn't have yet would otherwise come in after the next one shows. */
export const loadStyles = (page: Document): void => {
  page.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]').forEach((style) => {
    const address = style.getAttribute('href');
    if (address && !document.head.querySelector(`link[href="${CSS.escape(address)}"]`)) {
      const link = document.createElement('link');
      Object.assign(link, { rel: 'preload', as: 'style', href: address });
      document.head.append(link);
    }
  });
};
