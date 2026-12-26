import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { getLayerSize } from '@/lib/videoEditor/layerBox';
import { hasTitleFonts, loadTitleFonts } from '@/lib/videoEditor/titles';
import type { Clip, Media, Place } from '@/lib/videoEditor/types';

interface LayerBoxProps {
  clip: Clip;
  media: Media | undefined;
  /** The frame's width divided by its height. */
  ratio: number;
  onChange: (place: Place) => void;
  onDone: () => void;
  /** A double tap on a title changes its words. */
  onEdit: (() => void) | null;
}

/** Sticks to the middle within this part of the frame. */
const STICKY = 0.015;
const SMALLEST = 0.05;
const LARGEST = 3;

/** The frame around what's selected on top of the video, to move it and change its size. */
const LayerBox = ({ clip, media, ratio, onChange, onDone, onEdit }: LayerBoxProps) => {
  const { t } = usePageText();
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ kind: 'move' | 'size'; x: number; y: number; place: Place; distance: number } | null>(null);
  const [isInMiddle, setIsInMiddle] = useState({ x: false, y: false });
  const [hasFonts, setHasFonts] = useState(false);
  const { place, text } = clip;
  const design = text?.design;

  useEffect(() => {
    if (design) {
      setHasFonts(hasTitleFonts(design));
      void loadTitleFonts(design).then(() => setHasFonts(true));
    }
  }, [design]);

  // The fonts change how wide a title is
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const size = useMemo(() => getLayerSize(clip, media, ratio), [clip, media, ratio, hasFonts]);
  if (!place || !size) {
    return null;
  }

  const getPoint = (event: PointerEvent) => {
    const { left, top, width, height } = frameRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };
    return { x: (event.clientX - left) / width, y: (event.clientY - top) / height };
  };
  const getDistance = ({ x, y }: { x: number; y: number }, from: Place) => Math.hypot((x - from.x) * ratio, y - from.y);

  const start = (event: PointerEvent<HTMLElement>, kind: 'move' | 'size') => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = getPoint(event);
    dragRef.current = { kind, ...point, place, distance: Math.max(0.01, getDistance(point, place)) };
  };

  const move = (event: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    const point = getPoint(event);
    if (drag.kind === 'size') {
      onChange({ ...place, size: clamp((drag.place.size * getDistance(point, place)) / drag.distance, SMALLEST, LARGEST) });
      return;
    }
    const x = clamp(drag.place.x + point.x - drag.x, 0, 1);
    const y = clamp(drag.place.y + point.y - drag.y, 0, 1);
    const middle = { x: Math.abs(x - 0.5) < STICKY, y: Math.abs(y - 0.5) < STICKY };
    if ((middle.x && !isInMiddle.x) || (middle.y && !isInMiddle.y)) {
      navigator.vibrate?.(8);
    }
    setIsInMiddle(middle);
    onChange({ ...place, x: middle.x ? 0.5 : x, y: middle.y ? 0.5 : y });
  };

  const end = () => {
    if (dragRef.current) {
      dragRef.current = null;
      setIsInMiddle({ x: false, y: false });
      onDone();
    }
  };

  return (
    <div ref={frameRef} className="pointer-events-none absolute inset-0">
      {isInMiddle.x && <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-amber-400" />}
      {isInMiddle.y && <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-amber-400" />}
      <div
        role="group"
        aria-label={t('Drag to move it')}
        onPointerDown={(event) => start(event, 'move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => onEdit?.()}
        className="pointer-events-auto absolute cursor-move touch-none border-2 border-amber-400"
        style={{
          left: `${place.x * 100}%`,
          top: `${place.y * 100}%`,
          width: `${size.width * 100}%`,
          height: `${size.height * 100}%`,
          transform: `translate(-50%, -50%) rotate(${place.turn}deg)`,
        }}
      >
        {['-left-3 -top-3 cursor-nwse-resize', '-right-3 -top-3 cursor-nesw-resize', '-bottom-3 -left-3 cursor-nesw-resize', '-bottom-3 -right-3 cursor-nwse-resize'].map((corner) => (
          <span
            key={corner}
            onPointerDown={(event) => start(event, 'size')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            className={`absolute h-6 w-6 touch-none after:absolute after:inset-[5px] after:rounded-full after:border-2 after:border-amber-400 after:bg-white ${corner}`}
          />
        ))}
      </div>
    </div>
  );
};

export default LayerBox;
