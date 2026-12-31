import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { groupBy } from 'lodash-es';
import { useStore } from '@nanostores/react';
import { ArrowLeft, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { useSoftly } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { $autoLut, setAutoLut } from '@/lib/videoEditor/autoLut';
import { $luts, loadLuts, STANDARD, toLookId } from '@/lib/videoEditor/luts';
import { $savePlaces, setSavePlace, type SavePlace } from '@/lib/videoEditor/savePlace';
import { $hiddenTools, showTool } from '@/lib/videoEditor/toolChoice';
import { Chips } from './controls';
import { findTools, type CatalogTool, type ToolNeed } from './toolCatalog';
import { getToolColors } from './toolColors';
import { useFreeScreen } from './TitleWriter';
import { SwitchRow } from './useCaptionTools';

const NEED_NAMES: Record<ToolNeed, string> = {
  whole: 'For the whole video',
  clip: 'For a clip',
  title: 'For a title',
  song: 'For a song',
  sound: 'For a sound',
  effect: 'For an effect',
};
const getBody = () => document.body;

interface ToolSearchProps {
  tools: readonly CatalogTool[];
  isSimple: boolean;
  /** The keyboard takes most of the screen there, so the window gets all that's left. */
  isCompact: boolean;
  /** Someone came for the switches, and not to search. */
  startsWithChoice: boolean;
  onOpen: (tool: CatalogTool) => void;
  onClose: () => void;
}

interface GroupsProps {
  tools: readonly CatalogTool[];
  children: (tool: CatalogTool) => ReactNode;
}

/** Where text templates and LUTs go when someone saves them. */
const SavePlaceRows = () => {
  const { t } = usePageText();
  const places = useStore($savePlaces);
  const items = [
    { value: 'all' as const, name: t('All projects') },
    { value: 'project' as const, name: t('Only this project') },
  ];
  return (
    <section aria-label={t('Where to save')} className="mb-3 px-2">
      <h3 className="pb-1 text-xs font-semibold text-slate-600 dark:text-slate-400">{t('Where to save')}</h3>
      <div className="space-y-3 py-1">
        {([['templates', 'New text templates'], ['cameraLuts', 'New base LUTs'], ['lookLuts', 'New creative LUTs']] as const).map(([what, label]) => (
          <div key={what} className="space-y-1.5">
            <p className="text-sm">{t(label)}</p>
            <Chips<SavePlace> label={t(label)} items={items} value={places[what]} onChange={(place) => setSavePlace(what, place)} />
          </div>
        ))}
        <p className="text-[13px] leading-tight text-slate-600 dark:text-slate-400">{t('What you saved before stays where it is.')}</p>
      </div>
    </section>
  );
};

/** Whether new log clips stay gray, or get a base LUT by themselves. */
const AutoLutRow = () => {
  const { t } = usePageText();
  const chosen = useStore($autoLut);
  const luts = useStore($luts);
  useEffect(() => void loadLuts(), []);
  // One that is only for some projects would be missing in the others
  const items = [{ value: '', name: t('Off') }, { value: STANDARD, name: t('Automatic') }, ...luts.filter(({ projectIds }) => !projectIds).map((lut) => ({ value: toLookId(lut), name: lut.name }))];
  return (
    <section aria-label={t('Base LUT for new S-Log3 clips')} className="mb-3 space-y-1.5 px-2">
      <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t('Base LUT for new S-Log3 clips')}</h3>
      <Chips<string> label={t('Base LUT for new S-Log3 clips')} items={items} value={items.some(({ value }) => value === chosen) ? chosen : ''} onChange={setAutoLut} />
      <p className="text-[13px] leading-tight text-slate-600 dark:text-slate-400">{t('Your own LUTs are here once they are saved for all projects.')}</p>
    </section>
  );
};

const Groups = ({ tools, children }: GroupsProps) => {
  const { t } = usePageText();
  return Object.entries(groupBy(tools, ({ needs }) => NEED_NAMES[needs[0]])).map(([name, items]) => (
    <section key={name} aria-label={t(name)} className="[&+&]:mt-3">
      <h3 className="px-2 pb-1 text-xs font-semibold text-slate-600 dark:text-slate-400">{t(name)}</h3>
      <ul>{items.map((tool) => <li key={tool.name}>{children(tool)}</li>)}</ul>
    </section>
  ));
};

