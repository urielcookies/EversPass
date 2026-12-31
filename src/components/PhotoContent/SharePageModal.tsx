import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, ImagePlus, KeyRound, Maximize, Share, Tv, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { usePageText } from '@/i18n/usePageText';
import { SITE_URL } from '@/lib/constants';
import { addPictureParam, getAlbumPicture, LOGO_PICTURE } from '@/lib/linkPreview';
import { getReadyLink, loadShareLink, type ShareLink } from '@/services/shortenUrl';
import SharingScreen from './SharingScreen';

type Access = 'VIEWER' | 'EDITOR' | 'OWNER';

interface SharePageModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Empty while a new album is still being created. */
  sessionId: string;
  sessionName: string;
  expireAt: string;
  roleId: Access;
}

interface AccessOption {
  access: Access;
  Icon: LucideIcon;
  name: string;
  detail: string;
  caption: string;
}

const ACCESS_OPTIONS: AccessOption[] = [
  {
    access: 'VIEWER',
    Icon: Eye,
    name: 'Look only',
    detail: 'They can see and download the photos.',
    caption: 'Scan to see the photos',
  },
  {
    access: 'EDITOR',
    Icon: ImagePlus,
    name: 'Add photos',
    detail: 'They can add photos, and delete any photo, even yours.',
    caption: 'Scan to add your photos',
  },
  {
    access: 'OWNER',
    Icon: KeyRound,
    name: 'Full access',
    detail:
      'They can add and delete any photo, and give anyone access, even full access. Only for people you trust.',
    caption: 'Scan to open the album',
  },
];

const COPIED_MS = 2000;

