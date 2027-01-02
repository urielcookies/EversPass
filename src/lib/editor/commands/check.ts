import { isPlainObject } from 'lodash-es';
import type { ObjectSchema, Schema } from './types';

/** Something the AI can fix by itself. The message says how. */
export class CommandError extends Error {
  override name = 'CommandError';
}

const show = (value: unknown): string => {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};

const checkObject = (schema: ObjectSchema, value: unknown, path: string): void => {
  const names = Object.keys(schema.properties);
  if (!isPlainObject(value)) {
    throw new CommandError(`${path || 'The input'} must be an object with: ${names.join(', ')}. Got ${show(value)}.`);
  }
  const fields = value as Record<string, unknown>;
  const toPath = (name: string): string => (path ? `${path}.${name}` : name);
  for (const name of Object.keys(fields)) {
    if (!names.includes(name)) {
      const choices = names.length > 0 ? `Use only: ${names.join(', ')}.` : 'It takes no parameters.';
      throw new CommandError(`"${toPath(name)}" does not exist. ${choices}`);
    }
  }
  for (const name of schema.required) {
    if (fields[name] === undefined) {
      throw new CommandError(`"${toPath(name)}" is missing.`);
    }
  }
  for (const name of names) {
    if (fields[name] !== undefined) {
      checkValue(schema.properties[name], fields[name], toPath(name));
    }
  }
};

const checkValue = (schema: Schema, value: unknown, path: string): void => {
  switch (schema.type) {
    case 'number':
    case 'integer': {
      const { minimum, maximum, type } = schema;
      const isRight = type === 'integer' ? Number.isInteger(value) : Number.isFinite(value);
      if (!isRight || (value as number) < minimum || (value as number) > maximum) {
        const kind = type === 'integer' ? 'a whole number' : 'a number';
        throw new CommandError(`"${path}" must be ${kind} from ${minimum} to ${maximum}. Got ${show(value)}.`);
      }
      return;
    }
    case 'string':
      if (typeof value !== 'string' || (schema.enum && !schema.enum.includes(value))) {
        throw new CommandError(`"${path}" must be ${schema.enum ? `one of: ${schema.enum.join(', ')}` : 'text'}. Got ${show(value)}.`);
      }
      return;
    case 'boolean':
      if (typeof value !== 'boolean') {
        throw new CommandError(`"${path}" must be true or false. Got ${show(value)}.`);
      }
      return;
    case 'array': {
      const { minItems, maxItems, items } = schema;
      if (!Array.isArray(value) || value.length < minItems || value.length > maxItems) {
        const got = Array.isArray(value) ? `${value.length} entries` : show(value);
        throw new CommandError(`"${path}" must be a list with ${minItems} to ${maxItems} entries. Got ${got}.`);
      }
      value.forEach((item, index) => checkValue(items, item, `${path}[${index}]`));
      return;
    }
    case 'object':
      checkObject(schema, value, path);
  }
};

/** Gives the input back when it is right, and says what to do when it isn't. */
export const checkInput = (schema: ObjectSchema, input: unknown): unknown => {
  const value = input ?? {};
  checkObject(schema, value, '');
  return value;
};
