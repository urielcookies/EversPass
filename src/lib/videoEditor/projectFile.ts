import { compact, isPlainObject, mapKeys, mapValues, omit, sum, sumBy, uniq } from 'lodash-es';
import { getUsedCutouts } from './pickedFiles';
import { convertProject, getVersion, ProjectError } from './convertProject';
import type { LutTable } from './cube';
import { readSaved } from './linkedFiles';
import { mapStepLooks } from './colorSteps';
import { $ownFonts, adoptFont, loadOwnFonts, toFontId, type OwnFont } from './fonts';
import { $luts, adoptLut, loadLuts, toLookId } from './luts';
import { withOwnPart, withOwnParts } from './ownParts';
import { deleteProject, listCutouts, listMedia, saveCutout, saveFile, saveMedia, saveProject } from './storage';
import { createId } from './timeline';
import { SHAPES, type Clip, type ColorStep, type Cutout, type Look, type Media, type Timeline, type TrackKind, type VideoProject } from './types';

export const PROJECT_ENDING = '.everspass';

/** Every project file starts with this. After it comes how long the notes are, the notes, and then all parts one after another. */
const START = 'EVERSPASS VIDEO\n';
const START_BYTES = START.length + 4;
const TRACK_KINDS: TrackKind[] = ['video', 'music', 'layer', 'text'];

type PartKind = 'file' | 'bytes' | 'floats';

interface PartNote {
  is: PartKind;
  size: number;
  type?: string;
  name?: string;
  changedAt?: number;
}

/** Stands in the notes where something that isn't text was. */
interface PartMark {
  $part: number;
}

interface Notes {
  /** The same one that saved videos have. */
  version: number;
  project: Pick<VideoProject, 'version' | 'name' | 'timeline' | 'thumbnail'>;
  media: Media[];
  luts: ({ lookId: string; name: string } & LutTable)[];
  /** The fonts someone added that this video uses. Files from before this was possible have none. */
  fonts?: (Pick<OwnFont, 'name' | 'bytes'> & { fontId: string })[];
  /** What titles are behind. Files from before this was possible have none. */
  cutouts?: Cutout[];
  /** The clips themselves, by the id of what is known about them. */
  files: Record<string, Blob>;
}

export type ProjectFileProblem = 'kind' | 'newer' | 'incomplete' | 'broken';

export class ProjectFileError extends Error {
  constructor(
    readonly problem: ProjectFileProblem,
    options?: ErrorOptions,
  ) {
    super(problem, options);
    this.name = 'ProjectFileError';
  }
}

interface Part {
  note: PartNote;
  content: Blob | Uint8Array<ArrayBuffer>;
}

