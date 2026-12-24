import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MoveHorizontal } from 'lucide-react';
import { decodeFull } from '@/lib/editor/exportImage';
import { isRawImage, type EditorImage } from '@/lib/editor/rawDecoder';
import { createRenderer, type EditorRenderer, type Region } from '@/lib/editor/renderer';
import type { Adjustments } from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import { useZoom, type Size } from './useZoom';

interface EditorCanvasProps {
  file: Blob;
  image: EditorImage;
  photoSize: Size;
  adjustments: Adjustments;
  isComparing: boolean;
  onMessage: (message: string) => void;
}

const KEYBOARD_STEP = 0.05;
const DETAIL_DELAY_MS = 80;
const DETAIL_PADDING = 0.1;
const MAX_DETAIL_EDGE = 6000;
const MAX_PHONE_PIXELS = 40_000_000;

const clampShare = (value: number): number => Math.min(1, Math.max(0, value));

const getRegion = (start: number, end: number, size: number): { start: number; length: number } => {
  const padding = (end - start) * DETAIL_PADDING;
  const from = Math.floor(clampShare(start - padding) * size);
  const to = Math.ceil(clampShare(end + padding) * size);
  return { start: from, length: Math.max(1, to - from) };
};

const isTooLargeForPhone = ({ width, height }: Size): boolean =>
  window.matchMedia('(pointer: coarse)').matches && width * height > MAX_PHONE_PIXELS;

