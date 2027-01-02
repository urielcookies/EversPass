import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Eye, Image, LoaderCircle, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText, type Translate } from '@/i18n/usePageText';
import { PROBLEM_TEXT } from '@/lib/editor/ai/problems';
import type { ChatMessage, PhotoChat } from '@/lib/editor/ai/types';
import { cn } from '@/lib/utils';
import { holdToSee } from './holdToSee';

export interface ChatDraft {
  text: string;
  sample: Blob | null;
}

export const EMPTY_DRAFT: ChatDraft = { text: '', sample: null };

interface PhotoChatPanelProps {
  chat: PhotoChat;
  draft: ChatDraft;
  /** The last answer that was taken back with Undo. */
  undoneId: number | null;
  hasKeyboard: boolean;
  /** Something changed the whole photo, which a preset can keep. */
  canSavePreset: boolean;
  onDraftChange: (draft: ChatDraft) => void;
  onUndo: (id: number) => void;
  onShowOriginal: (isShowing: boolean) => void;
  onSavePreset: (name: string) => void;
  onClose: () => void;
}

/** Trying the same again changes nothing about these. */
const NEEDS_MORE = ['cancelled', 'wrong-key', 'no-money', 'bad-sample'];
const AI_TITLES = { plan: 'My plan', doubt: 'This may not look good', answer: 'Answer', done: 'Done' } as const;
const quietButton = 'h-10 flex-1 whitespace-nowrap px-3';

const isTakenBack = (message: ChatMessage | undefined, undoneId: number | null, chat: PhotoChat): boolean =>
  message !== undefined && message.id === undoneId && !chat.canUndo;

/** The title and the words for where the talk is now. Also what a screen reader says. */
const describe = (chat: PhotoChat, undoneId: number | null, t: Translate): { title: string; text: string } => {
  const last = chat.messages.at(-1);
  if (chat.phase === 'thinking') {
    return { title: t('Looking at your photo'), text: t('This can take up to a minute. Nothing changes yet.') };
  }
  if (!last || last.from === 'person') {
    return { title: t('What should I change?'), text: t('Write it in your own words. You can also add a picture whose look you like.') };
  }
  if (isTakenBack(last, undoneId, chat)) {
    return { title: t('Taken back'), text: t('Your photo is as it was before.') };
  }
  if (last.from === 'ai') {
    return { title: t(AI_TITLES[last.kind]), text: last.text };
  }
  if (last.kind === 'cancelled') {
    return { title: t('Stopped'), text: t(last.hasChanged ? 'What is done so far stays. Undo takes it back.' : 'Nothing was changed.') };
  }
  return { title: t('Something went wrong'), text: t(PROBLEM_TEXT[last.kind]) };
};

/** What the AI says or does, for people who don't see it. */
export const ChatStatus = ({ chat, undoneId }: Pick<PhotoChatPanelProps, 'chat' | 'undoneId'>) => {
  const { t } = usePageText('editor');
  const { title, text } = describe(chat, undoneId, t);
  const step = chat.steps.at(-1);
  const working = t(step?.text ?? 'Working on your photo');
  return (
    <p role="status" data-chat-status className="sr-only">
      {chat.phase === 'working' ? working : chat.messages.length > 0 && `${title}. ${text}`}
    </p>
  );
};

const SamplePicture = ({ sample }: { sample: Blob }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(sample);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [sample]);
  // Some kinds of pictures can be used but not shown
  return url ? <img src={url} alt="" onError={() => setUrl(null)} className="h-full w-full rounded object-cover" /> : <Image className="h-5 w-5" aria-hidden />;
};

const SavePresetForm = ({ onSave, onClose }: { onSave: (name: string) => void; onClose: () => void }) => {
  const { t } = usePageText('editor');
  const [name, setName] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) {
      onSave(name.trim());
    }
  };
  return (
    <form onSubmit={save} className="space-y-1.5">
      <div className="flex items-center gap-1">
        <input
          autoFocus
          value={name}
          maxLength={30}
          placeholder={t('Preset name')}
          aria-label={t('Preset name')}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              onClose();
            }
          }}
          className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-transparent px-3 text-base focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 lg:text-sm"
        />
        <Button type="submit" variant="secondary-cta" className="h-10 px-3" disabled={!name.trim()}>{t('Save')}</Button>
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10" aria-label={t('Cancel')} onClick={onClose}><X /></Button>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-400">{t('Keeps the look of the whole photo. Masks, retouching and crop are not in it.')}</p>
    </form>
  );
};

