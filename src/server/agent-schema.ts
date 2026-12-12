import { idPattern, isRecord as record } from '../domain/validation.ts';

// To add a tool, describe its arguments with these builders in a `readTools` or `writeTools` entry, adding `say` where an agent needs exact words.
// That one definition is published by `publish` and checks calls with `findProblem`; the tool then needs a section in docs/agent-tools.md.

/**
 * The one definition of a tool's arguments. It is published as JSON Schema and it checks calls.
 * The keywords from `say` on are ours: they are not published and only shape the check.
 */
export type Schema = {
  description?: string;
  type?: string; anyOf?: Schema[]; enum?: readonly unknown[]; properties?: Record<string, Schema>; required?: string[];
  additionalProperties?: boolean; items?: Schema; minItems?: number; maxItems?: number;
  minimum?: number; maximum?: number; exclusiveMaximum?: number; minLength?: number; maxLength?: number; pattern?: string;
  /** What to tell the agent when this value, or anything inside it, is wrong. */
  say?: string;
  /** The text the agent gets for an argument the tool does not take, checked before the others. */
  unknownSay?: string;
  /** `maxLength` counts characters (code points) rather than UTF-16 units. */
  codePoints?: boolean;
  /** `maxLength` is published to agents but not enforced. */
  advisoryLength?: boolean;
  /** A `pattern` that is enforced but not published. */
  checkPattern?: string;
};

export const object = (properties: Record<string, Schema>, required?: string[]): Schema =>
  ({ type: 'object', properties, ...(required ? { required } : {}), additionalProperties: false });
export const array = (items: Schema, minItems: number, maxItems: number): Schema => ({ type: 'array', items, minItems, maxItems });
export const string = (maxLength: number, more: Schema = {}): Schema => ({ type: 'string', ...more, maxLength });
export const boolean: Schema = { type: 'boolean' };
export const number: Schema = { type: 'number' };
export const choice = (values: readonly unknown[]): Schema => ({ enum: values });
export const integer = (minimum: number, maximum?: number): Schema => ({ type: 'integer', minimum, ...(maximum === undefined ? {} : { maximum }) });
export const id: Schema = { type: 'string', pattern: idPattern.source };
/** `schema`, with the text to give an agent when it is wrong. */
export const say = (message: string, schema: Schema): Schema => ({ ...schema, say: message });

const OURS = ['say', 'unknownSay', 'codePoints', 'advisoryLength', 'checkPattern'];
/** The JSON Schema agents see: `schema` without our own keywords, at any depth. */
export function publish(schema: Schema): Schema {
  return copy(schema) as Schema;
}
function copy(value: unknown, insideProperties = false): unknown {
  if (Array.isArray(value)) return value.map(item => copy(item));
  if (!record(value)) return value;
  // The keys of a `properties` map are argument names, so none of them is one of ours.
  const entries = Object.entries(value).filter(([key]) => insideProperties || !OURS.includes(key));
  return Object.fromEntries(entries.map(([key, item]) => [key, copy(item, !insideProperties && key === 'properties')]));
}

export type Problem = { path: string; say?: string | undefined; tooLarge?: 'items' | 'text'; limit?: number };
export const argumentMessage = (path: string, message: string) => `${path}: ${message}`;
type Options = {
  /** `given` visits the arguments in the order sent, like a write call; `declared` in the order the schema lists them, treating `undefined` as absent. */
  order: 'given' | 'declared';
  /** Only these top-level properties (and any argument the tool does not take). */
  only?: string[] | undefined;
};

/** The first thing wrong with `value`, or undefined when the schema accepts it. */
export function findProblem(schema: Schema, value: unknown, path: string, options: Options): Problem | undefined {
  const problem = check(schema, value, path, options);
  return problem && schema.say !== undefined ? { path, say: schema.say } : problem;
}

