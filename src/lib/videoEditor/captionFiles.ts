/** The engine and the speech model, kept in our own storage so nobody else sees who downloads them. A new version gets a new folder. */
export const CAPTION_FILES = import.meta.env.DEV ? 'http://localhost:8136/captions/v1/' : 'https://pub-b4845214aa02440a99ce1de68ac3c904.r2.dev/captions/v1/';

let checking: Promise<boolean> | null = null;

/** Whether captions can be made here: the files are in our storage, or were downloaded before. */
export const hasCaptionFiles = (): Promise<boolean> => {
  checking ??= fetch(`${CAPTION_FILES}LICENSES.txt`, { method: 'HEAD' }).then(
    ({ ok }) => ok,
    () => caches.has('transformers-cache').catch(() => false),
  );
  return checking;
};
