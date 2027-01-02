import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { useStore } from '@nanostores/react';
import { usePageText } from '@/i18n/usePageText';
import { $aiKey, looksLikeKey, removeAiKey, saveAiKey } from '@/lib/editor/ai/key';
import { ChatError, PROBLEM_TEXT } from '@/lib/editor/ai/problems';

const LOGIN_COOKIE = /(?:^|;\s*)__client_uat(?:_[^=;]+)?=[1-9]/;
const button =
  'flex h-11 shrink-0 items-center rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

/** The key for the AI in the photo editor. Only there when logged in. */
const AiKeyRow = () => {
  const { t } = usePageText();
  const { isLoading, end: keyEnd, problem } = useStore($aiKey);
  const fieldRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  if (!LOGIN_COOKIE.test(document.cookie)) {
    return null;
  }

  const change = async (job: () => Promise<void>) => {
    setNote('');
    setIsBusy(true);
    try {
      await job();
      setText('');
    } catch (error) {
      setNote(PROBLEM_TEXT[error instanceof ChatError ? error.problem : 'failed']);
    } finally {
      setIsBusy(false);
    }
  };

  const save = async (key: string) => {
    setText(key);
    if (looksLikeKey(key)) {
      await change(() => saveAiKey(key));
    } else {
      setNote("That doesn't look like a DeepSeek key. It starts with sk-.");
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) {
      await save(text);
      return;
    }
    let copied: string;
    try {
      copied = await navigator.clipboard.readText();
    } catch {
      // Some browsers don't let a page read what was copied
      setNote('Press the field and paste your key there.');
      fieldRef.current?.focus();
      return;
    }
    await save(copied);
  };

  const handlePaste = (event: ClipboardEvent) => {
    event.preventDefault();
    void save(event.clipboardData.getData('text'));
  };

  const shownNote = note || (problem ? PROBLEM_TEXT[problem] : '');

  return (
    <div data-ai-key className="border-t border-slate-200 py-5 dark:border-slate-800">
      <div className="flex items-center gap-2">
        <p id="settings-ai" className="font-semibold text-slate-950 dark:text-white">{t('AI for photos')}</p>
        <span className="rounded border border-slate-300 px-1.5 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300">{t('Beta')}</span>
      </div>
      <p id="settings-ai-text" className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        {t('Write what should change. Small copies of your photo and your text then go to DeepSeek.')}
      </p>
      {isLoading ? (
        <div className="mt-3 h-11" />
      ) : keyEnd ? (
        <div className="mt-3 flex items-center justify-between gap-6">
          <p role="status" className="text-sm text-slate-800 dark:text-slate-200">{t('Key ending in {end}. It is saved in your account, and Remove deletes it.', { end: keyEnd })}</p>
          <button type="button" disabled={isBusy} className={button} onClick={() => void change(removeAiKey)}>{t('Remove')}</button>
        </div>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} className="mt-3 flex gap-2">
          {/* Not a password field, or the browser would offer to keep the key in its own list. */}
          <input
            ref={fieldRef}
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label={t('Your DeepSeek key')}
            aria-describedby="settings-ai-text settings-ai-note"
            aria-invalid={note !== '' && text !== ''}
            placeholder={t('Your DeepSeek key')}
            value={text}
            readOnly={isBusy}
            onPaste={handlePaste}
            onChange={(event) => {
              setText(event.target.value);
              setNote('');
            }}
            className="h-11 min-w-0 flex-1 rounded-md border border-slate-300 bg-transparent px-3 text-base text-slate-950 [-webkit-text-security:disc] placeholder:text-slate-500 placeholder-shown:[-webkit-text-security:none] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:text-white dark:placeholder:text-slate-400"
          />
          <button type="submit" disabled={isBusy} className={button}>{t(text.trim() ? 'Save' : 'Paste')}</button>
        </form>
      )}
      <p id="settings-ai-note" role="alert" className="mt-2 text-sm text-slate-800 empty:hidden dark:text-slate-200">{shownNote && t(shownNote)}</p>
    </div>
  );
};

export default AiKeyRow;
