import type { Page } from '@playwright/test';
import { AI_CHAT, AI_KEY, expect, getFile, pretendToKeepKey, test } from './site';

/** Made up. Only looks like a real one. */
const KEY = 'sk-made-up-for-the-tests-1234';

const PROBLEMS: Record<number, string> = { 402: 'no-money', 429: 'too-many' };

type Call = [name: string, input: object];
type Answer = { plan: object } | { calls: Call[] } | { says: string } | { status: number };

const logIn = (page: Page) =>
  page.addInitScript(() => {
    document.cookie = '__client_uat=1; path=/';
  });

const toMessage = (answer: Exclude<Answer, { status: number }>) => {
  if ('calls' in answer) {
    const calls = answer.calls.map(([name, input], index) => ({ id: `call-${index}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }));
    return { role: 'assistant', content: null, tool_calls: calls };
  }
  return { role: 'assistant', content: 'plan' in answer ? JSON.stringify(answer.plan) : answer.says };
};

/** Stands in for our server, which asks DeepSeek, and gives these answers in order. Each one waits for hold(), if there is one. */
const pretendToBeDeepSeek = async (page: Page, answers: Answer[], hold: (index: number) => Promise<void> | void = () => {}) => {
  const asked: string[] = [];
  await page.route(AI_CHAT, async (route) => {
    const index = asked.push(route.request().postData() ?? '') - 1;
    const answer = answers[index] ?? { status: 500 };
    await hold(index);
    await ('status' in answer
      ? route.fulfill({ status: answer.status, json: { error: PROBLEMS[answer.status] ?? 'company-down' } })
      : route.fulfill({ json: { message: toMessage(answer), is_cut_off: false } })
    ).catch(() => {}); // Cancelled meanwhile
  });
  return asked;
};

const openPhoto = async (page: Page, path = '/editor'): Promise<void> => {
  await logIn(page);
  await pretendToKeepKey(page, '1234');
  await page.goto(path);
  await page.locator('input[type="file"]').first().setInputFiles(getFile('photo.jpg'));
  await expect(page.getByRole('button', { name: /^(Download|Descargar)$/ })).toBeEnabled();
};

const getBubble = (page: Page) => page.getByRole('button', { name: 'Ask AI', exact: true });
const getChat = (page: Page) => page.getByRole('region', { name: 'Ask AI', exact: true });
const getField = (page: Page) => getChat(page).getByRole('textbox', { name: 'What should I change?' });
const press = (page: Page, name: string) => getChat(page).getByRole('button', { name, exact: true }).click();
const expectTitle = (page: Page, title: string) => expect(getChat(page).getByRole('heading', { name: title, exact: true })).toBeVisible();

const ask = async (page: Page, text: string): Promise<void> => {
  await getField(page).fill(text);
  await press(page, 'Send');
};

const openChat = async (page: Page): Promise<void> => {
  await getBubble(page).click();
  await expect(getField(page)).toBeFocused();
};

const readExposure = async (page: Page): Promise<string> => {
  await press(page, 'Close');
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: /^Light/ }).click();
  return page.getByRole('slider', { name: 'Exposure', exact: true }).locator('visible=true').inputValue();
};

const PLAN = { kind: 'plan', text: 'I will make it brighter and warmer.', steps: ['More light', 'Warmer colors'] };
const BRIGHTER: Call = ['set_light', { exposure: 0.5 }];
const WARMER: Call = ['set_color', { temperature: 20 }];

const waitFor = () => {
  let go = () => {};
  const waiting = new Promise<void>((resolve) => {
    go = resolve;
  });
  return { waiting, go };
};

test('without a key, the editor has nothing about AI', async ({ page }) => {
  await logIn(page);
  await pretendToKeepKey(page);
  await page.goto('/editor');
  await page.locator('input[type="file"]').first().setInputFiles(getFile('photo.jpg'));
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await expect(getBubble(page)).toHaveCount(0);
  await expect(page.locator('[data-chat-status]')).toHaveCount(0);
});

test('Settings has the AI as a beta, only when logged in', async ({ page, context }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Editing' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator('[data-ai-key]')).toHaveCount(0);
  const other = await context.newPage();
  await logIn(other);
  await pretendToKeepKey(other);
  await other.goto('/settings');
  await expect(other.locator('[data-ai-key]').getByText('AI for photos')).toBeVisible();
  await expect(other.locator('[data-ai-key]').getByText('Beta', { exact: true })).toBeVisible();
  await expect(other.getByRole('textbox', { name: 'Your DeepSeek key' })).toBeVisible();
  await other.close();
});

const pasteKey = (page: Page, text: string) => page.getByRole('textbox', { name: 'Your DeepSeek key' }).evaluate((element, pasted) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text', pasted);
  element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, text);

test('a key is saved in the account with one paste, shows only its end, and can be removed', async ({ page, context }) => {
  await logIn(page);
  const asked = await pretendToKeepKey(page);
  await page.goto('/settings');
  const field = page.getByRole('textbox', { name: 'Your DeepSeek key' });
  await expect(field).toBeVisible();
  const other = await context.newPage();
  await logIn(other);
  await other.goto('/settings');
  await expect(other.getByRole('textbox', { name: 'Your DeepSeek key' })).toBeVisible();

  await pasteKey(page, 'hello');
  await expect(page.getByText("That doesn't look like a DeepSeek key.")).toBeVisible();
  expect(asked.filter(({ method }) => method === 'PUT')).toEqual([]);
  await pasteKey(page, ` ${KEY}\n`);
  await expect(page.getByText('Key ending in 1234. It is saved in your account, and Remove deletes it.')).toBeVisible();
  expect(asked.filter(({ method }) => method === 'PUT')).toEqual([{ method: 'PUT', login: 'Bearer test-login', key: KEY }]);
  expect(await page.content()).not.toContain(KEY);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain(KEY);
  // The other tab hears about it
  await expect(other.getByText('Key ending in 1234.')).toBeVisible();
  await other.close();

  await page.goto('/settings');
  await expect(page.getByText('Key ending in 1234.')).toBeVisible();
  await page.locator('[data-ai-key]').getByRole('button', { name: 'Remove' }).click();
  await expect(field).toBeVisible();
  expect(asked.at(-1)?.method).not.toBe('PUT');
  expect(asked.some(({ method }) => method === 'DELETE')).toBe(true);
});

test('a key that could not be saved stays in the field, with the reason', async ({ page }) => {
  await logIn(page);
  await pretendToKeepKey(page);
  await page.goto('/settings');
  const field = page.getByRole('textbox', { name: 'Your DeepSeek key' });
  await expect(field).toBeVisible();
  for (const [answer, message] of [
    [{ status: 503, json: { error: 'not-available' } }, "AI for photos isn't available right now."],
    [{ status: 401, json: { detail: 'Unauthorized' } }, 'Your login ran out. Log in again.'],
    [{ status: 502, body: 'Bad gateway' }, "EversPass can't be reached right now."],
  ] as const) {
    await page.context().unroute(AI_KEY);
    await page.context().route(AI_KEY, (route) => route.fulfill(answer));
    await pasteKey(page, KEY);
    await expect(page.getByText(message)).toBeVisible();
    await expect(field).toHaveValue(KEY);
  }
});

test('from a request to the finished photo, and one Undo for everything', async ({ page }) => {
  const second = waitFor();
  const third = waitFor();
  const asked = await pretendToBeDeepSeek(page, [{ plan: PLAN }, { calls: [BRIGHTER] }, { calls: [WARMER] }, { says: 'It is brighter and warmer now.' }], (index) =>
    index === 2 ? second.waiting : index === 3 ? third.waiting : undefined,
  );
  await openPhoto(page);
  await openChat(page);
  await ask(page, 'Like a summer evening');
  await expectTitle(page, 'My plan');
  await expect(getChat(page).getByRole('listitem')).toHaveText(PLAN.steps);
  expect(asked).toHaveLength(1);
  await press(page, 'Start');

  // The tools are back and show what it does, but only Cancel can be pressed
  const light = page.getByRole('slider', { name: 'Exposure', exact: true, includeHidden: true }).locator('visible=true');
  await expect(light).toHaveValue('0.5');
  await expect(getChat(page)).toHaveCount(0);
  await expect(page.locator('[data-chat-step]')).toHaveText('Changes the light');
  await expect(page.locator('[data-chat-status]')).toHaveText('Changes the light');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  for (const part of ['header', '[data-editor-area]', '[data-editor-panel]', 'nav[aria-label="Editing tools"]']) {
    await expect(page.locator(`.editor-layout > ${part}`)).toHaveAttribute('inert');
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect(light).toHaveValue('0.5');
  second.go();
  await expect(page.getByRole('slider', { name: 'Temperature', exact: true, includeHidden: true }).locator('visible=true')).toHaveValue('20');
  third.go();

  await expectTitle(page, 'Done');
  await expect(getChat(page).getByText('It is brighter and warmer now.')).toBeVisible();
  await press(page, 'Undo');
  await expectTitle(page, 'Taken back');
  await expect(page.locator('[data-chat-status]')).toContainText('Taken back');
  await press(page, 'Close');
  await getBubble(page).click();
  await expectTitle(page, 'Taken back');
  await expect(page.locator('header').getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await page.locator('header').getByRole('button', { name: 'Redo', exact: true }).click();
  await expectTitle(page, 'Done');
  expect(await readExposure(page)).toBe('0.5');
  expect(page.url()).not.toContain('sk-');
});

test('Cancel stops at once, while it looks and while it works', async ({ page }) => {
  const never = new Promise<void>(() => {});
  const asked = await pretendToBeDeepSeek(page, [{ plan: PLAN }, { plan: PLAN }, { calls: [BRIGHTER] }, { calls: [WARMER] }], (index) => (index === 0 || index === 3 ? never : undefined));
  await openPhoto(page);
  await openChat(page);
  await ask(page, 'Brighter');
  await expectTitle(page, 'Looking at your photo');
  await expect.poll(() => asked.length).toBe(1);
  await press(page, 'Cancel');
  await expectTitle(page, 'Stopped');
  await expect(getChat(page).getByText('Nothing was changed.')).toBeVisible();
  await ask(page, 'Brighter');
  await press(page, 'Start');
  await expect(page.locator('[data-chat-step]')).toHaveText('Changes the light');
  await expect(page.locator('header').getByRole('button', { name: 'Undo', exact: true, includeHidden: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expectTitle(page, 'Stopped');
  await expect(getChat(page).getByText('What is done so far stays.')).toBeVisible();
  await press(page, 'Undo');
  await expectTitle(page, 'Taken back');
  expect(Number(await readExposure(page))).toBe(0);
});

test('a doubt asks first, an answer changes nothing, and a problem can be tried again', async ({ page }) => {
  await pretendToBeDeepSeek(page, [
    { plan: { kind: 'doubt', text: 'New hair colors often look painted.' } },
    { plan: { kind: 'answer', text: 'Grain is the sandy look of film.' } },
    { status: 402 },
    { status: 429 },
    { plan: PLAN },
  ]);
  await openPhoto(page);
  await openChat(page);
  await ask(page, 'Make the hair blue');
  await expectTitle(page, 'This may not look good');
  await expect(getChat(page).getByRole('button', { name: 'Try it anyway' })).toBeVisible();
  await ask(page, 'What is grain?');
  await expectTitle(page, 'Answer');
  await expect(getChat(page).getByRole('button', { name: /Undo|Start|Save as preset/ })).toHaveCount(0);
  await ask(page, 'Brighter');
  await expect(getChat(page).getByText('There is no money left on your DeepSeek account.')).toBeVisible();
  await expect(getChat(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await ask(page, 'Brighter');
  await expect(getChat(page).getByText('There are too many requests right now.')).toBeVisible();
  await press(page, 'Try again');
  await expectTitle(page, 'My plan');
});

test('the look can be saved as a preset', async ({ page }) => {
  await pretendToBeDeepSeek(page, [{ plan: PLAN }, { calls: [BRIGHTER] }, { says: 'Done.' }]);
  await openPhoto(page);
  await openChat(page);
  await ask(page, 'Brighter');
  await press(page, 'Start');
  await press(page, 'Save as preset');
  await getChat(page).getByRole('textbox', { name: 'Preset name' }).fill('Summer');
  await press(page, 'Save');
  await expect(getChat(page).getByRole('button', { name: 'Preset saved' })).toBeDisabled();
  await press(page, 'Close');
  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: /^Presets/ }).click();
  await expect(page.getByRole('button', { name: 'Summer', exact: true })).toBeVisible();
});

test('a request that only changes a selected part offers no preset', async ({ page }) => {
  await pretendToBeDeepSeek(page, [
    { plan: PLAN },
    { calls: [BRIGHTER] },
    { says: 'Brighter now.' },
    { plan: PLAN },
    { calls: [['add_mask', { kind: 'circle', center: { x: 0.5, y: 0.5 }, width: 0.4, height: 0.4 }], ['change_mask', { mask: 'last', sliders: { exposure: 1 } }]] },
    { says: 'Only the middle is brighter now.' },
  ]);
  await openPhoto(page);
  await openChat(page);
  await ask(page, 'Brighter');
  await press(page, 'Start');
  await expect(getChat(page).getByRole('button', { name: 'Save as preset' })).toBeVisible();
  await ask(page, 'Only the middle');
  await press(page, 'Start');
  await expect(getChat(page).getByText('Only the middle is brighter now.')).toBeVisible();
  await expect(getChat(page).getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(getChat(page).getByRole('button', { name: 'Save as preset' })).toHaveCount(0);
});

test('a sample picture goes along, and can be taken out again', async ({ page }) => {
  const asked = await pretendToBeDeepSeek(page, [{ plan: PLAN }]);
  await openPhoto(page);
  await openChat(page);
  const choose = () => page.locator('[data-chat-sample]').setInputFiles(getFile('photo.jpg'));
  await choose();
  await press(page, 'Remove the sample picture');
  await choose();
  await expect(getChat(page).getByRole('button', { name: 'Remove the sample picture' })).toBeVisible();
  await ask(page, 'Like this picture');
  await expectTitle(page, 'My plan');
  expect(asked[0].match(/data:image/g)).toHaveLength(2);
  expect(asked[0]).not.toContain(KEY);
});

test('the field grows up to five lines and keeps its text when the chat is closed', async ({ page }) => {
  await openPhoto(page);
  await openChat(page);
  const getHeight = async () => (await getField(page).boundingBox())!.height;
  const one = await getHeight();
  await getField(page).fill('One\nTwo\nThree');
  const three = await getHeight();
  expect(three).toBeGreaterThan(one + 40);
  await getField(page).fill('1\n2\n3\n4\n5');
  const five = await getHeight();
  await getField(page).fill('1\n2\n3\n4\n5\n6\n7\n8');
  expect(await getHeight()).toBeLessThan(five + 3);
  await page.keyboard.press('Escape');
  await expect(getChat(page)).toHaveCount(0);
  await expect(getBubble(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(getField(page)).toHaveValue('1\n2\n3\n4\n5\n6\n7\n8');
});

test('Enter starts a new line, and only the arrow sends', async ({ page }) => {
  const asked = await pretendToBeDeepSeek(page, [{ plan: PLAN }]);
  await openPhoto(page);
  await openChat(page);
  await page.keyboard.type('Brighter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('please');
  await expect(getField(page)).toHaveValue('Brighter\nplease');
  expect(asked).toHaveLength(0);
});

test('opening the chat leaves the photo in its place, and closing brings the tools back', async ({ page }) => {
  await openPhoto(page);
  const frame = page.locator('[data-editor-frame]');
  await page.waitForTimeout(700);
  const before = await frame.boundingBox();
  await openChat(page);
  await page.waitForTimeout(300);
  const after = (await frame.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  // Held sideways, the photo also gets the room of the tools below it
  const isSideways = height < 480 && width > height;
  expect(after.height - before!.height).toBeGreaterThan(-2);
  expect(isSideways || after.height - before!.height < 2).toBe(true);
  expect(Math.abs(after.y - before!.y)).toBeLessThan(2);
  await press(page, 'Close');
  await expect(page.getByRole('navigation', { name: 'Editing tools' })).toBeVisible();
  await expect(getBubble(page)).toBeFocused();
});

test('the back button of a phone closes the chat first, and stops the AI while it works', async ({ page }) => {
  await pretendToBeDeepSeek(page, [{ plan: PLAN }, { calls: [BRIGHTER] }, { calls: [WARMER] }], (index) => (index === 2 ? new Promise<void>(() => {}) : undefined));
  await openPhoto(page);
  await openChat(page);
  await page.goBack();
  await expect(getChat(page)).toHaveCount(0);
  await openChat(page);
  await ask(page, 'Brighter');
  await press(page, 'Start');
  await expect(page.locator('[data-chat-step]')).toHaveText('Changes the light');
  await page.goBack();
  await expectTitle(page, 'Stopped');
  await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
});

test('the photo and the field stay visible above the keyboard of a phone', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 640, 'Only for phones held upright');
  await openPhoto(page);
  await openChat(page);
  await getField(page).fill('1\n2\n3\n4\n5');
  const left = page.viewportSize()!.height - 300;
  await page.evaluate((height) => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: height });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, left);
  const getBottom = async (part: string) => {
    const box = (await page.locator(part).boundingBox())!;
    return box.y + box.height;
  };
  await expect.poll(() => getBottom('[data-editor-chat]')).toBeLessThanOrEqual(left + 1);
  await page.waitForTimeout(300);
  expect(await getBottom('[data-editor-frame]')).toBeLessThan(left - 100);
  expect((await page.locator('[data-editor-frame]').boundingBox())!.height).toBeGreaterThan(100);
  await expect(getChat(page).getByRole('button', { name: 'Send' })).toBeVisible();
});

for (const width of [320, 360]) {
  test(`every button at the top still fits on a phone ${width} pixels wide`, async ({ page }) => {
    test.skip(page.viewportSize()!.width >= 640, 'Only for phones held upright');
    await page.setViewportSize({ width, height: 700 });
    await openPhoto(page);
    for (const button of await page.locator('.editor-layout > header > button').locator('visible=true').all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
      expect((await button.boundingBox())!.width).toBeGreaterThan(width === 360 ? 31 : 26);
    }
    await expect(page.locator('.editor-layout > header button').locator('visible=true').last()).toBeInViewport({ ratio: 1 });
  });
}

test('in Spanish, nothing of the chat is left in English', async ({ page }) => {
  await pretendToBeDeepSeek(page, [{ plan: { ...PLAN, text: 'Más luz.', steps: ['Luz'] } }, { calls: [BRIGHTER] }, { says: 'Listo.' }]);
  await openPhoto(page, '/es/editor');
  await page.getByRole('button', { name: 'Preguntar a la IA', exact: true }).click();
  const chat = page.getByRole('region', { name: 'Preguntar a la IA' });
  await chat.getByRole('textbox', { name: '¿Qué quieres cambiar?' }).fill('Más luz');
  await chat.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(chat.getByRole('heading', { name: 'Mi plan' })).toBeVisible();
  await chat.getByRole('button', { name: 'Empezar', exact: true }).click();
  await expect(chat.getByRole('button', { name: 'Guardar como estilo' })).toBeVisible();
  await expect(chat).not.toContainText(/Undo|Hold|Save|Done|Anything/);
  for (const button of await chat.getByRole('button').all()) {
    await expect(button).toBeInViewport({ ratio: 1 });
  }
});
