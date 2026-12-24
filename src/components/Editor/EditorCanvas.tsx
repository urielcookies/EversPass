import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { MoveHorizontal } from 'lucide-react';
import {
  getCropSize,
  getPhotoBounds,
  getRatio,
  getRotation,
  getSplitLine,
  type CropDraft,
} from '@/lib/editor/crop';
import { decodeFull } from '@/lib/editor/exportImage';
import { $histogram, measureHistogram } from '@/lib/editor/histogram';
import { isRawImage, type EditorImage } from '@/lib/editor/rawDecoder';
import { createRenderer, type EditorRenderer, type Region } from '@/lib/editor/renderer';
import type { Adjustments, Crop } from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import CropOverlay from './CropOverlay';
import { useZoom, type Size } from './useZoom';

interface EditorCanvasProps {
  file: Blob;
  image: EditorImage;
  photoSize: Size;
  adjustments: Adjustments;
  crop: Crop;
  /** Set while cropping, which shows the whole photo with the crop box on top. */
  cropDraft: CropDraft | null;
  onCropChange: (crop: Crop) => void;
  isComparing: boolean;
  isMarkingLost: boolean;
  /** Drawn on top of the photo, in place of the zoom buttons. */
  overlay?: ReactNode;
  onMessage: (message: string) => void;
}

const KEYBOARD_STEP = 0.05;
const DETAIL_DELAY_MS = 80;
const DETAIL_PADDING = 0.1;
const MAX_DETAIL_EDGE = 6000;
const MAX_PHONE_PIXELS = 40_000_000;
const CROP_PADDING = 28;

const clampShare = (value: number): number => Math.min(1, Math.max(0, value));

const getRegion = (start: number, end: number, size: number): { start: number; length: number } => {
  const padding = (end - start) * DETAIL_PADDING;
  const from = Math.floor(clampShare(start - padding) * size);
  const to = Math.ceil(clampShare(end + padding) * size);
  return { start: from, length: Math.max(1, to - from) };
};

const isTooLargeForPhone = ({ width, height }: Size): boolean =>
  window.matchMedia('(pointer: coarse)').matches && width * height > MAX_PHONE_PIXELS;

/** Fits the whole photo on screen, however it is turned. */
const getCropScale = (crop: Crop, photo: Size, container: Size): number => {
  const rotation = getRotation(crop);
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  return Math.max(
    0,
    Math.min(
      (container.width - CROP_PADDING * 2) / (photo.width * cos + photo.height * sin),
      (container.height - CROP_PADDING * 2) / (photo.width * sin + photo.height * cos),
    ),
  );
};

/** Places the photo so that the given point of it, from 0 to 1, lands on a point of its frame. */
const getPhotoStyle = (
  photo: Size,
  scale: number,
  crop: Crop,
  point: { x: number; y: number },
  frame: Size,
): CSSProperties => {
  const width = photo.width * scale;
  const height = photo.height * scale;
  return {
    width,
    height,
    left: frame.width / 2 - point.x * width,
    top: frame.height / 2 - point.y * height,
    transformOrigin: `${point.x * 100}% ${point.y * 100}%`,
    transform: `rotate(${crop.turns * 90 + crop.angle}deg)`,
  };
};

const EditorCanvas = ({
  file,
  image,
  photoSize,
  adjustments,
  crop,
  cropDraft,
  onCropChange,
  isComparing,
  isMarkingLost,
  overlay,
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

  // Zoom starts over whenever this object changes, so it must only change with the crop.
  const cropSize = useMemo(() => getCropSize(crop, photoSize), [crop, photoSize]);

  const { layout, zoom, isFit, zoomToFit, zoomToActual, surfaceHandlers } = useZoom({
    surfaceRef,
    photo: cropSize,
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

  const cropScale = cropDraft ? getCropScale(cropDraft.crop, photoSize, container) : 0;
  const photoStyle = cropDraft
    ? getPhotoStyle(photoSize, cropScale, cropDraft.crop, { x: 0.5, y: 0.5 }, container)
    : getPhotoStyle(
        photoSize,
        layout.width / cropSize.width,
        crop,
        { x: crop.centerX, y: crop.centerY },
        layout,
      );

  const needsDetail =
    !cropDraft && image.width < photoSize.width && zoom > (image.width / photoSize.width) * 1.05;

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
      renderer.setImage(image, image.width / photoSize.width);
      rendererRef.current = renderer;
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'The editor could not start.');
    }

    return () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, [image, photoSize, contextVersion, onMessage]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!rendererRef.current || !canvas) {
      return;
    }
    // Drawn on its own first, so the compare line and the marks below don't get counted.
    rendererRef.current.render(adjustments);
    $histogram.set(measureHistogram(canvas, crop));
  }, [image, adjustments, crop, contextVersion]);

  useEffect(() => {
    rendererRef.current?.render(
      adjustments,
      originalShare > 0 ? getSplitLine(crop, photoSize, originalShare) : null,
      isMarkingLost,
    );
  }, [image, adjustments, crop, originalShare, photoSize, isMarkingLost, contextVersion]);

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
      const line = originalShare > 0 ? getSplitLine(crop, photoSize, originalShare) : null;
      // The line is measured on the whole photo, but this canvas only holds a piece of it.
      detailRendererRef.current?.render(
        adjustments,
        line && {
          x: (line.x * region.width) / full.width,
          y: (line.y * region.height) / full.height,
          limit: line.limit - (line.x * region.x) / full.width - (line.y * region.y) / full.height,
        },
        isMarkingLost,
      );
    }
  }, [adjustments, crop, full, isMarkingLost, originalShare, photoSize]);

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
      const bounds = getPhotoBounds(crop, photoSize, {
        left: startX - 0.5,
        top: startY - 0.5,
        right: startX + visibleWidth / layout.width - 0.5,
        bottom: startY + visibleHeight / layout.height - 0.5,
      });
      const horizontal = getRegion(bounds.left, bounds.right, full.width);
      const vertical = getRegion(bounds.top, bounds.bottom, full.height);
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
        detailRendererRef.current.setImage(part, 1);
        part.close();
      } else if (isRawImage(full)) {
        detailRendererRef.current.setImage(full, 1, region);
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
    crop,
    full,
    needsDetail,
    photoSize,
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
          className="absolute overflow-hidden"
          style={
            cropDraft
              ? { inset: 0 }
              : { left: layout.left, top: layout.top, width: layout.width, height: layout.height }
          }
        >
          <div className="absolute" style={photoStyle}>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label="Photo preview"
              className="absolute inset-0 h-full w-full"
            />
            <canvas ref={detailCanvasRef} aria-hidden className="absolute" style={{ display: 'none' }} />
          </div>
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

      {cropDraft && (
        <CropOverlay
          crop={cropDraft.crop}
          photo={photoSize}
          container={container}
          scale={cropScale}
          ratio={getRatio(cropDraft, photoSize)}
          onChange={onCropChange}
        />
      )}

      <div
        className={cn(
          'absolute bottom-3 right-3 flex items-center gap-0.5 rounded-md bg-black/70 p-0.5',
          cropDraft && 'hidden',
          overlay && 'max-lg:hidden',
        )}
      >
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

      {overlay}

      {isLoadingDetail && (
        <p
          role="status"
          className="absolute left-3 top-3 rounded-md bg-black/70 lg:bottom-3 lg:top-auto px-3 py-2 text-xs text-white"
        >
          Loading detail
        </p>
      )}
    </div>
  );
};

export default EditorCanvas;
