import { useEffect, useRef } from 'react';
import { usePageText } from '@/i18n/usePageText';

/** Where the numbers come from, and how large the graph is. */
const COLUMNS = 160;
const ROWS = 90;
const HEIGHT = 100;
const EVERY_MS = 120;
/** How much brighter a point gets for each pixel there. */
const GAIN = 26;

/** Shows how bright each part of the picture is, from left to right, for red, green and blue. */
const Scope = ({ getCanvas }: { getCanvas: () => HTMLCanvasElement | null }) => {
  const { t } = usePageText();
  const graphRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const small = document.createElement('canvas');
    Object.assign(small, { width: COLUMNS, height: ROWS });
    const reader = small.getContext('2d', { willReadFrequently: true });
    const graph = graphRef.current?.getContext('2d');
    const timer = window.setInterval(() => {
      const canvas = getCanvas();
      if (!canvas || !reader || !graph || document.hidden) {
        return;
      }
      reader.drawImage(canvas, 0, 0, COLUMNS, ROWS);
      const { data } = reader.getImageData(0, 0, COLUMNS, ROWS);
      const image = graph.createImageData(COLUMNS, HEIGHT);
      for (let index = 0; index < data.length; index += 4) {
        const column = (index / 4) % COLUMNS;
        for (let color = 0; color < 3; color += 1) {
          const row = HEIGHT - 1 - Math.round((data[index + color] / 255) * (HEIGHT - 1));
          image.data[(row * COLUMNS + column) * 4 + color] += GAIN;
        }
      }
      for (let index = 3; index < image.data.length; index += 4) {
        image.data[index] = 255;
      }
      graph.putImageData(image, 0, 0);
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [getCanvas]);

  return (
    <div className="relative">
      <canvas ref={graphRef} width={COLUMNS} height={HEIGHT} role="img" aria-label={t('How bright each part of the picture is')} className="h-28 w-full rounded bg-black [[data-wide-color]_&]:h-[5.5rem]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-col justify-between px-1 py-0.5 text-[10px] leading-none text-white/60">
        <span>100</span>
        <span>50</span>
        <span>0</span>
      </div>
    </div>
  );
};

export default Scope;
