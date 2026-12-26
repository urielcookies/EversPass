import { hideProgress, showProgress } from '@/scripts/pageProgress';
/** Sent on the document after the page's words changed to the other language. */
export const LANGUAGE_EVENT = 'everspass:language';

/** Attributes that hold words or addresses. Others can belong to what is open or moving on the page right now. */
const TEXT_ATTRIBUTES = ['href', 'aria-label', 'title', 'alt', 'placeholder', 'content', 'lang', 'hreflang', 'data-lang-switch'];

/** Islands change their own words, and what the login buttons hold is made in the browser. */
const isSkipped = (element: Element): boolean =>
  ['ASTRO-ISLAND', 'SCRIPT', 'STYLE'].includes(element.tagName) || element.hasAttribute('data-clerk-component');

/** Skips what was added in the browser, like open dialogs and the login window. */
const pairNodes = (current: Element, next: Element): [Node, Node][] => {
  const nodes = [...current.childNodes];
  let start = 0;
  return [...next.childNodes].flatMap((nextNode): [Node, Node][] => {
    const index = nodes.findIndex((node, position) => position >= start && node.nodeName === nextNode.nodeName);
    if (index < 0) {
      return [];
    }
    start = index + 1;
    return [[nodes[index], nextNode]];
  });
};

/** Both languages come from the same templates, so the words can be copied over one by one. */
const copyWords = (current: Node, next: Node): void => {
  if (current instanceof Text) {
    if (current.data !== next.textContent) {
      current.data = next.textContent ?? '';
    }
    return;
  }
  if (!(current instanceof Element) || !(next instanceof Element) || isSkipped(current)) {
    return;
  }
  TEXT_ATTRIBUTES.forEach((name) => {
    const value = next.getAttribute(name);
    if (value !== null && value !== current.getAttribute(name)) {
      current.setAttribute(name, value);
    }
  });
  pairNodes(current, next).forEach(([node, nextNode]) => copyWords(node, nextNode));
};

const getMeta = (page: Document, name: string): Element | null => page.head.querySelector(`meta[name="${name}"]`);

const showPage = (next: Document, address: URL): void => {
  copyWords(document.body, next.body);
  const description = getMeta(document, 'description');
  const nextDescription = getMeta(next, 'description');
  if (description && nextDescription) {
    copyWords(description, nextDescription);
  }
  document.title = next.title;
  document.documentElement.lang = next.documentElement.lang;
  // The editor's router replaces this method on the page's history, and would open the editor again
  History.prototype.replaceState.call(window.history, window.history.state, '', address);
  document.dispatchEvent(new Event(LANGUAGE_EVENT));
};

const MAX_WAIT_MS = 15_000;
let isSwitching = false;

/** Changes the words in place, so nothing that is open or half done is lost. */
const switchLanguage = async (link: HTMLAnchorElement): Promise<void> => {
  if (isSwitching) {
    return;
  }
  isSwitching = true;
  showProgress();
  const address = new URL(link.href);
  const wanted = link.dataset.langSwitch;
  try {
    const response = await fetch(address, { cache: 'no-store', signal: AbortSignal.timeout(MAX_WAIT_MS) });
    const next = new DOMParser().parseFromString(await response.text(), 'text/html');
    if (!response.ok || next.documentElement.lang !== wanted) {
      throw new Error('The page did not come back in the other language.');
    }
    showPage(next, address);
  } catch {
    // Offline, most likely. Staying in the old language beats losing the page.
    const page: Window & { saveLanguage?: (lang: string) => void } = window;
    page.saveLanguage?.(document.documentElement.lang);
  } finally {
    hideProgress();
    isSwitching = false;
  }
};

export const initLanguageSwitch = (): void => {
  // Runs before the page's other listeners, which would load the page behind the link
  document.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-lang-switch]') : null;
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      void switchLanguage(link);
    },
    true,
  );
};
