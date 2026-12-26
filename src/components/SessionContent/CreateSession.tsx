import CreateAlbumForm from './CreateAlbumForm';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';

interface CreateSessionProps {
  deviceId: string;
  user?: User | null;
  setHasCreatedSessionTrueHandler?: () => void;
  onCreatingChange?: (isCreating: boolean) => void;
}

const PRINT_CLASS = 'absolute inset-0 rounded-sm border-[9px] border-b-[30px] border-slate-200 shadow-md';

/** Shown while there are no albums. */
const CreateSession = ({ deviceId, user = null, setHasCreatedSessionTrueHandler, onCreatingChange }: CreateSessionProps) => {
  const { t } = usePageText();

  return (
    <div className="-mt-14 flex items-center gap-16 pb-10 lg:-mt-4">
      <div className="w-full max-w-xl">
        <h1 className="text-4xl font-bold leading-[1.05] text-slate-950 [font-stretch:115%] dark:text-white sm:text-5xl">
          {t('What are you celebrating?')}
        </h1>
        <p className="mb-7 mt-4 leading-relaxed text-slate-600 dark:text-slate-400">
          {t("Name an album, share the QR code, and everyone's photos land in one place. It deletes itself after 24 hours.")}
        </p>
        <CreateAlbumForm isInline deviceId={deviceId} user={user} onCreated={setHasCreatedSessionTrueHandler} onCreatingChange={onCreatingChange} />
      </div>
      <div aria-hidden className="relative mx-auto hidden h-56 w-48 shrink-0 lg:block">
        <span className={`${PRINT_CLASS} -translate-x-14 -rotate-[11deg] bg-[#e3b04b]`} />
        <span className={`${PRINT_CLASS} translate-x-14 rotate-[11deg] bg-[#b5533c]`} />
        <span className={`${PRINT_CLASS} bg-sky-600`} />
      </div>
    </div>
  );
};

export default CreateSession;
