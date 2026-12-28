import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { Chips, NumberField } from './controls';

const USUAL_SECONDS = [1, 2, 3, 5, 10];
const SHORTEST = 0.1;
const LONGEST = 600;

interface TitleLengthProps {
  /** In seconds, like everything here. */
  length: number;
  /** Until the next title on the same track, or without an end. */
  room: number;
  onChange: (seconds: number) => void;
  onClose: () => void;
}

/** How long a title or a sticker stays, from the right click menu. */
const TitleLength = ({ length, room, onChange, onClose }: TitleLengthProps) => {
  const { t } = usePageText();
  const longest = Math.min(LONGEST, room);
  const choose = (seconds: number) => {
    onChange(seconds);
    onClose();
  };
  return (
    <EditorDialog title={t('Length')} description={t('How long it stays')} onClose={onClose}>
      {/* The field has saved by the time this hears about it */}
      <div onKeyDown={(event) => event.key === 'Enter' && event.target instanceof HTMLInputElement && onClose()}>
        <NumberField label={t('Exact length')} value={length} min={SHORTEST} max={longest} unit={t('seconds')} onChange={onChange} />
      </div>
      <Chips<number>
        label={t('How long it stays')}
        items={USUAL_SECONDS.filter((seconds) => seconds <= longest).map((value) => ({ value, name: t('{count} s', { count: value }) }))}
        value={length}
        onChange={choose}
      />
      {room < LONGEST && <p className="text-sm text-slate-600 dark:text-slate-400">{t('{count} seconds at most, because something else comes after it on this track.', { count: Number(room.toFixed(2)) })}</p>}
      <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
        {t('Done')}
      </Button>
    </EditorDialog>
  );
};

export default TitleLength;
