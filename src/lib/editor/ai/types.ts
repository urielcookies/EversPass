/** Why a request ended without an answer. The words for each are in problems.ts. */
export type ChatProblem =
  | 'no-key'
  | 'wrong-key'
  | 'no-money'
  | 'too-many'
  | 'offline'
  | 'too-slow'
  | 'company-down'
  | 'server-down'
  | 'not-available'
  | 'logged-out'
  | 'bad-sample'
  | 'failed';

/** What the AI is doing to the photo right now, in the words of the page. */
export interface ChatStep {
  id: number;
  /** English, and a key for t(). */
  text: string;
  /** The AI got told why, and tries something else. */
  hasFailed: boolean;
}

interface PersonMessage {
  id: number;
  from: 'person';
  text: string;
  /** A small copy, to show next to the text. */
  sample: Blob | null;
}

interface AiMessage {
  id: number;
  from: 'ai';
  /**
   * plan: what it will do, and it waits for Start.
   * doubt: it could try, but thinks it won't look good. Start means "try it anyway".
   * answer: only words, nothing changes. Also for what is impossible here.
   * done: it worked on the photo, and this is what it says about it.
   */
  kind: 'plan' | 'doubt' | 'answer' | 'done';
  /** In the language of the person. */
  text: string;
  /** Short, in the language of the person. Only in a plan, or none. */
  plan: string[];
  /** The photo is different now, so Undo and "Save as preset" make sense. */
  hasChanged: boolean;
}

interface NoticeMessage {
  id: number;
  from: 'editor';
  /** Cancelled keeps what was done so far, as one undo step. */
  kind: 'cancelled' | ChatProblem;
  hasChanged: boolean;
}

export type ChatMessage = PersonMessage | AiMessage | NoticeMessage;

/**
 * idle: waits for a request.
 * thinking: reads the request and the photo. Nothing changes.
 * ready: a plan or a doubt is there and waits for start(), or for send() with other words.
 * working: changes the photo, step by step. Nobody else should change it now.
 */
export type ChatPhase = 'idle' | 'thinking' | 'ready' | 'working';

export interface ChatState {
  phase: ChatPhase;
  messages: ChatMessage[];
  /** Of the request that is running or ran last. */
  steps: ChatStep[];
  /** The last thing that happened to the photo is the last request, so undo() takes all of it back. */
  canUndo: boolean;
  /** The last request changed the whole photo. Only that fits in a preset, not what it did to a selected part. */
  hasNewLook: boolean;
}

export interface PhotoChat extends ChatState {
  /** Also with other words while a plan is waiting, which then gets replaced. */
  send: (text: string, sample?: Blob | null) => void;
  start: () => void;
  /** At once, in every phase. */
  cancel: () => void;
  undo: () => void;
  /** Forgets the whole talk. The photo stays as it is. */
  clear: () => void;
}
