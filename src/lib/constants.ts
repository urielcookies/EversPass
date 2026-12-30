const SITE_URL = import.meta.env.DEV
  ? 'http://localhost:4321'
  : import.meta.env.PUBLIC_PROD_SITE_URL;

const APP_SITE_URL = import.meta.env.DEV
  ? 'http://app.localhost:4321'
  : 'https://app.everspass.com';

const BACKEND_API = import.meta.env.DEV
  ? import.meta.env.PUBLIC_DEV_API
  : import.meta.env.PUBLIC_EVERSCODE_API;

const storageLimitGB = 5;
/** For the pages and storage bars. The server is what charges and enforces them, with its EVERSPASS_PASS settings. */
const eventPass = { priceDollars: 25, days: 90, storageGB: 50 };
/** Free albums share their owner's storage, and one with an Event Pass has its own. */
const getStorageLimitGB = ({ pass_until }: { pass_until?: string | null }): number =>
  pass_until ? eventPass.storageGB : storageLimitGB;
// Only for people without an account. Logging in lifts it.
const maxSessions = 3;
// The most albums the backend sends at once, so everyone's fit in one request.
const sessionsPerRequest = 500;

export { BACKEND_API, storageLimitGB, eventPass, getStorageLimitGB, maxSessions, sessionsPerRequest, SITE_URL, APP_SITE_URL }
