import { useEffect, useMemo, useRef, useState, type PointerEvent, type Ref } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { FURTHEST, getLargestLayer, getLayerSize, NO_LINES, SMALLEST_LAYER, stickToLines } from '@/lib/videoEditor/layerBox';
import { getFont } from '@/lib/videoEditor/fonts';
import { getBackingOf, getDesignOf, hasTitleFonts, loadTitleFonts } from '@/lib/videoEditor/titles';
import type { Clip, Media, Place, TitleText } from '@/lib/videoEditor/types';
import type { WrittenTitle } from './Guide';
import MoveStage, { useStageNumbers } from './MoveStage';

interface LayerBoxProps {
  clip: Clip;
  media: Media | undefined;
  /** The frame's width divided by its height. */
  ratio: number;
  onChange: (place: Place) => void;
  onDone: () => void;
  /** A double tap on a title changes its words. */
  onEdit: (() => void) | null;
  /** A tap writes the title right here. */
  written?: WrittenTitle;
}

/** A finger that moves less than this, in pixels, only tapped. */
const TAP = 10;
/** How wide a title gets, as a part of the frame's width. */
const WIDEST = 0.88;
/** The room around the letters of a title, as parts of the frame's short side. */
const PADDING = { box: 0.032, other: 0.05 };
/** It snaps to straight within these degrees. */
const STRAIGHT = 4;

/** The canvas draws the letters. This one is invisible over them, so the cursor is where the next letter goes. */
const TitleField = ({ ref, written, text, scale, ratio }: { ref: Ref<HTMLTextAreaElement>; written: WrittenTitle; text: TitleText; scale: number; ratio: number }) => {
  const { t } = usePageText();
  const { title: line, align } = getDesignOf(text);
  const widest = WIDEST * Math.max(1, ratio);
  const padding = getBackingOf(text) === 'box' ? PADDING.box : PADDING.other;
  const size = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) {
      return line.size;
    }
    context.font = getFont(line, 100);
    const words = (line.isUpper ? text.title.toLocaleUpperCase() : text.title).split(/\s+/);
    const longest = Math.max(...words.map((word) => context.measureText(word).width / 100 + line.spacing * Math.max(0, word.length - 1)));
    return Math.min(line.size, widest / longest);
  }, [line, text.title, widest]);
  const [weight, , ...family] = getFont(line, 1).split(' ');
  return (
    <textarea
      ref={ref}
      value={written.value}
      onChange={(event) => written.onChange(event.target.value)}
      placeholder={written.placeholder}
      aria-label={t('Title')}
      maxLength={120}
      autoComplete="off"
      spellCheck={false}
      className="pointer-events-none absolute inset-y-0 resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent caret-amber-400 placeholder:text-white/70 focus:outline-none"
      style={{
        // As wide as a title gets, or its lines would break somewhere else. The last bit is for rounding
        width: `${(widest + 2 * line.spacing * size + 0.002) * 100 * scale}cqmin`,
        ...(align === 'left' ? { left: `${padding * 100 * scale}cqmin` } : { left: '50%', transform: 'translateX(-50%)', paddingLeft: `${line.spacing * size * 100 * scale}cqmin` }),
        paddingTop: `${padding * 100 * scale}cqmin`,
        font: `${weight} ${size * 100 * scale}cqmin/1.12 ${family.join(' ')}`,
        letterSpacing: `${line.spacing}em`,
        textAlign: align === 'left' ? 'left' : 'center',
        textTransform: line.isUpper ? 'uppercase' : 'none',
      }}
    />
  );
};

