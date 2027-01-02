import { getAiKey } from './key';
import { ChatError } from './problems';
import type { ChatProblem } from './types';

/** Everything that is different from one AI company to the next. */
const COMPANY = {
  address: 'https://api.deepseek.com/chat/completions',
  model: 'deepseek-flash',
  settings: { thinking: { type: 'enabled' }, reasoning_effort: 'high', max_tokens: 12000 },
} as const;

const MAX_WAIT_MS = 120_000;
const RETRY_AFTER_MS = 2000;

export type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | Part[] }
  /** The thinking has to go back too, or the company refuses the next step. */
  | { role: 'assistant'; content: string | null; reasoning_content?: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: Part[] };

export type AssistantMessage = Extract<Message, { role: 'assistant' }>;

export interface Tool {
  type: 'function';
  function: { name: string; description: string; parameters: unknown };
}

interface Question {
  messages: Message[];
  tools: Tool[];
  /** It gets to see the commands, but has to answer in words. */
  isOnlyWords: boolean;
  signal: AbortSignal;
}

const PROBLEMS: Record<number, ChatProblem> = { 401: 'wrong-key', 403: 'wrong-key', 402: 'no-money', 429: 'too-many' };

const send = async ({ messages, tools, isOnlyWords, signal }: Question): Promise<Response> => {
  const key = getAiKey();
  if (!key) {
    throw new ChatError('wrong-key');
  }
  return fetch(COMPANY.address, {
    method: 'POST',
    signal,
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: COMPANY.model, ...COMPANY.settings, messages, tools, ...(isOnlyWords && { tool_choice: 'none' }) }),
  });
};

const pause = (time: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, time));

const askOnce = async (question: Question): Promise<Response> => {
  const answer = await send(question);
  if (answer.status < 500) {
    return answer;
  }
  // Their servers are sometimes busy for a moment
  await pause(RETRY_AFTER_MS);
  question.signal.throwIfAborted();
  return send(question);
};

/** One step of the talk. Throws a ChatError, or what the signal was stopped with. */
export const askCompany = async (question: Question): Promise<{ message: AssistantMessage; isCutOff: boolean }> => {
  const { signal } = question;
  signal.throwIfAborted();
  const limit = new AbortController();
  const stop = () => limit.abort();
  const timer = setTimeout(stop, MAX_WAIT_MS);
  signal.addEventListener('abort', stop);
  try {
    const answer = await askOnce({ ...question, signal: limit.signal });
    if (!answer.ok) {
      throw new ChatError(PROBLEMS[answer.status] ?? (answer.status >= 500 ? 'company-down' : 'failed'));
    }
    const [choice] = (await answer.json()).choices ?? [];
    if (!choice?.message) {
      throw new ChatError('failed');
    }
    return { message: choice.message, isCutOff: choice.finish_reason === 'length' };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ChatError) {
      throw error;
    }
    if (limit.signal.aborted) {
      throw new ChatError('too-slow');
    }
    if (error instanceof SyntaxError) {
      throw new ChatError('failed');
    }
    throw new ChatError(navigator.onLine ? 'company-down' : 'offline');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
};
