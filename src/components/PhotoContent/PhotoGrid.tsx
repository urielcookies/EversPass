// import { useRef, useEffect, useState } from 'react';
// import { Download, ExternalLink, Heart, MoreVertical, Trash2 } from 'lucide-react';
// import { isEqual } from 'lodash-es';
// import { Button } from '@/components/ui/button';
// import { type PhotoRecord } from '@/services/fetchPhotosForSession';
// import { deletePhotoById } from '@/services/deletePhotoById';
// import {
//   DropdownMenu,
//   DropdownMenuTrigger,
//   DropdownMenuContent,
//   DropdownMenuItem,
// } from '@/components/ui/dropdown-menu';
// interface PhotoGridProps {
//   photoSession: PhotoRecord[];
//   oneView: boolean;
//   selectedPhotoId: string | null;
//   setSelectedPhotoId: (id: string | null) => void;
//   setOneView: (view: boolean) => void;
//   handleOpenPhotoViewModal: (photo: PhotoRecord) => void;
//   handleToggleLike: (photoId: string) => void;
//   getIsLiked: (photoId: string) => boolean;
//   roleId: 'VIEWER' | 'EDITOR' | 'OWNER';
// }

// const PhotoGrid = (props: PhotoGridProps) => {
//   const {
//     photoSession,
//     oneView,
//     selectedPhotoId,
//     setSelectedPhotoId,
//     setOneView,
//     handleOpenPhotoViewModal,
//     handleToggleLike,
//     getIsLiked,
//     roleId
//   } = props;
//   const [isDownloading, setIsDownloading] = useState(false);
//   const photoRefs = useRef<Record<string, HTMLDivElement | null>>({});
//   const gridContainerRef = useRef<HTMLDivElement>(null);

//   // Scroll behavior based on view mode
//   useEffect(() => {
//     if (oneView && selectedPhotoId) {
//       const el = photoRefs.current[selectedPhotoId];
//       if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
//     } else if (!oneView && gridContainerRef.current) {
//       gridContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
//     }
//   }, [oneView, selectedPhotoId]);

//   const handleDeletePhoto = (photoId: string) => {
//     deletePhotoById(photoId);
//   };

//   const downloadImage = async (url: string, filename = 'image.jpg') => {
//     setIsDownloading(true);
//     const response = await fetch(url);
//     const blob = await response.blob();

//     const blobUrl = URL.createObjectURL(blob);
//     const link = document.createElement('a');
//     link.href = blobUrl;
//     link.download = filename;
//     document.body.appendChild(link);
//     link.click();
//     document.body.removeChild(link);
//     URL.revokeObjectURL(blobUrl);
//     setIsDownloading(false);
//   };

//   return (
//     <div
//       id="photo-grid"
//       ref={gridContainerRef}
//       className={
//         oneView
//           ? 'grid grid-cols-1 gap-2 sm:gap-4 overflow-y-auto h-full'
//           : 'grid grid-cols-3 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-4 overflow-y-auto h-full'
//       }>
//       {photoSession.map(photo => (
//         <div
//           key={photo.id}
//           ref={el => (photoRefs.current[photo.id] = el)}
//           className={
//             oneView
//               ? 'bg-white dark:bg-slate-900 rounded-lg overflow-hidden flex flex-col shadow-lg'
//               : 'relative aspect-square bg-slate-200 dark:bg-slate-800 rounded-lg overflow-hidden flex flex-col cursor-pointer'
//           }>
//           {oneView ? (
//             <div className="flex flex-col h-full">
//               {/* Top */}
//               <div className="flex items-center p-3 sm:p-4 bg-gray-100 text-gray-900 dark:bg-slate-900 dark:text-white">
//                 <p className="text-sm font-semibold truncate flex-grow">
//                   {photo.originalFilename || 'Unnamed Photo'}
//                 </p>

