import { readFile } from 'node:fs/promises';
import type { Page, Request, Route } from '@playwright/test';
import type { Message } from '../src/lib/editor/ai/company';
import type { ChatState } from '../src/lib/editor/ai/types';
import { expect, getFile, test } from './site';

const COMPANY = 'https://api.deepseek.com/chat/completions';
const KEY = 'sk-made-up-for-the-tests-1234';
const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

interface Answer {
  status?: number;
  /** Instead of an answer in the usual shape. */
  body?: string;
  /** What the AI says. */
  words?: string;
  calls?: [name: string, input: object | string][];
  /** Never answers. */
  isStuck?: boolean;
}

interface Sent {
  messages: Message[];
  tools: unknown[];
  tool_choice?: string;
}

test.beforeEach(({}, { project }) => {
  // The engine is the same on every screen
  test.skip(project.name !== 'desktop');
});

const plan = (text: string, ...steps: string[]): Answer => ({ words: JSON.stringify({ kind: 'plan', text, steps }) });
const use = (...calls: NonNullable<Answer['calls']>): Answer => ({ calls });
const darker = use(['set_light', { exposure: -0.5 }]);

/** Answers like the AI company would, one after the other. The last one is used again when more is asked. */
const standIn = async (page: Page, answers: Answer[]): Promise<Sent[]> => {
  const sent: Sent[] = [];
  await page.context().route('https://api.deepseek.com/**', async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: HEADERS });
    }
    expect(request.url()).toBe(COMPANY);
    expect(request.headers().authorization).toBe(`Bearer ${KEY}`);
    const { status = 200, body, words = null, calls, isStuck } = answers[Math.min(sent.length, answers.length - 1)];
    sent.push(request.postDataJSON());
    if (isStuck) {
      return;
    }
    const message = {
      role: 'assistant',
      content: words,
      reasoning_content: 'Thinking',
      ...(calls && {
        tool_calls: calls.map(([name, input], index) => ({
          id: `call-${sent.length}-${index}`,
          type: 'function',
          function: { name, arguments: typeof input === 'string' ? input : JSON.stringify(input) },
        })),
      }),
    };
    await route.fulfill({
      status,
      headers: HEADERS,
      contentType: 'application/json',
      body: body ?? JSON.stringify(status === 200 ? { choices: [{ message, finish_reason: 'stop' }] } : { error: { message: `Not with ${KEY}` } }),
    });
  });
  return sent;
};

const choosePhoto = async (page: Page, name = 'photo.jpg') => {
  await page.locator('input[type="file"]').first().setInputFiles(getFile(name));
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await page.waitForFunction(() => window.photoCommands && window.photoChat);
};

const openPhoto = async (page: Page) => {
  await page.addInitScript((key) => {
    document.cookie = '__client_uat=1; path=/';
    localStorage.setItem('everspass-ai-key', key);
  }, KEY);
  await page.goto('/editor');
  await choosePhoto(page);
};

const getChat = (page: Page): Promise<ChatState> =>
  page.evaluate(() => {
    const { phase, messages, steps, canUndo } = window.photoChat!;
    return { phase, steps, canUndo, messages: messages.map((message) => (message.from === 'person' ? { ...message, sample: null } : message)) };
  });

const expectPhase = (page: Page, phase: ChatState['phase']) => page.waitForFunction((wanted) => window.photoChat!.phase === wanted, phase, { timeout: 15_000 });

const ask = (page: Page, text: string) => page.evaluate((words) => window.photoChat!.send(words), text);
const press = (page: Page, name: 'start' | 'cancel' | 'undo') => page.evaluate((button) => window.photoChat![button](), name);
/** Until the AI said what it will do, or that it won't. */
const askAndWait = async (page: Page, text: string, phase: ChatState['phase'] = 'ready') => {
  await ask(page, text);
  await expectPhase(page, 'thinking');
  await expectPhase(page, phase);
};
const startAndWait = async (page: Page) => {
  await press(page, 'start');
  await expectPhase(page, 'idle');
};

