import { useEffect, useRef } from 'react';
import { countShown, drawTitle, getApart, getAwayOf, getMotionOf, getTitleMotion, hasTitleFonts, loadTitleFonts } from '@/lib/videoEditor/titles';
import type { TitleText } from '@/lib/videoEditor/types';
import { prefersLessMotion } from '@/lib/preferences';
import { cn } from '@/lib/utils';

interface TitlePreviewProps {
  text: TitleText;
  /** Shows how it comes in or goes away, again and again. */
  moves?: 'start' | 'end';
  className?: string;
}

/** Seconds of a title in the preview. */
const LENGTH = 3.4;
/** What is shown of them. */
const ROUNDS = { start: { from: 0, to: 2.8 }, end: { from: LENGTH - 1.8, to: LENGTH + 0.35 } };
/** The frame it's drawn for, like a wide video. */
const FRAME = { width: 960, height: 540 };

/** A title in its own letters, the way it looks on the video. */
const TitlePreview = ({ text, moves, className }: TitlePreviewProps) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    let frame = 0;
    let isGone = false;
    let isInView = false;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const isMoving = moves !== undefined && !prefersLessMotion();
    const motion = isMoving && moves === 'start' ? getMotionOf(text) : 'none';
    const away = isMoving && moves === 'end' ? getAwayOf(text) : 'cut';
    let drawn: { shown: number | undefined; apart: number | undefined; title: ReturnType<typeof drawTitle> } | null = null;
    let fit = 1;
    const measure = () => {
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      const title = drawTitle(text, FRAME.width, FRAME.height);
      fit = title ? Math.min((canvas.width * 0.94) / title.canvas.width, (canvas.height * 0.94) / title.canvas.height, canvas.width / 420) : 1;
    };
    const draw = (seconds: number) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (seconds > LENGTH) {
        return;
      }
      const shown = countShown(text, motion, seconds, LENGTH);
      const apart = getApart(motion, seconds, LENGTH);
      if (!drawn || drawn.shown !== shown || drawn.apart !== apart) {
        drawn = { shown, apart, title: drawTitle(text, FRAME.width, FRAME.height, shown, apart) };
      }
      if (!drawn.title) {
        return;
      }
      const { opacity, zoom, down, across, soft } = getTitleMotion(text, motion, away, seconds, LENGTH);
      const { width, height } = drawn.title.canvas;
      context.globalAlpha = opacity;
      // Safari has no blur inside of a canvas
      canvas.style.filter = soft > 0 ? `blur(${(soft * FRAME.height * fit) / 2 / scale}px)` : '';
      context.drawImage(drawn.title.canvas, canvas.width / 2 - (width * fit * zoom) / 2 + across * canvas.width, canvas.height / 2 - (height * fit * zoom) / 2 + down * FRAME.height * fit, width * fit * zoom, height * fit * zoom);
      context.globalAlpha = 1;
    };
    const begin = () => {
      cancelAnimationFrame(frame);
      drawn = null;
      measure();
      if (!isMoving || !isInView) {
        draw(LENGTH / 2);
        return;
      }
      const { from, to } = ROUNDS[moves];
      const began = performance.now();
      const step = () => {
        draw(from + (((performance.now() - began) / 1000) % (to - from)));
        frame = requestAnimationFrame(step);
      };
      step();
    };
    const load = () => {
      if (!hasTitleFonts(text)) {
        void loadTitleFonts(text).then(() => !isGone && begin());
      }
    };
    begin();
    // Many of them move at once, so the ones nobody sees rest, and don't load their letters yet
    const observer = new IntersectionObserver(([entry]) => {
      isInView = entry.isIntersecting;
      begin();
      if (isInView) {
        load();
      }
    });
    if (moves) {
      observer.observe(canvas);
    } else {
      load();
    }
    return () => {
      isGone = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [moves, text]);

  return <canvas ref={ref} aria-hidden className={cn('block w-full', className)} />;
};

export default TitlePreview;
