import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { isEmpty, reject, sumBy, without } from 'lodash-es';
import { Plus } from 'lucide-react';
import { useSliding } from './albumMotion';
import AlbumCard from './AlbumCard';
import CreateAlbumForm, { getAlbumUrl } from './CreateAlbumForm';
import CreateSession from './CreateSession';
import InvitedSessions from './InvitedSessions';
import NewSessionDialog from './NewSessionDialog';
import StorageMeter from './StorageMeter';
import LogoLoader from '@/components/LogoLoader';
import SharePageModal from '@/components/PhotoContent/SharePageModal';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getFreeStorageGB, maxSessions, sessionsPerRequest } from '@/lib/constants';
import { getDataParam } from '@/lib/encryptRole';
import { moveAlbums } from '@/lib/albumTransition';
import { mustStopOffline } from '@/lib/offline';
import { cn } from '@/lib/utils';
import { deleteSessionById } from '@/services/deleteSession';
import type { SessionRecord } from '@/services/loadSessions';
import { getReadyLink } from '@/services/shortenUrl';
import { $sessions, fetchSessions } from '@/stores/sessionsStore';
import type { User } from '@/types/user';

interface LoadSessionContentProps {
  deviceId: string;
  sessions: SessionRecord[];
  user: User | null;
}