const getExposure = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const answer = await window.photoCommands!.run([{ name: 'get_settings' }]);
    // What is at 0 is left out
    return (answer as unknown as { results: { data: { light: { exposure?: number } } }[] }).results[0].data.light.exposure ?? 0;
  });

const openLight = (page: Page) => page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: /^Light/ }).click();
const exposureSlider = (page: Page) => page.getByRole('slider', { name: 'Exposure', exact: true }).first();
const undoButton = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const getLast = async (page: Page) => (await getChat(page)).messages.at(-1);
const countPictures = (sent: Sent): number => sent.messages.flatMap(({ content }) => (Array.isArray(content) ? content : [])).filter(({ type }) => type === 'image_url').length;

test('a plan waits for Start, and everything the AI does then is one undo step', async ({ page }) => {
  const sent = await standIn(page, [
    plan('I make the photo darker and calmer.', 'Darker', 'Calmer colors'),
    use(['look_at_photo', { part: { left: 0, top: 0, right: 0.5, bottom: 0.5 } }]),
    darker,
    use(['set_color', { saturation: -20 }], ['set_light', { exposure: -0.8 }]),
    { words: 'The photo is darker now.' },
  ]);
  await openPhoto(page);
  await askAndWait(page, '  Make it darker  ');
  expect(await getChat(page)).toMatchObject({
    phase: 'ready',
    canUndo: false,
    messages: [
      { from: 'person', text: 'Make it darker' },
      { from: 'ai', kind: 'plan', text: 'I make the photo darker and calmer.', plan: ['Darker', 'Calmer colors'], hasChanged: false },
    ],
  });
  expect(await getExposure(page)).toBe(0);
  // Only words are allowed before Start
  expect(sent).toHaveLength(1);
  expect(sent[0].tool_choice).toBe('none');
  expect(countPictures(sent[0])).toBe(1);

  await startAndWait(page);
  const { messages, steps, canUndo } = await getChat(page);
  expect(messages.at(-1)).toMatchObject({ kind: 'done', text: 'The photo is darker now.', hasChanged: true });
  expect(steps.map(({ text, hasFailed }) => [text, hasFailed])).toEqual([
    ['Looks closely at a part', false],
    ['Changes the light', false],
    ['Changes the colors', false],
    ['Changes the light', false],
  ]);
  expect(canUndo).toBe(true);
  await openLight(page);
  await expect(exposureSlider(page)).toHaveValue('-0.8');
  expect(sent).toHaveLength(5);
  expect(sent.slice(1).every((one) => one.tool_choice === undefined && one.tools.length > 20)).toBe(true);
  // One at the start, the close-up, and after each of the two changes a new one of both
  expect(countPictures(sent[4])).toBe(6);
  expect(JSON.stringify(sent[4].messages.at(-1))).toContain('the part that you looked at last, as it is now');
  // Every command gets its answer right after it, and the thinking goes back too
  const answered = sent[4].messages.filter(({ role }) => role === 'tool').length;
  expect(answered).toBe(4);
  expect(sent[4].messages.filter((message) => message.role === 'assistant' && message.reasoning_content).length).toBe(3);

  await press(page, 'undo');
  await expect(undoButton(page)).toBeDisabled();
  expect(await getExposure(page)).toBe(0);
  expect((await getChat(page)).canUndo).toBe(false);
});

test("the editor's own undo takes the whole request back too, and what came before it stays", async ({ page }) => {
  await standIn(page, [plan('Darker.'), darker, use(['undo', {}]), use(['set_light', { exposure: -1 }]), use(['set_light', { contrast: 10 }]), { words: 'Done.' }]);
  await openPhoto(page);
  await page.evaluate(() => window.photoCommands!.run([{ name: 'set_light', input: { exposure: 0.3 } }]));
  await askAndWait(page, 'Darker');
  await startAndWait(page);
  expect(await getExposure(page)).toBe(-1);
  await undoButton(page).click();
  expect(await getExposure(page)).toBe(0.3);
  expect((await getChat(page)).canUndo).toBe(false);
  await undoButton(page).click();
  await expect(undoButton(page)).toBeDisabled();
  expect(await getExposure(page)).toBe(0);
});

