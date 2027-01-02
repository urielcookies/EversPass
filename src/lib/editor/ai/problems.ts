import type { ChatProblem } from './types';

/** English, and keys for t(). */
export const PROBLEM_TEXT: Record<ChatProblem | 'cancelled', string> = {
  cancelled: 'Cancelled.',
  'no-key': 'There is no DeepSeek key in your account. Paste it in Settings.',
  'wrong-key': "DeepSeek doesn't accept your key. Paste it again in Settings.",
  'no-money': 'There is no money left on your DeepSeek account.',
  'too-many': 'There are too many requests right now. Try again in a minute.',
  offline: 'This needs internet, and there is no connection right now.',
  'too-slow': 'DeepSeek took too long to answer. Try again.',
  'company-down': "DeepSeek can't be reached right now. Try again in a few minutes.",
  'server-down': "EversPass can't be reached right now. Try again in a few minutes.",
  'not-available': "AI for photos isn't available right now. Try again later.",
  'logged-out': 'Your login ran out. Log in again.',
  'bad-sample': "The sample picture couldn't be opened. Try another one.",
  failed: "That didn't work. Try again, maybe in other words.",
};

/** Carries only what the person gets to read. Never the key or an answer of the company, because errors can end up in reports. */
export class ChatError extends Error {
  constructor(readonly problem: ChatProblem) {
    super(problem);
    this.name = 'ChatError';
  }
}
