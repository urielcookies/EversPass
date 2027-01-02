import { atom, computed, onMount } from 'nanostores';
import { $userStore } from '@clerk/astro/client';
import { ChatError } from './problems';
import { askServer } from './server';
import type { ChatProblem } from './types';

const LOOKS_RIGHT = /^sk-[\w-]{16,200}$/;
const MAX_WAIT_MS = 20_000;

/** The key itself is in the account, on our server, and never comes back from there. */
interface AiKey {
  isLoading: boolean;
  /** The last 4 characters, or null without a key. */
  end: string | null;
  /** Why it isn't known whether there is a key. */
  problem: ChatProblem | null;
}

interface KeyAnswer {
  key: { end: string } | null;
}

const NO_KEY: AiKey = { isLoading: false, end: null, problem: null };

export const $aiKey = atom<AiKey>({ ...NO_KEY, isLoading: true });
export const $aiKeyEnd = computed($aiKey, ({ end }) => end);

/** Tells the other tabs to look again. What changed is never in it. */
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('everspass-ai-key');

/** Only the last request counts, so one for an account that logged out meanwhile changes nothing. */
let lastRequest = 0;

const request = async (method: 'GET' | 'PUT' | 'DELETE', body?: object): Promise<void> => {
  lastRequest += 1;
  const number = lastRequest;
  const signal = AbortSignal.timeout(MAX_WAIT_MS);
  const { key } = await askServer<KeyAnswer>('ai-key', { method, body, signal }).catch((error: unknown) => {
    throw error instanceof ChatError ? error : new ChatError('server-down');
  });
  if (number === lastRequest) {
    $aiKey.set({ ...NO_KEY, end: key?.end ?? null });
  }
  if (method !== 'GET') {
    channel?.postMessage(null);
  }
};

const load = async (): Promise<void> => {
  const number = lastRequest + 1;
  try {
    await request('GET');
  } catch (error) {
    if (number === lastRequest) {
      $aiKey.set({ ...NO_KEY, problem: error instanceof ChatError ? error.problem : 'failed' });
    }
  }
};

export const looksLikeKey = (text: string): boolean => LOOKS_RIGHT.test(text.trim());

/** Replaces the key of the account. Throws a ChatError, and the old key stays then. */
export const saveAiKey = (text: string): Promise<void> => request('PUT', { key: text.trim() });

/** Deletes it from the account, for all devices. Throws a ChatError. */
export const removeAiKey = (): Promise<void> => request('DELETE');

onMount($aiKey, () => {
  let accountId: string | null = null;
  const stopWatching = $userStore.subscribe((user) => {
    const id = user?.id ?? null;
    if (id === accountId && id !== null) {
      return;
    }
    accountId = id;
    lastRequest += 1;
    // Nothing of the account before this one stays on the screen
    $aiKey.set({ ...NO_KEY, isLoading: id !== null });
    if (id) {
      void load();
    }
  });
  const loadAgain = () => {
    if (accountId) {
      void load();
    }
  };
  const loadAfterProblem = () => {
    if ($aiKey.get().problem) {
      loadAgain();
    }
  };
  channel?.addEventListener('message', loadAgain);
  window.addEventListener('online', loadAfterProblem);
  return () => {
    stopWatching();
    channel?.removeEventListener('message', loadAgain);
    window.removeEventListener('online', loadAfterProblem);
  };
});