test('a change by hand after a request is not taken back by the undo of the talk', async ({ page }) => {
  await standIn(page, [plan('Darker.'), darker, { words: 'Done.' }]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  await startAndWait(page);
  await openLight(page);
  await exposureSlider(page).press('ArrowRight');
  const byHand = await getExposure(page);
  expect(byHand).toBeGreaterThan(-0.5);
  await expect.poll(async () => (await getChat(page)).canUndo).toBe(false);
  await press(page, 'undo');
  expect(await getExposure(page)).toBe(byHand);
});

test('a doubt waits too, and Start means to try it anyway', async ({ page }) => {
  const sent = await standIn(page, [
    { words: '```json\n{"kind":"doubt","text":"I could try, but the pattern may look wrong. Want me to?","steps":[]}\n```' },
    darker,
    { words: 'Done.' },
  ]);
  await openPhoto(page);
  await askAndWait(page, 'Make the plaid shirt blue');
  expect(await getLast(page)).toMatchObject({ kind: 'doubt', text: 'I could try, but the pattern may look wrong. Want me to?', plan: [] });
  await startAndWait(page);
  expect(JSON.stringify(sent[1].messages.at(-1))).toContain('wants you to try it anyway');
  expect(await getExposure(page)).toBe(-0.5);
});

test('an answer changes nothing, and the next request still knows what was said', async ({ page }) => {
  const sent = await standIn(page, [
    { words: '{"kind":"answer","text":"A smile can\'t be added here.","steps":[]}' },
    plan('Then I make it warmer.', 'Warmer'),
    plan('Then only a little.', 'A little warmer'),
  ]);
  await openPhoto(page);
  await askAndWait(page, 'Make her smile', 'idle');
  expect(await getChat(page)).toMatchObject({ phase: 'idle', canUndo: false, steps: [] });
  expect(await getLast(page)).toMatchObject({ kind: 'answer', text: "A smile can't be added here." });
  await expect(undoButton(page)).toBeDisabled();

  await askAndWait(page, 'Then make it friendlier');
  const said = sent[1].messages.map(({ role, content }) => [role, typeof content === 'string' ? content : 'pictures']);
  expect(said.slice(1)).toEqual([['user', 'Make her smile'], ['assistant', "A smile can't be added here."], ['user', 'pictures']]);

  // Other words instead of Start
  await askAndWait(page, 'Less');
  expect(await getLast(page)).toMatchObject({ kind: 'plan', text: 'Then only a little.' });
  expect(JSON.stringify(sent[2].messages.slice(3, -1))).toContain('Then I make it warmer.');
});

test('the AI hears when the photo changed between the plan and Start', async ({ page }) => {
  const sent = await standIn(page, [plan('Darker.'), { words: 'Done.' }]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  await openLight(page);
  await exposureSlider(page).press('ArrowRight');
  await startAndWait(page);
  expect(JSON.stringify(sent[1].messages.at(-2))).toContain('the person changed the photo in the meantime');
  expect(countPictures(sent[1])).toBe(2);
  expect(await getLast(page)).toMatchObject({ kind: 'done', hasChanged: false });
});

test('cancel works at once while it thinks, waits and works', async ({ page }) => {
  const sent = await standIn(page, [{ isStuck: true }, plan('Darker.'), plan('Darker.'), darker, { isStuck: true }, plan('Brighter.')]);
  await openPhoto(page);
  await ask(page, 'Darker');
  await expect.poll(() => sent.length).toBe(1);
  await press(page, 'cancel');
  expect(await getChat(page)).toMatchObject({ phase: 'idle', canUndo: false });
  expect(await getLast(page)).toMatchObject({ from: 'editor', kind: 'cancelled', hasChanged: false });

  await askAndWait(page, 'Darker');
  await press(page, 'cancel');
  expect(await getLast(page)).toMatchObject({ kind: 'cancelled', hasChanged: false });
  await press(page, 'start');
  expect((await getChat(page)).phase).toBe('idle');

  await askAndWait(page, 'Darker');
  await press(page, 'start');
  await expect.poll(() => sent.length).toBe(5);
  await press(page, 'cancel');
  expect(await getChat(page)).toMatchObject({ phase: 'idle', canUndo: true });
  expect(await getLast(page)).toMatchObject({ kind: 'cancelled', hasChanged: true });
  // What was done so far stays until someone takes it back
  expect(await getExposure(page)).toBe(-0.5);
  await press(page, 'undo');
  expect(await getExposure(page)).toBe(0);
  await expect(undoButton(page)).toBeDisabled();
  await askAndWait(page, 'Brighter');
});

test('a command that is still running when it gets cancelled changes nothing any more', async ({ page }) => {
  await standIn(page, [plan('Darker.'), use(['set_light', { exposure: -0.5 }], ['look_at_photo', {}], ['set_light', { exposure: -2 }]), { isStuck: true }]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  // Cancelled in the same moment that the first command shows its result
  await page.evaluate(() => {
    const timer = setInterval(() => {
      if (window.photoChat!.steps.length > 1) {
        clearInterval(timer);
        window.photoChat!.cancel();
      }
    }, 0);
    window.photoChat!.start();
  });
  await expectPhase(page, 'idle');
  await page.waitForTimeout(800);
  expect([0, -0.5]).toContain(await getExposure(page));
  expect((await getChat(page)).messages.filter(({ from }) => from === 'editor')).toHaveLength(1);
});

const PROBLEMS: [name: string, answers: Answer[], kind: string, asked: number][] = [
  ['a wrong key', [{ status: 401 }], 'wrong-key', 1],
  ['no money', [{ status: 402 }], 'no-money', 1],
  ['too many requests', [{ status: 429 }], 'too-many', 1],
  ['a company that is down', [{ status: 503 }], 'company-down', 2],
  ['something it refuses', [{ status: 400 }], 'failed', 1],
  ['an answer nobody understands', [{ body: '<html>' }], 'failed', 1],
  ['an empty answer', [{ words: '' }], 'failed', 1],
];

for (const [name, answers, kind, asked] of PROBLEMS) {
  test(`${name} gives a clear message and changes nothing`, async ({ page }) => {
    const sent = await standIn(page, answers);
    await openPhoto(page);
    await askAndWait(page, 'Darker', 'idle');
    expect(await getLast(page)).toMatchObject({ from: 'editor', kind, hasChanged: false });
    expect(sent).toHaveLength(asked);
    expect(await getExposure(page)).toBe(0);
  });
}

test('a company that is busy for a moment is asked once more', async ({ page }) => {
  await standIn(page, [{ status: 500 }, plan('Darker.')]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  expect(await getLast(page)).toMatchObject({ kind: 'plan' });
});

test('without internet it says so, in the middle of a request too', async ({ page, context }) => {
  const sent = await standIn(page, [plan('Darker.'), darker, { isStuck: true }]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  await context.setOffline(true);
  await context.unroute('https://api.deepseek.com/**');
  await startAndWait(page);
  expect(sent).toHaveLength(1);
  expect(await getLast(page)).toMatchObject({ kind: 'offline', hasChanged: false });
});

test('an answer that takes too long ends the request', async ({ page }) => {
  await page.clock.install();
  const sent = await standIn(page, [{ isStuck: true }]);
  await openPhoto(page);
  await ask(page, 'Darker');
  await expect.poll(() => sent.length).toBe(1);
  await page.clock.runFor(110_000);
  expect((await getChat(page)).phase).toBe('thinking');
  await page.clock.runFor(15_000);
  await expectPhase(page, 'idle');
  expect(await getLast(page)).toMatchObject({ kind: 'too-slow' });
});

test('a photo that is closed in the middle ends the talk, and the next photo is left alone', async ({ page }) => {
  const sent = await standIn(page, [plan('Darker.'), darker, { isStuck: true }, plan('Hello.')]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  await press(page, 'start');
  await expect.poll(() => sent.length).toBe(3);
  // Locked for people while the AI works, but a photo can also be closed in other ways
  await page.getByRole('button', { name: 'All photos', includeHidden: true }).first().evaluate((button: HTMLElement) => button.click());
  await expect(page.getByRole('button', { name: 'Edit photo.jpg' })).toBeVisible();
  await choosePhoto(page, 'tall-photo.jpg');
  expect(await getChat(page)).toEqual({ phase: 'idle', messages: [], steps: [], canUndo: false });
  expect(await getExposure(page)).toBe(0);
  await askAndWait(page, 'Hello');
  // Nothing from the talk about the other photo
  expect(JSON.stringify(sent[3].messages)).not.toContain('Darker');
});

test('wrong commands get told, and too many turns end in words', async ({ page }) => {
  const sent = await standIn(page, [
    plan('Darker.'),
    use(['set_light', '{"exposure":'], ['no_such_command', {}], ['set_light', { exposure: 99 }]),
    ...Array.from({ length: 9 }, () => use(['measure_photo', {}])),
    { words: 'I could not finish.' },
  ]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  await startAndWait(page);
  const { steps } = await getChat(page);
  expect(steps.slice(0, 4).map(({ hasFailed }) => hasFailed)).toEqual([true, true, true, false]);
  expect(sent).toHaveLength(12);
  expect(JSON.stringify(sent[8].messages.at(-1))).toContain('3 turns are left');
  expect(sent[11].tool_choice).toBe('none');
  expect(sent.slice(1, 11).some(({ tool_choice }) => tool_choice === 'none')).toBe(false);
  expect(await getLast(page)).toMatchObject({ kind: 'done', text: 'I could not finish.', hasChanged: false });
});

test('a sample picture is looked at too, and a broken one gives a clear message', async ({ page }) => {
  const sent = await standIn(page, [plan('Like the sample.')]);
  await openPhoto(page);
  const sample = (await readFile(getFile('tall-photo.jpg'))).toString('base64');
  const sendSample = (base64: string) =>
    page.evaluate((text) => {
      const file = new Blob([Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))], { type: 'image/jpeg' });
      window.photoChat!.send('Make it look like this', file);
    }, base64);
  await sendSample(sample);
  await expectPhase(page, 'ready');
  expect(countPictures(sent[0])).toBe(2);
  await sendSample(Buffer.from('not a picture').toString('base64'));
  await expectPhase(page, 'idle');
  expect(await getLast(page)).toMatchObject({ kind: 'bad-sample' });
  expect(sent).toHaveLength(1);
});

test('without a key nothing of it is loaded', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url()));
  await page.goto('/editor');
  await choosePhoto(page);
  await page.waitForLoadState('networkidle');
  expect(loaded.filter((url) => /photoChat/i.test(url))).toEqual([]);
  await openPhoto(page);
  await expect.poll(() => loaded.filter((url) => /photoChat/i.test(url)).length).toBeGreaterThan(0);
});

test('the key goes to nobody else, and logging out erases it', async ({ page }) => {
  const said: string[] = [];
  const others: string[] = [];
  page.on('console', (message) => said.push(message.text()));
  page.on('request', (request: Request) => {
    others.push(request.url());
    if (!request.url().startsWith(COMPANY)) {
      others.push(JSON.stringify(request.headers()), request.postData() ?? '');
    } else {
      others.push(request.postData() ?? '');
    }
  });
  await standIn(page, [plan('Darker.'), darker, { status: 401 }]);
  await openPhoto(page);
  await askAndWait(page, 'Darker');
  await startAndWait(page);
  expect(await getLast(page)).toMatchObject({ kind: 'wrong-key', hasChanged: true });
  const kept = await page.evaluate(() => ({ storage: Object.entries({ ...localStorage, ...sessionStorage }), chat: JSON.stringify(window.photoChat), address: location.href }));
  expect(kept.storage.filter(([, value]) => value.includes('made-up-for-the-tests')).map(([name]) => name)).toEqual(['everspass-ai-key']);
  expect([...said, ...others, kept.chat, kept.address].filter((text) => text.includes('made-up-for-the-tests'))).toEqual([]);

  // The way the page hears about it after someone logged out
  await page.evaluate(() => {
    document.cookie = '__client_uat=0; path=/';
    (window.Clerk as unknown as { user: null }).user = null;
    (window as unknown as { showLoginState: () => void }).showLoginState();
  });
  expect(await page.evaluate(() => localStorage.getItem('everspass-ai-key'))).toBeNull();
});