const toPart = (value: unknown): Part | null => {
  if (value instanceof Blob) {
    const named = value instanceof File ? { name: value.name, changedAt: value.lastModified } : {};
    return { note: { is: 'file', size: value.size, type: value.type, ...named }, content: value };
  }
  if (value instanceof Uint8Array || value instanceof Float32Array) {
    // A copy, because the original can be a view into something larger
    const content = new Uint8Array(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return { note: { is: value instanceof Float32Array ? 'floats' : 'bytes', size: content.length }, content };
  }
  return null;
};

/** Takes out everything that isn't text, and leaves a mark there. */
const pack = (value: unknown, parts: Part[]): unknown => {
  const part = toPart(value);
  if (part) {
    return { $part: parts.push(part) - 1 } satisfies PartMark;
  }
  if (Array.isArray(value)) {
    return value.map((item) => pack(item, parts));
  }
  return isPlainObject(value) ? mapValues(value as Record<string, unknown>, (item) => pack(item, parts)) : value;
};

const isMark = (value: unknown): value is PartMark => isPlainObject(value) && typeof (value as PartMark).$part === 'number';

const unpack = async (value: unknown, readPart: (index: number) => Promise<unknown>): Promise<unknown> => {
  if (isMark(value)) {
    return readPart(value.$part);
  }
  if (Array.isArray(value)) {
    // Most lists are plain, and captions can have thousands of words
    return Promise.all(value.map((item) => (typeof item === 'object' ? unpack(item, readPart) : item)));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  return Object.fromEntries(await Promise.all(entries.map(async ([key, item]) => [key, await unpack(item, readPart)])));
};

const getLooks = ({ clips, look, camera, styledFrom = [], steps = [], cameraSteps = [] }: Timeline): Look[] =>
  compact([
    look,
    camera,
    ...[...clips, ...styledFrom].flatMap((clip) => [clip.look, clip.camera]),
    ...[steps, ...cameraSteps.map((item) => item.steps), ...clips.map((clip) => clip.steps ?? []), ...styledFrom.map((clip) => clip.steps ?? [])].flat().map((step) => step.look),
  ]);

const getFontIds = ({ clips, captions, styledFrom = [] }: Timeline): string[] => compact([captions?.font, ...[...clips, ...styledFrom].map(({ text }) => text?.font)]);

const getFileName = (name: string, extra: string): string => `${name.replace(/[\\/:*?"<>|\s]+/g, ' ').trim() || 'video'}${extra && ` (${extra})`}${PROJECT_ENDING}`;

/** What can be made again from the clip itself. */
const withoutPictures = (media: Media): Media => omit(media, ['strip', 'stripCount', 'peaks', 'copy']);

export interface ProjectToSave {
  project: VideoProject;
  /** Newer than what is saved, while it is open. */
  media?: Media[];
}

export interface SavedProjectFile {
  file: File;
  /** Clips this browser couldn't read, so they aren't in it. */
  left: number;
}

export const loadProjectMedia = async ({ project, media }: ProjectToSave): Promise<Media[]> => media ?? listMedia(project.id);

/** How large the file gets with all clips in it. */
export const estimateWithClips = (media: Media[]): number =>
  sumBy(media, ({ size, strip, copy, cleanSound, peaks }) => sum([size, strip?.size ?? 0, copy?.size ?? 0, cleanSound?.size ?? 0, peaks?.length ?? 0]));

/**
 * Nothing is read here, because the parts only point to where they are. So large projects are quick too.
 * The extra words end up in its name.
 */
export const makeProjectFile = async (saved: ProjectToSave, hasClips: boolean, extra = ''): Promise<SavedProjectFile> => {
  const { project } = saved;
  if (project.problem) {
    // Its real timeline isn't here, so the file would be empty
    throw new ProjectError(project.problem);
  }
  const [all, cutouts] = await Promise.all([loadProjectMedia(saved), listCutouts(project.id), loadLuts(), loadOwnFonts()]);
  const usedCutouts = getUsedCutouts(project.timeline);
  const usedFonts = getFontIds(project.timeline);
  // Nobody has a voice that was recorded here as a file of their own
  const wanted = all.filter(({ isVoice }) => hasClips || isVoice);
  const found = await Promise.all(wanted.map(async (item) => ({ item, file: await readSaved(item) })));
  const files = Object.fromEntries(
    found.flatMap(({ item, file }) => (file instanceof Blob ? [[item.id, new File([file], item.name, { type: file.type, lastModified: file instanceof File ? file.lastModified : undefined })]] : [])),
  );
  const lookIds = uniq(getLooks(project.timeline).map(({ id }) => id));
  const notes: Notes = {
    version: getVersion(),
    project: { name: project.name, timeline: project.timeline, thumbnail: project.thumbnail },
    media: all.map((item) => (files[item.id] ? item : withoutPictures(item))),
    luts: $luts
      .get()
      .filter((lut) => lookIds.includes(toLookId(lut)))
      .map(({ id, ...lut }) => ({ ...lut, lookId: toLookId({ id, ...lut }) })),
    fonts: $ownFonts
      .get()
      .filter((font) => usedFonts.includes(toFontId(font)))
      .map((font) => ({ name: font.name, bytes: font.bytes, fontId: toFontId(font) })),
    cutouts: cutouts.filter(({ id }) => usedCutouts.has(id)),
    files,
  };
  const parts: Part[] = [];
  const packed = pack(notes, parts) as object;
  const text = new TextEncoder().encode(JSON.stringify({ ...packed, parts: parts.map(({ note }) => note) }));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, text.length, true);
  const file = new File([START, length.buffer, text, ...parts.map(({ content }) => content)], getFileName(project.name, extra), { type: 'application/octet-stream' });
  return { file, left: found.length - Object.keys(files).length };
};

const readParts = (file: File, from: number, notes: PartNote[]) => {
  const starts: number[] = [];
  const end = notes.reduce((at, { size }) => {
    starts.push(at);
    return at + size;
  }, from);
  if (end !== file.size) {
    throw new ProjectFileError(end > file.size ? 'incomplete' : 'broken');
  }
  return async (index: number): Promise<unknown> => {
    const note = notes[index];
    if (!note) {
      throw new ProjectFileError('broken');
    }
    const part = file.slice(starts[index], starts[index] + note.size, note.type);
    if (note.is === 'file') {
      return note.name === undefined ? part : new File([part], note.name, { type: note.type, lastModified: note.changedAt });
    }
    const bytes = await part.arrayBuffer();
    return note.is === 'floats' ? new Float32Array(bytes) : new Uint8Array(bytes);
  };
};

const isText = (value: unknown): value is string => typeof value === 'string';
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isClip = ({ id, trackId, mediaId, start, duration, offset }: Partial<Clip>, trackIds: Set<string>): boolean =>
  isText(id) && isText(trackId) && trackIds.has(trackId) && isText(mediaId) && isAmount(start) && isAmount(duration) && duration > 0 && isAmount(offset);

/** Larger than any cutout that is made here. */
const LARGEST_CUTOUT = 4096;
const isCutout = ({ id, mediaId, width, height, times, starts, masks }: Partial<Cutout>): boolean =>
  isText(id) &&
  isText(mediaId) &&
  [width, height].every((side) => isAmount(side) && Number.isInteger(side) && side > 0 && side <= LARGEST_CUTOUT) &&
  Array.isArray(times) &&
  times.every(isAmount) &&
  Array.isArray(starts) &&
  starts.length === Math.max(1, times.length) &&
  starts.every(isAmount) &&
  masks instanceof Uint8Array;

/** Files can come from anywhere, and a wrong one shouldn't stop the editor from opening. */
const isUsable = ({ project, media, luts, fonts = [], cutouts = [], files }: Partial<Notes>): boolean => {
  const { shape, tracks, clips } = project?.timeline ?? {};
  if (!isText(project?.name) || !shape || !SHAPES.includes(shape) || !Array.isArray(tracks) || !Array.isArray(clips)) {
    return false;
  }
  const trackIds = new Set(tracks.map(({ id }) => id));
  return (
    tracks.every(({ id, kind }) => isText(id) && TRACK_KINDS.includes(kind)) &&
    clips.every((clip) => isClip(clip, trackIds)) &&
    Array.isArray(media) &&
    media.every(({ id, name, size, duration }) => isText(id) && isText(name) && isAmount(size) && isAmount(duration)) &&
    Array.isArray(luts) &&
    luts.every(({ lookId, name, size, values }) => isText(lookId) && isText(name) && values instanceof Float32Array && values.length === size ** 3 * 3) &&
    Array.isArray(fonts) &&
    fonts.every(({ fontId, name, bytes }) => isText(fontId) && isText(name) && bytes instanceof Uint8Array) &&
    Array.isArray(cutouts) &&
    cutouts.every(isCutout) &&
    isPlainObject(files)
  );
};

const convertNotes = ({ version, project, ...others }: Partial<Notes>): Partial<Notes> => {
  try {
    return { ...others, version: getVersion(), project: project && convertProject({ ...project, version }) };
  } catch (cause) {
    throw new ProjectFileError('broken', { cause });
  }
};

/** What is in a project file. The clips in it aren't read yet. */
export const readProjectFile = async (file: File): Promise<Notes> => {
  const start = await file.slice(0, START_BYTES).arrayBuffer();
  if (start.byteLength < START_BYTES || new TextDecoder().decode(start.slice(0, START.length)) !== START) {
    throw new ProjectFileError('kind');
  }
  const partsFrom = START_BYTES + new DataView(start).getUint32(START.length, true);
  if (partsFrom > file.size) {
    throw new ProjectFileError('incomplete');
  }
  const text = await file.slice(START_BYTES, partsFrom).text();
  let written: Partial<Notes> & { parts?: PartNote[] };
  try {
    written = JSON.parse(text);
  } catch {
    throw new ProjectFileError('broken');
  }
  if (!isAmount(written.version) || !Array.isArray(written.parts) || !written.parts.every(({ size }) => isAmount(size))) {
    throw new ProjectFileError('broken');
  }
  if (written.version > getVersion()) {
    throw new ProjectFileError('newer');
  }
  const notes = (await unpack(omit(written, 'parts'), readParts(file, partsFrom, written.parts))) as Partial<Notes>;
  const converted = convertNotes(notes);
  if (!isUsable(converted)) {
    throw new ProjectFileError('broken');
  }
  return converted as Notes;
};

/** The same timeline, for media, tables and fonts that have other ids here. */
const translate = (timeline: Timeline, mediaIds: Record<string, string>, lookIds: Record<string, string>, fontIds: Record<string, string>): Timeline => {
  const toLook = (look: Look | undefined) => look && { ...look, id: lookIds[look.id] ?? look.id };
  const toSteps = (steps: ColorStep[]) => mapStepLooks(steps, (look) => ({ ...look, id: lookIds[look.id] ?? look.id }));
  const toFont = <T extends { font?: string }>(lettered: T): T => (lettered.font ? { ...lettered, font: fontIds[lettered.font] ?? lettered.font } : lettered);
  const toClip = <T extends Pick<Clip, 'mediaId' | 'look' | 'camera' | 'steps' | 'text'>>(clip: T): T => ({
    ...clip,
    mediaId: mediaIds[clip.mediaId] ?? clip.mediaId,
    ...(clip.look && { look: toLook(clip.look) }),
    ...(clip.camera && { camera: toLook(clip.camera) }),
    ...(clip.steps && { steps: toSteps(clip.steps) }),
    ...(clip.text && { text: toFont(clip.text) }),
  });
  const { captions, look, camera, styledFrom, steps, cameraSteps } = timeline;
  return {
    ...timeline,
    clips: timeline.clips.map(toClip),
    ...(look && { look: toLook(look) }),
    ...(camera && { camera: toLook(camera) }),
    ...(steps && { steps: toSteps(steps) }),
    ...(cameraSteps && { cameraSteps: cameraSteps.map((item) => ({ ...item, mediaIds: item.mediaIds.map((id) => mediaIds[id] ?? id), steps: toSteps(item.steps) })) }),
    ...(styledFrom && { styledFrom: styledFrom.map(toClip) }),
    ...(captions && { captions: { ...toFont(captions), words: mapKeys(captions.words, (_, id) => mediaIds[id] ?? id) } }),
  };
};

interface OpenOptions {
  signal: AbortSignal;
  /** From 0 to 1. */
  onProgress: (done: number) => void;
}

/** Makes a project of its own out of it, so opening the same file twice never changes the first one. */
export const keepProject = async ({ project, media, luts, fonts = [], cutouts = [], files }: Notes, { signal, onProgress }: OpenOptions): Promise<VideoProject> => {
  const id = createId();
  const mediaIds = Object.fromEntries(media.map((item) => [item.id, createId()]));
  await loadLuts();
  const lookIds: Record<string, string> = {};
  for (const { lookId, name, ...table } of luts) {
    lookIds[lookId] = toLookId(await adoptLut(name, table));
  }
  const fontIds: Record<string, string> = {};
  for (const { fontId, name, bytes } of fonts) {
    const font = await adoptFont(name, bytes);
    if (font) {
      fontIds[fontId] = toFontId(font);
    }
  }
  const kept: VideoProject = { ...project, id, timeline: translate(project.timeline, mediaIds, lookIds, fontIds), updatedAt: Date.now() };
  const total = sumBy(Object.values(files), 'size') || 1;
  let done = 0;
  try {
    // First, so nothing stays behind unseen if the page closes on the way
    await withOwnParts(kept, signal, saveProject);
    for (const item of media) {
      await withOwnParts({ ...item, id: mediaIds[item.id], projectId: id, isFromElsewhere: true }, signal, saveMedia);
    }
    for (const cutout of cutouts) {
      await saveCutout(id, { ...cutout, mediaId: mediaIds[cutout.mediaId] ?? cutout.mediaId });
    }
    for (const [mediaId, file] of Object.entries(files)) {
      signal.throwIfAborted();
      if (mediaIds[mediaId]) {
        await withOwnPart(file, signal, (own) => saveFile(mediaIds[mediaId], own));
      }
      done += file.size;
      onProgress(done / total);
    }
    signal.throwIfAborted();
    return kept;
  } catch (error) {
    await deleteProject(id).catch(() => undefined);
    throw error;
  }
};
