import { range } from 'lodash-es';
import { arrive, ARRIVE } from '@/lib/motion';
import { OPEN_MS } from '@/lib/openMotion';
import { prefersLessMotion } from '@/lib/preferences';
import type { Painter } from '@/lib/videoEditor/painter';

const OPENING = 'data-video-opening';
const PIECES = 28;
const PIECE_COLORS = ['#2f6b46', '#9cc4a8', '#f2b632', '#fcfcf8'];

/** The same painter, which also says whenever a picture is on the screen. */
export const tellWhenPainted = (painter: Painter, onPainted: () => void): Painter => ({
  ...painter,
  paint: (...values) => {
    painter.paint(...values);
    onPainted();
  },
  paintCell: (...values) => {
    painter.paintCell(...values);
    onPainted();
  },
  compose: (...values) => {
    painter.compose(...values);
    onPainted();
  },
});

/** Grows the preview out of the video's picture in the list, or out of the middle when it wasn't there. */
export const growFrom = (frame: HTMLElement, place: DOMRect | null): (() => void) | undefined => {
  const to = frame.getBoundingClientRect();
  if (prefersLessMotion() || to.width === 0) {
    return;
  }
  if (!place) {
    arrive(frame, { opacity: 0, transform: 'scale(0.86)' }, { duration: 480 });
    return;
  }
  // The picture in the list has empty space around it when the video is tall or square
  const scale = Math.min(place.width / to.width, place.height / to.height);
  const x = place.left + place.width / 2 - (to.left + to.width / 2);
  const y = place.top + place.height / 2 - (to.top + to.height / 2);
  const root = document.documentElement;
  // Lets it fly over everything else
  root.setAttribute(OPENING, '');
  const land = () => root.removeAttribute(OPENING);
  const flight = frame.animate([{ transform: `translate(${x}px, ${y}px) scale(${scale})` }, { transform: 'none' }], { duration: OPEN_MS, easing: ARRIVE });
  flight.finished.then(land, land);
  return () => {
    flight.cancel();
    land();
  };
};

/** The finished video comes forward, with a little confetti from behind it. */
export const celebrate = (video: HTMLElement): (() => void) | undefined => {
  if (prefersLessMotion()) {
    return;
  }
  arrive(video, { opacity: 0, transform: 'scale(0.9)' }, { duration: 520 });
  const { left, top, width } = video.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.className = 'pointer-events-none fixed inset-0 z-[80] overflow-hidden';
  const falls = range(PIECES).map((index) => {
    const piece = document.createElement('span');
    const size = 6 + Math.random() * 5;
    Object.assign(piece.style, {
      position: 'absolute',
      left: `${left + width / 2}px`,
      top: `${Math.max(40, top)}px`,
      width: `${size}px`,
      height: `${size * 1.6}px`,
      borderRadius: '1px',
      background: PIECE_COLORS[index % PIECE_COLORS.length],
    });
    layer.append(piece);
    const x = (index / (PIECES - 1) - 0.5) * Math.min(width * 1.3, 620);
    const rise = 40 + Math.random() * 110;
    const turn = (Math.random() - 0.5) * 900;
    return piece.animate(
      [
        { transform: 'translate(0, 0) scale(0.4)', opacity: 0, easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)' },
        { transform: `translate(${x * 0.8}px, ${-rise}px) rotate(${turn / 2}deg)`, opacity: 1, offset: 0.3, easing: 'cubic-bezier(0.4, 0, 0.8, 0.6)' },
        { transform: `translate(${x}px, ${170 + Math.random() * 160}px) rotate(${turn}deg)`, opacity: 0 },
      ],
      { duration: 1300 + Math.random() * 500, delay: 140 + Math.random() * 90, fill: 'both' },
    );
  });
  document.body.append(layer);
  const clean = () => layer.remove();
  void Promise.allSettled(falls.map(({ finished }) => finished)).then(clean);
  return clean;
};
