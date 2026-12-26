import { findClosed, watchForClosing } from '@/lib/report/closedEarly';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { REPORT_EVENT, type ReportOptions } from '@/lib/report/openReport';
import { getPlace } from '@/lib/report/places';

/** Browsers send this when a page resizes something twice in a row, and nothing is wrong. */
const HARMLESS = /ResizeObserver loop/;

let hasStarted = false;

/** Notes what happens on this device, so someone who wants to report a problem doesn't have to remember it. Nothing is sent from here. */
export const initReports = (): void => {
  if (hasStarted) {
    return;
  }
  hasStarted = true;

  window.addEventListener('error', ({ error, message }) => {
    if (!HARMLESS.test(message)) {
      noteError(error ?? message);
    }
  });
  window.addEventListener('unhandledrejection', ({ reason }) => noteError(reason));

  document.addEventListener(REPORT_EVENT, (event) => {
    const options = (event as CustomEvent<ReportOptions>).detail;
    void import('@/components/Report/reportWindows').then(({ showReport }) => showReport(options));
  });
  document.addEventListener('click', ({ target }) => {
    const button = target instanceof Element ? target.closest<HTMLElement>('[data-report-problem]') : null;
    if (button) {
      const { area } = getPlace();
      void import('@/components/Report/reportWindows').then(({ showReport }) => showReport(area === 'other' ? {} : { area }));
    }
  });

  void findClosed().then((area) => {
    watchForClosing();
    if (area) {
      void import('@/components/Report/reportWindows').then(({ showClosed }) => showClosed(area));
    }
    // After that, so the steps from before stay on top
    noteStep('opened the page');
    document.addEventListener('astro:page-load', () => noteStep('opened the page'));
  });
};