const SearchWindow = ({ tools, isSimple, isCompact, startsWithChoice, onOpen }: ToolSearchProps) => {
  const { t } = usePageText();
  const hidden = useStore($hiddenTools);
  const [query, setQuery] = useState('');
  const [isChoosing, setIsChoosing] = useState(startsWithChoice);
  const windowRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const free = useFreeScreen();
  useSoftly(windowRef, { from: { opacity: 0, translate: '0 16px' }, duration: 260, parent: getBody });
  const found = findTools(query, tools, t);
  const isAsking = query.trim() !== '';
  const openFirst = (event: FormEvent) => {
    event.preventDefault();
    if (isAsking && found[0]) {
      onOpen(found[0]);
    }
  };
  const toRow = (tool: CatalogTool, isFirst = false) => {
    const { name, icon: Icon, needs, pro } = tool;
    const isOff = hidden.includes(name);
    const isOnlyPro = isSimple && needs.every((need) => pro?.includes(need));
    const about = isOff ? 'Turned off. Tap to turn it on.' : isAsking ? NEED_NAMES[needs[0]] : null;
    return (
      <button
        type="button"
        onClick={() => onOpen(tool)}
        className={cn(
          'flex min-h-12 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800',
          isFirst && 'bg-slate-100 dark:bg-slate-800',
        )}
      >
        <Icon className={cn('h-5 w-5 shrink-0', name === 'Delete' ? 'text-red-600 dark:text-red-400' : getToolColors(name)?.icon, isOff && 'opacity-50')} strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-tight">{t(name)}</span>
          {about && <span className="mt-0.5 block text-[13px] leading-tight text-slate-600 dark:text-slate-400">{t(about)}</span>}
        </span>
        {isOnlyPro && <span className="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">{t('Pro')}</span>}
      </button>
    );
  };

  return (
    <DialogPrimitive.Content
      ref={windowRef}
      aria-describedby={undefined}
      className={cn(
        'fixed z-[70] flex flex-col bg-white text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100',
        isCompact ? 'inset-x-0 pt-[env(safe-area-inset-top)]' : 'left-1/2 top-[12dvh] h-[min(36rem,76dvh)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-lg border border-slate-200 dark:border-slate-800',
      )}
      style={isCompact ? free.place : undefined}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 p-1.5 dark:border-slate-800">
        {isChoosing ? (
          <>
            {!startsWithChoice && (
              <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={() => setIsChoosing(false)} aria-label={t('Back')}>
                <ArrowLeft className="!size-5" />
              </Button>
            )}
            <DialogPrimitive.Title className={cn('min-w-0 flex-1 truncate text-base font-semibold', startsWithChoice && 'pl-2.5')}>{t('Choose your tools')}</DialogPrimitive.Title>
          </>
        ) : (
          <form role="search" onSubmit={openFirst} className="flex min-w-0 flex-1 items-center">
            <DialogPrimitive.Title className="sr-only">{t('Find a tool')}</DialogPrimitive.Title>
            <Search className="ml-2.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden />
            <input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                listRef.current?.scrollTo({ top: 0, behavior: 'instant' });
              }}
              placeholder={t('What do you want to do?')}
              aria-label={t('Find a tool')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="go"
              className="h-10 min-w-0 flex-1 bg-transparent px-2.5 text-base placeholder:text-slate-500 focus:outline-none"
            />
          </form>
        )}
        <DialogPrimitive.Close asChild>
          <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={t('Close')}>
            <X className="!size-5" />
          </Button>
        </DialogPrimitive.Close>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [scrollbar-width:thin]">
        {isChoosing ? (
          <>
            <SavePlaceRows />
            <AutoLutRow />
            <p className="px-2 pb-3 pt-1 text-sm text-slate-600 dark:text-slate-400">{t('Turn off what you never use. The search still finds it, and your videos stay the same.')}</p>
            <Groups tools={tools.filter(({ isOptional }) => isOptional)}>
              {({ name, icon }) => (
                <div className="px-2 py-2">
                  <SwitchRow name={t(name)} icon={icon} iconColor={getToolColors(name)?.icon} isChecked={!hidden.includes(name)} onChange={() => showTool(name, hidden.includes(name))} />
                </div>
              )}
            </Groups>
          </>
        ) : !isAsking ? (
          <Groups tools={found}>{(tool) => toRow(tool)}</Groups>
        ) : found.length > 0 ? (
          <ul aria-label={t('Tools')}>{found.map((tool, index) => <li key={tool.name}>{toRow(tool, index === 0)}</li>)}</ul>
        ) : (
          <p role="status" className="px-2 py-6 text-center text-sm text-slate-600 dark:text-slate-400">{t('Nothing found. Try another word.')}</p>
        )}
      </div>
      {!isChoosing && !free.isTight && !isAsking && (
        <div className="shrink-0 border-t border-slate-200 p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] dark:border-slate-800">
          <Button variant="ghost" className="h-10 w-full justify-start gap-3 px-2.5" onClick={() => setIsChoosing(true)}>
            <SlidersHorizontal className="!size-5" />
            {t('Choose your tools')}
          </Button>
        </div>
      )}
    </DialogPrimitive.Content>
  );
};

/** One box that finds any tool, also the ones that are turned off or in the pro mode. */
const ToolSearch = (props: ToolSearchProps) => (
  <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && props.onClose()}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/70" />
      <SearchWindow {...props} />
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
);

export default ToolSearch;
