import { useEffect, useState } from 'react';
import { renderThumbnail } from '@/lib/editor/exportImage';
import { getEdits, type EditorProject } from '@/lib/editor/storage';

interface ThumbnailProps {
  project: EditorProject;
  className: string;
  /** Called with width divided by height, once the picture is ready. */
  onRatio?: (ratio: number) => void;
}

/** A saved photo with its edits applied. */
const Thumbnail = ({ project, className, onRatio }: ThumbnailProps) => {
  const [url, setUrl] = useState<string>();
  const { thumbnail, name } = project;
  // Lists are reloaded often, so compare the edits by value to avoid redrawing every picture.
  const editsKey = JSON.stringify(getEdits(project));

  useEffect(() => {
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
  }, [project.id, project.hasLargeThumbnail, editsKey]);

  return (
    <img
      src={url}
      alt={name}
      draggable={false}
      onLoad={({ currentTarget }) => onRatio?.(currentTarget.naturalWidth / currentTarget.naturalHeight)}
      className={className}
    />
  );
};

export default Thumbnail;
