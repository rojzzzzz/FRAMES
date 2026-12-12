import { parseSync } from '@swc/core';

/** *_MESSAGE(S) names are the convention for exported user-facing copy. */
export function messageImports(source: string, filename = 'test.ts'): string[] {
  const errors: string[] = [];
  const file = parseSync(source, { syntax: 'typescript', tsx: filename.endsWith('.tsx') });
  for (const statement of file.body) {
    if (statement.type !== 'ImportDeclaration' || !/(?:^|\/)src\//.test(statement.source.value)) continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ImportSpecifier') continue;
      const name = (specifier.imported ?? specifier.local).value;
      if (/_MESSAGES?$/.test(name)) errors.push(name);
    }
  }
  // Member reads and destructuring cover namespace and dynamic imports too.
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const node = value as Record<string, unknown>;
    if (node['type'] === 'MemberExpression' || node['type'] === 'KeyValuePatternProperty' || node['type'] === 'AssignmentPatternProperty') {
      const property = (node['property'] ?? node['key']) as Record<string, unknown> | undefined;
      const expression = property?.['expression'] as Record<string, unknown> | undefined;
      const name = property?.['value'] ?? expression?.['value'];
      if (typeof name === 'string' && /_MESSAGES?$/.test(name)) errors.push(name);
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(file);
  return errors;
}
