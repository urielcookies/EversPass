import { useEffect, useRef, useState, type CSSProperties } from 'react';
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

/** A saved photo with its edits applied. Only drawn once it's about to be seen. */
const Thumbnail = ({ project, className, style, onRatio }: ThumbnailProps) => {
  const imageRef = useRef<HTMLImageElement>(null);
  const [isNear, setIsNear] = useState(false);
  const [url, setUrl] = useState<string>();
  const { thumbnail, name } = project;
  // Lists are reloaded often, so compare the edits by value to avoid redrawing every picture.
  const editsKey = JSON.stringify(getEdits(project));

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

  useEffect(() => {
    if (!isNear) {
      return;
    }
    let isCurrent = true;
    let objectUrl: string | undefined;
    const show = (picture: Blob) => {
      if (isCurrent) {
        objectUrl = URL.createObjectURL(picture);
        setUrl(objectUrl);
      }
    };
    renderThumbnail(thumbnail, JSON.parse(editsKey)).then(show, () => show(thumbnail));
    return () => {
      isCurrent = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
    // The picture itself only changes when it is replaced by a larger one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, project.hasLargeThumbnail, editsKey, isNear]);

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
