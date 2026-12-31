import { once } from 'lodash-es';
import { isOffline } from '@/lib/offline';
import { CAPTION_FILES, FOLLOW_FILES } from './captionFiles';
import { isAppleTouch } from './limits';

/** 'later' still has to download its files, and there is no internet. */
export type Readiness = 'ready' | 'later' | 'never';

/** What captions and following an object both run on. */
const ENGINE = ['engine.js', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];

const hasEngine = async (): Promise<boolean> => {
  const answers = await Promise.all(ENGINE.map((name) => fetch(`${CAPTION_FILES}${name}`, { cache: 'force-cache' })));
  answers.forEach(({ body }) => void body?.cancel());
  return answers.every(({ ok }) => ok);
};

const hasModels = async (folder: string, needed: readonly RegExp[]): Promise<boolean> => {
  const kept = await (await caches.open('transformers-cache')).keys();
  return needed.every((part) => kept.some(({ url }) => url.startsWith(folder) && part.test(url)));
};

const check = async (folder: string, needed: readonly RegExp[]): Promise<Readiness> => {
  const answer = await fetch(`${folder}LICENSES.txt`, { method: 'HEAD' }).catch(() => null);
  if (answer) {
    return answer.ok ? 'ready' : 'never';
  }
  const isKept = await hasModels(folder, needed)
    .then((has) => has && hasEngine())
    .catch(() => false);
  if (isKept) {
    return 'ready';
  }
  return isOffline() ? 'later' : 'never';
};

export const getCaptionReadiness = (): Promise<Readiness> => check(CAPTION_FILES, [/\/speech\/.*encoder/, /\/speech\/.*decoder/, /\/voice\//]);

/** iPhones and iPads close pages that use a lot of the graphics chip's memory. */
const canFollow = once(async (): Promise<boolean> => {
  const { gpu } = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
  return !isAppleTouch && Boolean(await gpu?.requestAdapter().catch(() => null));
});

/** Whether people and things can be found in a video. Its last file is only there once all of them are. */
export const getFollowReadiness = async (): Promise<Readiness> => ((await canFollow()) ? check(FOLLOW_FILES, [/\/extra\.json$/, /memory_encoder/]) : 'never');
