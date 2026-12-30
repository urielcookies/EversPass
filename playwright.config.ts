import { defineConfig } from '@playwright/test';
import { LINK_KEY } from './tests/site';

const PORT = 4330;
const ADDRESS = `http://localhost:${PORT}`;
/** Made up, so the tests never reach the real login or need its keys. */
const LOGIN_KEY = `pk_live_${Buffer.from('clerk.everspass.test$').toString('base64')}`;

const touch = { isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

export default defineConfig({
  testDir: './tests',
  outputDir: './node_modules/.cache/playwright',
  fullyParallel: true,
  workers: 3,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: { baseURL: ADDRESS, locale: 'en-US', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...touch, viewport: { width: 390, height: 844 } } },
    { name: 'phone-sideways', use: { ...touch, viewport: { width: 844, height: 390 } } },
    { name: 'tablet', use: { ...touch, viewport: { width: 820, height: 1180 } } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npm run build && npm run start',
    url: ADDRESS,
    timeout: 240_000,
    reuseExistingServer: true,
    env: {
      PORT: String(PORT),
      HOST: 'localhost',
      PUBLIC_PROD_SITE_URL: ADDRESS,
      PUBLIC_CLERK_PUBLISHABLE_KEY: LOGIN_KEY,
      CLERK_SECRET_KEY: 'sk_live_made_up_for_tests',
      // Answered by the tests themselves
      PUBLIC_EVERSCODE_API: `${ADDRESS}/test-api`,
      PUBLIC_SECRET_OBFUSCATION_KEY: LINK_KEY,
    },
  },
});
