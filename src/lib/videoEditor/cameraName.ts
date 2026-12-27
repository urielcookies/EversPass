import type { OpenMedia } from './media';
import { isSameKind } from './lightPreview';
import type { Clip, Media } from './types';

/** Where cameras write about themselves, which is never more than this. */
const PART_BYTES = 256 * 1024;
const END_BYTES = 128 * 1024;
const TELLING = ['meta', 'udta', 'uuid'];
/** Videos can be in thousands of pieces, and what the camera says comes before or after all of them. */
const MOST_BOXES = 64;

interface Box {
  kind: string;
  /** Where its content is in the file. */
  from: number;
  to: number;
}

/** The parts an MP4 or MOV file is made of, without reading what is in them. */
const listBoxes = async (file: Blob, from: number, to: number): Promise<Box[]> => {
  const boxes: Box[] = [];
  let at = from;
  while (at + 8 <= to && boxes.length < MOST_BOXES) {
    const head = new DataView(await file.slice(at, at + 16).arrayBuffer());
    const short = head.getUint32(0);
    const isLong = short === 1 && head.byteLength === 16;
    const size = isLong ? Number(head.getBigUint64(8)) : short === 0 ? to - at : short;
    const kind = String.fromCharCode(...[4, 5, 6, 7].map((place) => head.getUint8(place)));
    if (size < 8) {
      break;
    }
    boxes.push({ kind, from: at + (isLong ? 16 : 8), to: Math.min(to, at + size) });
    at += size;
  }
  return boxes;
};

const readText = async (part: Blob): Promise<string> => new TextDecoder('latin1').decode(await part.arrayBuffer());

/** Everything a file says about itself, apart from its pictures and its sound. */
const readNotes = async (file: Blob): Promise<string> => {
  const boxes = await listBoxes(file, 0, file.size);
  const movie = boxes.find(({ kind }) => kind === 'moov');
  const inside = movie ? await listBoxes(file, movie.from, movie.to) : [];
  const parts = [...boxes, ...inside].filter(({ kind }) => TELLING.includes(kind)).map(({ from, to }) => file.slice(from, Math.min(to, from + PART_BYTES)));
  return (await Promise.all([...parts, file.slice(Math.max(0, file.size - END_BYTES))].map(readText))).join('\n');
};

/** OsmoAction4 is easier to read as Osmo Action 4. */
const spread = (name: string): string => name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').trim();

const GALAXY_SIZES: Record<string, string> = { 1: '', 6: '+', 8: ' Ultra' };

/** Samsung only writes the number of the model. */
const nameSamsung = (code: string): string => {
  const [, generation, size] = /^SM-S9([1-9])([168])/.exec(code) ?? [];
  return generation ? `Galaxy S${22 + Number(generation)}${GALAXY_SIZES[size]}` : `Samsung ${code}`;
};

/** How each brand writes which camera it is. */
const BRANDS: { find: RegExp; name: (found: string) => string }[] = [
  { find: /manufacturer="Sony"[^>]{0,80}?modelName="([^"]{2,30})"/, name: (model) => `Sony ${model}` },
  { find: /DJI[ _]?((?:Osmo|Action|Pocket|Mavic|Mini|Air|Avata|Neo|Flip|Inspire|Phantom)[A-Za-z0-9 ]{0,16})/, name: (model) => `DJI ${spread(model)}` },
  { find: /(iPhone(?: \d{1,2}| SE| Air| X[SR]?)(?: Pro Max| Pro| Plus| mini|e)?)/, name: (model) => model },
  { find: /(SM-[A-Z]\d{3}[A-Z0-9]{0,2})/, name: nameSamsung },
  { find: /(Pixel \d{1,2}[a]?(?: Pro)?(?: XL| Fold)?)/, name: (model) => `Google ${model}` },
  { find: /HERO ?(\d{1,2})/, name: (model) => `GoPro HERO${model}` },
  { find: /Canon ((?:EOS|PowerShot|XF|XA) ?[A-Z0-9][A-Za-z0-9 -]{0,16})/, name: (model) => `Canon ${model.trim()}` },
  { find: /NIKON ([ZD] ?[A-Za-z0-9_]{1,8})/, name: (model) => `Nikon ${model}` },
  { find: /FUJIFILM[\s\S]{0,60}?(X-[A-Z]{0,2}\d{1,3}[A-Z]{0,3}|GFX ?\d{2,3}[A-Z]?)/, name: (model) => `Fujifilm ${model}` },
  { find: /Panasonic[\s\S]{0,200}?(DC-[A-Z0-9]{2,8})/, name: (model) => `Panasonic ${model}` },
];

/** Which camera filmed this, or null when the file doesn't say. Editors and messaging apps often take that out. */
export const findCameraName = async (file: Blob): Promise<string | null> => {
  const notes = await readNotes(file);
  for (const { find, name } of BRANDS) {
    const found = find.exec(notes)?.[1];
    if (found) {
      return name(found);
    }
  }
  return null;
};

/** Everything one camera filmed. */
export interface CameraGroup {
  key: string;
  /** Null when its files don't say it. */
  name: string | null;
  clips: Clip[];
}

/** Clips that don't say what filmed them go together when they were recorded the same way. */
export const groupByCamera = (clips: readonly Clip[], getMedia: (clip: Clip) => Media | undefined, getOpen: (id: string) => OpenMedia | undefined): CameraGroup[] =>
  clips.reduce<CameraGroup[]>((groups, clip) => {
    const media = getMedia(clip);
    if (!media) {
      return groups;
    }
    const name = media.camera ?? null;
    const open = getOpen(clip.mediaId);
    const group = groups.find((other) => {
      const [first] = other.clips;
      const firstOpen = getOpen(first.mediaId);
      return name ? other.name === name : other.name === null && (first.mediaId === clip.mediaId || (open !== undefined && firstOpen !== undefined && isSameKind(open, firstOpen)));
    });
    if (group) {
      group.clips.push(clip);
      return groups;
    }
    return [...groups, { key: name ?? clip.mediaId, name, clips: [clip] }];
  }, []);

/** Clips that need the same LUT: from one camera, filmed the same way. */
export interface CameraKind {
  key: string;
  /** Null when the files don't say it. */
  name: string | null;
  /** Only when the same camera filmed in log and in normal color. */
  way?: 'log' | 'normal';
  clips: Clip[];
}

export const getCameraKinds = (clips: readonly Clip[], getMedia: (clip: Clip) => Media | undefined): CameraKind[] => {
  const kinds = new Map<string, CameraKind & { isLog: boolean }>();
  clips.forEach((clip) => {
    const media = getMedia(clip);
    if (!media) {
      return;
    }
    const [name, isLog] = [media.camera ?? null, Boolean(media.log)];
    const key = `${name ?? ''}|${media.log ?? ''}`;
    const kind = kinds.get(key) ?? { key, name, isLog, clips: [] };
    kind.clips.push(clip);
    kinds.set(key, kind);
  });
  const all = [...kinds.values()];
  return all.map(({ isLog, ...kind }) => ({ ...kind, ...(all.some((other) => other.name === kind.name && other.key !== kind.key) && { way: isLog ? 'log' : 'normal' }) }));
};
