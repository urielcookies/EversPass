import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { prefersLessMotion } from '@/lib/preferences';

interface LogoLoaderProps {
  /** Read out by screen readers. */
  label: string;
  /** Turning it off lifts the ghost away, instead of just removing it. */
  isShown?: boolean;
  className?: string;
}

const VIEW_BOX = '9 3 46 58';
const BODY_PATH = 'M15 4H49Q54 4 54 9V50H10V9Q10 4 15 4ZM17 11V38H47V11Z';
/** One lobe of the hem and the gap after it, repeated far enough to slide by one without running out. */
const HEM_PATH = `M-15.8 48V54.5${'c2 6.5 6 6.5 8 0c1.6 -5 5 -5 6.6 0'.repeat(7)}V48Z`;

const LEAVE_MS = 340;
const BARELY_VISIBLE = 0.05;

/**
 * The logo's ghost, floating while something loads. It waits a moment first, so quick loads don't flash.
 * Each moving part is its own image, because those keep moving while the page is too busy to draw.
 */
const LogoLoader = ({ label, isShown = true, className }: LogoLoaderProps) => {
  const loaderRef = useRef<HTMLDivElement>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const [wasShown, setWasShown] = useState(isShown);
  if (wasShown !== isShown) {
    setWasShown(isShown);
    setIsLeaving(!isShown);
  }

  useEffect(() => {
    const loader = loaderRef.current;
    if (!isLeaving || !loader) {
      return;
    }
    const opacity = getComputedStyle(loader).opacity;
    const isStill = prefersLessMotion();
    if (isStill || Number(opacity) < BARELY_VISIBLE) {
      setIsLeaving(false);
      return;
    }
    const timing = { duration: LEAVE_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' } as const;
    const fade = loader.animate({ opacity: [opacity, '0'] }, timing);
    loader.firstElementChild?.animate({ transform: ['none', 'translateY(-72px) scale(0.8)'] }, timing);
    fade.onfinish = () => setIsLeaving(false);
    return () => fade.cancel();
  }, [isLeaving]);

  if (!isShown && !isLeaving) {
    return null;
  }

  return (
    <div ref={loaderRef} role="status" className={cn('logo-loader flex flex-col items-center text-sky-700 dark:text-sky-300', className)}>
      <div className="flex flex-col items-center">
        <span aria-hidden="true" className="logo-loader-ghost relative block aspect-[46/58] h-20">
          <svg viewBox={VIEW_BOX} fill="currentColor" className="absolute inset-0 size-full">
            <path fillRule="evenodd" d={BODY_PATH} />
          </svg>
          <span className="absolute left-[2.174%] top-[77.586%] h-[22.414%] w-[95.652%] overflow-hidden">
            <svg viewBox="-15.8 48 102.2 14" fill="currentColor" className="logo-loader-hem absolute left-[-58.636%] top-0 w-[232.273%] max-w-none">
              <path d={HEM_PATH} />
            </svg>
          </span>
          <span className="logo-loader-look absolute inset-0">
            <svg viewBox={VIEW_BOX} fill="currentColor" className="logo-loader-blink absolute inset-0 size-full origin-[50%_36.2%]">
              <circle cx="26.5" cy="24" r="3.7" />
              <circle cx="37.5" cy="24" r="3.7" />
            </svg>
          </span>
        </span>
        <span aria-hidden="true" className="logo-loader-shadow mt-3 h-1.5 w-12 rounded-full bg-slate-950/25 dark:bg-black/60" />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
};

export default LogoLoader;
