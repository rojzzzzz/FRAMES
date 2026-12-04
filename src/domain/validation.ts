/** JSON objects at the board and runtime boundaries, excluding null and arrays. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Stable IDs accepted by board commands and agent tool schemas. */
export const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
export const isId = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
