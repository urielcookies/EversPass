/** Without any new bytes for this long, the connection is dead even if the phone hasn't noticed. */
const STALLED_MS = 30_000;
const RETRY_DELAYS = [1000, 4000];

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

const readFile = async (address: string, signal: AbortSignal, onShare: (share: number) => void): Promise<Blob> => {
  const stop = new AbortController();
  const handleAbort = () => stop.abort();
  signal.addEventListener('abort', handleAbort, { once: true });
  let timer = setTimeout(handleAbort, STALLED_MS);
  const restartTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(handleAbort, STALLED_MS);
  };
  try {
    // A copy the page already showed can't be read again from the browser's cache
    const response = await fetch(address, { cache: 'no-store', signal: stop.signal });
    if (!response.ok) {
      throw new Error(`Download failed: ${response.status}`);
    }
    if (!response.body) {
      return await response.blob();
    }
    const size = Number(response.headers.get('content-length'));
    const parts: BlobPart[] = [];
    let received = 0;
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      restartTimer();
      parts.push(value);
      received += value.byteLength;
      if (size > 0) {
        onShare(Math.min(received / size, 1));
      }
    }
    return new Blob(parts, { type: response.headers.get('content-type') ?? '' });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', handleAbort);
  }
};

/** As slow as it needs to be, and tried again when the connection drops halfway. */
export const downloadFile = async (address: string, signal: AbortSignal, onShare: (share: number) => void): Promise<Blob> => {
  for (const delay of RETRY_DELAYS) {
    try {
      return await readFile(address, signal, onShare);
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      onShare(0);
      await pause(delay, signal);
      signal.throwIfAborted();
    }
  }
  return readFile(address, signal, onShare);
};