//                 {(isEqual(roleId, 'EDITOR') || isEqual(roleId, 'OWNER')) && (
//                   <DropdownMenu>
//                     <DropdownMenuTrigger asChild>
//                       <button
//                         className="ml-2 p-1 rounded hover:bg-gray-200 dark:hover:bg-slate-800"
//                         aria-label="Options">
//                         <MoreVertical className="w-5 h-5" />
//                       </button>
//                     </DropdownMenuTrigger>
//                     <DropdownMenuContent align="end">
//                       <DropdownMenuItem
//                         onClick={() => handleDeletePhoto(photo.id)}
//                         className="text-red-600 focus:bg-red-50 dark:text-red-500 dark:focus:bg-red-900/30">
//                         <Trash2 className="mr-2 h-4 w-4" />
//                         Delete
//                       </DropdownMenuItem>
//                       {/* You can add more items here like "Download", "Rename", etc. */}
//                     </DropdownMenuContent>
//                   </DropdownMenu>
//                 )}
//               </div>

//               {/* Image */}
//               <div
//                 className="flex-grow flex items-center justify-center bg-black"
//                 onClick={() => {
//                   setSelectedPhotoId(photo.id);
//                   if (window.innerWidth <= 768) {
//                     setOneView(true);
//                   } else {
//                     handleOpenPhotoViewModal(photo);
//                   }
//                 }}>
//                 <img
//                   src={photo.image_url}
//                   alt={photo.originalFilename || 'Session photo'}
//                   className="max-w-full max-h-[80vh] object-contain cursor-pointer" />
//               </div>

//               {/* Actions */}
//               <div className="flex items-center justify-between p-3 sm:p-4 bg-gray-100 dark:bg-slate-900">
//                 {/* Left side: Like button */}
//                 <div className="flex items-center">
//                   <Button
//                     variant="ghost"
//                     size="icon"
//                     onClick={e => {
//                       e.stopPropagation();
//                       handleToggleLike(photo.id);
//                     }}
//                     className="bg-transparent hover:bg-gray-200 dark:hover:bg-slate-800 text-gray-700 dark:text-white">
//                     <Heart
//                       className={`!h-6 !w-6 transition-colors duration-200 ${
//                         getIsLiked(photo.id)
//                           ? 'text-red-500 fill-red-500'
//                           : 'text-gray-500 dark:text-white'
//                       }`}
//                     />
//                     {photo.likes > 0 && (
//                       <span className="!text-gray-600 dark:!text-gray-300 !text-sm !font-medium ml-1">
//                         {photo.likes}
//                       </span>
//                     )}
//                   </Button>
//                 </div>

//                 {/* Right side: Preview + Download */}
//                 <div className="ml-auto flex items-center gap-2">
//                   <Button
//                     variant="ghost"
//                     size="icon"
//                     onClick={e => {
//                       e.stopPropagation();
//                       window.open(photo.image_url, '_blank');
//                     }}
//                     className="bg-transparent hover:bg-gray-200 dark:hover:bg-slate-800 text-gray-700 dark:text-white">
//                     <ExternalLink className="!h-6 !w-6" />
//                     <span className="sr-only">Preview</span>
//                   </Button>

//                   <Button
//                     loading={isDownloading}
//                     disabled={isDownloading}
//                     variant="ghost"
//                     size="icon"
//                     onClick={e => {
//                       e.stopPropagation();
//                       downloadImage(photo.image_url, photo.originalFilename);
//                     }}
//                     className="bg-transparent hover:bg-gray-200 dark:hover:bg-slate-800 text-gray-700 dark:text-white">
//                     <Download className="!h-6 !w-6" />
//                   </Button>
//                 </div>
//               </div>
//             </div>
//           ) : (
//             <div
//               onClick={() => {
//                 setSelectedPhotoId(photo.id);
//                 if (window.innerWidth <= 768) {
//                   setOneView(true);
//                 } else {
//                   handleOpenPhotoViewModal(photo);
//                 }
//               }}
//               className="relative aspect-square cursor-pointer">
//               <img
//                 src={photo.image_url}
//                 alt={photo.originalFilename || 'Session photo'}
//                 className="w-full h-full object-cover"
//               />
//             </div>
//           )}
//         </div>
//       ))}
//     </div>
//   );
// };

