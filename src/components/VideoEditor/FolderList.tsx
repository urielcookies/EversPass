import { ChevronRight, Files, Folder, FolderOpen } from 'lucide-react';
import { groupBy } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { Media } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

export interface MediaFolder {
  /** Like "Trip/Day 1". The top of the list is an empty text. */
  path: string;
  name: string;
  /** Files in it and in the folders inside it. */
  count: number;
}

const getPath = ({ folder }: Media): string => (typeof folder === 'string' ? folder : '');
const isWithin = (path: string, folder: string): boolean => folder === '' || path === folder || path.startsWith(`${folder}/`);

/** Files right in this folder. */
export const getFilesIn = (media: readonly Media[], folder: string): Media[] => media.filter((item) => getPath(item) === folder);

/** Files in this folder and in every folder inside it. */
export const getFilesWithin = (media: readonly Media[], folder: string): Media[] => media.filter((item) => isWithin(getPath(item), folder));

/** Cameras put their clips a few empty folders deep, so those open as one. */
const skipEmpty = (paths: string[], path: string): string => {
  const [first] = paths;
  const next = first.slice(path.length + 1).split('/')[0];
  const deeper = `${path}/${next}`;
  return next && paths.every((other) => isWithin(other, deeper)) ? skipEmpty(paths, deeper) : path;
};

export const listFolders = (media: readonly Media[], folder: string): MediaFolder[] => {
  const start = folder === '' ? 0 : folder.length + 1;
  const deeper = getFilesWithin(media, folder)
    .map(getPath)
    .filter((path) => path !== folder);
  return Object.entries(groupBy(deeper, (path) => path.slice(start).split('/')[0]))
    .map(([name, paths]) => ({ path: skipEmpty(paths, folder === '' ? name : `${folder}/${name}`), name, count: paths.length }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
};

/** The folders someone went through to get here, with this one last. */
export const findTrail = (media: readonly Media[], folder: string): MediaFolder[] => {
  const trail: MediaFolder[] = [];
  let next: MediaFolder | undefined;
  do {
    next = listFolders(media, trail.at(-1)?.path ?? '').find(({ path }) => folder !== '' && isWithin(folder, path));
    if (next) {
      trail.push(next);
    }
  } while (next && next.path !== folder);
  return trail;
};

interface FolderTileProps {
  folder: MediaFolder;
  onOpen: (path: string) => void;
}

/** One folder between the files. */
export const FolderTile = ({ folder: { path, name, count }, onOpen }: FolderTileProps) => {
  const { t } = usePageText();
  return (
    <button
      type="button"
      title={t('Open {name}', { name })}
      onClick={() => onOpen(path)}
      className="block w-full rounded text-left hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      <span className="flex aspect-video w-full items-center justify-center rounded bg-slate-200 text-sky-700 dark:bg-slate-800 dark:text-sky-300">
        <Folder className="h-2/5 w-2/5 fill-current" strokeWidth={1.5} aria-hidden />
      </span>
      <span className="mt-1 flex gap-1.5 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">{count}</span>
      </span>
    </button>
  );
};

interface FolderTreeProps {
  media: Media[];
  /** The one that is open. */
  folder: string;
  onOpen: (path: string) => void;
}

const INDENT_REM = 0.875;

const FolderRow = ({ row, depth, isOpen, onOpen }: { row: MediaFolder; depth: number; isOpen: boolean; onOpen: (path: string) => void }) => {
  const Icon = row.path === '' ? Files : isOpen ? FolderOpen : Folder;
  return (
    <button
      type="button"
      aria-current={isOpen || undefined}
      title={row.path || row.name}
      onClick={() => onOpen(row.path)}
      style={{ paddingLeft: `${0.625 + depth * INDENT_REM}rem` }}
      className={cn(
        'flex h-10 w-full items-center gap-2 rounded-md pr-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
        isOpen ? 'bg-slate-200 font-semibold dark:bg-slate-800' : 'hover:bg-slate-100 dark:hover:bg-slate-900',
      )}
    >
      <Icon className="h-4 w-4 shrink-0 opacity-80" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{row.name}</span>
      <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">{row.count}</span>
    </button>
  );
};

/** Every folder of this video, next to its files. */
const FolderTree = ({ media, folder, onOpen }: FolderTreeProps) => {
  const { t } = usePageText();
  const showInside = (parent: string, depth: number) => {
    const folders = listFolders(media, parent);
    return (
      folders.length > 0 && (
        <ul>
          {folders.map((row) => (
            <li key={row.path}>
              <FolderRow row={row} depth={depth} isOpen={row.path === folder} onOpen={onOpen} />
              {showInside(row.path, depth + 1)}
            </li>
          ))}
        </ul>
      )
    );
  };
  return (
    <nav aria-label={t('Folders')}>
      <FolderRow row={{ path: '', name: t('All files'), count: media.length }} depth={0} isOpen={folder === ''} onOpen={onOpen} />
      {showInside('', 1)}
    </nav>
  );
};

/** Where the open folder is, with a way back to each one before it. */
export const FolderTrail = ({ media, folder, onOpen }: FolderTreeProps) => {
  const { t } = usePageText();
  const steps = [{ path: '', name: t('All files') }, ...findTrail(media, folder)];
  return (
    <ol className="flex min-w-0 flex-1 items-center text-sm">
      {steps.map(({ path, name }, index) => (
        <li key={path} className="flex min-w-0 items-center">
          {index > 0 && <ChevronRight className="h-4 w-4 shrink-0 opacity-50" aria-hidden />}
          {index === steps.length - 1 ? (
            <span className="truncate px-1.5 font-semibold">{name}</span>
          ) : (
            <button type="button" onClick={() => onOpen(path)} className="h-9 truncate rounded px-1.5 text-slate-600 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white">
              {name}
            </button>
          )}
        </li>
      ))}
    </ol>
  );
};

export default FolderTree;
