// Type-aware lint for src/ and tests/. Run with `npm run lint`. A failure names the rule; fix the code, not the rule.
// Existing violations carry an eslint-disable with a reason or are counted in eslint-suppressions.json; new code gets no exemption.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import noEmptyCatchCallback from './no-empty-catch-callback.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export default tseslint.config(
  { ignores: ['dist/**', 'proofs/**', 'node_modules/**', 'tools/**', 'public/**', '.frames/**', '.scratch/**', '.stryker-tmp/**', 'reports/**', 'test-results/**', 'playwright-report/**'] },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { project: [path.join(root, 'tsconfig.json')], tsconfigRootDir: root } },
    plugins: { '@typescript-eslint': tseslint.plugin, frames: { rules: { 'no-empty-catch-callback': noEmptyCatchCallback } } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      // An empty catch block or an empty .catch callback must say why it swallows the error, in a comment inside it.
      'no-empty': ['error', { allowEmptyCatch: false }],
      'frames/no-empty-catch-callback': 'error',
      // New code stays under 200 columns; existing longer lines are counted in eslint-suppressions.json.
      'max-len': ['error', { code: 200, ignoreUrls: true, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreRegExpLiterals: true }],
    },
  },
);
