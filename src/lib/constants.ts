const SITE_URL = import.meta.env.DEV
  ? 'http://localhost:4321'
  : import.meta.env.PUBLIC_PROD_SITE_URL;

const APP_SITE_URL = import.meta.env.DEV
  ? 'http://app.localhost:4321'
  : 'https://app.everspass.com';

const BACKEND_API = import.meta.env.DEV
  ? import.meta.env.PUBLIC_DEV_API
  : import.meta.env.PUBLIC_EVERSCODE_API;

const storageLimitGB = 1;
// Only for people without an account. Logging in lifts it.
const maxSessions = 3;
// The most albums the backend sends at once, so everyone's fit in one request.
const sessionsPerRequest = 500;

export { BACKEND_API, storageLimitGB, maxSessions, sessionsPerRequest, SITE_URL, APP_SITE_URL }
