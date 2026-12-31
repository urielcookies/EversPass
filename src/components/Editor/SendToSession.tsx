import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useStore } from '@nanostores/react';
import { $clerkStore, $isLoadedStore, $userStore } from '@clerk/astro/client';
import { clamp, reject, sumBy, times } from 'lodash-es';
import EditorDialog from '@/components/Editor/EditorDialog';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageText, type Translate } from '@/i18n/usePageText';
import { getFreeStorageGB, getStorageLimitGB, maxSessions } from '@/lib/constants';
import { countKnownAlbums } from '@/lib/knownAlbums';
import {
  getKnownChoices,
  getLocalDeviceId,
  getSessionUrl,
  loadChoices,
  loadLinkedChoices,
  readSessionLink,
  saveLocalDeviceId,
  type SessionChoice,
  type SessionLink,
} from '@/lib/editor/session';
import { createSession } from '@/services/createSession';

interface SendToSessionProps {
  count: number;
  /** Sends one video of this size instead of photos. */
  videoBytes?: number;
  onSend: (choice: SessionChoice) => void;
  onClose: () => void;
}

const MB = 1024 ** 2;
const MAX_PLACEHOLDERS = 4;
const noteClass = 'text-sm text-slate-600 dark:text-slate-400';
const linkButtonClass = 'font-medium underline underline-offset-2';

const signInAppearance = {
  variables: {
    colorPrimary: '#2f6a48',
    colorBackground: 'var(--clerk-bg)',
    colorInputBackground: 'var(--clerk-input-bg)',
    colorInputText: 'var(--clerk-text)',
    colorText: 'var(--clerk-text)',
    borderRadius: '0.5rem',
  },
};

/** Kept until the page is reloaded, so a link is only pasted once. */
let rememberedLink: SessionLink | null = null;

/** What this window showed last for each person or link, to show it right away while it loads again. */
const lastChoices = new Map<string, SessionChoice[]>();

const describe = ({ session: { total_photos: total }, isShared }: SessionChoice, t: Translate): string => {
  const count = t(total === 1 ? '1 photo' : '{count} photos', { count: total });
  return isShared ? t('Shared with you, {count}', { count }) : count;
};

