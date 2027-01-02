import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { MoveHorizontal } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import {
  getCropSize,
  getPhotoBounds,
  getRatio,
  getRotation,
  getSplitLine,
  type CropDraft,
  type Point,
} from '@/lib/editor/crop';
import { cutPart, decodeFull } from '@/lib/editor/exportImage';
import { getPerspectiveStyle } from '@/lib/editor/perspective';
import { createSurroundings } from '@/lib/editor/surroundings';
import { createBackdrop } from '@/lib/editor/backdrop';
import { hasBlur } from '@/lib/editor/masks';
import { createGlowMap } from '@/lib/editor/glow';
import { $histogram, measureHistogram } from '@/lib/editor/histogram';
import { isRawImage, type EditorImage } from '@/lib/editor/rawDecoder';
import { createRenderer, hasEffects, type EditorRenderer, type LitMask, type Region } from '@/lib/editor/renderer';
import { isPainted, MASK_LIGHT_MS, toPhotoPoint } from '@/lib/editor/masks';
import { prefersLessMotion } from '@/lib/preferences';
import { createHealer } from '@/lib/editor/spots';
import type { Adjustments, CameraSettings, Crop, Mask, Spot } from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import CropOverlay from './CropOverlay';
import MaskOverlay from './MaskOverlay';
import { PhotoGrid } from './PhotoGrid';
import ObjectLine from './ObjectLine';
import SpotOverlay, { type RetouchHandlers } from './SpotOverlay';
import { useZoom, type Size } from './useZoom';

/** Set while a brush mask is open or while retouching: one finger or the mouse paints instead of moving the photo. */
export interface BrushHandlers {
  /** Radius as a share of the photo's longest side. Zero when drawing around an object. */
  size: number;
  /** Shows the size in the middle of the photo, for phones, which have no pointer to show it at. */
  isSizeShown: boolean;
  onStart: (point: Point, isAltHeld: boolean) => void;
  onMove: (point: Point) => void;
  onEnd: () => void;
  onCancel: () => void;
}

interface EditorCanvasProps {
  file: Blob;
  image: EditorImage;
  photoSize: Size;
  camera: CameraSettings;
  adjustments: Adjustments;
  masks: Mask[];
  spots: Spot[];
  /** Set while retouching, to show the spots. */
  retouch: RetouchHandlers | null;
  /** The mask with handles on the photo. */
  openMask: Mask | undefined;
  /** Tints the area this mask covers. */
  shownMaskId: string | null;
  /** Lights up the area of this mask once. */
  litMaskId: string | null;
  brush: BrushHandlers | null;
  /** The line being drawn around an object, and whether the object is being looked for. */
  objectLine: { points: Point[]; isFinding: boolean } | null;
  /** Set while a color is being picked. Gets the spot on the photo that was tapped. */
  onPick: ((point: Point) => void) | null;
  onMaskChange: (mask: Mask) => void;
  onStepEnd: () => void;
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
/** Slower than this, retouching in full detail waits for a pause instead of holding up every move. */
const SLOW_HEAL_MS = 40;
const SLOW_HEAL_DELAY_MS = 200;
const REST_MS = 150;
/** How much of the light is spent getting brighter. The rest fades out. */
const LIGHT_RISE = 0.2;

/** Moving further than this, in pixels, drags the photo instead of picking a color. */
const TAP_REACH = 8;

const ignoreDrag = () => undefined;

/** True while a value keeps changing, and false as soon as it rests. Doesn't wait for a finger to lift, because that can get lost. */
const useIsMoving = (value: string): boolean => {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setRested(value), REST_MS);
    return () => window.clearTimeout(timer);
  }, [value]);
  return value !== rested;
};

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
    transform: `${crop.isFlipped ? 'scaleX(-1) ' : ''}rotate(${crop.turns * 90 + crop.angle}deg)`,
  };
};

