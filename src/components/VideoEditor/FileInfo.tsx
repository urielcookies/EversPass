import { useEffect, useState } from 'react';
import { compact, round } from 'lodash-es';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { readFileInfo, type FileInfo as Info } from '@/lib/videoEditor/fileInfo';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { LogKind, Media } from '@/lib/videoEditor/types';
import { formatBytes } from './formatBytes';
import { formatDuration } from './formatTime';

interface FileInfoProps {
  media: Media;
  getOpen: (id: string) => OpenMedia | undefined;
  onClose: () => void;
}

/** Without a value, the file doesn't say it and the row stays away. */
type Row = [label: string, value: string | number | false | null | undefined];

const LOG_NAMES: Record<LogKind, string> = { 'slog3-cine': 'S-Log3, S-Gamut3.Cine', slog3: 'S-Log3, S-Gamut3' };

const formatSize = (bytes: number): string => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : formatBytes(bytes));

/** What a file from the list knows about itself. */
const FileInfo = ({ media, getOpen, onClose }: FileInfoProps) => {
  const { t, lang } = usePageText();
  const [info, setInfo] = useState<Info | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void readFileInfo(media, getOpen(media.id))
      .catch(() => ({}))
      .then((found) => isCurrent && setInfo(found));
    return () => {
      isCurrent = false;
    };
    // Its small pictures come later, and it's still the same file then
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getOpen, media.id]);

  const getChannels = (count: number): string => (count === 1 ? t('Mono') : count === 2 ? t('Stereo') : t('{count} channels', { count }));
  const formatDate = (time: number): string => new Intl.DateTimeFormat(lang === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'long', timeStyle: 'short' }).format(time);
  const getSections = ({ time, isFilmed, width, height, rate, pictureFormat, bits, soundFormat, sampleRate, channels }: Info): { title: string; rows: Row[] }[] => [
    {
      title: 'Filmed',
      rows: [
        ['Date', isFilmed && time && formatDate(time)],
        ['Camera', media.camera],
        ['Log', media.log && LOG_NAMES[media.log]],
      ],
    },
    {
      title: 'Picture',
      rows: [
        ['Size', width && height && `${width} × ${height}`],
        ['Frames per second', rate && String(round(rate, 2))],
        ['Format', compact([pictureFormat, bits && t('{count}-bit', { count: bits })]).join(', ')],
      ],
    },
    {
      title: 'Sound',
      rows: [
        ['Format', soundFormat],
        ['Quality', compact([sampleRate && `${round(sampleRate / 1000, 1)} kHz`, channels && getChannels(channels)]).join(', ')],
      ],
    },
    {
      title: 'File',
      rows: [
        ['Name', media.name],
        ['Length', media.kind !== 'picture' && formatDuration(media.duration)],
        ['Size', formatSize(media.size)],
        ['Date of the file', !isFilmed && time && formatDate(time)],
        ['Folder', media.folder],
      ],
    },
  ];
  const sections = (info ? getSections(info) : []).map(({ title, rows }) => ({ title, rows: rows.filter(([, value]) => value) })).filter(({ rows }) => rows.length > 0);

  return (
    <EditorDialog title={t('About this file')} description={t('Read on your device. Nothing is sent.')} onClose={onClose}>
      <div className="min-h-40 space-y-4" aria-busy={!info}>
        {sections.map(({ title, rows }) => (
          <section key={title} aria-label={t(title)}>
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t(title)}</h3>
            <dl className="mt-1 space-y-1 text-sm">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="shrink-0">{t(label)}</dt>
                  <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
        {t('Got it')}
      </Button>
    </EditorDialog>
  );
};

export default FileInfo;
