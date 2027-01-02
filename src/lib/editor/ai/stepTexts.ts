import { isPlainObject } from 'lodash-es';

/** What a command means for someone who doesn't know them. English, and keys for t(). */
export const STEP_TEXTS: Record<string, string> = {
  look_at_photo: 'Looks at the photo',
  measure_photo: 'Measures light and colors',
  get_settings: 'Checks what is set already',
  set_light: 'Changes the light',
  set_color: 'Changes the colors',
  set_curve: 'Changes dark and bright tones',
  set_color_mixer: 'Changes single colors',
  set_color_grade: 'Tints dark, middle or bright parts',
  set_detail: 'Changes sharpness, grain or glow',
  apply_preset: 'Uses a preset',
  reset: 'Takes settings back',
  crop_photo: 'Crops the photo',
  straighten_photo: 'Straightens or turns the photo',
  remove_spot: 'Removes a small thing',
  restore_spot: 'Brings a removed thing back',
  add_mask: 'Marks an area',
  paint_mask: 'Paints an area',
  change_mask: 'Changes only the marked area',
  show_mask: 'Checks the marked area',
  delete_mask: 'Removes a marked area',
  select_object: 'Selects a thing or person',
  undo: 'Takes the last change back',
};

export const STEP_CLOSER = 'Looks closely at a part';
export const STEP_SAMPLE = 'Looks at the sample picture';
export const STEP_OTHER = 'Tries something else';

export const describeStep = (name: string, input: unknown): string => {
  const { photo, part } = isPlainObject(input) ? (input as { photo?: unknown; part?: unknown }) : {};
  if (name === 'look_at_photo' && photo === 'second') {
    return STEP_SAMPLE;
  }
  if (name === 'look_at_photo' && part) {
    return STEP_CLOSER;
  }
  return STEP_TEXTS[name] ?? STEP_OTHER;
};