/** Goes up fast and fades out slowly, or just stays on for people who want less movement. */
const useLight = (litMaskId: string | null): LitMask | null => {
  const [light, setLight] = useState(0);
  useEffect(() => {
    if (!litMaskId) {
      return;
    }
    if (prefersLessMotion()) {
      setLight(0.6);
      return () => setLight(0);
    }
    const startedAt = performance.now();
    let frame = 0;
    const step = () => {
      const share = Math.min(1, (performance.now() - startedAt) / MASK_LIGHT_MS);
      setLight(share < LIGHT_RISE ? share / LIGHT_RISE : (1 - share) / (1 - LIGHT_RISE));
      if (share < 1) {
        frame = window.requestAnimationFrame(step);
      }
    };
    step();
    return () => {
      window.cancelAnimationFrame(frame);
      setLight(0);
    };
  }, [litMaskId]);
  return useMemo(() => (litMaskId && light > 0 ? { id: litMaskId, light } : null), [litMaskId, light]);
};

const EditorCanvas = ({
  file,
  image,
  photoSize,
  camera,
  adjustments,
  masks,
  spots,
  retouch,
  openMask,
  shownMaskId,
  litMaskId,
  brush,
  objectLine,
  onPick,
  onMaskChange,
  onStepEnd,
  crop,
  cropDraft,
  onCropChange,
  isComparing,
  isMarkingLost,
  overlay,
  onMessage,
}: EditorCanvasProps) => {
  const { t } = usePageText('editor');
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const detailCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<EditorRenderer | null>(null);
  const detailRendererRef = useRef<EditorRenderer | null>(null);
  const detailRegionRef = useRef<Region | null>(null);
  const renderDetailRef = useRef<() => void>(() => undefined);

  const { hasCameraColors, hasLensFix } = camera;
  const { vertical, horizontal } = crop;

  const healMsRef = useRef(0);
  const healer = useMemo(() => createHealer(image), [image]);
  const surroundings = useMemo(() => createSurroundings(image), [image]);
  // The same map for the preview and the full detail, so zooming in never changes the look.
  const needsAround = hasEffects(adjustments, masks);
  const around = useMemo(
    () => (needsAround ? surroundings.read(healer.update(spots)) : null),
    // Only these three can change it, and the photo is redrawn whenever it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surroundings, spots, needsAround],
  );
  const backdrops = useMemo(() => createBackdrop(image), [image]);
  const isGlowing = adjustments.glow > 0;
  const needsBackdrop = isGlowing || masks.some(hasBlur);
  const backdrop = useMemo(() => (needsBackdrop ? backdrops.read(healer.update(spots)) : null), [backdrops, healer, spots, needsBackdrop]);
  const glow = useMemo(() => (isGlowing && backdrop ? createGlowMap(backdrop) : null), [isGlowing, backdrop]);
  // Without a vignette the crop changes nothing, so moving it doesn't draw the photo again.
  const framedCrop = adjustments.vignette === 0 ? undefined : (cropDraft?.crop ?? crop);

  const brushCursorRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Set<number>());
  const paintingPointerRef = useRef<number | null>(null);
  const isSpaceHeldRef = useRef(false);

  const [contextVersion, setContextVersion] = useState(0);
  const lit = useLight(litMaskId);
  const isEdgeMoving = useIsMoving(masks.map((mask) => (isPainted(mask) && mask.edge) || 0).join());
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [split, setSplit] = useState(0.5);
  const [full, setFull] = useState<EditorImage | null>(null);
  // Kept after zooming out, so zooming back in doesn't decode the photo again.
  const [detailFile, setDetailFile] = useState<Blob | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const fullHealer = useMemo(() => full && createHealer(full), [full]);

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
    onDrag: isComparing ? handleSplitDrag : brush && ignoreDrag,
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
    rendererRef.current.setPatches(healer.update(spots));
    rendererRef.current.render(adjustments, masks, { isEdgeMoving, around, backdrop, glow, crop });
    $histogram.set(measureHistogram(canvas, crop));
  }, [image, adjustments, masks, spots, healer, isEdgeMoving, around, backdrop, glow, crop, contextVersion]);

  useEffect(() => {
    rendererRef.current?.render(adjustments, masks, {
      split: originalShare > 0 ? getSplitLine(crop, photoSize, originalShare) : null,
      isMarkingLost,
      shownMaskId,
      lit,
      isEdgeMoving,
      around,
      backdrop,
      glow,
      crop: framedCrop,
    });
  }, [image, adjustments, masks, spots, around, backdrop, glow, framedCrop, shownMaskId, lit, isEdgeMoving, crop, originalShare, photoSize, isMarkingLost, contextVersion]);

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
    decodeFull(file, { hasCameraColors, hasLensFix }, { vertical, horizontal })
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
  }, [file, detailFile, hasCameraColors, hasLensFix, vertical, horizontal, onMessage, photoSize]);

  const renderDetail = useCallback(() => {
    const region = detailRegionRef.current;
    if (region && full) {
      const line = originalShare > 0 ? getSplitLine(crop, photoSize, originalShare) : null;
      // The line is measured on the whole photo, but this canvas only holds a piece of it.
      detailRendererRef.current?.render(adjustments, masks, {
        split: line && {
          x: (line.x * region.width) / full.width,
          y: (line.y * region.height) / full.height,
          limit: line.limit - (line.x * region.x) / full.width - (line.y * region.y) / full.height,
        },
        isMarkingLost,
        shownMaskId,
        lit,
        isEdgeMoving,
        around,
        backdrop,
        glow,
        crop,
      });
    }
  }, [adjustments, masks, around, backdrop, glow, shownMaskId, lit, isEdgeMoving, crop, full, isMarkingLost, originalShare, photoSize]);

  const drawDetail = useCallback(() => {
    if (fullHealer && detailRegionRef.current) {
      const startedAt = performance.now();
      detailRendererRef.current?.setPatches(fullHealer.update(spots));
      healMsRef.current = performance.now() - startedAt;
    }
    renderDetail();
  }, [fullHealer, renderDetail, spots]);

  const healedSpotsRef = useRef(spots);
  useEffect(() => {
    renderDetailRef.current = drawDetail;
    const isSlow = spots !== healedSpotsRef.current && healMsRef.current > SLOW_HEAL_MS;
    if (!isSlow) {
      healedSpotsRef.current = spots;
      drawDetail();
      return;
    }
    const timer = window.setTimeout(() => {
      healedSpotsRef.current = spots;
      drawDetail();
    }, SLOW_HEAL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [drawDetail, spots]);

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
        : await cutPart(full, region).catch(() => null);
      if (!isCurrent || !detailRendererRef.current || (!part && !isRawImage(full))) {
        part?.close();
        return;
      }

      if (part) {
        detailRendererRef.current.setImage(part, 1, region, full);
        part.close();
      } else if (isRawImage(full)) {
        detailRendererRef.current.setImage(full, 1, region, full);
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

  const toPoint = (clientX: number, clientY: number): Point => {
    const bounds = surfaceRef.current?.getBoundingClientRect();
    return toPhotoPoint(crop, photoSize, {
      x: (clientX - (bounds?.left ?? 0) - layout.left) / layout.width,
      y: (clientY - (bounds?.top ?? 0) - layout.top) / layout.height,
    });
  };

  // Holding Space moves the photo, as it does when not painting.
  const isPainting = brush !== null;
  useEffect(() => {
    if (!isPainting) {
      return;
    }
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === ' ') {
        isSpaceHeldRef.current = event.type === 'keydown';
      }
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    return () => {
      isSpaceHeldRef.current = false;
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
    };
  }, [isPainting]);

  const moveBrushCursor = (event: PointerEvent<HTMLDivElement>) => {
    const cursor = brushCursorRef.current;
    const bounds = surfaceRef.current?.getBoundingClientRect();
    if (cursor && bounds) {
      cursor.style.opacity = event.pointerType === 'mouse' ? '1' : '0';
      cursor.style.left = `${event.clientX - bounds.left}px`;
      cursor.style.top = `${event.clientY - bounds.top}px`;
    }
  };

  const paintDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!brush || event.button !== 0) {
      return;
    }
    pointersRef.current.add(event.pointerId);
    if (paintingPointerRef.current !== null) {
      // A second finger means zooming, so the dab the first one left is taken back.
      paintingPointerRef.current = null;
      brush.onCancel();
    } else if (pointersRef.current.size === 1 && !isSpaceHeldRef.current) {
      paintingPointerRef.current = event.pointerId;
      brush.onStart(toPoint(event.clientX, event.clientY), event.altKey);
    }
  };

  const paintMove = (event: PointerEvent<HTMLDivElement>) => {
    moveBrushCursor(event);
    if (brush && paintingPointerRef.current === event.pointerId) {
      brush.onMove(toPoint(event.clientX, event.clientY));
    }
  };

  const paintUp = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (paintingPointerRef.current === event.pointerId) {
      paintingPointerRef.current = null;
      if (event.type === 'pointerup') {
        brush?.onEnd();
      } else {
        brush?.onCancel();
      }
    }
  };

  const tapRef = useRef<Point | null>(null);
  const startTap = (event: PointerEvent<HTMLDivElement>) => {
    // A second finger means zooming.
    const isFirst = event.isPrimary && event.button === 0 && !isSpaceHeldRef.current;
    tapRef.current = onPick && isFirst ? { x: event.clientX, y: event.clientY } : null;
  };
  const endTap = (event: PointerEvent<HTMLDivElement>) => {
    const start = tapRef.current;
    tapRef.current = null;
    if (!onPick || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_REACH) {
      return;
    }
    const point = toPoint(event.clientX, event.clientY);
    if (point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1) {
      onPick(point);
    }
  };

  const perspectiveStyle = cropDraft
    ? getPerspectiveStyle(cropDraft.crop, { width: photoSize.width * cropScale, height: photoSize.height * cropScale })
    : undefined;

  const brushDiameter = brush
    ? (brush.size * 2 * Math.max(photoSize.width, photoSize.height) * layout.width) / cropSize.width
    : 0;

  const isActualSize = Math.abs(zoom - 1) < 0.005;
  const zoomButtonClass =
    'h-8 rounded px-2.5 text-xs font-medium text-white/80 hover:bg-white/15 hover:text-white aria-pressed:bg-white/20 aria-pressed:text-white';

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div
        ref={surfaceRef}
        {...surfaceHandlers}
        onPointerDown={(event) => {
          paintDown(event);
          startTap(event);
          surfaceHandlers.onPointerDown(event);
        }}
        onPointerMove={(event) => {
          paintMove(event);
          surfaceHandlers.onPointerMove(event);
        }}
        onPointerUp={(event) => {
          paintUp(event);
          endTap(event);
          surfaceHandlers.onPointerUp(event);
        }}
        onPointerCancel={(event) => {
          paintUp(event);
          tapRef.current = null;
          surfaceHandlers.onPointerCancel(event);
        }}
        onPointerLeave={() => {
          surfaceHandlers.onPointerLeave();
          if (brushCursorRef.current) {
            brushCursorRef.current.style.opacity = '0';
          }
        }}
        className={cn(
          'absolute inset-0 touch-none select-none',
          isComparing && 'cursor-ew-resize',
          (brush || onPick) && 'cursor-crosshair',
          !isComparing && !brush && !onPick && !isFit && 'cursor-grab active:cursor-grabbing',
        )}
      >
        <div
          data-editor-frame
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
              aria-label={t('Photo preview')}
              className="absolute inset-0 h-full w-full"
              style={perspectiveStyle}
            />
            <canvas ref={detailCanvasRef} aria-hidden className="absolute" style={{ display: 'none' }} />
            {(openMask?.kind === 'linear' || openMask?.kind === 'radial') && (
              <MaskOverlay
                mask={openMask}
                photo={photoSize}
                toPoint={toPoint}
                onChange={onMaskChange}
                onStepEnd={onStepEnd}
              />
            )}
            {objectLine && <ObjectLine {...objectLine} photo={photoSize} />}
            {retouch && (
              <SpotOverlay
                {...retouch}
                photo={photoSize}
                scale={layout.width / cropSize.width}
                toPoint={toPoint}
                onStepEnd={onStepEnd}
              />
            )}
          </div>
          {!cropDraft && <PhotoGrid place="edit" />}
        </div>

        {brush && brush.size > 0 && (
          <div
            ref={brushCursorRef}
            aria-hidden
            className={cn(
              'pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white opacity-0 shadow-[0_0_0_1px_rgba(0,0,0,0.5)]',
              brush.isSizeShown && '!opacity-100',
            )}
            style={{ width: brushDiameter, height: brushDiameter }}
          />
        )}

        {isComparing && (
          <div
            role="slider"
            tabIndex={0}
            aria-label={t('Compare original and edited')}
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
        data-editor-zoom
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
          {t('Fit')}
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
