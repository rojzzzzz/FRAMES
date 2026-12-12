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
  if (schema.anyOf) return schema.anyOf.some(alternative => !findProblem(alternative, value, path, options)) ? undefined : here;
  if (schema.enum && schema.enum.includes(value)) return;
  if (schema.enum && !schema.type) return here;
  if (schema.type === 'object') {
    if (!record(value)) return here;
    const properties = schema.properties ?? {};
    const required = schema.required ?? [];
    if (options.order === 'given') {
      for (const key of required) if (!Object.hasOwn(value, key)) return { path: path + '/' + key };
      for (const [key, item] of Object.entries(value)) {
        const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
        const found = property ? findProblem(property, item, path + '/' + key, { order: 'given' })
          : schema.additionalProperties === false ? { path: path + '/' + key } : undefined;
        if (found) return found;
      }
      return;
    }
    const unknown = schema.additionalProperties === false ? Object.keys(value).find(key => !Object.hasOwn(properties, key)) : undefined;
    if (unknown !== undefined) return { path: path + '/' + unknown, say: schema.unknownSay };
    for (const key of options.only ?? Object.keys(properties)) {
      const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
      if (!property) return { path: path + '/' + key };
      const item = value[key];
      const found = item === undefined ? required.includes(key) ? { path: path + '/' + key, say: property.say } : undefined
        : findProblem(property, item, path + '/' + key, { order: 'declared' });
      if (found) return found;
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems ?? 0)) return here;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return { path, tooLarge: 'items', limit: schema.maxItems };
    for (const [index, item] of value.entries()) {
      const found = findProblem(schema.items!, item, path + '/' + index, options);
      if (found) return found;
    }
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isSafeInteger(value)) ||
        value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity) || value >= (schema.exclusiveMaximum ?? Infinity)) return here;
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') return here;
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || (schema.pattern && !new RegExp(schema.pattern).test(value)) ||
        (schema.checkPattern && !new RegExp(schema.checkPattern).test(value))) return here;
    if (value.length < (schema.minLength ?? 0)) return here;
    const max = schema.maxLength;
    if (max !== undefined && !schema.advisoryLength && (schema.codePoints ? [...value.slice(0, 2 * max + 2)].length : value.length) > max) {
      return { path, tooLarge: 'text', limit: max };
    }
  }
}
