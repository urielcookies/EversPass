import type { APIRoute } from 'astro';
import { APP_BUILD } from '@/lib/appVersion';

/** Stamped on every build by astro.config.mjs */
declare const __APP_VERSION__: string;

export const prerender = true;

/** The version that is live now. Open pages compare it with the one they were built with. */
export const GET: APIRoute = () => Response.json({ version: __APP_VERSION__, build: APP_BUILD });
