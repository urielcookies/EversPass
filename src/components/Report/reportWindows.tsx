import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReportOptions } from '@/lib/report/openReport';
import type { Area } from '@/lib/report/places';
import ClosedDialog from './ClosedDialog';
import ReportDialog from './ReportDialog';

let current: { root: Root; box: HTMLElement } | null = null;

const close = (): void => {
  current?.root.unmount();
  current?.box.remove();
  current = null;
};

/** On top of whatever is open, since every page has a different app under it. */
const show = (content: ReactNode): void => {
  close();
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  current = { root, box };
  root.render(content);
};

export const showReport = ({ area, kind }: ReportOptions): void => show(<ReportDialog area={area} kind={kind} onClose={close} />);

export const showClosed = (area: Area): void =>
  show(<ClosedDialog area={area} onReport={() => showReport({ area, kind: 'closed' })} onClose={close} />);

// The page under it changed, so what it's about is gone
document.addEventListener('astro:before-swap', close);
