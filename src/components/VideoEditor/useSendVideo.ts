import { useCallback, useEffect, useRef, useState } from 'react';
import { getVideoFileName, sendToSession, type SendResult, type SessionChoice } from '@/lib/editor/session';
import { noteError, noteStep } from '@/lib/report/lastSteps';

type Sending =
  | { is: 'idle' | 'choosing' }
  /** Done goes from 0 to 1. */
  | { is: 'sending'; name: string; done: number }
  | { is: 'sent'; name: string; url: string }
  | { is: 'failed'; reason: string };

const REASONS: Record<Exclude<SendResult, 'sent' | 'already-there'>, string> = {
  'storage-full': "There isn't enough storage left for this video. Delete old albums, or export it smaller.",
  'session-gone': 'That album no longer exists.',
  failed: "Your video couldn't be sent. Check your internet and try again.",
};

/** Sends a finished video to an album. It stays ready here, so trying again doesn't need another export. */
export const useSendVideo = () => {
  const [sending, setSending] = useState<Sending>({ is: 'idle' });
  const stopRef = useRef<AbortController | null>(null);
  useEffect(() => () => stopRef.current?.abort(), []);

  const send = useCallback(async (file: File, { session, url }: SessionChoice) => {
    const stop = new AbortController();
    stopRef.current = stop;
    const { name } = session;
    setSending({ is: 'sending', name, done: 0 });
    noteStep('sent a video to an album');
    try {
      const result = await sendToSession(session.id, file, getVideoFileName(file), stop.signal, (done) => {
        if (!stop.signal.aborted) {
          setSending({ is: 'sending', name, done });
        }
      });
      setSending(result === 'sent' || result === 'already-there' ? { is: 'sent', name, url } : { is: 'failed', reason: REASONS[result] });
    } catch (error) {
      if (stop.signal.aborted) {
        setSending({ is: 'idle' });
        return;
      }
      noteError(error);
      noteStep('something failed');
      setSending({ is: 'failed', reason: REASONS.failed });
    }
  }, []);

  return {
    sending,
    send,
    choose: useCallback(() => setSending({ is: 'choosing' }), []),
    stop: useCallback(() => stopRef.current?.abort(), []),
    reset: useCallback(() => setSending({ is: 'idle' }), []),
  };
};
