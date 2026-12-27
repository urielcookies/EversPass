import { useEffect, useRef } from 'react';
import { countShown, drawTitle, getMotionOf, getTitleMotion, hasTitleFonts, loadTitleFonts } from '@/lib/videoEditor/titles';
import type { TitleText } from '@/lib/videoEditor/types';
import { prefersLessMotion } from '@/lib/preferences';
import { cn } from '@/lib/utils';

interface TitlePreviewProps {
  text: TitleText;
  /** Shows how it comes in, again and again. */
  isMoving?: boolean;
  className?: string;
}

/** Seconds of a title in the preview, and how long it stays away between two rounds. */
const LENGTH = 3.4;
const PAUSE = 0.35;
/** The frame it's drawn for, like a wide video. */
const FRAME = { width: 960, height: 540 };

/** A title in its own letters, the way it looks on the video. */
const TitlePreview = ({ text, isMoving = false, className }: TitlePreviewProps) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    let frame = 0;
    let isGone = false;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    const motion = isMoving && !prefersLessMotion() ? getMotionOf(text) : 'none';
    let drawn: { shown: number | undefined; title: ReturnType<typeof drawTitle> } | null = null;
    const whole = () => drawTitle(text, FRAME.width, FRAME.height);
    let fit = 1;
    const measure = () => {
      const title = whole();
      fit = title ? Math.min((canvas.width * 0.94) / title.canvas.width, (canvas.height * 0.94) / title.canvas.height, canvas.width / 420) : 1;
    };
    const draw = (seconds: number) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (seconds > LENGTH) {
        return;
      }
      const shown = countShown(text, motion, seconds, LENGTH);
      if (!drawn || drawn.shown !== shown) {
        drawn = { shown, title: drawTitle(text, FRAME.width, FRAME.height, shown) };
      }
      if (!drawn.title) {
        return;
      }
      const { opacity, zoom, down, across } = getTitleMotion(motion, seconds, LENGTH);
      const { width, height } = drawn.title.canvas;
      context.globalAlpha = opacity;
      context.drawImage(drawn.title.canvas, canvas.width / 2 - (width * fit * zoom) / 2 + across * canvas.width, canvas.height / 2 - (height * fit * zoom) / 2 + down * FRAME.height * fit, width * fit * zoom, height * fit * zoom);
      context.globalAlpha = 1;
    };
    const begin = () => {
      cancelAnimationFrame(frame);
      drawn = null;
      measure();
      if (motion === 'none') {
        draw(LENGTH / 2);
        return;
      }
      const from = performance.now();
      const step = () => {
        draw(((performance.now() - from) / 1000) % (LENGTH + PAUSE));
        frame = requestAnimationFrame(step);
      };
      step();
    };
    begin();
    if (!hasTitleFonts(text.design)) {
      void loadTitleFonts(text.design).then(() => !isGone && begin());
    }
    return () => {
      isGone = true;
      cancelAnimationFrame(frame);
    };
  }, [isMoving, text]);

  return <canvas ref={ref} aria-hidden className={cn('block w-full', className)} />;
};

export default TitlePreview;
