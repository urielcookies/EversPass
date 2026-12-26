import { useId, useState, type FormEvent } from 'react';
import { navigate, type TransitionBeforePreparationEvent } from 'astro:transitions/client';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageText } from '@/i18n/usePageText';
import { setDataParam } from '@/lib/encryptRole';
import { mustStopOffline } from '@/lib/offline';
import { cn } from '@/lib/utils';
import { createSession } from '@/services/createSession';
import { NEW_ALBUM_ID, rememberCreatedSession, startNewAlbum } from '@/stores/sessionsStore';
import type { User } from '@/types/user';

interface CreateAlbumFormProps {
  deviceId: string;
  user: User | null;
  /** Puts the button next to the name when there is room. */
  isInline?: boolean;
  autoFocus?: boolean;
  /** Called before moving on to the new album. The page stays until that one is ready. */
  onCreated?: () => void;
  onCreatingChange?: (isCreating: boolean) => void;
}

/** Older than this, the page could belong to a version that was replaced since. */
const MAX_PAGE_AGE_MS = 5 * 60 * 1000;

/** The empty album page, which is the same for every new album. */
let albumPage: { address: string; html: string; loadedAt: number } | null = null;

const parsePage = (html: string): Document => {
  const page = new DOMParser().parseFromString(html, 'text/html');
  page.querySelectorAll('noscript').forEach((element) => element.remove());
  return page;
};

/** Styles this page doesn't have yet would otherwise come in after the album shows. */
const loadStyles = (page: Document): void => {
  page.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]').forEach((style) => {
    const address = style.getAttribute('href');
    if (address && !document.head.querySelector(`link[href="${CSS.escape(address)}"]`)) {
      const link = document.createElement('link');
      Object.assign(link, { rel: 'preload', as: 'style', href: address });
      document.head.append(link);
    }
  });
};

/** Loads the album page and its code early, so it can open on the tap. */
const loadAlbumPage = async (address: string): Promise<void> => {
  try {
    const [response] = await Promise.all([fetch(address), import('@/components/PhotoContent/PhotoSessionContent')]);
    if (response.ok && !response.redirected) {
      const html = await response.text();
      loadStyles(parsePage(html));
      albumPage = { address, html, loadedAt: Date.now() };
    }
  } catch {
    // The album is created first instead, and then opened the usual way
  }
};

const getAlbumPage = (address: string): string | null =>
  albumPage?.address === address && Date.now() - albumPage.loadedAt < MAX_PAGE_AGE_MS ? albumPage.html : null;

/** Gives the next change of page what was already loaded, instead of asking the server for it. */
const openWithPage = (html: string, address: string): void => {
  document.addEventListener(
    'astro:before-preparation',
    (event) => {
      const change = event as TransitionBeforePreparationEvent;
      change.loader = async () => {
        change.newDocument = parsePage(html);
      };
    },
    { once: true },
  );
  void navigate(address);
};

// The most the backend accepts.
const MAX_NAME_LENGTH = 200;

/** Where the owner opens an album. */
export const getAlbumUrl = (
  sessionId: string,
  user: User | null,
  localize: (path: string) => string,
): string =>
  user
    ? `/app/albums/photos/${sessionId}`
    : `${localize('/albums/photos')}?data=${setDataParam({ sessionId, roleId: 'OWNER' })}`;

const CreateAlbumForm = ({
  deviceId,
  user,
  isInline = false,
  autoFocus = false,
  onCreated,
  onCreatingChange,
}: CreateAlbumFormProps) => {
  const { t, localize } = usePageText();
  const inputId = useId();
  const [name, setName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const pageAddress = user ? `/app/albums/photos/${NEW_ALBUM_ID}` : localize('/albums/photos');

  const setCreating = (isNowCreating: boolean) => {
    setIsCreating(isNowCreating);
    onCreatingChange?.(isNowCreating);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isCreating || !name.trim()) {
      return;
    }
    setHasFailed(false);
    if (mustStopOffline(t('Creating an album needs internet.'))) {
      return;
    }
    setCreating(true);
    const page = getAlbumPage(pageAddress);
    if (page && navigator.onLine) {
      startNewAlbum(deviceId, name.trim());
      onCreated?.();
      openWithPage(page, getAlbumUrl(NEW_ALBUM_ID, user, localize));
      return;
    }
    const response = await createSession({ device_id: deviceId, name: name.trim() });
    if (!response?.data?.id) {
      setCreating(false);
      setHasFailed(true);
      return;
    }
    rememberCreatedSession(response.data);
    onCreated?.();
    // Still busy until the album opens, so this page doesn't move in the meantime
    navigate(getAlbumUrl(response.data.id, user, localize));
  };

  return (
    <form autoComplete="off" onSubmit={handleSubmit}>
      <div className={cn('flex flex-col gap-2.5', isInline && 'sm:flex-row')}>
        <label htmlFor={inputId} className="sr-only">
          {t('Album Name')}
        </label>
        <Input
          id={inputId}
          value={name}
          maxLength={MAX_NAME_LENGTH}
          placeholder={t('Album Name')}
          autoFocus={autoFocus}
          onFocus={() => {
            if (!getAlbumPage(pageAddress)) {
              void loadAlbumPage(pageAddress);
            }
          }}
          onChange={(event) => setName(event.target.value)}
          className="h-12 border-slate-400 px-3.5 placeholder:text-slate-500 dark:border-slate-600 dark:placeholder:text-slate-400 md:text-base"
        />
        <Button
          type="submit"
          variant="primary-cta"
          loading={isCreating}
          disabled={!name.trim() || isCreating}
          className="h-12 shrink-0 px-6 text-[15px] shadow-none"
        >
          {t('Create Album')}
        </Button>
      </div>
      {hasFailed && (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
          {t("The album couldn't be created. Check your connection and try again.")} <ReportLink area="albums" className="underline" />
        </p>
      )}
    </form>
  );
};

export default CreateAlbumForm;