/** Takes the place of the tools. While the AI works, the tools are back and show what it does. */
const PhotoChatPanel = ({ chat, draft, undoneId, hasKeyboard, canSavePreset, onDraftChange, onUndo, onShowOriginal, onSavePreset, onClose }: PhotoChatPanelProps) => {
  const { t } = usePageText('editor');
  const sectionRef = useRef<HTMLElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const { phase, messages } = chat;
  const last = messages.at(-1);
  const request = messages.findLast(({ from }) => from === 'person');
  const isThinking = phase === 'thinking';
  const isNew = messages.length === 0;
  const hasResult = phase === 'idle' && last !== undefined && last.from !== 'person' && last.hasChanged && !isTakenBack(last, undoneId, chat);
  const canTryAgain = phase === 'idle' && last?.from === 'editor' && !last.hasChanged && !NEEDS_MORE.includes(last.kind) && request?.from === 'person';
  const { title, text } = describe(chat, undoneId, t);

  useEffect(() => {
    // Otherwise the keyboard of a phone would cover the answer
    (isNew ? fieldRef.current : sectionRef.current)?.focus();
  }, []);

  useEffect(() => {
    // The button that was pressed is gone
    if (document.activeElement === document.body) {
      sectionRef.current?.focus();
    }
  }, [phase, last?.id]);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (field) {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight + 2}px`;
    }
  }, [draft.text, isThinking]);

  const send = () => {
    if (draft.text.trim()) {
      chat.send(draft.text, draft.sample);
      onDraftChange(EMPTY_DRAFT);
      // Puts the keyboard of a phone away
      sectionRef.current?.focus();
    }
  };

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      data-editor-chat
      aria-label={t('Ask AI')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !isThinking) {
          onClose();
        }
      }}
      className={cn(
        'flex shrink-0 flex-col border-t border-slate-200 px-4 pb-3 pt-1 text-sm focus:outline-none dark:border-slate-800 max-lg:max-h-[55%]',
        // As high as the tools, so the photo stays where it is.
        !hasKeyboard && 'max-lg:min-h-[calc(9.5rem+65px)]',
        'lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:min-h-0 lg:border-l lg:border-t-0 lg:px-5 lg:pb-5 lg:pt-3',
      )}
    >
      <div className={cn('-mr-2 min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain pb-3 pr-2 lg:flex-initial', isNew && hasKeyboard && 'hidden')}>
        <div className="flex min-h-10 items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-slate-950 dark:text-white">
            {isThinking && <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden />}
            {title}
          </h2>
          {!isThinking && (
            <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={t('Close')} title={t('Close')} onClick={onClose}>
              <X />
            </Button>
          )}
        </div>
        {request?.from === 'person' && (
          <p className="hidden whitespace-pre-wrap break-words text-slate-600 dark:text-slate-400 lg:block">“{request.text}”</p>
        )}
        <p className="whitespace-pre-wrap break-words">{text}</p>
        {phase === 'ready' && last?.from === 'ai' && last.plan.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {last.plan.map((line, index) => <li key={index} className="break-words">{line}</li>)}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 flex-col gap-3 lg:flex-1">
        {(isThinking || phase === 'ready') && (
          <div className="flex gap-2">
            {phase === 'ready' && (
              <Button
                variant="secondary-cta"
                className={cn(quietButton, 'border-transparent bg-sky-900 text-sky-100 hover:bg-sky-800 dark:bg-sky-900 dark:text-sky-100 dark:hover:bg-sky-800')}
                onClick={chat.start}
              >
                {t(last?.from === 'ai' && last.kind === 'doubt' ? 'Try it anyway' : 'Start')}
              </Button>
            )}
            <Button variant="secondary-cta" className={quietButton} onClick={chat.cancel}>{t('Cancel')}</Button>
          </div>
        )}
        {canTryAgain && (
          <Button variant="secondary-cta" className={cn(quietButton, 'flex-none')} onClick={() => chat.send(request.text, request.sample)}>{t('Try again')}</Button>
        )}
        {hasResult && savingId === last.id && (
          <SavePresetForm
            onClose={() => setSavingId(null)}
            onSave={(name) => {
              onSavePreset(name);
              setSavingId(null);
              setSavedId(last.id);
            }}
          />
        )}
        {hasResult && savingId !== last.id && (
          <div className={cn('flex flex-wrap gap-2', hasKeyboard && 'hidden')}>
            <Button variant="secondary-cta" className={cn(quietButton, 'touch-none select-none')} title={t('Hold to see original')} {...holdToSee(onShowOriginal)}>
              <Eye />
              {t('Hold for before')}
            </Button>
            {chat.canUndo && (
              <Button
                variant="secondary-cta"
                className={quietButton}
                onClick={() => onUndo(last.id)}
              >
                <Undo2 />
                {t('Undo')}
              </Button>
            )}
            {canSavePreset && (
              <Button variant="secondary-cta" className={quietButton} disabled={savedId === last.id} onClick={() => setSavingId(last.id)}>
                {t(savedId === last.id ? 'Preset saved' : 'Save as preset')}
              </Button>
            )}
          </div>
        )}
        {!isThinking && (
          <form
            className="flex items-end gap-2 lg:mt-auto"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              data-chat-sample
              className="hidden"
              onChange={(event) => {
                const sample = event.target.files?.[0];
                event.target.value = '';
                if (sample) {
                  onDraftChange({ ...draft, sample });
                }
              }}
            />
            {draft.sample ? (
              <button
                type="button"
                aria-label={t('Remove the sample picture')}
                title={t('Remove the sample picture')}
                onClick={() => onDraftChange({ ...draft, sample: null })}
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <SamplePicture sample={draft.sample} />
                <span className="absolute -right-1.5 -top-1.5 rounded-full bg-black p-0.5 text-white"><X className="h-3.5 w-3.5" aria-hidden /></span>
              </button>
            ) : (
              <Button type="button" variant="secondary-cta" size="icon" className="h-11 w-11 shrink-0" aria-label={t('Add a sample picture')} title={t('Add a sample picture')} onClick={() => fileRef.current?.click()}>
                <Image />
              </Button>
            )}
            <div className="relative min-w-0 flex-1">
              <textarea
                ref={fieldRef}
                rows={1}
                value={draft.text}
                maxLength={2000}
                enterKeyHint="enter"
                aria-label={t('What should I change?')}
                placeholder={t(isNew ? 'Warm summer evening' : phase === 'ready' ? 'Or something different' : 'Anything else?')}
                onChange={(event) => onDraftChange({ ...draft, text: event.target.value })}
                onKeyDown={(event) => {
                  const isSending = event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing;
                  // On a phone, Enter starts a new line and only the arrow sends.
                  if (isSending && window.matchMedia('(pointer: fine)').matches) {
                    event.preventDefault();
                    send();
                  }
                }}
                // 16px text stops iPhones from zooming the page in. Five lines, then it scrolls.
                className="block max-h-[8.875rem] w-full resize-none rounded-md border border-slate-300 bg-transparent py-2.5 pl-3 pr-12 text-base leading-6 placeholder:text-slate-500 focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:placeholder:text-slate-400 dark:focus:border-slate-400"
              />
              <button
                type="submit"
                disabled={!draft.text.trim()}
                aria-label={t('Send')}
                title={t('Send')}
                className="absolute bottom-1 right-1 flex h-9 w-9 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 enabled:bg-sky-900 enabled:text-sky-100 disabled:text-slate-500 dark:disabled:text-slate-400"
              >
                <ArrowUp className="h-5 w-5" aria-hidden />
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
};

export default PhotoChatPanel;
