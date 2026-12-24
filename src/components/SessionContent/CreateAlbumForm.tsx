import { useId, useState, type FormEvent } from 'react';
import { navigate } from 'astro:transitions/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageText } from '@/i18n/usePageText';
import { setDataParam } from '@/lib/encryptRole';
import { cn } from '@/lib/utils';
import { createSession } from '@/services/createSession';
import type { User } from '@/types/user';

interface CreateAlbumFormProps {
  deviceId: string;
  user: User | null;
  /** Puts the button next to the name when there is room. */
  isInline?: boolean;
  autoFocus?: boolean;
  /** Called before moving on to the new album. */
  onCreated?: () => void;
  onCreatingChange?: (isCreating: boolean) => void;
}

// The most the backend accepts.
const MAX_NAME_LENGTH = 200;

/** Where the owner opens an album. */
export const getAlbumUrl = (
  sessionId: string,
  deviceId: string,
  user: User | null,
  localize: (path: string) => string,
): string =>
  user
    ? `/app/albums/photos/${sessionId}`
    : `${localize('/albums/photos')}?data=${setDataParam({ deviceId, sessionId, roleId: 'OWNER' })}`;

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
    setCreating(true);
    const response = await createSession({ device_id: deviceId, name: name.trim() });
    setCreating(false);
    if (!response?.data?.id) {
      setHasFailed(true);
      return;
    }
    onCreated?.();
    navigate(getAlbumUrl(response.data.id, deviceId, user, localize));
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
          {t("The album couldn't be created. Check your connection and try again.")}
        </p>
      )}
    </form>
  );
};

export default CreateAlbumForm;
