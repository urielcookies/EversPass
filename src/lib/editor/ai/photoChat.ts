import { isEqual } from 'lodash-es';
import { atom } from 'nanostores';
import { listCommands, type CommandAnswer, type CommandCall } from '../commands';
import type { Box } from '../crop';
import type { Edits } from '../types';
import { askCompany, type AssistantMessage, type Message, type Part, type Tool, type ToolCall } from './company';
import { ASK_FOR_PLAN, CHANGED_BY_PERSON, FEW_LEFT, HOW_PICTURES_COME, INSTRUCTIONS, NEW_PICTURE, NONE_LEFT, SAME_PART, START, START_ANYWAY } from './instructions';
import { ChatError } from './problems';
import { addRulers } from './rulers';
import { describeStep } from './stepTexts';
import type { ChatMessage, ChatState } from './types';

/** All answers of the AI for one request, the plan too. */
const MAX_TURNS = 12;
/** Only what was said before, without the pictures. */
const MAX_REMEMBERED = 8;
const LOOKS = new Set(['look_at_photo', 'measure_photo', 'get_settings', 'show_mask']);
/** They change nothing that can be seen yet. */
const MASK_MAKERS = new Set(['select_object', 'paint_mask', 'add_mask', 'delete_mask']);

/** All commands of one request are one undo step, and none gets through any more once it's stopped. */
export interface RequestSteps {
  group: string;
  signal: AbortSignal;
  /** What the photo was before each change. */
  before: Edits[];
}

/** The open photo in the editor. */
export interface ChatHost {
  run: (calls: CommandCall[], sample: Blob | undefined, steps: RequestSteps) => Promise<CommandAnswer>;
  getEdits: () => Edits;
}

interface Request {
  words: string;
  sample: Blob | undefined;
  stop: AbortController;
  steps: RequestSteps;
  messages: Message[];
  turns: number;
  /** The photo that the AI saw last. */
  seen: Edits;
  /** What the AI looked at up close last, so it sees there what its changes did. */
  part: Box | undefined;
  isDoubt: boolean;
}

interface Plan {
  kind: 'plan' | 'doubt' | 'answer';
  text: string;
  steps: string[];
}

export const START_STATE: ChatState = { phase: 'idle', messages: [], steps: [], canUndo: false, hasNewLook: false };

const say = (text: string): Part => ({ type: 'text', text });

const show = async (picture: Blob): Promise<Part> => {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(picture);
  });
  return { type: 'image_url', image_url: { url } };
};

const readPlan = (content: string): Plan => {
  const text = content.trim();
  try {
    const plan: Partial<Plan> = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (typeof plan.text === 'string' && plan.text.trim()) {
      const kind = plan.kind === 'doubt' || plan.kind === 'answer' ? plan.kind : 'plan';
      const steps = Array.isArray(plan.steps) ? plan.steps.filter((step) => typeof step === 'string' && step.trim() !== '') : [];
      return { kind, text: plan.text.trim(), steps: kind === 'plan' ? steps.slice(0, 5) : [] };
    }
  } catch {
    // Said in plain words instead
  }
  if (!text || text.startsWith('{')) {
    throw new ChatError('failed');
  }
  return { kind: 'plan', text, steps: [] };
};

