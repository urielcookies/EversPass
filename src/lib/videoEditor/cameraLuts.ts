import { atom } from 'nanostores';
import type { Look, Media } from './types';

/** The base LUT that new clips from one camera get, in every project. */
export interface CameraLut {
  /** The name of the camera, as its files say it. */
  camera: string;
  /** Files that say they are log never share a LUT with the others of the same camera. */
  isLog: boolean;
  look: Look;
}

const KEY = 'everspass-video-editor-camera-luts';

const readSaved = (): CameraLut[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as CameraLut[]) : [];
  } catch {
    // Missing on the server, and blocked in some private windows
    return [];
  }
};

export const $cameraLuts = atom<CameraLut[]>(readSaved());

type Filmed = Pick<Media, 'camera' | 'log'>;
const isSame = ({ camera, isLog }: CameraLut, media: Filmed): boolean => camera === media.camera && isLog === Boolean(media.log);

export const findCameraLut = (all: readonly CameraLut[], media: Filmed | undefined): CameraLut | undefined => media && all.find((item) => isSame(item, media));

/** Without a look, new clips from this camera stay as they are again. */
export const setCameraLut = (media: Filmed, look: Look | null): void => {
  const { camera } = media;
  if (!camera) {
    return;
  }
  const others = $cameraLuts.get().filter((item) => !isSame(item, media));
  $cameraLuts.set(look ? [...others, { camera, isLog: Boolean(media.log), look }] : others);
  try {
    localStorage.setItem(KEY, JSON.stringify($cameraLuts.get()));
  } catch {
    // Still used until the page closes
  }
};