// export default PhotoGrid;

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { Check, Download, Heart, Pin, Play, RotateCw, X } from 'lucide-react';
import { clamp, groupBy, orderBy, sumBy, times } from 'lodash-es';
import { differenceInCalendarDays, differenceInMinutes, parseISO, startOfHour } from 'date-fns';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import type { Lang } from '@/i18n';
import { canUseSmallPictures } from '@/lib/connection';
import { usePageText, type Translate } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import { isRaw } from '@/lib/rawPhotos';
import { $sentShare, removeUpload, retryUploads, type PhotoUpload } from '@/stores/uploadsStore';
import { useLongPress } from '@/components/Editor/useLongPress';
import { SORT_LABELS, type SortOption } from './AlbumActions';
import RawTag from './RawTag';

interface PhotoGridProps {
  photos: PhotoRecord[];
  totalPhotos: number;
  /** Photos this person is adding, including the ones that just got to the album. */
  uploads: PhotoUpload[];
  isPhone: boolean;
  sort: SortOption;
  /** The last group can still grow, so its count isn't shown yet. */
  hasMore: boolean;
  /** How many squares to show at the end for photos that are still loading. */
  comingCount: number;
  isSelecting: boolean;
  selectedIds: Set<string>;
  likedIds: Set<string>;
  /** Only for owners, who choose what is on the cover. */
  pinnedIds?: ReadonlySet<string>;
  onOpen: (photo: PhotoRecord) => void;
  /** Told which picture a finger was held on. */
  onHold: (photoId: string, element: Element) => void;
  onToggleSelected: (photoId: string) => void;
  onSelectGroup: (photoIds: string[]) => void;
  onStartSelecting: () => void;
  onDownload: (photo: PhotoRecord) => void;
}

interface PhotoGroup {
  key: string;
  label: string;
  photos: PhotoRecord[];
}

const JUST_NOW_MINUTES = 10;
const DEFAULT_SHAPE = 1.5;
const ROW_GAP = 6;
const LOCALES: Record<Lang, string> = { en: 'en-US', es: 'es-MX' };

export const getThumbnail = (photo: PhotoRecord): string | null | undefined =>
  photo.media_type === 'video'
    ? photo.video_thumbnail_url
    : (canUseSmallPictures && photo.thumbnail_420_url) || photo.thumbnail_800_url;

/** Shapes read from pictures that already loaded, for photos the backend has no size for. */
const loadedShapes = new Map<string, number>();

/** Width divided by height, once it's known. */
export const getShape = ({ id, width, height }: PhotoRecord): number | undefined =>
  width && height ? width / height : loadedShapes.get(id);

export const rememberShape = (photoId: string, { naturalWidth, naturalHeight }: HTMLImageElement): void => {
  if (naturalWidth > 0 && naturalHeight > 0) {
    loadedShapes.set(photoId, naturalWidth / naturalHeight);
  }
};

const getGroupLabel = (hour: Date, now: Date, lang: Lang, t: Translate): string => {
  const time = new Intl.DateTimeFormat(LOCALES[lang], { hour: 'numeric' }).format(hour);
  const days = differenceInCalendarDays(now, hour);
  if (days < 1) {
    return time;
  }
  return t('Yesterday, {time}', { time });
};

/** Lets a photo take its place in the grid before the album has it. */
const makePlaceholder = ({ id, albumId, name, size, ratio, isVideo, addedAt }: PhotoUpload): PhotoRecord => ({
  id,
  media_type: isVideo ? 'video' : 'photo',
  originalFilename: name,
  image_url: '',
  thumbnail_420_url: '',
  thumbnail_800_url: '',
  thumbnail_1200_url: '',
  likes: 0,
  created: addedAt,
  session_id: albumId,
  size,
  width: (ratio ?? DEFAULT_SHAPE) * 1000,
  height: 1000,
});

