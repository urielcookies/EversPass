import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { deburr, partition } from 'lodash-es';
import { FileUp, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOffline } from '@/hooks/useOffline';
import { usePageText } from '@/i18n/usePageText';
import { FIRST_TIME, mustStopOffline } from '@/lib/offline';
import { $ownFonts, addFonts, findFont, findMissing, FONT_GROUPS, getFont, getFontGroup, getFontsOf, isFontLoaded, loadFont, loadOwnFonts, removeOwnFont, toFontId, type FontGroup, type FontId } from '@/lib/videoEditor/fonts';
import { isAppleTouch } from '@/lib/videoEditor/limits';
import { cn } from '@/lib/utils';
import { Chips } from './controls';

type Group = FontGroup | 'own';
const GROUP_NAMES: Record<Group, string> = { basic: 'Basic', elegant: 'Elegant', bold: 'Bold', handwritten: 'Handwritten', typewriter: 'Typewriter', own: 'My fonts' };

/** Some fonts have no letters at all, only little pictures. */
const MOST_MISSING = 12;

interface FontButtonProps {
  id: FontId;
  name: string;
  isChosen: boolean;
  onChoose: () => void;
  className?: string;
}

/** A font shows its name in its own letters, as soon as they're here. They only load once it shows, because there are many. */
const FontButton = ({ id, name, isChosen, onChoose, className }: FontButtonProps) => {
  const { t } = usePageText();
  const isAway = useOffline();
  const [isReady, setIsReady] = useState(() => isFontLoaded(id));
  const [hasFailed, setHasFailed] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let isCurrent = true;
    setIsReady(isFontLoaded(id));
    setHasFailed(false);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          observer.disconnect();
          void loadFont(id).then(
            () => isCurrent && setIsReady(true),
            () => isCurrent && setHasFailed(true),
          );
        }
      },
      { rootMargin: '80px' },
    );
    if (ref.current) {
      observer.observe(ref.current);
    }
    return () => {
      isCurrent = false;
      observer.disconnect();
    };
  }, [id, isAway]);
  const needsInternet = isAway && hasFailed && !isReady;
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={isChosen}
      // Someone who is writing keeps the keyboard
      onMouseDown={(event) => event.preventDefault()}
      aria-disabled={needsInternet || undefined}
      onClick={() => !(needsInternet && mustStopOffline(t(FIRST_TIME))) && onChoose()}
      style={isReady ? { font: getFont({ font: id, weight: 600 }, 18) } : undefined}
      className={cn(
        'h-12 max-w-48 shrink-0 truncate rounded-md border border-slate-700 bg-slate-800 px-3 text-lg text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
        needsInternet && 'opacity-50',
        isChosen && 'border-amber-400 ring-1 ring-inset ring-amber-400',
        className,
      )}
    >
      {name}
    </button>
  );
};

interface FontPickerProps {
  /** Missing while the design decides. */
  value: string | undefined;
  /** The one the design has. */
  usual: FontId;
  /** Shows a way to add font files. */
  canAdd?: boolean;
  onChange: (font: string | undefined) => void;
}

/** The fonts someone added, with everything there is to do and say about them. */
const useOwnFonts = (value: string | undefined, onChange: FontPickerProps['onChange']) => {
  const { t } = usePageText();
  const own = useStore($ownFonts);
  const inputRef = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => void loadOwnFonts(), []);

  const chosen = findFont(value);
  const chosenOwn = own.find((font) => toFontId(font) === chosen);
  const missing = chosenOwn && isFontLoaded(toFontId(chosenOwn)) ? findMissing(toFontId(chosenOwn)) : [];

  const add = async (files: readonly File[]) => {
    const result = await addFonts(files);
    setFailed(result.failed);
    if (result.added.length > 0) {
      onChange(toFontId(result.added[0]));
    }
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      multiple
      // iPhones don't know all of these, and then nothing could be chosen
      accept={isAppleTouch ? undefined : '.ttf,.otf,.woff,.woff2'}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = '';
        void add(files);
      }}
      className="hidden"
    />
  );
  const addButton = (
    <Button type="button" variant="secondary-cta" className="h-12 shrink-0 px-3" onClick={() => inputRef.current?.click()}>
      <FileUp />
      {t('Add a font')}
    </Button>
  );
  const notes = (
    <>
      {failed.length > 0 && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("{names} can't be used. Fonts are TTF, OTF or WOFF files.", { names: failed.join(', ') })}
        </p>
      )}
      {missing.length > 0 && (
        <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
          {t('This font has no {letters}. They show in another font.', { letters: missing.length > MOST_MISSING ? `${missing.slice(0, MOST_MISSING).join(' ')} …` : missing.join(' ') })}
        </p>
      )}
      {chosenOwn && (
        <Button
          type="button"
          variant="ghost"
          className="h-10 px-2"
          onClick={() => {
            onChange(undefined);
            void removeOwnFont(chosenOwn);
          }}
        >
          <Trash2 />
          {t('Remove {name}', { name: chosenOwn.name })}
        </Button>
      )}
    </>
  );
  return { own: own.map((font) => ({ id: toFontId(font), name: font.name })), chosen, chosenOwn, input, addButton, notes };
};

