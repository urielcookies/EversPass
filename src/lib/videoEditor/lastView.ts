/** Where someone was in a video, to come back to the same place. */
export interface LastView {
  /** Of the red line, in ticks. */
  time: number;
  selectedIds: string[];
  /** Of the timeline: pixels for a second, and how far it was scrolled. */
  zoom: number;
  scroll: number;
  /** The tab and what was open there. */
  page?: string;
  tray?: string;
}

// Written at once, also while the page closes, which the database can't promise
const getKey = (projectId: string): string => `everspass-video-view:${projectId}`;

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isText = (value: unknown): value is string => typeof value === 'string';

export const readView = (projectId: string): LastView | null => {
  try {
    const saved: Partial<LastView> | null = JSON.parse(localStorage.getItem(getKey(projectId)) ?? 'null');
    if (!saved || !isAmount(saved.time) || !isAmount(saved.zoom) || saved.zoom === 0 || !isAmount(saved.scroll) || !Array.isArray(saved.selectedIds)) {
      return null;
    }
    const { time, zoom, scroll, page, tray } = saved;
    return { time, zoom, scroll, selectedIds: saved.selectedIds.filter(isText), page: isText(page) ? page : undefined, tray: isText(tray) ? tray : undefined };
  } catch {
    return null;
  }
};

export const saveView = (projectId: string, view: LastView): void => {
  try {
    localStorage.setItem(getKey(projectId), JSON.stringify(view));
  } catch {
    // The video opens at its start then
  }
};

export const forgetView = (projectId: string): void => {
  try {
    localStorage.removeItem(getKey(projectId));
  } catch {
    // Nothing was kept there either
  }
};