/** The frame around what's selected on top of the video, to move it and change its size. */
const LayerBox = ({ clip, media, ratio, onChange, onDone, onEdit, written }: LayerBoxProps) => {
  const { t } = usePageText();
  const frameRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const pressedRef = useRef<{ x: number; y: number } | null>(null);
  const isTapRef = useRef(false);
  const dragRef = useRef<{ kind: 'move' | 'size'; x: number; y: number; place: Place; distance: number } | null>(null);
  /** Two fingers change its size and turn it. */
  const pinchRef = useRef<{ points: Map<number, { x: number; y: number }>; from: { distance: number; angle: number; place: Place } | null }>({ points: new Map(), from: null });
  const [isMoving, setIsMoving] = useState(false);
  /** What changes right now. A tap changes nothing. */
  const [changing, setChanging] = useState<'place' | 'shape' | null>(null);
  const { getPlace, getShape } = useStageNumbers();
  const [lines, setLines] = useState(NO_LINES);
  const [hasFonts, setHasFonts] = useState(false);
  const { place, text } = clip;

  useEffect(() => {
    if (text) {
      setHasFonts(hasTitleFonts(text));
      void loadTitleFonts(text).then(() => setHasFonts(true));
    }
    // Only these say which letters it has
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text?.design, text?.font]);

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

  const getPinch = () => {
    const [one, two] = [...pinchRef.current.points.values()];
    return { distance: Math.max(0.01, Math.hypot((two.x - one.x) * ratio, two.y - one.y)), angle: (Math.atan2(two.y - one.y, (two.x - one.x) * ratio) * 180) / Math.PI };
  };

  const start = (event: PointerEvent<HTMLElement>, kind: 'move' | 'size') => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = getPoint(event);
    pressedRef.current = kind === 'move' ? { x: event.clientX, y: event.clientY } : null;
    isTapRef.current = false;
    setIsMoving(true);
    pinchRef.current.points.set(event.pointerId, point);
    if (pinchRef.current.points.size === 2) {
      pinchRef.current.from = { ...getPinch(), place };
      dragRef.current = null;
      return;
    }
    dragRef.current = { kind, ...point, place, distance: Math.max(0.01, getDistance(point, place)) };
  };

  const move = (event: PointerEvent) => {
    const drag = dragRef.current;
    const { points, from } = pinchRef.current;
    if (points.has(event.pointerId)) {
      points.set(event.pointerId, getPoint(event));
    }
    if (from && points.size === 2) {
      const now = getPinch();
      const turned = ((((from.place.turn + now.angle - from.angle + 180) % 360) + 360) % 360) - 180;
      const turn = Math.abs(turned) < STRAIGHT ? 0 : Math.round(turned);
      if (turn === 0 && place.turn !== 0) {
        navigator.vibrate?.(8);
      }
      setChanging('shape');
      onChange({ ...from.place, size: clamp((from.place.size * now.distance) / from.distance, SMALLEST_LAYER, getLargestLayer(clip)), turn });
      return;
    }
    if (!drag) {
      return;
    }
    const pressed = pressedRef.current;
    if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < TAP) {
      return;
    }
    pressedRef.current = null;
    const point = getPoint(event);
    setChanging(drag.kind === 'size' ? 'shape' : 'place');
    if (drag.kind === 'size') {
      onChange({ ...place, size: clamp((drag.place.size * getDistance(point, place)) / drag.distance, SMALLEST_LAYER, getLargestLayer(clip)) });
      return;
    }
    const x = clamp(drag.place.x + point.x - drag.x, ...FURTHEST);
    const y = clamp(drag.place.y + point.y - drag.y, ...FURTHEST);
    const next = stickToLines({ ...place, x, y }, size, ratio);
    if ((next.lines.x !== null && next.lines.x !== lines.x) || (next.lines.y !== null && next.lines.y !== lines.y)) {
      navigator.vibrate?.(8);
    }
    setLines(next.lines);
    onChange(next.place);
  };

  const end = (event: PointerEvent) => {
    isTapRef.current = pressedRef.current !== null && event.type === 'pointerup';
    pressedRef.current = null;
    pinchRef.current.points.delete(event.pointerId);
    const wasPinching = pinchRef.current.from !== null;
    if (pinchRef.current.points.size === 0) {
      pinchRef.current.from = null;
      setIsMoving(false);
      setChanging(null);
    }
    if (dragRef.current || (wasPinching && pinchRef.current.points.size === 0)) {
      dragRef.current = null;
      setLines(NO_LINES);
      onDone();
    }
  };

  const getCorners = () => {
    const angle = (place.turn * Math.PI) / 180;
    const [across, down] = [(size.width * ratio) / 2, size.height / 2];
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([toX, toY]) => ({
      x: place.x + (toX * across * Math.cos(angle) - toY * down * Math.sin(angle)) / ratio,
      y: place.y + toX * across * Math.sin(angle) + toY * down * Math.cos(angle),
    }));
  };

  return (
    <div ref={frameRef} className="pointer-events-none absolute inset-0 [container-type:size]">
      <MoveStage isOn={changing !== null} frameRef={frameRef} corners={getCorners()} numbers={changing === 'shape' ? getShape(place.size, place.turn) : getPlace(place.x - 0.5, place.y - 0.5)} />
      {isMoving && ratio < 0.7 && (
        <>
          {/* Where Reels, TikTok and Shorts put their own names and buttons */}
          {['inset-x-0 top-0 h-[11%]', 'inset-x-0 bottom-0 h-[20%]', 'bottom-[20%] right-0 h-[34%] w-[15%]'].map((area) => (
            <span key={area} aria-hidden className={`absolute bg-black/45 ${area}`} />
          ))}
          <span className="absolute inset-x-0 bottom-0 grid h-[20%] place-items-center px-3 text-center text-xs font-medium text-white">{t('Apps cover the dark parts with buttons')}</span>
        </>
      )}
      {lines.x !== null && <span aria-hidden data-guide-line="x" className="absolute inset-y-0 w-px bg-amber-400" style={{ left: `${lines.x * 100}%` }} />}
      {lines.y !== null && <span aria-hidden data-guide-line="y" className="absolute inset-x-0 h-px bg-amber-400" style={{ top: `${lines.y * 100}%` }} />}
      <div
        role="group"
        aria-label={t('Drag to move it')}
        onPointerDown={(event) => start(event, 'move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        // After a touch the browser also sends a mouse press, which would take the cursor out of the title again
        onMouseDown={(event) => written && event.preventDefault()}
        onClick={() => {
          if (isTapRef.current) {
            fieldRef.current?.focus();
          }
        }}
        onDoubleClick={() => onEdit?.()}
        // A mouse would also select text, and the next drag would move that instead. Not while writing, or Safari can't type in it
        className={`pointer-events-auto absolute cursor-move touch-none border-2 border-amber-400 ${written ? '' : 'select-none'}`}
        style={{
          left: `${place.x * 100}%`,
          top: `${place.y * 100}%`,
          width: `${size.width * 100}%`,
          height: `${size.height * 100}%`,
          transform: `translate(-50%, -50%) rotate(${place.turn}deg)`,
        }}
      >
        {written && text && <TitleField ref={fieldRef} written={written} text={text} scale={place.size} ratio={ratio} />}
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
