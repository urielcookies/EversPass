import { useEffect, useMemo, useRef } from 'react';
import { getTitlePlace } from '@/lib/videoEditor/layerBox';
import { countShown, drawTitle, getApart, getAwayOf, getMotionOf, getTitleMotion, hasTitleFonts, loadTitleFonts } from '@/lib/videoEditor/titles';
import type { Shape, TitleText } from '@/lib/videoEditor/types';
import { prefersLessMotion } from '@/lib/preferences';
import { cn } from '@/lib/utils';

interface TitlePreviewProps {
  text: TitleText;
  /** Shows how it comes in, again and again. */
  isMoving?: boolean;
  /** The video's own picture, to show the title at its real size and place. */
  picture?: HTMLCanvasElement | null;
  className?: string;
}

/** Seconds of a title in the preview, and how long it stays away between two rounds. */
const LENGTH = 3.4;
const PAUSE = 0.35;
/** The frame it's drawn for, like a wide video. */
const FRAME = { width: 960, height: 540 };
/** Enough for a picture in a window, in pixels. */
const LONGEST = 900;

/** A title in its own letters, the way it looks on the video. */
const TitlePreview = ({ text, isMoving = false, picture = null, className }: TitlePreviewProps) => {
  const ref = useRef<HTMLCanvasElement>(null);
  // The preview goes on changing, and this picture shouldn't
  const behind = useMemo(() => {
    const copy = document.createElement('canvas');
    if (!picture?.width) {
      return null;
    }
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    copy.width = Math.round(picture.width * scale);
    copy.height = Math.round(picture.height * scale);
    copy.getContext('2d')?.drawImage(picture, 0, 0, copy.width, copy.height);
    return copy;
  }, [picture]);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    let frame = 0;
    let isGone = false;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = behind?.width ?? Math.round(canvas.clientWidth * scale);
    canvas.height = behind?.height ?? Math.round(canvas.clientHeight * scale);
    const frameSize = behind ?? FRAME;
    const motion = isMoving && !prefersLessMotion() ? getMotionOf(text) : 'none';
    let drawn: { shown: number | undefined; apart: number | undefined; title: ReturnType<typeof drawTitle> } | null = null;
    const whole = () => drawTitle(text, frameSize.width, frameSize.height);
    let fit = 1;
    let middle = { x: 0.5, y: 0.5 };
    const measure = () => {
      if (behind) {
        const ratio = behind.width / behind.height;
        const shape: Shape = ratio > 1.1 ? 'landscape' : ratio < 0.9 ? 'portrait' : 'square';
        middle = getTitlePlace(text, shape);
        return;
      }
      const title = whole();
      fit = title ? Math.min((canvas.width * 0.94) / title.canvas.width, (canvas.height * 0.94) / title.canvas.height, canvas.width / 420) : 1;
    };
    const draw = (seconds: number) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (behind) {
        context.drawImage(behind, 0, 0);
      }
      if (seconds > LENGTH) {
        return;
      }
      const shown = countShown(text, motion, seconds, LENGTH);
      const apart = getApart(motion, seconds, LENGTH);
      if (!drawn || drawn.shown !== shown || drawn.apart !== apart) {
        drawn = { shown, apart, title: drawTitle(text, frameSize.width, frameSize.height, shown, apart) };
      }
      if (!drawn.title) {
        return;
      }
      const { opacity, zoom, down, across, soft } = getTitleMotion(motion, seconds, LENGTH, motion === 'none' ? 'cut' : getAwayOf(text));
      const { width, height } = drawn.title.canvas;
      context.globalAlpha = opacity;
      context.filter = soft > 0 ? `blur(${(soft * frameSize.height * fit) / 2}px)` : 'none';
      context.drawImage(drawn.title.canvas, canvas.width * middle.x - (width * fit * zoom) / 2 + across * canvas.width, canvas.height * middle.y - (height * fit * zoom) / 2 + down * frameSize.height * fit, width * fit * zoom, height * fit * zoom);
      context.globalAlpha = 1;
      context.filter = 'none';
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
  }, [behind, isMoving, text]);

  return <canvas ref={ref} aria-hidden className={cn('block', behind ? 'mx-auto max-h-[36dvh] max-w-full rounded-md' : 'w-full', className)} />;
};

export default TitlePreview;