const SharePageModal = ({ isOpen, onClose, sessionId, sessionName, expireAt, roleId }: SharePageModalProps) => {
  const { t } = usePageText();
  const linkRef = useRef<HTMLInputElement>(null);
  const [accessLevel, setAccessLevel] = useState<Access>('VIEWER');
  // Kept with what it was made for, so a slow one never shows up under another access
  const [link, setLink] = useState<(ShareLink & { access: Access }) | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isOnTv, setIsOnTv] = useState(false);
  const [copyResult, setCopyResult] = useState<'copied' | 'failed' | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [isPictureShown, setIsPictureShown] = useState(false);

  const loadedLink = link?.access === accessLevel ? link : null;
  const { url: plainUrl, qrImage } = (isOpen && getReadyLink(sessionId, accessLevel)) || loadedLink || { url: '', qrImage: null };
  const url = isPictureShown && plainUrl ? addPictureParam(plainUrl) : plainUrl;
  // Always the code that only lets people look, whatever is chosen above
  const viewerUrl = isOpen ? getReadyLink(sessionId, 'VIEWER')?.url : undefined;
  const canSend = typeof navigator.share === 'function';
  const { caption, detail: chosenDetail } = ACCESS_OPTIONS.find(({ access }) => access === accessLevel) ?? ACCESS_OPTIONS[0];

  useEffect(() => {
    setCopyResult(null);
    if (!isOpen || !sessionId || getReadyLink(sessionId, accessLevel)) {
      return;
    }
    let isCurrent = true;
    void loadShareLink({ sessionId, sessionName, expireAt }, accessLevel).then((loaded) => {
      if (isCurrent) {
        setLink({ ...loaded, access: accessLevel });
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [isOpen, sessionId, sessionName, expireAt, accessLevel]);

  useEffect(() => {
    if (!isOpen || !sessionId) {
      return;
    }
    let isCurrent = true;
    void getAlbumPicture(sessionId).then((loaded) => isCurrent && setPicture(loaded));
    return () => {
      isCurrent = false;
    };
  }, [isOpen, sessionId]);

  useEffect(() => {
    if (!isOpen) {
      setAccessLevel('VIEWER');
      setPicture(null);
      setIsPictureShown(false);
      setLink(null);
      setIsFullScreen(false);
      setIsOnTv(false);
      setCopyResult(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (copyResult !== 'copied') {
      return;
    }
    const timer = setTimeout(() => setCopyResult(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copyResult]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopyResult('copied');
    } catch {
      // Older browsers can only copy what is selected, and if that fails it's ready to copy by hand
      const focused = document.activeElement;
      linkRef.current?.select();
      const isCopied = document.execCommand('copy');
      if (isCopied) {
        linkRef.current?.setSelectionRange(0, 0);
        linkRef.current?.blur();
        if (focused instanceof HTMLElement) {
          focused.focus({ preventScroll: true });
        }
      }
      setCopyResult(isCopied ? 'copied' : 'failed');
    }
  };

  const handleSend = async () => {
    try {
      await navigator.share({ title: sessionName, url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        await handleCopy();
      }
    }
  };

  const handleShowOnTv = () => {
    // Everyone in the room can scan it, so it never gives full access
    if (accessLevel === 'OWNER') {
      setAccessLevel('VIEWER');
    }
    setIsOnTv(true);
    // Without it, the photos still fill the window
    document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const handleOpenChange = (isNowOpen: boolean) => {
    if (isNowOpen) {
      return;
    }
    if (isFullScreen) {
      setIsFullScreen(false);
    } else {
      onClose();
    }
  };

  const closeButton = (
    <button
      type="button"
      aria-label={t('Close')}
      onClick={() => handleOpenChange(false)}
      className="absolute right-3 top-3 z-10 rounded-md p-2.5 opacity-70 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      <X className="size-5" />
    </button>
  );

  if (isOpen && isOnTv) {
    return (
      <SharingScreen
        sessionId={sessionId}
        sessionName={sessionName}
        expireAt={expireAt}
        qrImage={qrImage}
        access={accessLevel === 'EDITOR' ? 'EDITOR' : 'VIEWER'}
        onAccessChange={roleId === 'OWNER' ? setAccessLevel : undefined}
        onStop={() => setIsOnTv(false)}
      />
    );
  }

  if (isOpen && isFullScreen) {
    return (
      <Dialog open onOpenChange={handleOpenChange}>
        <DialogContent
          hideClose
          aria-describedby={undefined}
          className="left-0 top-0 h-dvh max-w-none translate-x-0 translate-y-0 content-center justify-items-center gap-6 border-0 bg-slate-50 text-slate-950 !animate-none sm:rounded-none"
        >
          {closeButton}
          {qrImage && (
            <img
              src={qrImage}
              alt={t('QR code to open this album')}
              className="aspect-square w-[min(calc(100vw-4rem),calc(100dvh-13rem))]"
            />
          )}
          <div className="max-w-full text-center">
            <DialogTitle className="break-words text-3xl font-bold leading-tight tracking-normal [font-stretch:115%] line-clamp-2">
              {sessionName}
            </DialogTitle>
            <p className="mt-1 text-lg text-slate-600">{t(caption)}</p>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        hideClose
        className={cn(
          'max-h-dvh gap-x-8 gap-y-4 overflow-y-auto overflow-x-hidden border-slate-300 bg-white p-5 dark:border-slate-700 dark:bg-slate-900',
          'max-sm:bottom-0 max-sm:top-auto max-sm:translate-y-0 max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]',
          'max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:slide-in-from-bottom',
          'sm:max-w-2xl sm:grid-cols-[16rem_minmax(0,1fr)] sm:content-center sm:p-7',
        )}
      >
        {closeButton}
        <div className="pr-10 sm:col-start-2">
          <DialogTitle className="text-xl font-bold tracking-normal [font-stretch:112%]">
            {t('Share this album')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t('Scan the QR code or copy the link to open this album.')}
          </DialogDescription>
        </div>

        {roleId === 'OWNER' && (
          <div className="sm:col-start-2">
            <ToggleGroup
              type="single"
              value={accessLevel}
              onValueChange={(access: Access | '') => access && setAccessLevel(access)}
              aria-label={t('What can they do?')}
              className="grid grid-cols-3 items-stretch gap-2 sm:grid-cols-1"
            >
              {ACCESS_OPTIONS.map(({ access, Icon, name, detail }) => (
                <ToggleGroupItem
                  key={access}
                  value={access}
                  className={cn(
                    'h-auto min-w-0 flex-col items-start justify-start gap-1.5 whitespace-normal rounded-lg border border-slate-300 bg-transparent p-2.5 text-left text-slate-600 hover:border-slate-500 hover:bg-transparent hover:text-slate-600 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-500 dark:hover:text-slate-400',
                    'data-[state=on]:border-sky-600 data-[state=on]:bg-sky-700 data-[state=on]:text-sky-100 dark:data-[state=on]:border-sky-400 dark:data-[state=on]:bg-sky-700 dark:data-[state=on]:text-sky-100',
                    'sm:flex-row sm:items-center sm:gap-3.5 sm:px-3.5',
                  )}
                >
                  <Icon aria-hidden className="size-5 shrink-0" />
                  <span className="min-w-0">
                    <span
                      className={cn(
                        'block text-sm font-bold leading-tight',
                        access === accessLevel ? 'text-white' : 'text-slate-900 dark:text-slate-100',
                      )}
                    >
                      {t(name)}
                    </span>
                    <span className="mt-0.5 hidden text-xs font-normal leading-snug sm:block">{t(detail)}</span>
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {/* Room for the longest one, so the QR code stays in place */}
            <p aria-live="polite" className="mt-3 min-h-[3.75rem] text-sm leading-5 text-slate-600 dark:text-slate-400 sm:hidden">
              {t(chosenDetail)}
            </p>
          </div>
        )}

        <button
          type="button"
          disabled={!qrImage}
          aria-label={t('Show the QR code full screen')}
          onClick={() => setIsFullScreen(true)}
          className="my-1 w-[min(15rem,36dvh)] -rotate-[1.5deg] justify-self-center rounded bg-slate-50 p-4 text-left text-slate-950 shadow-lg ring-1 ring-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:ring-0 sm:col-start-1 sm:row-span-3 sm:row-start-1 sm:w-full sm:self-center"
        >
          <span className="block aspect-square">
            {qrImage && (
              <img
                src={qrImage}
                alt={t('QR code to open this album')}
                className="size-full animate-in fade-in-0 motion-reduce:animate-none"
              />
            )}
          </span>
          <span className="mt-3 flex items-end justify-between gap-2">
            <span className="min-w-0">
              <span className="block truncate text-base font-bold leading-tight [font-stretch:110%]">{sessionName}</span>
              <span className="block text-xs text-slate-600">{t(caption)}</span>
            </span>
            <Maximize aria-hidden className="size-4 shrink-0 text-slate-600" />
          </span>
        </button>

        <div className="min-w-0 sm:col-start-2">
          <div className="flex gap-2.5">
            {canSend && (
              <Button
                type="button"
                variant="primary-cta"
                disabled={!url}
                onClick={handleSend}
                className="h-12 flex-[3] text-[15px] shadow-none"
              >
                <Share />
                {t('Send link')}
              </Button>
            )}
            <Button
              type="button"
              variant={canSend ? 'outline' : 'primary-cta'}
              disabled={!url}
              onClick={handleCopy}
              className={cn(
                'h-12 flex-[2] text-[15px] font-semibold shadow-none',
                canSend && 'border-slate-300 bg-transparent dark:border-slate-700',
              )}
            >
              {copyResult === 'copied' ? <Check /> : <Copy />}
              <span aria-live="polite">{t(copyResult === 'copied' ? 'Copied' : canSend ? 'Copy' : 'Copy link')}</span>
            </Button>
          </div>
          <input
            ref={linkRef}
            id="share-link"
            readOnly
            value={url}
            aria-label={t('Album link')}
            placeholder={t('Making the link...')}
            onFocus={(event) => event.target.select()}
            className="mt-3 w-full truncate bg-transparent text-center text-sm text-slate-600 placeholder:text-slate-500 focus:outline-none focus-visible:underline dark:text-slate-400"
          />
          {/* A phone on its side has no room for it */}
          <figure className="mt-3 [@media(max-height:479px)]:hidden">
            <figcaption className="text-xs text-slate-600 dark:text-slate-400">{t('How the link looks in a chat')}</figcaption>
            <div className="mt-1.5 flex items-center gap-3 overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700">
              <img src={(isPictureShown && picture) || LOGO_PICTURE} alt="" width={1200} height={630} className="aspect-[1200/630] h-14 w-auto shrink-0 object-cover" />
              <span className="min-w-0 pr-3">
                <span className="block truncate text-sm font-bold leading-tight">{sessionName}</span>
                <span className="mt-0.5 block truncate text-xs text-slate-600 dark:text-slate-400">{new URL(SITE_URL).host}</span>
              </span>
            </div>
            <label className={cn('mt-3 flex items-center justify-between gap-4', picture && 'cursor-pointer')}>
              <span className="min-w-0 text-sm">
                <span className="block font-semibold">{t('Show a photo from the album')}</span>
                <span id="picture-note" className="block text-xs text-slate-600 dark:text-slate-400">
                  {t('Chat apps can keep a copy after the album is gone.')}
                </span>
              </span>
              <Switch
                aria-label={t('Show a photo from the album')}
                aria-describedby="picture-note"
                disabled={!picture}
                checked={isPictureShown}
                onChange={({ target }) => {
                  setIsPictureShown(target.checked);
                  setCopyResult(null);
                }}
              />
            </label>
          </figure>
          {copyResult === 'failed' && (
            <p role="alert" className="mt-2 text-center text-sm text-red-700 dark:text-red-400">
              {t('Failed to copy URL. Please try manually.')}
            </p>
          )}
          {viewerUrl && (
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
              {t("To show the photos on a TV, open this in the TV's browser:")}{' '}
              <span className="select-all break-all font-semibold text-slate-900 dark:text-slate-100">
                {viewerUrl.replace(/^https?:\/\//, '').replace('/s/', '/tv/')}
              </span>
            </p>
          )}
          {/* Phones can't be plugged into a TV, and one on its side is wide but not tall */}
          <Button
            type="button"
            variant="outline"
            disabled={!sessionId}
            onClick={handleShowOnTv}
            className="mt-3 hidden h-12 w-full border-slate-300 bg-transparent text-[15px] font-semibold shadow-none dark:border-slate-700 [@media(min-width:768px)_and_(min-height:560px)]:flex"
          >
            <Tv />
            {t('Show on a TV')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SharePageModal;