function check(schema: Schema, value: unknown, path: string, options: Options): Problem | undefined {
  const here: Problem = { path };
  const wrongType = (type: string): Problem => ({ path, say: `send ${type}` });
  if (schema.anyOf) return schema.anyOf.some(alternative => !findProblem(alternative, value, path, options)) ? undefined
    : { path, say: `send ${schema.anyOf.map(alternative => alternative.enum ? alternative.enum.map(String).join(' or ') : alternative.type ?? 'a valid value').join(' or ')}` };
  if (schema.enum && schema.enum.includes(value)) return;
  if (schema.enum && !schema.type) return { path, say: `use one of ${schema.enum.map(String).join(', ')}` };
  if (schema.type === 'object') {
    if (!record(value)) return wrongType('an object');
    const properties = schema.properties ?? {};
    const required = schema.required ?? [];
    if (options.order === 'given') {
      for (const key of required) if (!Object.hasOwn(value, key)) return { path: path + '/' + key, say: 'send this required field' };
      for (const [key, item] of Object.entries(value)) {
        const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
        const found = property ? findProblem(property, item, path + '/' + key, { order: 'given' })
          : schema.additionalProperties === false ? { path: path + '/' + key, say: schema.unknownSay ?? 'remove this unknown argument' } : undefined;
        if (found) return found;
      }
      return;
    }
    const unknown = schema.additionalProperties === false ? Object.keys(value).find(key => !Object.hasOwn(properties, key)) : undefined;
    if (unknown !== undefined) return { path: path + '/' + unknown, say: schema.unknownSay ?? 'remove this unknown argument' };
    for (const key of options.only ?? Object.keys(properties)) {
      const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
      if (!property) return { path: path + '/' + key, say: 'remove this unknown argument' };
      const item = value[key];
      const found = item === undefined ? required.includes(key) ? { path: path + '/' + key, say: property.say ?? 'send this required field' } : undefined
        : findProblem(property, item, path + '/' + key, { order: 'declared' });
      if (found) return found;
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return wrongType('an array');
    if (value.length < (schema.minItems ?? 0)) return { path, say: `send at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}` };
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return { path, tooLarge: 'items', limit: schema.maxItems };
    for (const [index, item] of value.entries()) {
      const found = findProblem(schema.items!, item, path + '/' + index, options);
      if (found) return found;
    }
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isSafeInteger(value)) ||
        value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity) || value >= (schema.exclusiveMaximum ?? Infinity)) {
      const upper = schema.exclusiveMaximum !== undefined ? `less than ${schema.exclusiveMaximum}`
        : schema.maximum !== undefined ? `${schema.maximum}` : undefined;
      const range = schema.minimum !== undefined && upper !== undefined ? ` from ${schema.minimum} to ${upper}`
        : schema.minimum !== undefined ? ` at least ${schema.minimum}` : schema.exclusiveMaximum !== undefined ? ` less than ${schema.exclusiveMaximum}`
          : upper !== undefined ? ` at most ${upper}` : '';
      return wrongType(`${schema.type === 'integer' ? 'an integer' : 'a number'}${range}`);
    }
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') return wrongType('true or false');
  } else if (schema.type === 'string') {
    if (typeof value !== 'string') return wrongType('a string');
    if ((schema.pattern && !new RegExp(schema.pattern).test(value)) ||
        (schema.checkPattern && !new RegExp(schema.checkPattern).test(value))) {
      const pattern = schema.pattern ?? schema.checkPattern;
      const expected = pattern === idPattern.source ? 'an ID starting with a letter or digit (up to 128; then letters, digits, _ . : -)'
        : pattern?.includes('transparent') ? '#RRGGBB or transparent' : pattern?.includes('#') ? '#RRGGBB' : `text matching /${pattern}/`;
      return { path, say: `send ${expected}` };
    }
    if (value.length < (schema.minLength ?? 0)) return { path, say: `send at least ${schema.minLength} character${schema.minLength === 1 ? '' : 's'}` };
    const max = schema.maxLength;
    if (max !== undefined && !schema.advisoryLength && (schema.codePoints ? [...value.slice(0, 2 * max + 2)].length : value.length) > max) {
      return { path, tooLarge: 'text', limit: max };
    }
  }
}