const LoadSessionContent = ({ deviceId, sessions: loadedSessions, user }: LoadSessionContentProps) => {
  const { t, localize } = usePageText();
  const { deviceId: loadedDeviceId, error } = useStore($sessions);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isSessionDeleting, setIsSessionDeleting] = useState(false);
  /** Keeps the list still while an album is being thrown away, or a new one is about to open. */
  const [frozenSessions, setFrozenSessions] = useState<SessionRecord[] | null>(null);
  /** Deleted albums, hidden right away instead of when the list is loaded again. */
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [sessionToDelete, setSessionToDelete] = useState<SessionRecord | null>(null);
  const [hasDeleteFailed, setHasDeleteFailed] = useState(false);
  const [sharedSession, setSharedSession] = useState<SessionRecord | null>(null);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [, setInvitedVersion] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);

  const sessions = frozenSessions ?? loadedSessions.filter(({ id }) => !deletedIds.includes(id));

  // The list is kept between pages, so it may be missing photos added since it was loaded.
  useEffect(() => {
    void fetchSessions(deviceId, 1, sessionsPerRequest, true);
  }, [deviceId]);

  const handleConfirmDelete = async () => {
    if (!sessionToDelete) return;
    const { id } = sessionToDelete;
    setIsDeleteDialogOpen(false);
    setIsSessionDeleting(true);
    setHasDeleteFailed(false);
    setFrozenSessions(sessions);

    const deletion = deleteSessionById(id, user?.id).then(
      () => true,
      (error) => {
        console.error("Delete failed:", error);
        return false;
      },
    );
    await moveAlbums(() => {
      setDeletedIds((current) => [...current, id]);
      setFrozenSessions(null);
    }, id);

    if (await deletion) {
      await fetchSessions(deviceId, 1, sessionsPerRequest, true);
    } else {
      await moveAlbums(() => setDeletedIds((current) => without(current, id)));
      setHasDeleteFailed(true);
    }
    setIsSessionDeleting(false);
  };

  useSliding(pageRef, sessions.map(({ id }) => id).join());

  const invitedSessions = getDataParam('useLocalStorage')?.invitedSessions ?? {};
  const hasInvited = !isEmpty(invitedSessions);
  const hasAlbums = sessions.length > 0;
  const isFull = !user && sessions.length >= maxSessions;
  // In a long list, the form would end up too far down to find.
  const hasCreateTile = sessions.length < maxSessions;

  if (!hasAlbums && loadedDeviceId !== deviceId) {
    return (
      <div className="py-20 text-center text-slate-600 dark:text-slate-400">
        {error ? (
          <>
            <p role="alert">{t("Your albums couldn't be loaded. Check your connection and try again.")}</p>
            <Button
              variant="secondary-cta"
              className="mt-5"
              onClick={() => void fetchSessions(deviceId, 1, sessionsPerRequest, true)}
            >
              {t('Try again')}
            </Button>
            <p className="mt-4 text-sm">
              <ReportLink area="albums" kind="load" />
            </p>
          </>
        ) : (
          <LogoLoader label={t('Loading Albums...')} />
        )}
      </div>
    );
  }

  // The new album would show up here just before its own page opens
  const handleCreatingChange = (isCreating: boolean) => setFrozenSessions(isCreating ? sessions : null);

  if (!hasAlbums && !hasInvited) {
    return <CreateSession deviceId={deviceId} user={user} onCreatingChange={handleCreatingChange} />;
  }

  const createTile = hasCreateTile && (
    <li data-slide="create" className="hidden h-72 list-none flex-col justify-end rounded-md border border-slate-300 p-6 dark:border-slate-700 sm:max-lg:h-56 sm:max-lg:p-4 sm:flex">
      <h2 className="text-xl font-bold leading-tight text-slate-950 [font-stretch:112%] dark:text-white">
        {!user && sessions.length === maxSessions - 1 ? t('Room for one more') : t('Start a new album')}
      </h2>
      <p className="mb-4 mt-1.5 text-sm text-slate-600 dark:text-slate-400">{t('It deletes itself after 24 hours.')}</p>
      <CreateAlbumForm deviceId={deviceId} user={user} onCreatingChange={handleCreatingChange} />
    </li>
  );

  return (
    <div ref={pageRef} className="-mt-[72px] space-y-12 pb-10 lg:-mt-12">
      <div>
        <header className="mb-6 flex flex-wrap items-end gap-4 max-[374px]:gap-2 lg:mb-7">
          <div className="mr-auto">
            <h1 className="text-3xl font-bold leading-none text-slate-950 [font-stretch:115%] dark:text-white lg:text-4xl">
              {t('Albums')}
            </h1>
            <StorageMeter
              usedBytes={sumBy(reject(sessions, 'pass_until'), 'total_photos_bytes')}
              limitGB={getFreeStorageGB(Boolean(user))}
            />
          </div>
          {isFull && (
            <p className="text-sm leading-snug text-slate-600 dark:text-slate-400 max-sm:mt-1 max-sm:w-full sm:text-right">
              <span className="block font-semibold text-slate-900 dark:text-slate-100">
                {t("You've used all {max} albums", { max: maxSessions })}
              </span>
              {t('Delete one, or log in for unlimited.')}
            </p>
          )}
          {!isFull && (
            <Button
              variant="primary-cta"
              className={cn('h-11 shrink-0 text-[15px] shadow-none max-[374px]:px-3', hasCreateTile && 'sm:hidden')}
              onClick={() => setIsDialogOpen(true)}
            >
              <Plus />
              {t('New album')}
            </Button>
          )}
        </header>

        {hasDeleteFailed && (
          <p role="alert" className="mb-5 text-sm text-red-700 dark:text-red-400">
            {t("The album couldn't be deleted. Check your connection and try again.")} <ReportLink area="albums" className="underline" />
          </p>
        )}

        <section aria-labelledby="my-albums">
          <h2 id="my-albums" className="mb-5 text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white">
            {t('My albums')}
          </h2>
          {!hasAlbums && (
            <p className="text-slate-600 dark:text-slate-400 sm:mb-6">{t("You haven't made any albums yet.")}</p>
          )}
          <ul className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {sessions.map((session) => (
              <AlbumCard
                key={session.id}
                sessionId={session.id}
                name={session.name}
                href={getAlbumUrl(session.id, user, localize)}
                expiresAt={session.expires_at}
                photoCount={session.total_photos}
                version={`${session.total_photos} ${session.updated}`}
                canAddPhotos
                removeLabel={t('Delete album')}
                isDisabled={isSessionDeleting}
                onRemove={() => {
                  if (mustStopOffline(t('Deleting needs internet.'))) {
                    return;
                  }
                  setSessionToDelete(session);
                  setIsDeleteDialogOpen(true);
                }}
                onShare={() => {
                  if (!getReadyLink(session.id, 'VIEWER') && mustStopOffline(t('Sharing a new link needs internet.'))) {
                    return;
                  }
                  setSharedSession(session);
                  setIsShareOpen(true);
                }}
              />
            ))}
            {createTile}
          </ul>
        </section>
      </div>

      {hasInvited && (
        <InvitedSessions
          user={user}
          invitedSessions={invitedSessions}
          onChange={() => setInvitedVersion((version) => version + 1)}
        />
      )}

      <NewSessionDialog isOpen={isDialogOpen} setIsOpen={setIsDialogOpen} deviceId={deviceId} user={user} onCreatingChange={handleCreatingChange} />

      {sharedSession && (
        <SharePageModal
          isOpen={isShareOpen}
          onClose={() => setIsShareOpen(false)}
          sessionId={sharedSession.id}
          sessionName={sharedSession.name}
          expireAt={sharedSession.expires_at}
          roleId="OWNER"
        />
      )}

      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Are you absolutely sure?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('This action cannot be undone. This will permanently delete the album named')}{" "}
              <span className="font-semibold text-slate-900 dark:text-white">
                "{sessionToDelete?.name}"
              </span>{" "}
              {t('and all of its data.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="bg-red-600 hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-800">
              {t('Continue')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default LoadSessionContent;
