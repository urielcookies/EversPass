import { omit, pick } from 'lodash-es';
import { atom } from 'nanostores';
import { getLayerSize, type LayerSize } from './layerBox';
import { $savePlaces } from './savePlace';
import { addTitle, createId, getLength, updateClip } from './timeline';
import { SHAPE_RATIOS, toTicks, type Clip, type Place, type Timeline, type TitleText } from './types';

export type HourKind = 12 | 24;
export const DATE_KINDS = ['words', 'month', 'day', 'year'] as const;
/** The month as a word, or numbers that begin with the month, the day or the year. */
export type DateKind = (typeof DATE_KINDS)[number];

export interface TemplateFormat {
  hours: HourKind;
  date: DateKind;
}

/** What a title keeps apart from its words, how long it is and where it goes. */
const KEPT = ['fadeIn', 'fadeOut', 'blur', 'move', 'points', 'keys'] as const;

export interface TitleTemplate {
  id: string;
  name: string;
  /** Its words can have fields in them, like {date}. */
  text: TitleText;
  format: TemplateFormat;
  duration: number;
  place: Place;
  /** How large it was at that place, so another one can end at the same edge. */
  size: LayerSize;
  others: Pick<Clip, (typeof KEPT)[number]>;
  /** Without one, it is there in all projects. */
  projectId?: string;
}

const KEY = 'everspass-video-title-templates';

const readSaved = (): TitleTemplate[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as TitleTemplate[]) : [];
  } catch {
    return [];
  }
};

/** They belong to the person. Some are only for one of their videos. */
export const $titleTemplates = atom<TitleTemplate[]>(typeof localStorage === 'undefined' ? [] : readSaved());

export const isTemplateFor = (template: TitleTemplate, projectId: string): boolean => !template.projectId || template.projectId === projectId;

