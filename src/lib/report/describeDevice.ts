import { uniq } from 'lodash-es';
import { describeVersion } from '@/lib/appVersion';
import { savesPower } from '@/lib/videoEditor/powerSaving';
import { getFreeSpace } from '@/lib/videoEditor/storage';
import { describeSteps } from './lastSteps';
import { getPlace } from './places';

const MEGABYTE = 2 ** 20;

type Details = () => Promise<string[]>;
let getDetails: Details | null = null;

/** What an open editor knows about its files, without their names. Gives back how to stop. */
export const addReportDetails = (details: Details): (() => void) => {
  getDetails = details;
  return () => {
    getDetails = getDetails === details ? null : getDetails;
  };
};

/** What helps to find a problem. People can read it before they send it, and leave it out. */
export const describeDevice = async (): Promise<string> => {
  const { userAgent, platform, hardwareConcurrency, language, maxTouchPoints, onLine } = navigator;
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  const [free, isSaving, details] = await Promise.all([getFreeSpace(), savesPower(), getDetails?.().catch(() => []) ?? []]);
  const isInstalled = window.matchMedia('(display-mode: standalone)').matches;
  return uniq([
    describeVersion(),
    `Page: ${getPlace().name}, ${isInstalled ? 'installed app' : 'in the browser'}, ${onLine ? 'online' : 'offline'}, language ${document.documentElement.lang}`,
    ...describeSteps(),
    ...details,
    userAgent,
    `${platform}, ${hardwareConcurrency} cores, ${deviceMemory ? `${deviceMemory} GB or more memory` : 'memory unknown'}, ${maxTouchPoints} touch points`,
    `Screen ${window.screen.width}x${window.screen.height} at ${window.devicePixelRatio}, window ${window.innerWidth}x${window.innerHeight}, device language ${language}`,
    ...(isSaving ? ['Saving power, so the screen refreshes 30 times a second'] : []),
    ...(free === null ? [] : [`${Math.round(free / MEGABYTE)} MB free`]),
  ]).join('\n');
};
