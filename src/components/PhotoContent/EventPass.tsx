import { useEffect, useId, useState, type FormEvent } from 'react';
import { $clerkStore } from '@clerk/astro/client';
import { addDays, endOfDay, format, min, parseISO, startOfDay } from 'date-fns';
import { showMessage } from '@/components/PhotoContent/AlbumMessage';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { Lang } from '@/i18n';
import { usePageText } from '@/i18n/usePageText';
import { mustStopOffline } from '@/lib/offline';
import { confirmEventPass, getEventPassOffer, setAlbumEnd, startEventPassCheckout, type EventPassOffer } from '@/services/eventPass';
import findSession from '@/services/findSession';
import type { SessionRecord } from '@/stores/sessionsStore';
import type { User } from '@/types/user';

interface EventPassProps {
  session: SessionRecord;
  user: User | null;
  onChange: (changes: Partial<SessionRecord>) => void;
}

const GB = 1024 ** 3;
const DATE_INPUT = 'yyyy-MM-dd';
/** Stripe's page sends people back to the album with this in the address. */
const PAID_PARAM = 'pass';
const CONFIRM_TRIES = 8;
const CONFIRM_WAIT_MS = 2000;

const formatDay = (date: string, lang: Lang): string =>
  parseISO(date).toLocaleDateString(lang === 'es' ? 'es-MX' : 'en-US', { month: 'long', day: 'numeric' });

const formatPrice = (cents: number): string => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;

const takePaidParam = (): boolean => {
  const address = new URL(window.location.href);
  if (address.searchParams.get(PAID_PARAM) !== 'paid') {
    return false;
  }
  address.searchParams.delete(PAID_PARAM);
  window.history.replaceState(window.history.state, '', address);
  return true;
};

interface EndDialogProps extends EventPassProps {
  passUntil: string;
  isOpen: boolean;
  onClose: () => void;
}