const ALL_FONTS = FONT_GROUPS.flatMap((group) => getFontsOf(group).map((font) => ({ ...font, group })));

interface AllFontsProps extends FontPickerProps {
  /** The ones this video has already. They come first. */
  used: readonly string[];
}

/** One row above the keyboard. */
export const FontRow = ({ value, usual, used, onChange }: AllFontsProps) => {
  const { t } = usePageText();
  const { own, chosen } = useOwnFonts(value, onChange);
  const rowRef = useRef<HTMLDivElement>(null);
  const [first, others] = partition([...own, ...ALL_FONTS], ({ id }) => used.includes(id));
  // The chosen one can be far to the right
  useEffect(() => {
    const button = rowRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (button && rowRef.current) {
      rowRef.current.scrollLeft = button.offsetLeft - rowRef.current.clientWidth / 2 + button.clientWidth / 2;
    }
  }, []);
  return (
    <div ref={rowRef} role="group" aria-label={t('Font')} className="relative flex gap-2 overflow-x-auto px-3 [scrollbar-width:none]">
      <FontButton id={usual} name={t('Default')} isChosen={chosen === null} onChoose={() => onChange(undefined)} />
      {[...first, ...others].map(({ id, name }) => (
        <FontButton key={id} id={id} name={name} isChosen={chosen === id} onChoose={() => onChange(id)} />
      ))}
    </div>
  );
};

/** Lets someone type "nandu" for "Ñandú". */
const toPlain = (text: string): string => deburr(text).trim().toLowerCase();

/** All fonts at once, with a search. */
export const FontGrid = ({ value, usual, used, canAdd = false, onChange }: AllFontsProps) => {
  const { t } = usePageText();
  const { own, chosen, input, addButton, notes } = useOwnFonts(value, onChange);
  const [search, setSearch] = useState('');
  const wanted = toPlain(search);
  const fonts = [...own.map((font) => ({ ...font, group: 'own' as const })), ...ALL_FONTS].filter(({ name, group }) => toPlain(`${name} ${t(GROUP_NAMES[group])}`).includes(wanted));
  const [first, others] = partition(fonts, ({ id }) => used.includes(id));
  return (
    <div className="space-y-3">
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('Search fonts')}
        aria-label={t('Search fonts')}
        autoComplete="off"
        className="h-11 w-full rounded-full border-0 bg-slate-100 px-4 text-base placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:bg-slate-800 dark:placeholder:text-slate-400"
      />
      {notes}
      <div role="group" aria-label={t('Font')} className="grid grid-cols-2 gap-2">
        {!wanted && <FontButton id={usual} name={t('Default')} isChosen={chosen === null} onChoose={() => onChange(undefined)} className="h-14 w-full" />}
        {[...first, ...others].map(({ id, name }) => (
          <FontButton key={id} id={id} name={name} isChosen={chosen === id} onChoose={() => onChange(id)} className="h-14 w-full" />
        ))}
      </div>
      {fonts.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">{t('No font has that name.')}</p>}
      {canAdd && (
        <div className="space-y-1.5">
          {addButton}
          <p className="text-xs text-slate-600 dark:text-slate-400">{t('Your fonts stay in this browser, for all of your projects.')}</p>
        </div>
      )}
      {input}
    </div>
  );
};

/** All fonts, in groups, so only a few have to load at once. */
const FontPicker = ({ value, usual, canAdd = false, onChange }: FontPickerProps) => {
  const { t } = usePageText();
  const { own, chosen, chosenOwn, input, addButton, notes } = useOwnFonts(value, onChange);
  const [chosenGroup, setChosenGroup] = useState<Group | null>(null);
  const group = chosenGroup ?? (chosenOwn ? 'own' : (getFontGroup(chosen ?? usual) ?? 'basic'));
  const fonts = group === 'own' ? own : getFontsOf(group);

  return (
    <div className="space-y-1.5">
      <Chips<Group> isRow label={t('Kind of font')} items={[...FONT_GROUPS, ...(canAdd || own.length > 0 ? (['own'] as const) : [])].map((item) => ({ value: item, name: t(GROUP_NAMES[item]) }))} value={group} onChange={setChosenGroup} />
      <div role="group" aria-label={t('Font')} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [[data-tool-panel]_&]:flex-wrap">
        <FontButton id={usual} name={t('Default')} isChosen={chosen === null} onChoose={() => onChange(undefined)} />
        {fonts.map(({ id, name }) => (
          <FontButton key={id} id={id} name={name} isChosen={chosen === id} onChoose={() => onChange(id)} />
        ))}
        {group === 'own' && canAdd && addButton}
      </div>
      {group === 'own' && notes}
      {group === 'own' && <p className="text-xs text-slate-600 dark:text-slate-400">{t('Your fonts stay in this browser, for all of your projects.')}</p>}
      {input}
    </div>
  );
};

export default FontPicker;
