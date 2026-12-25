import PrivateNote from '@/components/Editor/PrivateNote';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

interface StartScreenProps {
  isDragging: boolean;
  isOpening: boolean;
  onChoose: () => void;
}

const PRINT_CLASS =
  'absolute inset-0 rounded-sm border-[5px] border-b-[16px] border-white shadow-md transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none dark:border-slate-200';

/** Shown only while there are no saved photos. */
const StartScreen = ({ isDragging, isOpening, onChoose }: StartScreenProps) => {
  const { t } = usePageText('editor');
  return (
  <button
    type="button"
    onClick={onChoose}
    disabled={isOpening}
    className={cn(
      'group flex h-full w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 text-center transition-colors',
      isDragging
        ? 'border-sky-500 bg-sky-500/10'
        : 'border-slate-300 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:hover:border-slate-500 dark:hover:bg-slate-900',
    )}
  >
    <span aria-hidden className="relative block h-28 w-24">
      <span
        className={cn(
          PRINT_CLASS,
          'bg-[#e3b04b]',
          isDragging ? '-translate-x-12 -rotate-[16deg]' : '-translate-x-5 -rotate-[9deg] group-hover:-translate-x-9 group-hover:-rotate-[13deg]',
        )}
      />
      <span
        className={cn(
          PRINT_CLASS,
          'bg-[#b5533c]',
          isDragging ? 'translate-x-12 rotate-[16deg]' : 'translate-x-5 rotate-[9deg] group-hover:translate-x-9 group-hover:rotate-[13deg]',
        )}
      />
      <span className={cn(PRINT_CLASS, 'bg-sky-600', isDragging && '-translate-y-2')} />
    </span>
    <span className="mt-9 text-2xl font-bold text-slate-950 [font-stretch:115%] dark:text-white lg:text-3xl">
      {isDragging ? (
        t('Let go to add them')
      ) : (
        <>
          <span className="[@media(hover:none)]:hidden">{t('Drop your photos here')}</span>
          <span className="hidden [@media(hover:none)]:inline">{t('Choose your photos')}</span>
        </>
      )}
    </span>
    <span className="mt-2.5 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-400">
      <span className="[@media(hover:none)]:hidden">{t('Or click to choose them.')} </span>
      {t('JPEG, PNG, WebP or camera RAW.')}
    </span>
    <PrivateNote className="mt-5 max-w-sm" />
  </button>
  );
};

export default StartScreen;
