import { isPlainObject } from 'lodash-es';
import type { EditorImage } from '../rawDecoder';
import type { Edits } from '../types';
import { CommandError } from './check';
import { FRAME_COMMANDS } from './frame';
import { LOOK_COMMANDS } from './look';
import { MASK_COMMANDS } from './masks';
import { MEASURE_COMMANDS } from './measure';
import { OBJECT_COMMANDS } from './object';
import { SETTINGS_COMMANDS } from './settings';
import { SPOT_COMMANDS } from './spots';
import { defineCommand, type Command, type CommandContext, type CommandResult, type Schema } from './types';

/** So a long list can't keep the editor busy forever. */
const MAX_STEPS = 30;

/** The open photo in the editor. */
export interface PhotoHost extends Omit<CommandContext, 'edits' | 'image'> {
  getEdits: () => Edits;
  getImage: (edits: Edits) => EditorImage;
  /** Shows and saves the new edits as one undo step. */
  commit: (edits: Edits) => void;
  /** Takes back the last step if the AI made it, and says whether it did. */
  undo: () => boolean;
}

export interface CommandCall {
  name: string;
  input?: unknown;
}

export type CommandAnswer =
  | { ok: true; results: Omit<CommandResult, 'edits'>[] }
  /** Nothing was changed. The step counts from 1. */
  | { ok: false; step: number; error: string };

/** Goes through the editor's own history, so it can't be part of a list. */
const UNDO = defineCommand({
  name: 'undo',
  description: 'Takes back your last change. A list of commands counts as one change. It never takes back what the person did. Use it alone.',
  parameters: { type: 'object', properties: {}, required: [] },
  run: () => {
    throw new CommandError('Use undo alone, not in a list with other commands.');
  },
});

const COMMANDS: Command[] = [
  ...LOOK_COMMANDS,
  ...MEASURE_COMMANDS,
  ...SETTINGS_COMMANDS,
  ...FRAME_COMMANDS,
  ...SPOT_COMMANDS,
  ...MASK_COMMANDS,
  ...OBJECT_COMMANDS,
  UNDO,
];

/** Ranges are given in words, because not every AI company takes them any other way. */
const describe = (schema: Schema): Record<string, unknown> => {
  const say = (range?: string) => [schema.description, range].filter(Boolean).join('. ') || undefined;
  switch (schema.type) {
    case 'number':
    case 'integer':
      return { type: schema.type, description: say(`From ${schema.minimum} to ${schema.maximum}`) };
    case 'array':
      return { type: schema.type, description: say(`${schema.minItems} to ${schema.maxItems} entries`), items: describe(schema.items) };
    case 'object':
      return {
        ...schema,
        properties: Object.fromEntries(Object.entries(schema.properties).map(([name, field]) => [name, describe(field)])),
        additionalProperties: false,
      };
    default:
      return { ...schema };
  }
};

/** Everything an AI needs to know to use the commands, in plain JSON Schema. */
export const listCommands = () =>
  COMMANDS.map(({ name, description, parameters }) => ({ name, description, parameters: describe(parameters) }));

const findCommand = (call: CommandCall): Command => {
  const command = isPlainObject(call) && COMMANDS.find(({ name }) => name === call.name);
  if (!command) {
    throw new CommandError(`There is no command "${String(call?.name)}". Use one of: ${COMMANDS.map(({ name }) => name).join(', ')}.`);
  }
  return command;
};

/** Runs a list of commands on a copy of the edits. All of it counts as one step, or none of it happens. */
const runList = async (host: PhotoHost, calls: CommandCall[]): Promise<CommandAnswer> => {
  const before = host.getEdits();
  const results: Omit<CommandResult, 'edits'>[] = [];
  let edits = before;
  for (const [index, call] of calls.entries()) {
    try {
      const command = findCommand(call);
      if (command.name === UNDO.name && calls.length === 1) {
        if (!host.undo()) {
          throw new CommandError('There is nothing of yours to take back. The last change was made by the person, or there is none. Change the settings back yourself if you need to.');
        }
        return { ok: true, results: [{}] };
      }
      const { edits: changed, ...result } = await command.run(call.input, {
        edits,
        image: host.getImage(edits),
        size: host.size,
        file: host.file,
        reference: host.reference,
        presets: host.presets,
      });
      edits = changed ?? edits;
      results.push(result);
    } catch (error) {
      const message = error instanceof CommandError ? error.message : 'This did not work, and not because of your input. Try something else.';
      return { ok: false, step: index + 1, error: `${message}${calls.length > 1 ? ' Nothing in this list was applied.' : ''}` };
    }
  }
  if (edits !== before) {
    if (host.getEdits() !== before) {
      return { ok: false, step: calls.length, error: 'The person changed the photo while you were working, so nothing was applied. Call get_settings and try again.' };
    }
    host.commit(edits);
  }
  return { ok: true, results };
};

let last: Promise<unknown> = Promise.resolve();

/** One list after the other, so a new one always starts from what the one before it left. */
export const runCommands = (getHost: () => PhotoHost, calls: CommandCall[]): Promise<CommandAnswer> => {
  const answer = last.then(async (): Promise<CommandAnswer> => {
    if (!Array.isArray(calls) || calls.length === 0 || calls.length > MAX_STEPS) {
      return { ok: false, step: 1, error: `Give a list of 1 to ${MAX_STEPS} commands.` };
    }
    try {
      return await runList(getHost(), calls);
    } catch (error) {
      return { ok: false, step: 1, error: error instanceof CommandError ? error.message : 'The photo is not ready.' };
    }
  });
  last = answer.catch(() => undefined);
  return answer;
};
