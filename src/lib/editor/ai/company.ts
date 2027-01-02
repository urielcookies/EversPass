import { ChatError } from './problems';
import { askServer } from './server';

/** Longer than our server waits for the company, because the pictures have to get there first. */
const MAX_WAIT_MS = 150_000;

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

interface Answer {
  message: AssistantMessage;
  is_cut_off: boolean;
}

/** One step of the talk. Throws a ChatError, or what the signal was stopped with. */
export const askCompany = async ({ messages, tools, isOnlyWords, signal }: Question): Promise<{ message: AssistantMessage; isCutOff: boolean }> => {
  signal.throwIfAborted();
  const limit = new AbortController();
  const stop = () => limit.abort();
  const timer = setTimeout(stop, MAX_WAIT_MS);
  signal.addEventListener('abort', stop);
  try {
    // Our server adds the key of the account, the model and its settings
    const { message, is_cut_off: isCutOff } = await askServer<Answer>('ai-chat', {
      method: 'POST',
      body: { messages, tools, ...(isOnlyWords && { tool_choice: 'none' }) },
      signal: limit.signal,
    });
    return { message, isCutOff };
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof ChatError ? error : new ChatError(limit.signal.aborted ? 'too-slow' : 'failed');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
};
