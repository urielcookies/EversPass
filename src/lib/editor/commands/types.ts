import type { Dimensions } from '../crop';
import type { EditorImage } from '../rawDecoder';
import type { Adjustments, Edits } from '../types';
import { checkInput } from './check';

interface Described {
  /** Short, because it is read by a small model. Ranges are added to it automatically. */
  description?: string;
}

export interface NumberSchema extends Described {
  type: 'number' | 'integer';
  minimum: number;
  maximum: number;
}

export interface TextSchema extends Described {
  type: 'string';
  enum?: readonly string[];
}

export interface SwitchSchema extends Described {
  type: 'boolean';
}

export interface ListSchema extends Described {
  type: 'array';
  items: Schema;
  minItems: number;
  maxItems: number;
}

export interface ObjectSchema extends Described {
  type: 'object';
  properties: Readonly<Record<string, Schema>>;
  required: readonly string[];
}

/** The part of JSON Schema that every AI company understands. */
export type Schema = NumberSchema | TextSchema | SwitchSchema | ListSchema | ObjectSchema;

/** What a checked input looks like. */
export type Input<S> = S extends NumberSchema
  ? number
  : S extends { type: 'string'; enum: readonly (infer Choice)[] }
    ? Choice
    : S extends TextSchema
      ? string
      : S extends SwitchSchema
        ? boolean
        : S extends { type: 'array'; items: infer Item }
          ? Input<Item>[]
          : S extends { type: 'object'; properties: infer Fields; required: readonly (infer Needed)[] }
            ? { -readonly [Key in keyof Fields as Key extends Needed ? Key : never]: Input<Fields[Key]> } & {
                -readonly [Key in keyof Fields as Key extends Needed ? never : Key]?: Input<Fields[Key]>;
              }
            : never;

export interface NamedPreset {
  name: string;
  adjustments: Adjustments;
}

/** What a command works with. It never changes any of it. */
export interface CommandContext {
  /** With everything that commands before it in the same list have changed. */
  edits: Edits;
  /** The photo for these edits, as large as the editor shows it, with the lens fixed and leaning lines straightened. */
  image: EditorImage;
  /** How large the whole photo is. */
  size: Dimensions;
  /** The original file. Opening it takes long for a large RAW photo, so only when the image above is too small. */
  file: Blob;
  /** A second picture to compare with. */
  reference: Blob | null;
  presets: NamedPreset[];
}

export interface CommandResult {
  /** The new edits. Left out by commands that only look. */
  edits?: Edits;
  /** What the AI gets to read. */
  data?: Record<string, unknown>;
  picture?: Blob;
}

export interface Command {
  name: string;
  description: string;
  parameters: ObjectSchema;
  /** Checks the input first, and throws a CommandError when something is wrong with it. */
  run: (input: unknown, context: CommandContext) => Promise<CommandResult>;
}

interface CommandPlan<Parameters extends ObjectSchema> {
  name: string;
  description: string;
  parameters: Parameters;
  run: (input: Input<Parameters>, context: CommandContext) => CommandResult | Promise<CommandResult>;
}

export const defineCommand = <const Parameters extends ObjectSchema>({ run, ...plan }: CommandPlan<Parameters>): Command => ({
  ...plan,
  run: async (input, context) => run(checkInput(plan.parameters, input) as Input<Parameters>, context),
});

/** A place on the photo as it looks now. */
export const PLACE = {
  type: 'object',
  properties: {
    x: { type: 'number', minimum: 0, maximum: 1, description: '0 is the left edge, 1 the right edge' },
    y: { type: 'number', minimum: 0, maximum: 1, description: '0 is the top edge, 1 the bottom edge' },
  },
  required: ['x', 'y'],
} as const satisfies ObjectSchema;
