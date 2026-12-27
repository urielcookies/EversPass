import EditorDialog from '@/components/Editor/EditorDialog';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { MediaProblem } from '@/lib/videoEditor/types';
import type { FailedFile } from './useProjectMedia';

interface FailedFilesProps {
  files: FailedFile[];
  hasOthers: boolean;
  onClose: () => void;
  onTryAnyway: (files: FailedFile[]) => void;
  onTryAgain: (files: FailedFile[]) => void;
}

/** Each says what is really in the way, and what to do instead. */
const REASONS: Record<MediaProblem, { reason: string; fix: string }> = {
  chroma: {
    reason: "This device can't read 4:2:2 video.",
    fix: "Use the small copy your camera makes, or edit this clip in Chrome on a Mac. For new clips, choose 4:2:0 10-bit on the camera.",
  },
  device: {
    reason: "This device can't read this kind of video.",
    fix: 'Use the small copy your camera makes, or add it on a computer.',
  },
  hevc: {
    reason: "This browser can't read HEVC video.",
    fix: 'Open EversPass in Chrome or Edge, or save the clip as an MP4 with H.264.',
  },
  browser: {
    reason: 'This browser is missing the video tools we need.',
    fix: 'Update your browser, or open EversPass in Chrome.',
  },
  format: {
    reason: "EversPass can't open this kind of file yet.",
    fix: 'Save it as an MP4 with H.264 or HEVC, then add it again.',
  },
  memory: {
    reason: 'This is an 8K video, and this iPad may not have enough memory for it. The page could close.',
    fix: 'Use a 4K version, or add it on a computer.',
  },
  unread: {
    reason: "This device didn't let the browser read this file.",
    fix: "Try again. If that doesn't help, choose the file again.",
  },
  picture: {
    reason: "This browser can't open this kind of photo.",
    fix: 'Save it as a JPG or PNG, then add it again.',
  },
  empty: {
    reason: "There's no video or sound in this file.",
    fix: 'Check that it plays on your device, then add it again.',
  },
};

const FailedFiles = ({ files, hasOthers, onClose, onTryAnyway, onTryAgain }: FailedFilesProps) => {
  const { t } = usePageText();
  const risky = files.filter(({ problem }) => problem === 'memory');
  const unread = files.filter(({ problem }) => problem === 'unread');
  return (
    <EditorDialog
      title={files.length === 1 ? t("1 file wasn't added") : t("{count} files weren't added", { count: files.length })}
      description={hasOthers ? t('Your other clips are safe on the timeline.') : t('Nothing on your device was changed.')}
      onClose={onClose}
    >
      <ul className="max-h-[50dvh] divide-y divide-slate-200 overflow-y-auto dark:divide-slate-700">
        {files.map(({ name, problem }, index) => (
          <li key={`${name}-${index}`} className="py-3 text-sm first:pt-0">
            <p className="truncate font-semibold">{name}</p>
            <p className="mt-0.5">{t(REASONS[problem].reason)}</p>
            <p className="mt-0.5 text-slate-600 dark:text-slate-400">{t(REASONS[problem].fix)}</p>
          </li>
        ))}
      </ul>
      {unread.length > 0 && (
        <Button variant="primary-cta" className="h-11 w-full" onClick={() => onTryAgain(unread)}>
          {t('Try again')}
        </Button>
      )}
      <Button variant={unread.length > 0 ? 'ghost' : 'primary-cta'} className="h-11 w-full" onClick={onClose}>
        {t('Got it')}
      </Button>
      {risky.length > 0 && (
        <Button variant="ghost" className="h-11 w-full" onClick={() => onTryAnyway(risky)}>
          {t('Try it anyway')}
        </Button>
      )}
      <div className="text-center">
        <ReportLink area="video" kind="add" className="h-9 text-sm text-slate-600 dark:text-slate-400" />
      </div>
    </EditorDialog>
  );
};

export default FailedFiles;
