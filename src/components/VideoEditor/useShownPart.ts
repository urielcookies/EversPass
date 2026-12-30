import { useEffect, useRef, useState } from 'react';
import { prefersLessMotion } from '@/lib/preferences';

/** How far down a section still counts as the one on top. */
const NEAR_TOP = 48;
/** Without another scroll event for this long, the scrolling is over. */
const STILL_AFTER = 160;

const getValues = () => document.querySelector<HTMLElement>('[data-video-values]');
const getSections = (values: HTMLElement) => [...values.querySelectorAll<HTMLElement>('[data-part]')];

/** Which values are on top at the right, so their tool can stay lit. */
export const useShownPart = (/** Changes when other values show. */ shown: string | null, /** What was on top the last time. */ start?: string) => {
  const [part, setPart] = useState<string | null>(null);
  /** The sections on the way to the asked one don't count. */
  const waitRef = useRef(0);

  const startRef = useRef(start);

  const look = () => {
    const values = getValues();
    if (!values) {
      return;
    }
    const top = values.getBoundingClientRect().top + NEAR_TOP;
    const sections = getSections(values);
    const last = sections.findLast((section) => section.getBoundingClientRect().top <= top) ?? sections[0];
    setPart(last?.dataset.part ?? null);
  };

  const waitForStill = () => {
    window.clearTimeout(waitRef.current);
    waitRef.current = window.setTimeout(() => {
      waitRef.current = 0;
      look();
    }, STILL_AFTER);
  };

  useEffect(() => {
    if (!shown || waitRef.current) {
      return;
    }
    const values = getValues();
    const section = values && startRef.current && getSections(values).find(({ dataset }) => dataset.part === startRef.current);
    if (section) {
      section.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    startRef.current = undefined;
    look();
  }, [shown]);
  useEffect(() => () => window.clearTimeout(waitRef.current), []);

  return {
    part: shown ? part : null,
    onScroll: () => (waitRef.current ? waitForStill() : look()),
    /** Puts the first of these that is there on top. */
    show: (parts: readonly string[]) => {
      const values = getValues();
      const section = values && parts.map((name) => getSections(values).find(({ dataset }) => dataset.part === name)).find(Boolean);
      if (!section) {
        return;
      }
      setPart(section.dataset.part ?? null);
      waitForStill();
      section.scrollIntoView({ block: 'start', behavior: prefersLessMotion() ? 'auto' : 'smooth' });
    },
  };
};
