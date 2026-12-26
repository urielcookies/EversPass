import axios from 'axios';
import { getGuestKey } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import type { Area } from '@/lib/report/places';

export type ProblemKind =
  | 'add'
  | 'play'
  | 'export'
  | 'color'
  | 'sound'
  | 'closed'
  | 'load'
  | 'upload'
  | 'link'
  | 'save'
  | 'open'
  | 'slow'
  | 'login'
  | 'look'
  | 'other';

export const FREQUENCIES = ['once', 'sometimes', 'always'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface ProblemReport {
  area: Area;
  kind: ProblemKind;
  often: Frequency;
  message: string;
  email: string;
  device: string;
  /** How long the form was open. */
  seconds: number;
  /** Hidden from people, and bots fill it in. */
  website: string;
}

export type ReportResult = 'sent' | 'limit' | 'spam' | 'failed';

const MAX_WAIT_MS = 20_000;

export const reportProblem = async (report: ProblemReport): Promise<ReportResult> => {
  try {
    await axios.post(`${BACKEND_API}/report-problem`, report, { headers: { 'X-Guest-Key': getGuestKey() }, timeout: MAX_WAIT_MS });
    return 'sent';
  } catch (error) {
    const status = axios.isAxiosError(error) ? error.response?.status : undefined;
    return status === 429 ? 'limit' : status === 400 || status === 422 ? 'spam' : 'failed';
  }
};