const EndDialog = ({ session, user, passUntil, isOpen, onClose, onChange }: EndDialogProps) => {
  const { lang, t } = usePageText();
  const inputId = useId();
  const [day, setDay] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDay(format(parseISO(session.expires_at), DATE_INPUT));
      setHasFailed(false);
    }
  }, [isOpen, session.expires_at]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!day || mustStopOffline(t('Changing the date needs internet.'))) {
      return;
    }
    setIsSaving(true);
    setHasFailed(false);
    try {
      // The whole day still counts, but never past what was paid for
      const end = min([endOfDay(parseISO(day)), parseISO(passUntil)]);
      onChange({ expires_at: await setAlbumEnd(session.id, end, user?.id) });
      onClose();
    } catch {
      setHasFailed(true);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(isNowOpen) => !isNowOpen && !isSaving && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
        <DialogHeader>
          <DialogTitle>{t('When should this album delete itself?')}</DialogTitle>
          <DialogDescription>
            {t('Pick any day up to {date}. The photos are gone for good at the end of that day.', { date: formatDay(passUntil, lang) })}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-4">
          <label htmlFor={inputId} className="sr-only">{t('Last day')}</label>
          <Input
            id={inputId}
            type="date"
            required
            value={day}
            min={format(addDays(new Date(), 1), DATE_INPUT)}
            max={format(parseISO(passUntil), DATE_INPUT)}
            onChange={(event) => setDay(event.target.value)}
            className="h-12 border-slate-400 px-3.5 dark:border-slate-600 dark:[color-scheme:dark] md:text-base"
          />
          {hasFailed && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {t("The date couldn't be changed. Check your connection and try again.")}
            </p>
          )}
          <Button type="submit" variant="primary-cta" loading={isSaving} className="h-12 text-[15px] shadow-none">
            {t('Save')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/** For the album's owner: the offer to upgrade it, or what its Event Pass gives. */
const EventPass = ({ session, user, onChange }: EventPassProps) => {
  const { lang, t } = usePageText();
  const [offer, setOffer] = useState<EventPassOffer | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isPickingEnd, setIsPickingEnd] = useState(false);
  const passUntil = session.pass_until;

  const reload = async () => {
    const found = await findSession(session.id, { userId: user?.id });
    if (found?.exists) {
      onChange(found.record);
    }
  };

  useEffect(() => {
    if (!passUntil) {
      void getEventPassOffer().then(setOffer);
    }
  }, [passUntil]);

  useEffect(() => {
    if (!user || !takePaidParam()) {
      return;
    }
    let isGone = false;
    const confirm = async () => {
      setIsConfirming(true);
      for (let attempt = 0; attempt < CONFIRM_TRIES && !isGone; attempt += 1) {
        if (await confirmEventPass(session.id, user.id).catch(() => false)) {
          await reload();
          showMessage({ icon: 'ghost', title: t('Your Event Pass is ready. Thank you!') });
          setIsConfirming(false);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, CONFIRM_WAIT_MS));
      }
      setIsConfirming(false);
      if (!isGone) {
        showMessage({
          icon: 'warning',
          title: t('Your payment is still being confirmed'),
          detail: t("Open the album again in a few minutes. You don't need to pay again."),
        });
      }
    };
    void confirm();
    return () => {
      isGone = true;
    };
  }, []);

  useEffect(() => {
    // Going back from Stripe's page can bring this one back just as it was left
    const handleShow = ({ persisted }: PageTransitionEvent) => persisted && setIsOpening(false);
    window.addEventListener('pageshow', handleShow);
    return () => window.removeEventListener('pageshow', handleShow);
  }, []);

  const handleBuy = async () => {
    if (mustStopOffline(t('Paying needs internet.'))) {
      return;
    }
    if (!user) {
      // The albums page moves the ones made without an account into it
      $clerkStore.get()?.openSignIn({ fallbackRedirectUrl: '/app', signUpFallbackRedirectUrl: '/app' });
      return;
    }
    setIsOpening(true);
    setHasFailed(false);
    try {
      const address = await startEventPassCheckout(session.id, user.id);
      if (address) {
        window.location.assign(address);
        return;
      }
      await reload();
    } catch {
      setHasFailed(true);
    }
    setIsOpening(false);
  };

  const barClasses =
    'mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-3.5 py-3.5 text-[0.95rem] text-slate-700 dark:text-slate-300 sm:px-6 lg:px-8';

  if (passUntil) {
    const canChange = parseISO(passUntil) > startOfDay(addDays(new Date(), 1));
    return (
      <div className={barClasses}>
        <p>
          <span className="font-semibold text-slate-950 dark:text-white">{t('Event Pass')}.</span>{' '}
          {t('This album deletes itself on {date}.', { date: formatDay(session.expires_at, lang) })}
        </p>
        {canChange && (
          <>
            <Button variant="secondary-cta" className="h-11 md:h-9" onClick={() => setIsPickingEnd(true)}>
              {t('Change date')}
            </Button>
            <EndDialog
              session={session}
              user={user}
              passUntil={passUntil}
              isOpen={isPickingEnd}
              onClose={() => setIsPickingEnd(false)}
              onChange={onChange}
            />
          </>
        )}
      </div>
    );
  }

  if (isConfirming) {
    return <p role="status" className={barClasses}>{t('Confirming your payment...')}</p>;
  }

  if (!offer) {
    return null;
  }

  return (
    <div className={barClasses}>
      <p className="min-w-0 flex-1 basis-64">
        <span className="font-semibold text-slate-950 dark:text-white">
          {t('Keep this album for up to {days} days', { days: offer.days })}
        </span>{' '}
        {t('with {size} GB of its own. {price}, one time.', { size: Math.round(offer.storage_bytes / GB), price: formatPrice(offer.price_cents) })}
        {hasFailed && (
          <span role="alert" className="mt-1 block text-sm text-red-700 dark:text-red-400">
            {t("The payment page couldn't be opened. Check your connection and try again.")}
          </span>
        )}
      </p>
      <Button variant="secondary-cta" className="h-11 md:h-9" loading={isOpening} onClick={() => void handleBuy()}>
        {user ? t('Get the Event Pass') : t('Log in to upgrade')}
      </Button>
    </div>
  );
};

export default EventPass;