/** Talks with the AI about one photo and lets it use the commands of the editor. */
export const createPhotoChat = (host: ChatHost) => {
  const $state = atom<ChatState>(START_STATE);
  const tools: Tool[] = listCommands().map((command) => ({ type: 'function', function: command }));
  let current: Request | null = null;
  /** What was said in the requests before this one. */
  let remembered: Message[] = [];
  let lastId = 0;
  /** The photo after the last request. */
  let after: Edits | null = null;

  const update = (change: Partial<ChatState>) => $state.set({ ...$state.get(), ...change });
  const createId = (): number => {
    lastId += 1;
    return lastId;
  };
  const add = (message: ChatMessage, change: Partial<ChatState> = {}) =>
    update({ messages: [...$state.get().messages, message], ...change });
  const remember = (...messages: Message[]) => {
    remembered = [...remembered, ...messages].slice(-MAX_REMEMBERED);
  };
  const finish = (request: Request): { hasChanged: boolean; hasNewLook: boolean } => {
    current = null;
    after = host.getEdits();
    const before = request.steps.before.at(0);
    return {
      hasChanged: before !== undefined && after !== before,
      hasNewLook: before !== undefined && !isEqual(after.adjustments, before.adjustments),
    };
  };

  const runOne = async ({ sample, steps }: Request, name: string, input: unknown = {}) => {
    const answer = await host.run([{ name, input }], sample, steps);
    steps.signal.throwIfAborted();
    return answer;
  };

  /** Everything the AI would ask for first anyway, so no turns are spent on looking. */
  const describePhoto = async (request: Request, photo: 'this' | 'second'): Promise<Part[]> => {
    const answers = [await runOne(request, 'look_at_photo', { photo }), await runOne(request, 'measure_photo', { photo })];
    const [looked, measured] = answers.map((answer) => (answer.ok ? answer.results[0] : null));
    if (!looked?.picture || !measured) {
      throw new ChatError(photo === 'second' ? 'bad-sample' : 'failed');
    }
    const picture = photo === 'second' ? looked.picture : await addRulers(looked.picture);
    return [await show(picture), say(`(Its measurements: ${JSON.stringify(measured.data)})`)];
  };

  const showNow = async (request: Request, words: string): Promise<Message> => {
    const look = async (note: string, part?: Box): Promise<Part[]> => {
      const answer = await runOne(request, 'look_at_photo', { part });
      const picture = answer.ok && answer.results[0].picture;
      return picture ? [say(note), await show(await addRulers(picture, part, Boolean(part)))] : [];
    };
    const content = await look(words);
    if (request.part) {
      content.push(...(await look(SAME_PART, request.part)));
    }
    request.seen = host.getEdits();
    return { role: 'user', content: content.length > 0 ? content : words };
  };

  const ask = async (request: Request, isOnlyWords: boolean) => {
    request.turns += 1;
    return askCompany({ messages: request.messages, tools, isOnlyWords, signal: request.stop.signal });
  };

  const makePlan = async (request: Request): Promise<void> => {
    const { words, sample } = request;
    const photo = await describePhoto(request, 'this');
    const sampleParts = sample ? [say('(The sample picture:)'), ...(await describePhoto(request, 'second'))] : [];
    request.messages.push({
      role: 'user',
      content: [
        say(`${words}\n\n(${sample ? 'There is a sample picture.' : 'There is no sample picture.'})`),
        say('(From the editor: this is the photo now, so you do not need to look at it first.)'),
        ...photo,
        ...sampleParts,
        say(HOW_PICTURES_COME),
        say(ASK_FOR_PLAN),
      ],
    });
    request.seen = host.getEdits();
    const { message } = await ask(request, true);
    const { kind, text, steps } = readPlan(message.content ?? '');
    request.messages.push({ role: 'assistant', content: message.content });
    request.isDoubt = kind === 'doubt';
    add({ id: createId(), from: 'ai', kind, text, plan: steps, hasChanged: false }, { phase: kind === 'answer' ? 'idle' : 'ready' });
    if (kind !== 'plan') {
      remember({ role: 'user', content: words }, { role: 'assistant', content: text });
    }
    if (kind === 'answer') {
      current = null;
    }
  };

  const useTool = async (request: Request, { id, function: { name, arguments: text } }: ToolCall): Promise<{ message: Message; isNew: boolean; isLook: boolean }> => {
    let input: { part?: Box; photo?: string } | undefined;
    try {
      input = text ? JSON.parse(text) : {};
    } catch {
      input = undefined;
    }
    const step = { id: createId(), text: describeStep(name, input), hasFailed: false };
    update({ steps: [...$state.get().steps, step] });
    const answer: CommandAnswer = input === undefined
      ? { ok: false, step: 1, error: 'The parameters were not valid JSON. Send them again.' }
      : await runOne(request, name, input);
    if (!answer.ok) {
      update({ steps: $state.get().steps.map((item) => (item.id === step.id ? { ...item, hasFailed: true } : item)) });
      return { message: { role: 'tool', tool_call_id: id, content: [say(JSON.stringify({ error: answer.error }))] }, isNew: false, isLook: false };
    }
    if (name === 'look_at_photo' && input?.part && input.photo !== 'second') {
      request.part = input.part;
    }
    const [{ data, picture }] = answer.results;
    const content = [say(JSON.stringify({ done: true, ...data }))];
    if (picture) {
      const hasLines = Boolean(input?.part) || name !== 'look_at_photo';
      content.push(await show(input?.photo === 'second' ? picture : await addRulers(picture, input?.part, hasLines)));
    }
    return {
      message: { role: 'tool', tool_call_id: id, content },
      isNew: !LOOKS.has(name) && !MASK_MAKERS.has(name),
      isLook: name === 'look_at_photo' && input?.photo !== 'second' && !input?.part,
    };
  };

  const readLast = ({ content }: AssistantMessage): string => {
    const text = content?.trim() ?? '';
    // Out of turns, it sometimes writes a command as text
    if (!text || text.includes('DSML')) {
      throw new ChatError('failed');
    }
    return text;
  };

  const work = async (request: Request): Promise<void> => {
    const { messages, words } = request;
    if (host.getEdits() !== request.seen) {
      messages.push(await showNow(request, CHANGED_BY_PERSON));
    }
    messages.push({ role: 'user', content: request.isDoubt ? START_ANYWAY : START });
    for (;;) {
      const left = MAX_TURNS - request.turns - 1;
      if (left === 3) {
        messages.push({ role: 'user', content: FEW_LEFT });
      }
      if (left <= 0) {
        messages.push({ role: 'user', content: NONE_LEFT });
      }
      const { message } = await ask(request, left <= 0);
      messages.push(message);
      if (!message.tool_calls?.length) {
        const text = readLast(message);
        remember(...(request.isDoubt ? [] : [{ role: 'user', content: words } as const]), { role: 'assistant', content: text });
        const { hasChanged, hasNewLook } = finish(request);
        add({ id: createId(), from: 'ai', kind: 'done', text, plan: [], hasChanged }, { phase: 'idle', canUndo: hasChanged, hasNewLook });
        return;
      }
      const round = [];
      for (const call of message.tool_calls) {
        round.push(await useTool(request, call));
      }
      messages.push(...round.map((item) => item.message));
      if (round.some(({ isNew }) => isNew) && !round.some(({ isLook }) => isLook)) {
        messages.push(await showNow(request, NEW_PICTURE));
      }
    }
  };

  /** Ends a request early. What it changed so far stays, as one undo step. */
  const end = (request: Request, kind: ChatError['problem'] | 'cancelled') => {
    if (current !== request) {
      return;
    }
    request.stop.abort();
    const { hasChanged, hasNewLook } = finish(request);
    add({ id: createId(), from: 'editor', kind, hasChanged }, { phase: 'idle', canUndo: hasChanged, hasNewLook });
  };

  const run = async (request: Request, job: (request: Request) => Promise<void>) => {
    try {
      await job(request);
    } catch (error) {
      end(request, error instanceof ChatError ? error.problem : 'failed');
    }
  };

  const send = (text: string, sample?: Blob | null) => {
    const words = text.trim();
    const { phase } = $state.get();
    if (!words || phase === 'thinking' || phase === 'working') {
      return;
    }
    // A plan that was waiting. What was said about it still counts
    if (current && !current.isDoubt) {
      const plan = current.messages.at(-1);
      remember({ role: 'user', content: current.words }, { role: 'assistant', content: typeof plan?.content === 'string' ? readPlan(plan.content).text : '' });
    }
    const stop = new AbortController();
    const request: Request = {
      words,
      sample: sample ?? current?.sample,
      stop,
      steps: { group: `ai-${createId()}`, signal: stop.signal, before: [] },
      messages: [{ role: 'system', content: INSTRUCTIONS }, ...remembered],
      turns: 0,
      seen: host.getEdits(),
      part: undefined,
      isDoubt: false,
    };
    current = request;
    add({ id: createId(), from: 'person', text: words, sample: sample ?? null }, { phase: 'thinking', steps: [], canUndo: false, hasNewLook: false });
    void run(request, makePlan);
  };

  const start = () => {
    if (current && $state.get().phase === 'ready') {
      update({ phase: 'working' });
      void run(current, work);
    }
  };

  const cancel = () => current && end(current, 'cancelled');

  const clear = () => {
    current?.stop.abort();
    current = null;
    remembered = [];
    $state.set(START_STATE);
  };

  /** False as soon as someone changed something after the request, or took it back. */
  const isLastChange = (edits: Edits): boolean => $state.get().canUndo && edits === after;

  return { $state, send, start, cancel, clear, isLastChange };
};
