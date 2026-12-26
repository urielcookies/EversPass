import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, Send } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { describeVersion } from '@/lib/appVersion';
import { describeDevice } from '@/lib/videoEditor/deviceReport';
import { FREQUENCIES, PROBLEM_KINDS, reportProblem, type Frequency, type ProblemKind, type ReportResult } from '@/services/reportProblem';
import { Chips } from './controls';

interface ReportDialogProps {
  /** What went wrong, when that's known already. */
  kind?: ProblemKind;
  /** What the clips are, without their names. */
  getDetails?: () => Promise<string[]>;
  onClose: () => void;
}

/** Something to try first, since many problems end there. */
const KINDS: Record<ProblemKind, { name: string; tip: string }> = {
  add: { name: "A clip or song can't be added", tip: 'Check that it plays on your device. An MP4 with H.264 works almost everywhere.' },
  play: { name: "The video doesn't play well", tip: 'Plug your device in, close other tabs and apps, and let your clips finish getting ready.' },
  export: { name: "Exporting didn't work", tip: 'Choose a smaller size, close other apps, and keep the page open until it finishes.' },
  color: { name: 'The colors look wrong', tip: 'If your clips look gray, open Look and then Camera.' },
  sound: { name: 'The sound is wrong', tip: 'Check that the track is not muted. Clips at another speed play without sound.' },
  closed: { name: 'The page closed or froze', tip: 'Update your browser, and use fewer or smaller clips.' },
  other: { name: 'Something else', tip: 'Reloading the page fixes many things. Your video is saved.' },
};
const OFTEN: Record<Frequency, string> = { once: 'Only once', sometimes: 'Sometimes', always: 'Every time' };
const SHORTEST = 20;
const LONGEST = 2000;
const RESULTS: Record<Exclude<ReportResult, 'sent'>, string> = {
  limit: "You've sent a few reports today already. Thank you. You can send more tomorrow.",
  spam: "This couldn't be sent. Describe it in your own words, without links, and check your email address.",
  failed: "This couldn't be sent. Check your internet and try again. What you wrote is still here.",
};
const FIELD_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-3 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';

