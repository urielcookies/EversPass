import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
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
}

/** A font shows its name in its own letters, as soon as they're here. */
const FontButton = ({ id, name, isChosen, onChoose }: FontButtonProps) => {
  const { t } = usePageText();
  const isAway = useOffline();
  const [isReady, setIsReady] = useState(() => isFontLoaded(id));
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    setIsReady(isFontLoaded(id));
    setHasFailed(false);
    void loadFont(id).then(
      () => isCurrent && setIsReady(true),
      () => isCurrent && setHasFailed(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [id, isAway]);
  const needsInternet = isAway && hasFailed && !isReady;
  return (
    <button
      type="button"
      aria-pressed={isChosen}
      aria-disabled={needsInternet || undefined}
      onClick={() => !(needsInternet && mustStopOffline(t(FIRST_TIME))) && onChoose()}
      style={isReady ? { font: getFont({ font: id, weight: 600 }, 18) } : undefined}
      className={cn(
        'h-12 max-w-48 shrink-0 truncate rounded-md border border-slate-700 bg-slate-800 px-3 text-lg text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
        needsInternet && 'opacity-50',
        isChosen && 'border-amber-400 ring-1 ring-inset ring-amber-400',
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

/** All fonts, in groups, so only a few have to load at once. */
const FontPicker = ({ value, usual, canAdd = false, onChange }: FontPickerProps) => {
  const { t } = usePageText();
  const own = useStore($ownFonts);
  const inputRef = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [chosenGroup, setChosenGroup] = useState<Group | null>(null);
  useEffect(() => void loadOwnFonts(), []);

  const chosen = findFont(value);
  const chosenOwn = own.find((font) => toFontId(font) === chosen);
  const group = chosenGroup ?? (chosenOwn ? 'own' : (getFontGroup(chosen ?? usual) ?? 'basic'));
  const fonts = group === 'own' ? own.map((font) => ({ id: toFontId(font), name: font.name })) : getFontsOf(group);
  const missing = chosenOwn && isFontLoaded(toFontId(chosenOwn)) ? findMissing(toFontId(chosenOwn)) : [];

  const add = async (files: readonly File[]) => {
    const result = await addFonts(files);
    setFailed(result.failed);
    if (result.added.length > 0) {
      onChange(toFontId(result.added[0]));
    }
  };

  return (
    <div className="space-y-1.5">
      <Chips<Group> isRow label={t('Kind of font')} items={[...FONT_GROUPS, ...(canAdd || own.length > 0 ? (['own'] as const) : [])].map((item) => ({ value: item, name: t(GROUP_NAMES[item]) }))} value={group} onChange={setChosenGroup} />
      <div role="group" aria-label={t('Font')} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [[data-tool-panel]_&]:flex-wrap">
        <FontButton id={usual} name={t('Default')} isChosen={chosen === null} onChoose={() => onChange(undefined)} />
        {fonts.map(({ id, name }) => (
          <FontButton key={id} id={id} name={name} isChosen={chosen === id} onChoose={() => onChange(id)} />
        ))}
        {group === 'own' && canAdd && (
          <Button type="button" variant="secondary-cta" className="h-12 shrink-0 px-3" onClick={() => inputRef.current?.click()}>
            <FileUp />
            {t('Add a font')}
          </Button>
        )}
      </div>
      {group === 'own' && failed.length > 0 && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("{names} can't be used. Fonts are TTF, OTF or WOFF files.", { names: failed.join(', ') })}
        </p>
      )}
      {group === 'own' && missing.length > 0 && (
        <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
          {t('This font has no {letters}. They show in another font.', { letters: missing.length > MOST_MISSING ? `${missing.slice(0, MOST_MISSING).join(' ')} …` : missing.join(' ') })}
        </p>
      )}
      {group === 'own' && chosenOwn && (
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
      {group === 'own' && <p className="text-xs text-slate-600 dark:text-slate-400">{t('Your fonts stay in this browser, for all of your projects.')}</p>}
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
    </div>
  );
};

export default FontPicker;