const EditorCanvas = ({
  file,
  image,
  photoSize,
  adjustments,
  isComparing,
  onMessage,
}: EditorCanvasProps) => {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const detailCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<EditorRenderer | null>(null);
  const detailRendererRef = useRef<EditorRenderer | null>(null);
  const detailRegionRef = useRef<Region | null>(null);
  const renderDetailRef = useRef<() => void>(() => undefined);

  const [contextVersion, setContextVersion] = useState(0);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [split, setSplit] = useState(0.5);
  const [full, setFull] = useState<EditorImage | null>(null);
  // Kept after zooming out, so zooming back in doesn't decode the photo again.
  const [detailFile, setDetailFile] = useState<Blob | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  const handleSplitDrag = (clientX: number) => {
    const bounds = surfaceRef.current?.getBoundingClientRect();
    if (bounds) {
      setSplit(clampShare((clientX - bounds.left - visibleLeft) / visibleWidth));
    }
  };

  const { layout, zoom, isFit, zoomToFit, zoomToActual, surfaceHandlers } = useZoom({
    surfaceRef,
    photo: photoSize,
    container,
    onDrag: isComparing ? handleSplitDrag : null,
  });

  const visibleLeft = Math.max(0, layout.left);
  const visibleTop = Math.max(0, layout.top);
  const visibleWidth = Math.min(container.width, layout.left + layout.width) - visibleLeft;
  const visibleHeight = Math.min(container.height, layout.top + layout.height) - visibleTop;

  // The line keeps its place on screen while zooming, so find the photo position underneath it.
  const originalShare = isComparing
    ? clampShare((visibleLeft + split * visibleWidth - layout.left) / layout.width)
    : 0;

  const needsDetail = image.width < photoSize.width && zoom > (image.width / photoSize.width) * 1.05;

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      return;
    }

    const observer = new ResizeObserver(([entry]) => {
      setContainer({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setSplit(0.5);
  }, [image, isComparing]);

  // Phones drop the GPU context when the tab is in the background, so rebuild it on return.
  useEffect(() => {
    const canvases = [canvasRef.current, detailCanvasRef.current];
    const handleLost = (event: Event) => event.preventDefault();
    const handleRestored = () => setContextVersion((version) => version + 1);
    canvases.forEach((canvas) => {
      canvas?.addEventListener('webglcontextlost', handleLost);
      canvas?.addEventListener('webglcontextrestored', handleRestored);
    });

    return () => {
      canvases.forEach((canvas) => {
        canvas?.removeEventListener('webglcontextlost', handleLost);
        canvas?.removeEventListener('webglcontextrestored', handleRestored);
      });
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    try {
      const renderer = createRenderer(canvas);
      renderer.setImage(image);
      rendererRef.current = renderer;
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'The editor could not start.');
    }

    return () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, [image, contextVersion, onMessage]);

  useEffect(() => {
    rendererRef.current?.render(adjustments, originalShare);
  }, [image, adjustments, originalShare, contextVersion]);

  useEffect(() => {
    if (needsDetail) {
      setDetailFile(file);
    }
  }, [file, needsDetail]);

  useEffect(() => {
    if (detailFile !== file) {
      return;
    }
    if (isTooLargeForPhone(photoSize)) {
      onMessage("This photo is too large to show in full detail on this device. Downloads aren't affected.");
      return;
    }

    let isCurrent = true;
    let loaded: EditorImage | null = null;
    setIsLoadingDetail(true);
    decodeFull(file)
      .then((result) => {
        if (!isCurrent) {
          result.close();
          return;
        }
        loaded = result;
        setFull(result);
      })
      .catch(() => {
        if (isCurrent) {
          onMessage("Full detail couldn't be loaded, so you're seeing the normal preview.");
        }
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoadingDetail(false);
        }
      });

    return () => {
      isCurrent = false;
      loaded?.close();
      setFull(null);
      setIsLoadingDetail(false);
    };
  }, [file, detailFile, onMessage, photoSize]);

  const renderDetail = useCallback(() => {
    const region = detailRegionRef.current;
    if (region && full) {
      detailRendererRef.current?.render(
        adjustments,
        clampShare((originalShare * full.width - region.x) / region.width),
      );
    }
  }, [adjustments, full, originalShare]);

  useEffect(() => {
    renderDetailRef.current = renderDetail;
    renderDetail();
  }, [renderDetail]);

  useEffect(() => {
    const canvas = detailCanvasRef.current;
    if (!canvas || !full) {
      return;
    }

    try {
      detailRendererRef.current = createRenderer(canvas);
    } catch {
      onMessage("Full detail couldn't be loaded, so you're seeing the normal preview.");
    }

    return () => {
      detailRendererRef.current?.dispose();
      detailRendererRef.current = null;
      detailRegionRef.current = null;
      canvas.style.display = 'none';
    };
  }, [full, contextVersion, onMessage]);

  // Draws only the part of the full photo on screen, once zooming or dragging settles.
  useEffect(() => {
    if (!full || visibleWidth <= 0 || visibleHeight <= 0) {
      return;
    }
    if (!needsDetail) {
      if (detailCanvasRef.current) {
        detailCanvasRef.current.style.display = 'none';
      }
      return;
    }

    let isCurrent = true;
    const timer = window.setTimeout(async () => {
      const startX = (visibleLeft - layout.left) / layout.width;
      const startY = (visibleTop - layout.top) / layout.height;
      const horizontal = getRegion(startX, startX + visibleWidth / layout.width, full.width);
      const vertical = getRegion(startY, startY + visibleHeight / layout.height, full.height);
      const canvas = detailCanvasRef.current;
      if (!canvas) {
        return;
      }
      if (horizontal.length > MAX_DETAIL_EDGE || vertical.length > MAX_DETAIL_EDGE) {
        canvas.style.display = 'none';
        return;
      }

      const region: Region = {
        x: horizontal.start,
        y: vertical.start,
        width: horizontal.length,
        height: vertical.length,
      };
      const part = isRawImage(full)
        ? null
        : await createImageBitmap(full, region.x, region.y, region.width, region.height).catch(
            () => null,
          );
      if (!isCurrent || !detailRendererRef.current || (!part && !isRawImage(full))) {
        part?.close();
        return;
      }

      if (part) {
        detailRendererRef.current.setImage(part);
        part.close();
      } else if (isRawImage(full)) {
        detailRendererRef.current.setImage(full, region);
      }
      detailRegionRef.current = region;
      renderDetailRef.current();
      Object.assign(canvas.style, {
        display: 'block',
        left: `${(region.x / full.width) * 100}%`,
        top: `${(region.y / full.height) * 100}%`,
        width: `${(region.width / full.width) * 100}%`,
        height: `${(region.height / full.height) * 100}%`,
      });
    }, DETAIL_DELAY_MS);

    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [
    full,
    needsDetail,
    contextVersion,
    layout.left,
    layout.top,
    layout.width,
    layout.height,
    visibleLeft,
    visibleTop,
    visibleWidth,
    visibleHeight,
  ]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const step = event.key === 'ArrowLeft' ? -KEYBOARD_STEP : KEYBOARD_STEP;
      setSplit((current) => clampShare(current + step));
    }
  };

  const isActualSize = Math.abs(zoom - 1) < 0.005;
  const zoomButtonClass =
    'h-8 rounded px-2.5 text-xs font-medium text-white/80 hover:bg-white/15 hover:text-white aria-pressed:bg-white/20 aria-pressed:text-white';

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div
        ref={surfaceRef}
        {...surfaceHandlers}
        className={cn(
          'absolute inset-0 touch-none select-none',
          isComparing ? 'cursor-ew-resize' : !isFit && 'cursor-grab active:cursor-grabbing',
        )}
      >
        <div
          className="absolute"
          style={{ left: layout.left, top: layout.top, width: layout.width, height: layout.height }}
        >
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Photo preview"
            className="absolute inset-0 h-full w-full"
          />
          <canvas ref={detailCanvasRef} aria-hidden className="absolute" style={{ display: 'none' }} />
        </div>

        {isComparing && (
          <div
            role="slider"
            tabIndex={0}
            aria-label="Compare original and edited"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(split * 100)}
            onKeyDown={handleKeyDown}
            className="group pointer-events-none absolute focus:outline-none"
            style={{
              left: visibleLeft,
              top: visibleTop,
              width: visibleWidth,
              height: visibleHeight,
            }}
          >
            <span className="absolute left-2 top-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
              Original
            </span>
            <span className="absolute right-2 top-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
              Edited
            </span>
            <div
              className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_4px_rgba(0,0,0,0.6)]"
              style={{ left: `${split * 100}%` }}
            >
              <span className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-slate-900 shadow-md group-focus-visible:ring-2 group-focus-visible:ring-sky-500">
                <MoveHorizontal className="h-4 w-4" />
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-md bg-black/70 p-0.5">
        <span className="min-w-12 px-2 text-center text-xs tabular-nums text-white/80">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" onClick={zoomToFit} aria-pressed={isFit} className={zoomButtonClass}>
          Fit
        </button>
        <button
          type="button"
          onClick={() => zoomToActual()}
          aria-pressed={isActualSize}
          className={zoomButtonClass}
        >
          100%
        </button>
      </div>

      {isLoadingDetail && (
        <p
          role="status"
          className="absolute bottom-3 left-3 rounded-md bg-black/70 px-3 py-2 text-xs text-white"
        >
          Loading detail
        </p>
      )}
    </div>
  );
};

export default EditorCanvas;
