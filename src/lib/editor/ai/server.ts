import { BACKEND_API } from '@/lib/constants';
import { isOffline } from '@/lib/offline';
import { ChatError } from './problems';
import type { ChatProblem } from './types';

/** What our server calls a problem. Everything else counts as failed. */
const KNOWN = new Set<ChatProblem>(['no-key', 'wrong-key', 'no-money', 'too-many', 'too-slow', 'company-down', 'not-available']);

interface ServerRequest {
  method: 'GET' | 'PUT' | 'DELETE' | 'POST';
  body?: unknown;
  signal: AbortSignal;
}

/** Ends as soon as the signal does, which Clerk itself doesn't do. */
const getToken = async (signal: AbortSignal): Promise<string> => {
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const token = await Promise.race([window.Clerk?.session?.getToken(), stopped]);
  if (!token) {
    throw new ChatError('logged-out');
  }
  return token;
};

const readProblem = async (answer: Response): Promise<ChatProblem> => {
  if (answer.status === 401) {
    return 'logged-out';
  }
  const code = await answer.json().then(({ error }) => error, () => undefined);
  if (code === undefined) {
    return 'server-down';
  }
  return KNOWN.has(code) ? code : 'failed';
};

/** Asks our own server about AI, as the account that is logged in. Throws a ChatError, or what the signal was stopped with. */
export const askServer = async <T>(path: 'ai-key' | 'ai-chat', { method, body, signal }: ServerRequest): Promise<T> => {
  signal.throwIfAborted();
  if (isOffline()) {
    throw new ChatError('offline');
  }
  try {
    const token = await getToken(signal);
    const answer = await fetch(`${BACKEND_API}/${path}`, {
      method,
      signal,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!answer.ok) {
      throw new ChatError(await readProblem(answer));
    }
    return await answer.json();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ChatError) {
      throw error;
    }
    if (error instanceof SyntaxError) {
      throw new ChatError('failed');
    }
    throw new ChatError(isOffline() ? 'offline' : 'server-down');
  }
};