const SendToSession = ({ count, videoBytes, onSend, onClose }: SendToSessionProps) => {
  const { t, localize } = usePageText('editor');
  const isLoaded = useStore($isLoadedStore);
  const user = useStore($userStore);
  const [loadedChoices, setChoices] = useState<SessionChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [linked, setLinked] = useState(rememberedLink);
  const [isAskingLink, setIsAskingLink] = useState(false);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isReadingLink, setIsReadingLink] = useState(false);
  const userId = user?.id;
  const isVideo = videoBytes !== undefined;

  const ownerId = userId ?? getLocalDeviceId();
  const choicesKey = linked ? `link ${linked.sessionId}` : ownerId ?? 'guest';

  const load = useCallback(async () => {
    if (!isLoaded) {
      return;
    }
    setError(null);
    try {
      const loaded = linked ? await loadLinkedChoices(linked, userId) : await loadChoices(ownerId, userId);
      lastChoices.set(choicesKey, loaded);
      setChoices(loaded);
    } catch {
      setError("Your albums couldn't be reached.");
    }
  }, [isLoaded, linked, userId, ownerId, choicesKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeLinked = (next: SessionLink | null) => {
    rememberedLink = next;
    setChoices(null);
    setLinked(next);
    setIsAskingLink(false);
    setLink('');
  };

  const handleLink = async (event: FormEvent) => {
    event.preventDefault();
    setIsReadingLink(true);
    setLinkError(null);
    try {
      changeLinked(await readSessionLink(link, userId));
    } catch (failure) {
      setLinkError(failure instanceof Error ? failure.message : "That link didn't work.");
    } finally {
      setIsReadingLink(false);
    }
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      return;
    }
    setIsCreating(true);
    const deviceId = userId ?? getLocalDeviceId() ?? crypto.randomUUID();
    const response = await createSession({ device_id: deviceId, name: name.trim() });
    setIsCreating(false);
    if (!response) {
      setError("The album couldn't be created.");
      return;
    }
    if (!userId) {
      saveLocalDeviceId(deviceId);
    }
    onSend({
      session: response.data,
      isShared: false,
      canAdd: true,
      url: getSessionUrl(response.data.id, userId),
    });
  };

  const handleSignIn = () => {
    // This dialog blocks clicks outside of it, which would include the login window.
    onClose();
    const editorPath = localize(isVideo ? '/video-editor' : '/editor');
    $clerkStore.get()?.openSignIn({
      fallbackRedirectUrl: editorPath,
      signUpFallbackRedirectUrl: editorPath,
      appearance: signInAppearance,
    });
  };

  const renderLink = () => {
    if (linked) {
      return (
        <button type="button" className={`${noteClass} ${linkButtonClass}`} onClick={() => changeLinked(null)}>
          {t('Back to your albums')}
        </button>
      );
    }
    if (!isAskingLink) {
      return (
        <p className={noteClass}>
          <button type="button" className={linkButtonClass} onClick={() => setIsAskingLink(true)}>
            {t('Use an album link')}
          </button>
          {isLoaded && !user && (
            <>
              {` ${t('or')} `}
              <button type="button" className={linkButtonClass} onClick={handleSignIn}>
                {t('sign in')}
              </button>
              {` ${t('to see the albums in your account.')}`}
            </>
          )}
        </p>
      );
    }
    return (
      <>
        <form onSubmit={(event) => void handleLink(event)} className="flex gap-2">
          <Input
            autoFocus
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder={t('Paste an album link')}
            aria-label={t('Album link')}
            autoComplete="off"
          />
          <Button type="submit" variant="secondary-cta" loading={isReadingLink} disabled={!link.trim()}>
            {t('Continue')}
          </Button>
        </form>
        {linkError && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {t(linkError)}
          </p>
        )}
      </>
    );
  };

  const renderChoices = () => {
    if (error) {
      return (
        <>
          <p role="alert" className={noteClass}>
            {t(error)}
          </p>
          <Button variant="secondary-cta" className="w-full" onClick={() => void load()}>
            {t('Try again')}
          </Button>
          <ReportLink area={isVideo ? 'video' : 'photo'} className="text-sm" />
        </>
      );
    }
    const known = isLoaded ? lastChoices.get(choicesKey) ?? (linked ? null : getKnownChoices(ownerId, userId)) : null;
    const choices = loadedChoices ?? known;
    if (!choices) {
      const count = linked ? 1 : clamp(countKnownAlbums(ownerId ?? ''), 1, MAX_PLACEHOLDERS);
      return (
        <div role="status">
          <span className="sr-only">{t('Loading your albums...')}</span>
          <div aria-hidden="true" className="space-y-2 motion-safe:animate-pulse">
            {times(count, (index) => (
              <div key={index} className="h-[42px] rounded-md bg-slate-200 dark:bg-slate-800" />
            ))}
          </div>
        </div>
      );
    }

    const own = reject(choices, 'isShared');
    const usedBytes = sumBy(own.filter(({ session }) => !session.pass_until), ({ session }) => session.total_photos_bytes);
    const limitGB = getFreeStorageGB(Boolean(user));
    const freeMB = Math.floor(Math.max(0, limitGB * 1024 ** 3 - usedBytes) / MB);
    const isSingle = Boolean(linked);
    // Albums of other people use their own storage, which only the server knows
    const isTooLarge = isVideo && videoBytes / MB > freeMB;
    const hasRoom = ({ session, isShared }: SessionChoice): boolean =>
      !isVideo ||
      isShared ||
      isSingle ||
      (session.pass_until ? session.total_photos_bytes + videoBytes <= getStorageLimitGB(session, limitGB) * 1024 ** 3 : !isTooLarge);
    return (
      <>
        {isTooLarge && !isSingle && (
          <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
            {t("This video needs {size} MB and you have {free} MB left. Delete old albums, or export it smaller.", { size: Math.ceil(videoBytes / MB), free: freeMB })}
          </p>
        )}
        {choices.length > 0 ? (
          <ul className="max-h-64 space-y-2 overflow-y-auto">
            {choices.map((choice) => (
              <li key={choice.session.id}>
                <button
                  type="button"
                  disabled={!hasRoom(choice)}
                  onClick={() => onSend(choice)}
                  className="flex w-full disabled:opacity-40 items-center justify-between gap-3 rounded-md border border-slate-300 px-3 py-2.5 text-left text-sm hover:border-sky-500 dark:border-slate-700"
                >
                  <span className="min-w-0 truncate font-medium">{choice.session.name}</span>
                  <span className="shrink-0 text-xs text-slate-600 dark:text-slate-400">{describe(choice, t)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={noteClass}>
            {isSingle
              ? t('That album has expired or was deleted.')
              : t(
                  isVideo
                    ? "You don't have an album yet. Name one and your video goes straight into it."
                    : "You don't have an album yet. Name one and your photos go straight into it. Albums are deleted after 24 hours.",
                )}
          </p>
        )}
        {!isSingle && (Boolean(userId) || own.length < maxSessions) && (
          <form onSubmit={(event) => void handleCreate(event)} className="flex gap-2">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={200}
              placeholder={t('Album name')}
              aria-label={t('New album name')}
            />
            <Button
              type="submit"
              variant={choices.length > 0 ? 'secondary-cta' : 'primary-cta'}
              loading={isCreating}
              disabled={!name.trim() || isTooLarge}
            >
              {t('Create and send')}
            </Button>
          </form>
        )}
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {isSingle ? '' : `${t('About {size} MB of storage left.', { size: freeMB })} `}
          {t(isVideo ? 'Albums are deleted after 24 hours, so download your video too.' : 'Photos are sent at full size.')}
        </p>
      </>
    );
  };

  return (
    <EditorDialog
      title={t('Send to album')}
      description={t(
        isVideo
          ? 'Everyone in the album will see your video.'
          : count === 1
          ? 'This photo will be sent with any edits you made. Everyone in the album will see it.'
          : "All {count} photos will be sent, even ones you haven't edited. Everyone in the album will see them.",
        { count },
      )}
      onClose={onClose}
    >
      {renderChoices()}
      {renderLink()}
    </EditorDialog>
  );
};

export default SendToSession;
