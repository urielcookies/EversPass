import type { ProblemKind } from '@/services/reportProblem';
import type { Area } from './places';

export interface ReportOptions {
  /** Asks where it happened when this is missing. */
  area?: Area;
  kind?: ProblemKind;
}

export const REPORT_EVENT = 'everspass:report';

/** Opens the report window over any page. Only then does its code load. */
export const openReport = (options: ReportOptions = {}): void => {
  document.dispatchEvent(new CustomEvent<ReportOptions>(REPORT_EVENT, { detail: options }));
};