/** Two short steps. The questions help to find the problem, and keep spam away. */
const ReportDialog = ({ kind: known, getDetails, onClose }: ReportDialogProps) => {
  const { t } = usePageText();
  const [kind, setKind] = useState<ProblemKind | null>(known ?? null);
  const [often, setOften] = useState<Frequency | null>(null);
  const [isWriting, setIsWriting] = useState(false);
  const [message, setMessage] = useState('');
  const [device, setDevice] = useState('');
  const [hasDevice, setHasDevice] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [result, setResult] = useState<ReportResult | null>(null);
  const openedAtRef = useRef(performance.now());
  const getDetailsRef = useRef(getDetails);

  useEffect(() => {
    void (async () => {
      const details = await getDetailsRef.current?.().catch(() => []);
      setDevice(await describeDevice(details).catch(() => `${describeVersion()}\n${navigator.userAgent}`));
    })();
  }, []);

  const missing = SHORTEST - message.trim().length;

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!kind || !often || isSending || missing > 0) {
      return;
    }
    const fields = new FormData(event.currentTarget);
    setIsSending(true);
    setResult(
      await reportProblem({
        kind,
        often,
        message: message.trim(),
        email: String(fields.get('email') ?? '').trim(),
        website: String(fields.get('website') ?? ''),
        device: hasDevice && device ? device.slice(0, 3000) : describeVersion(),
        seconds: (performance.now() - openedAtRef.current) / 1000,
      }),
    );
    setIsSending(false);
  };

  if (result === 'sent') {
    return (
      <EditorDialog title={t('Thank you')} description={t('Your report was sent. It really helps to make this better.')} onClose={onClose}>
        <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
          {t('Done')}
        </Button>
      </EditorDialog>
    );
  }

  if (!isWriting || !kind || !often) {
    return (
      <EditorDialog title={t('Report a problem')} description={t('Three questions, and it takes about a minute.')} onClose={onClose}>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t('What went wrong?')}</legend>
          <div className="flex flex-col gap-1.5">
            {PROBLEM_KINDS.map((item) => (
              <Button key={item} variant="secondary-cta" aria-pressed={kind === item} className="h-10 w-full justify-start px-3 aria-pressed:ring-2 aria-pressed:ring-sky-600 dark:aria-pressed:ring-sky-300" onClick={() => setKind(item)}>
                {t(KINDS[item].name)}
              </Button>
            ))}
          </div>
        </fieldset>
        {kind && (
          <p className="rounded-md bg-slate-100 px-3 py-2.5 text-sm dark:bg-slate-800" role="status">
            <span className="font-semibold">{t('Try this first:')}</span> {t(KINDS[kind].tip)}
          </p>
        )}
        {kind && (
          <div>
            <p className="mb-2 text-sm font-semibold">{t('How often does it happen?')}</p>
            <Chips<Frequency> label={t('How often does it happen?')} items={FREQUENCIES.map((value) => ({ value, name: t(OFTEN[value]) }))} value={often ?? undefined} onChange={setOften} />
          </div>
        )}
        <Button variant="primary-cta" className="h-11 w-full" disabled={!kind || !often} onClick={() => setIsWriting(true)}>
          {t("It still doesn't work")}
          <ChevronRight />
        </Button>
      </EditorDialog>
    );
  }

  return (
    <EditorDialog title={t('Report a problem')} description={t(KINDS[kind].name)} onClose={onClose}>
      <form onSubmit={(event) => void send(event)} className="space-y-4">
        {result && (
          <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
            {t(RESULTS[result])}
          </p>
        )}
        <label className="block text-sm font-semibold">
          {t('What were you doing, and what happened?')}
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            maxLength={LONGEST}
            rows={4}
            autoFocus
            required
            className={`${FIELD_CLASS} mt-1.5 resize-none py-2 font-normal`}
          />
          <span className="mt-1 block min-h-5 font-normal text-slate-600 dark:text-slate-400" aria-live="polite">
            {message.trim().length > 0 && missing > 0 && t('A little more, please ({count} letters)', { count: missing })}
          </span>
        </label>
        <label className="block text-sm font-semibold">
          {t('Your email, if you want an answer')}
          <input name="email" type="email" autoComplete="email" maxLength={254} className={`${FIELD_CLASS} mt-1.5 h-11 font-normal`} />
        </label>
        {/* People don't see this one, so only bots fill it in */}
        <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden className="pointer-events-none absolute -left-[9999px] h-px w-px opacity-0" />
        <div className="text-sm">
          <label className="flex items-center gap-2.5">
            <input type="checkbox" checked={hasDevice} onChange={(event) => setHasDevice(event.target.checked)} className="h-5 w-5 shrink-0 accent-sky-600 dark:accent-sky-300" />
            {t('Include what device this is')}
          </label>
          {hasDevice && (
            <details className="mt-1.5">
              <summary className="cursor-pointer py-1 text-slate-600 dark:text-slate-400">{t('See what gets sent')}</summary>
              <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-100 p-2.5 text-xs dark:bg-slate-900">{device}</pre>
            </details>
          )}
          <p className="mt-1.5 text-slate-600 dark:text-slate-400">{t('Your clips and their names are never sent.')} {t('The app version is always included.')}</p>
        </div>
        <Button type="submit" variant="primary-cta" className="h-11 w-full" disabled={isSending || missing > 0}>
          <Send />
          {isSending ? t('Sending') : t('Send report')}
        </Button>
        <Button type="button" variant="ghost" className="h-10 w-full" onClick={() => setIsWriting(false)}>
          {t('Back')}
        </Button>
      </form>
    </EditorDialog>
  );
};

export default ReportDialog;
