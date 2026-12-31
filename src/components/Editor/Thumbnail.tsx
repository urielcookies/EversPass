import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { renderThumbnail } from '@/lib/editor/exportImage';
import { getEdits, type EditorProject } from '@/lib/editor/storage';

interface ThumbnailProps {
  project: EditorProject;
  className: string;
  style?: CSSProperties;
  /** Called with width divided by height, once the picture is ready. */
  onRatio?: (ratio: number) => void;
}

/** Pictures this close to being scrolled into view are drawn early. */
const DRAW_MARGIN = '600px';

/** What was drawn last for each photo, so a list that comes back isn't empty until it's all drawn again. */
const drawnPictures = new Map<string, { thumbnail: Blob; editsKey: string; picture: Blob }>();

/** A saved photo with its edits applied. Only drawn once it's about to be seen. */
const Thumbnail = ({ project, className, style, onRatio }: ThumbnailProps) => {
  const imageRef = useRef<HTMLImageElement>(null);
  const [isNear, setIsNear] = useState(false);
  const [url, setUrl] = useState<string>();
  const { thumbnail, name } = project;
  // Lists are reloaded often, so compare the edits by value to avoid redrawing every picture.
  const editsKey = JSON.stringify(getEdits(project));
  const canDraw = isNear || drawnPictures.get(project.id)?.editsKey === editsKey;

  useEffect(() => {
    const picture = imageRef.current;
    if (!picture) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          setIsNear(true);
          observer.disconnect();
        }
      },
      // The margin only works on the element that scrolls.
      { root: picture.closest('[data-photo-scroll]'), rootMargin: DRAW_MARGIN },
    );
    observer.observe(picture);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!canDraw) {
      return;
    }
    let isCurrent = true;
    let objectUrl: string | undefined;
    const show = (picture: Blob) => {
      if (isCurrent) {
        const lastUrl = objectUrl;
        objectUrl = URL.createObjectURL(picture);
        setUrl(objectUrl);
        if (lastUrl) {
          URL.revokeObjectURL(lastUrl);
        }
      }
    };
    const drawn = drawnPictures.get(project.id);
    const isDrawn = drawn?.editsKey === editsKey;
    if (isDrawn) {
      show(drawn.picture);
    }
    if (!isDrawn || drawn.thumbnail !== thumbnail) {
      renderThumbnail(thumbnail, JSON.parse(editsKey)).then(
        (picture) => {
          drawnPictures.set(project.id, { thumbnail, editsKey, picture });
          show(picture);
        },
        () => {
          if (!isDrawn) {
            show(thumbnail);
          }
        },
      );
    }
    return () => {
      isCurrent = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
    // The picture itself only changes when it is replaced by a larger one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, project.hasLargeThumbnail, editsKey, canDraw]);

  return (
    <img
      ref={imageRef}
      src={url}
      // Browsers write the name on pictures that haven't been drawn yet.
      alt={url ? name : ''}
      draggable={false}
      onLoad={({ currentTarget }) => onRatio?.(currentTarget.naturalWidth / currentTarget.naturalHeight)}
      className={className}
      style={style}
    />
  );
};

export default Thumbnail;
