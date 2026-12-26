import axios from 'axios';
import { getGuestKey } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';

export const PROBLEM_KINDS = ['add', 'play', 'export', 'color', 'sound', 'closed', 'other'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

export const FREQUENCIES = ['once', 'sometimes', 'always'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface ProblemReport {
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
