import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useSoftly } from '@/lib/motion';
import { cn } from '@/lib/utils';

/** Marks the pressed button of a row, and slides over when another one is pressed. Its place and size are in --marker variables. */
export const SlidingMarker = ({ className }: { className: string }) => {
  const ref = useRef<HTMLSpanElement>(null);

  // After every change, because other words make the buttons wider too
  useLayoutEffect(() => {
    const marker = ref.current;
    const row = marker?.parentElement;
    if (!marker || !row) {
      return;
    }
    const place = () => {
      const button = row.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
      // On computers the pressed one can be hidden
      marker.hidden = !button || button.offsetWidth === 0;
      if (button) {
        const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = button;
        Object.entries({ x: offsetLeft, y: offsetTop, width: offsetWidth, height: offsetHeight }).forEach(([name, value]) =>
          marker.style.setProperty(`--marker-${name}`, `${value}px`),
        );
      }
    };
    place();
    // It starts where it belongs, and only slides from then on
    const frame = requestAnimationFrame(() => marker.setAttribute('data-ready', ''));
    const observer = new ResizeObserver(place);
    observer.observe(row);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  return <span ref={ref} aria-hidden className={cn('sliding-marker pointer-events-none absolute left-0', className)} />;
};

/** A message over the preview that drops in, and leaves the way it came. */
export const DropIn = ({ children }: { children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useSoftly(ref, { from: { opacity: 0, transform: 'translateY(-14px) scale(0.96)' } });
  return (
    <div ref={ref} className="flex max-w-full justify-center">
      {children}
    </div>
  );
};