const COMING_ID = 'coming-';

const isComing = ({ id }: PhotoRecord): boolean => id.startsWith(COMING_ID);

/** Holds the place of a photo that is still loading. */
const makeComing = (index: number): PhotoRecord => ({
  id: `${COMING_ID}${index}`,
  media_type: 'photo',
  originalFilename: '',
  image_url: '',
  thumbnail_420_url: '',
  thumbnail_800_url: '',
  thumbnail_1200_url: '',
  likes: 0,
  created: '',
  session_id: '',
  size: 0,
  width: DEFAULT_SHAPE * 1000,
  height: 1000,
});

/** Groups photos by the hour they were added. Photos arrive already sorted. */
const groupPhotos = (photos: PhotoRecord[], sort: SortOption, lang: Lang, t: Translate): PhotoGroup[] => {
  if (sort === 'most-liked') {
    return [{ key: sort, label: t(SORT_LABELS[sort]), photos }];
  }
  const now = new Date();
  const groups = groupBy(photos, ({ created }) => {
    const date = parseISO(created);
    return differenceInMinutes(now, date) < JUST_NOW_MINUTES ? 'now' : startOfHour(date).toISOString();
  });
  return Object.entries(groups).map(([key, items]) => ({
    key,
    label: key === 'now' ? t('Just now') : getGroupLabel(parseISO(key), now, lang, t),
    photos: items,
  }));
};

/** Finds out how wide each photo is, from its smallest copy when it has to, so rows can show whole photos. */
const useShapes = (photos: PhotoRecord[], isActive: boolean): Record<string, number> => {
  const [shapes, setShapes] = useState<Record<string, number>>({});
  const askedRef = useRef(new Set<string>());

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const found: Record<string, number> = {};
    const waiting = photos.filter((photo) => !getShape(photo) && !askedRef.current.has(photo.id));
    // Together, so the rows move once instead of once for every photo
    const loads = waiting.map((photo) => {
      askedRef.current.add(photo.id);
      const source = photo.media_type === 'video' ? photo.video_thumbnail_url : photo.thumbnail_420_url;
      if (!source) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const image = new Image();
        image.onload = () => {
          rememberShape(photo.id, image);
          found[photo.id] = image.naturalWidth / image.naturalHeight;
          resolve();
        };
        image.onerror = () => resolve();
        image.src = source;
      });
    });
    if (loads.length > 0) {
      void Promise.all(loads).then(() => setShapes((current) => ({ ...current, ...found })));
    }
  }, [photos, isActive]);

  return shapes;
};

