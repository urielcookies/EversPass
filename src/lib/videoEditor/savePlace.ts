import { map } from 'nanostores';

export type SavePlace = 'all' | 'project';
interface SavePlaces {
  templates: SavePlace;
  /** People have the same cameras for all their videos, but not the same looks. */
  cameraLuts: SavePlace;
  lookLuts: SavePlace;
}

const KEY = 'everspass-video-editor-save-places';
const USUAL: SavePlaces = { templates: 'project', cameraLuts: 'project', lookLuts: 'project' };

const readPlaces = (): SavePlaces => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<keyof SavePlaces, unknown>> | null;
    const read = (what: keyof SavePlaces): SavePlace => (saved?.[what] === 'all' ? 'all' : USUAL[what]);
    return { templates: read('templates'), cameraLuts: read('cameraLuts'), lookLuts: read('lookLuts') };
  } catch {
    // Missing on the server, and blocked in some private windows
    return USUAL;
  }
};

/** Whether what someone saves next is for all their projects, or only for the open one. */
export const $savePlaces = map<SavePlaces>(readPlaces());

export const setSavePlace = (what: keyof SavePlaces, place: SavePlace): void => {
  $savePlaces.setKey(what, place);
  try {
    localStorage.setItem(KEY, JSON.stringify($savePlaces.get()));
  } catch {
    // Still used until the page closes
  }
};
