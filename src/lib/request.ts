import axios from 'axios';

/** Without an answer by then, a phone has usually lost the connection without noticing. */
export const READ_LIMIT_MS = 20_000;
/** Longer, because the backend may have done it already and only the answer is slow. */
export const WRITE_LIMIT_MS = 40_000;
const RETRY_DELAYS = [1000, 3000];

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The backend never answered, so nothing is known about what happened. */
export const isUnanswered = (error: unknown): boolean => axios.isAxiosError(error) && !error.response;

const isWorthRetrying = (error: unknown): boolean =>
  navigator.onLine && axios.isAxiosError(error) && (error.response?.status ?? 503) >= 500;

/** Asks again when the connection drops. Only for requests that are safe to send twice. */
export const withRetries = async <T>(request: () => Promise<T>): Promise<T> => {
  for (const delay of RETRY_DELAYS) {
    try {
      return await request();
    } catch (error) {
      if (!isWorthRetrying(error)) {
        throw error;
      }
      await pause(delay);
    }
  }
  return request();
};

/** Deletes something, and counts it as done when an earlier try already got through. */
export const deleteOnce = (address: string, getHeaders: () => Promise<Record<string, string>> | Record<string, string>): Promise<void> => {
  let isSecondTry = false;
  return withRetries(async () => {
    try {
      await axios.delete(address, { headers: await getHeaders(), timeout: WRITE_LIMIT_MS });
    } catch (error) {
      if (isSecondTry && axios.isAxiosError(error) && error.response?.status === 404) {
        return;
      }
      isSecondTry = true;
      throw error;
    }
  });
};