const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Before the first paint, so the photos show together with the rest of the page
  useLayoutEffect(() => {
    if (!ref.current) {
      return;
    }
    setWidth(ref.current.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

interface PhotoRow {
  height: number;
  photos: { photo: PhotoRecord; width: number }[];
}

/** Fills each row edge to edge with photos of the same height, without cropping them. */
const makeRows = (photos: PhotoRecord[], shapes: Record<string, number>, width: number): PhotoRow[] => {
  const targetHeight = width < 1000 ? 220 : 280;
  const rows: PhotoRow[] = [];
  let row: { photo: PhotoRecord; shape: number }[] = [];

  const closeRow = (maxHeight: number) => {
    const space = width - ROW_GAP * (row.length - 1);
    const height = Math.min(space / sumBy(row, 'shape'), maxHeight);
    rows.push({ height, photos: row.map(({ photo, shape }) => ({ photo, width: shape * height })) });
    row = [];
  };

  photos.forEach((photo) => {
    row.push({ photo, shape: clamp(getShape(photo) ?? shapes[photo.id] ?? DEFAULT_SHAPE, 0.5, 2.4) });
    if (sumBy(row, 'shape') * targetHeight + ROW_GAP * (row.length - 1) >= width) {
      closeRow(Infinity);
    }
  });
  if (row.length > 0) {
    closeRow(targetHeight);
  }
  return rows;
};

/** The picture comes up as the photo is sent. */
const DevelopingImage = ({ upload, name }: { upload: PhotoUpload; name: string }) => {
  const sentShare = useStore($sentShare);
  const share = upload.status === 'sending' ? sentShare : upload.status === 'done' ? 1 : 0;
  return (
    <>
      {upload.previewUrl && (
        <img
          src={upload.previewUrl}
          alt={name}
          className="upload-print-image h-full w-full object-cover"
          style={{ opacity: 0.18 + 0.82 * share, filter: share < 1 ? `grayscale(${1 - share})` : undefined }}
        />
      )}
      {upload.status === 'sending' && <span aria-hidden="true" className="upload-print-bath absolute inset-0" />}
    </>
  );
};

export const getPhotoName = ({ media_type }: PhotoRecord, position: number, count: number, t: Translate): string =>
  t(media_type === 'video' ? 'Video {position} of {count}' : 'Photo {position} of {count}', { position, count });

interface TileProps extends Pick<PhotoGridProps, 'isPhone' | 'isSelecting' | 'onOpen' | 'onToggleSelected' | 'onDownload'> {
  photo: PhotoRecord;
  /** Read aloud by screen readers, since file names say little. */
  position: number;
  totalPhotos: number;
  upload?: PhotoUpload;
  /** Not in the album yet, so there is nothing to open. */
  isOnItsWay: boolean;
  isBig?: boolean;
  isSelected: boolean;
  isLiked: boolean;
  isPinned?: boolean;
  holdProps?: ReturnType<ReturnType<typeof useLongPress>>;
}

const Tile = ({ photo, position, totalPhotos, upload, isOnItsWay, isPhone, isBig, isSelecting, isSelected, isLiked, isPinned, holdProps, onOpen, onToggleSelected, onDownload }: TileProps) => {
  const { t } = usePageText();
  const isVideo = photo.media_type === 'video';
  const image = getThumbnail(photo);
  const name = isOnItsWay
    ? photo.originalFilename || t('Album photo')
    : getPhotoName(photo, position, totalPhotos, t);
  const canRetry = upload?.reason === 'broken';

  const handleClick = () => {
    if (isOnItsWay) {
      if (upload?.status === 'failed') {
        if (canRetry) {
          retryUploads([upload.id]);
        } else {
          removeUpload(upload.id);
        }
      }
    } else if (isSelecting) {
      onToggleSelected(photo.id);
    } else {
      onOpen(photo);
    }
  };

  return (
    <div
      data-photo-id={isOnItsWay ? undefined : photo.id}
      data-upload={isOnItsWay ? upload?.status : undefined}
      className={cn(
        'group relative h-full w-full overflow-hidden',
        upload ? 'upload-print' : 'bg-slate-200 dark:bg-slate-800',
        isPhone ? 'aspect-square' : 'rounded-[3px]',
      )}
    >
      <button
        type="button"
        aria-pressed={isSelecting && !isOnItsWay ? isSelected : undefined}
        disabled={isOnItsWay && upload?.status !== 'failed'}
        aria-label={upload?.status === 'failed' ? `${name}: ${canRetry ? t('Try again') : t('Not added')}` : undefined}
        {...holdProps}
        onClick={handleClick}
        className="peer absolute inset-0 select-none [-webkit-touch-callout:none] focus:outline-none"
      >
        {upload ? (
          <DevelopingImage upload={upload} name={name} />
        ) : image ? (
          <img
            src={image}
            alt={name}
            loading="lazy"
            onLoad={(event) => rememberShape(photo.id, event.currentTarget)}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="sr-only">{name}</span>
        )}
      </button>

      {upload?.status === 'failed' && (
        <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center text-sm font-semibold leading-tight text-amber-300">
          {canRetry ? <RotateCw className="h-7 w-7" aria-hidden="true" /> : <X className="h-7 w-7" aria-hidden="true" />}
          {canRetry ? t('Try again') : t('Not added')}
        </span>
      )}

      {isVideo && upload?.status !== 'failed' && (
        <span className="pointer-events-none absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/70 text-white">
          <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
        </span>
      )}

      {isRaw(photo) && upload?.status !== 'failed' && <RawTag />}

      {photo.likes > 0 && (
        <span
          className={cn(
            'pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-[3px] bg-slate-950/70 px-1.5 py-0.5 font-semibold text-white',
            isBig || !isPhone ? 'text-sm' : 'text-xs',
          )}
        >
          <Heart className={cn('h-[1.1em] w-[1.1em]', isLiked && 'fill-red-400 text-red-400')} aria-hidden="true" />
          {photo.likes}
        </span>
      )}

      {isPinned && (
        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-[3px] bg-slate-950/70 p-1 text-white">
          <Pin className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          <span className="sr-only">{t('Pinned to the cover')}</span>
        </span>
      )}

      {isOnItsWay ? null : isSelecting ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute right-1.5 top-1.5 flex h-[26px] w-[26px] items-center justify-center rounded-full text-white',
            isSelected ? 'bg-sky-600' : 'border-2 border-white bg-slate-950/35',
          )}
        >
          {isSelected && <Check className="h-4 w-4" strokeWidth={3} />}
        </span>
      ) : (
        !isPhone && (
          <button
            type="button"
            onClick={() => onDownload(photo)}
            aria-label={t(isVideo ? 'Download video {position}' : 'Download photo {position}', { position })}
            className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-md bg-slate-950/75 text-white opacity-0 transition-opacity hover:bg-slate-950 focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white group-hover:opacity-100"
          >
            <Download className="h-[18px] w-[18px]" />
          </button>
        )
      )}

      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 rounded-[inherit] peer-focus-visible:shadow-[inset_0_0_0_3px_#82b391]',
          isSelecting && isSelected && 'shadow-[inset_0_0_0_3px_#82b391]',
        )}
      />
    </div>
  );
};