/** Says whether this browser kept them. */
const keep = (templates: TitleTemplate[]): boolean => {
  $titleTemplates.set(templates);
  try {
    localStorage.setItem(KEY, JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
};

export type FieldName = 'date' | 'time' | 'zone' | 'camera';
export const FIELD_NAMES: FieldName[] = ['date', 'time', 'zone', 'camera'];
/** What people read in the words, in each language. All of them work everywhere. */
export const FIELD_WORDS: Record<'en' | 'es', Record<FieldName, string>> = {
  en: { date: 'date', time: 'time', zone: 'zone', camera: 'camera' },
  es: { date: 'fecha', time: 'hora', zone: 'zona', camera: 'cámara' },
};
const findField = (word: string): FieldName | undefined => FIELD_NAMES.find((name) => Object.values(FIELD_WORDS).some((words) => words[name] === word.trim().toLowerCase()));

const FIELD = /\{([^{}]*)\}/g;
export const hasField = ({ title, subtitle }: Pick<TitleText, 'title' | 'subtitle'>, ...names: FieldName[]): boolean =>
  [...`${title} ${subtitle}`.matchAll(FIELD)].some(([, word]) => names.includes(findField(word) as FieldName));

/** What is known about the clip under the title. */
export interface Filmed {
  time?: number;
  camera?: string;
}

const DATE_ORDERS = { month: ['month', 'day', 'year'], day: ['day', 'month', 'year'], year: ['year', 'month', 'day'] } as const;

export const formatDate = (time: number, kind: DateKind, locale: string): string => {
  if (kind === 'words') {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(time);
  }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(time).map(({ type, value }) => [type, value]));
  return DATE_ORDERS[kind].map((part) => parts[part]).join(kind === 'year' ? '-' : '/');
};

const getField = (name: FieldName, { time, camera }: Filmed, { hours, date }: TemplateFormat, locale: string): string => {
  if (name === 'camera') {
    return camera ?? '';
  }
  if (time === undefined) {
    return '';
  }
  switch (name) {
    case 'date':
      return formatDate(time, date, locale);
    case 'time':
      return new Intl.DateTimeFormat('en-US', { hour: hours === 12 ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: hours === 12 ? 'h12' : 'h23' }).format(time);
    case 'zone':
      // Other languages have no short names for the zones here
      return new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(time).find(({ type }) => type === 'timeZoneName')?.value ?? '';
  }
};

/** The words with what is known instead of the fields. */
export const fillWords = (text: TitleText, filmed: Filmed, format: TemplateFormat, locale: string): TitleText => {
  const fill = (words: string) =>
    words
      .replace(FIELD, (whole, word: string) => {
        const name = findField(word);
        return name ? getField(name, filmed, format, locale) : whole;
      })
      .replace(/[^\S\n]+/g, ' ')
      .trim();
  return { ...text, title: fill(text.title), subtitle: fill(text.subtitle) };
};

/** Another one with the same name takes the place of the old one. */
export const saveTemplate = (name: string, clip: Clip, words: Pick<TitleText, 'title' | 'subtitle'>, format: TemplateFormat, timeline: Timeline, projectId: string): { id: string; isKept: boolean } | null => {
  const size = getLayerSize(clip, undefined, SHAPE_RATIOS[timeline.shape]);
  if (!clip.text || !clip.place || !size) {
    return null;
  }
  const templates = $titleTemplates.get();
  const id = templates.find((template) => template.name === name && isTemplateFor(template, projectId))?.id ?? createId();
  const template: TitleTemplate = { id, name, text: { ...clip.text, ...words, template: undefined }, format, duration: clip.duration, place: clip.place, size, others: pick(clip, KEPT), ...($savePlaces.get().templates === 'project' && { projectId }) };
  return { id, isKept: keep([...templates.filter((other) => other.id !== id), template]) };
};

/** Nobody could reach them anymore. */
export const removeTemplatesOf = (deletedId: string): void => {
  const rest = $titleTemplates.get().filter(({ projectId }) => projectId !== deletedId);
  if (rest.length < $titleTemplates.get().length) {
    keep(rest);
  }
};

export const removeTemplate = (id: string): boolean => keep($titleTemplates.get().filter((template) => template.id !== id));

/** Something this close to the middle stays in the middle. */
const NEAR_MIDDLE = 0.05;
const keepEdge = (middle: number, before: number, now: number): number => (Math.abs(middle - 0.5) <= NEAR_MIDDLE ? middle : middle + (Math.sign(middle - 0.5) * (before - now)) / 2);

/** Other words are wider or narrower, and should still end at the same edge. */
const placeLike = (clip: Clip, place: Place, before: LayerSize, timeline: Timeline): Place => {
  const now = getLayerSize({ ...clip, place }, undefined, SHAPE_RATIOS[timeline.shape]);
  return now ? { ...place, x: keepEdge(place.x, before.width, now.width), y: keepEdge(place.y, before.height, now.height) } : place;
};

const SHORTEST = toTicks(1);

/** Puts a title like the template there. Its fonts have to be here already, because they decide how wide it is. */
export const addFromTemplate = (timeline: Timeline, template: TitleTemplate, text: TitleText, start: number, trackId?: string | null): { timeline: Timeline; newId: string } => {
  const length = getLength(timeline);
  const duration = length > 0 ? Math.min(template.duration, Math.max(SHORTEST, length - start)) : template.duration;
  const result = addTitle(timeline, { ...text, template: template.id }, start, duration, template.place, trackId);
  const added = result.timeline.clips.find(({ id }) => id === result.newId);
  return added ? { ...result, timeline: updateClip(result.timeline, added.id, { ...template.others, place: placeLike(added, template.place, template.size, timeline) }) } : result;
};

export const getSameTemplate = (timeline: Timeline, clip: Clip): Clip[] => (clip.text?.template ? timeline.clips.filter(({ id, text }) => id !== clip.id && text?.template === clip.text?.template) : []);

/** Everything from the same template gets the look, size and place of this one, and keeps its words. */
export const matchTitles = (timeline: Timeline, clip: Clip): Timeline => {
  const { place, text } = clip;
  const size = getLayerSize(clip, undefined, SHAPE_RATIOS[timeline.shape]);
  if (!place || !text || !size) {
    return timeline;
  }
  return getSameTemplate(timeline, clip).reduce((current, other) => {
    const next = { ...other, text: { ...omit(text, ['title', 'subtitle']), title: other.text?.title ?? '', subtitle: other.text?.subtitle ?? '' } };
    return updateClip(current, other.id, { text: next.text, ...Object.fromEntries(KEPT.map((key) => [key, clip[key]])), place: placeLike(next, place, size, timeline) });
  }, timeline);
};