const PhotoGrid = ({
  photos,
  totalPhotos,
  uploads,
  isPhone,
  sort,
  hasMore,
  comingCount,
  isSelecting,
  selectedIds,
  likedIds,
  pinnedIds,
  onSelectGroup,
  onStartSelecting,
  onHold,
  ...tileProps
}: PhotoGridProps) => {
  const { lang, t } = usePageText();
  const { ref, width } = useWidth();
  const holdPhoto = useLongPress(onHold);
  const shapes = useShapes(photos, !isPhone);
  const uploadByPhotoId = useMemo(() => new Map(uploads.map((upload) => [upload.recordId ?? upload.id, upload])), [uploads]);
  const onTheirWay = useMemo(() => {
    const photoIds = new Set(photos.map(({ id }) => id));
    // Once the album showed a photo, it's only missing because someone deleted it
    return uploads.filter(({ recordId, isInAlbum }) => !isInAlbum && !(recordId && photoIds.has(recordId)));
  }, [photos, uploads]);

  const groups = useMemo(() => {
    const inAlbum = groupPhotos(photos, sort, lang, t);
    if (onTheirWay.length === 0) {
      return inAlbum;
    }
    // The last one added ends up first in the album
    const placeholders = orderBy(onTheirWay, 'order', 'desc').map((upload) => ({
      ...makePlaceholder(upload),
      id: upload.recordId ?? upload.id,
    }));
    const [first, ...others] = inAlbum;
    return first?.key === 'now' && sort === 'newest'
      ? [{ ...first, photos: [...placeholders, ...first.photos] }, ...others]
      : [{ key: 'uploads', label: t('Just now'), photos: placeholders }, ...inAlbum];
  }, [photos, onTheirWay, sort, lang, t]);
  const coming = useMemo(() => times(comingCount, makeComing), [comingCount]);
  const isPlaceholder = useMemo(() => new Set(onTheirWay.map(({ id, recordId }) => recordId ?? id)), [onTheirWay]);

  const positions = useMemo(
    () => new Map(groups.flatMap((group) => group.photos).filter(({ id }) => !isPlaceholder.has(id)).map(({ id }, index) => [id, index + 1])),
    [groups, isPlaceholder],
  );

  /** Stays the same when a photo gets its place in the album, so it doesn't flash. */
  const getKey = ({ id }: PhotoRecord): string => uploadByPhotoId.get(id)?.id ?? id;

  const renderTile = (photo: PhotoRecord, isBig = false) => isComing(photo) ? (
    <div
      aria-hidden="true"
      data-coming
      className={cn('h-full w-full bg-slate-200 motion-safe:animate-pulse dark:bg-slate-800', isPhone ? 'aspect-square' : 'rounded-[3px]')}
    />
  ) : (
    <Tile
      {...tileProps}
      photo={photo}
      position={positions.get(photo.id) ?? 0}
      totalPhotos={totalPhotos}
      upload={uploadByPhotoId.get(photo.id)}
      isOnItsWay={isPlaceholder.has(photo.id)}
      isBig={isBig}
      isPhone={isPhone}
      isSelecting={isSelecting}
      isSelected={selectedIds.has(photo.id)}
      isLiked={likedIds.has(photo.id)}
      isPinned={pinnedIds?.has(photo.id)}
      holdProps={isSelecting || isPlaceholder.has(photo.id) ? undefined : holdPhoto(photo.id)}
    />
  );

  return (
    <div id="photo-grid" ref={ref}>
      {groups.map(({ key, label, photos: loadedItems }, index) => {
        const groupItems = index === groups.length - 1 ? [...loadedItems, ...coming] : loadedItems;
        const isComplete = !hasMore || index < groups.length - 1;
        const inAlbumIds = loadedItems.map(({ id }) => id).filter((id) => !isPlaceholder.has(id));
        return (
          <section key={key} aria-label={label} className="[&+&]:mt-1 md:[&+&]:mt-4">
            <div className="flex items-baseline gap-2.5 px-3.5 pb-2 pt-3.5 md:px-0">
              <h2 className="text-lg font-extrabold leading-tight text-slate-950 dark:text-white md:text-[1.4rem]">{label}</h2>
              {isComplete && inAlbumIds.length > 0 && (
                <span className="text-sm text-slate-500 dark:text-slate-400">
                  {inAlbumIds.length === 1 ? t('1 photo') : t('{count} photos', { count: inAlbumIds.length })}
                </span>
              )}
              {isSelecting ? (
                <button
                  type="button"
                  onClick={() => onSelectGroup(inAlbumIds)}
                  className="-my-2 ml-auto rounded-md py-2 text-sm font-semibold text-sky-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-sky-300"
                >
                  {t('Select all')}
                </button>
              ) : (
                isPhone &&
                index === 0 && (
                  <button
                    type="button"
                    onClick={onStartSelecting}
                    className="-my-2 ml-auto rounded-md py-2 text-[0.95rem] font-semibold text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-100"
                  >
                    {t('Select')}
                  </button>
                )
              )}
            </div>

            {isPhone ? (
              <div className="grid grid-cols-3 gap-0.5">
                {groupItems.map((photo, position) => {
                  const isBig = position === 0 && groupItems.length >= 3;
                  return (
                    <div key={getKey(photo)} className={cn(isBig && 'col-span-2 row-span-2')}>
                      {renderTile(photo, isBig)}
                    </div>
                  );
                })}
              </div>
            ) : (
              width > 0 && (
                <div className="flex flex-col" style={{ gap: ROW_GAP }}>
                  {makeRows(groupItems, shapes, width).map((row) => (
                    <div key={getKey(row.photos[0].photo)} className="flex" style={{ gap: ROW_GAP, height: row.height }}>
                      {row.photos.map(({ photo, width: photoWidth }) => (
                        <div key={getKey(photo)} className="h-full shrink-0" style={{ width: photoWidth }}>
                          {renderTile(photo)}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )
            )}
          </section>
        );
      })}
    </div>
  );
};

export default PhotoGrid;
