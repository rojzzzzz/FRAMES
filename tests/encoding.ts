export type EncodingDamage = { path: string; line: number; problem: 'not UTF-8' | 'contains U+FFFD' };

const text = /\.(ts|tsx|mts|mjs|cjs|js|jsx|json|jsonl|md|css|html|svg|txt|yml|yaml|py|ps1|cmd)$|(^|\/)(\.gitignore|\.gitattributes|LICENSE)$/;
// .gitattributes keeps these byte for byte (-text): their bytes are the point, not the repo's own text.
const keptAsIs = /(^|\/)(fixtures|evidence|assets)\/|\.frames$/;

export const isCheckedForEncoding = (path: string) => text.test(path) && !keptAsIs.test(path);

const replacement = String.fromCharCode(0xfffd);

const lineAt = (bytes: Uint8Array, end: number) => bytes.subarray(0, end).reduce((lines, byte) => lines + (byte === 0x0a ? 1 : 0), 1);

export function findEncodingDamage(files: { path: string; bytes: Uint8Array }[]): EncodingDamage[] {
  const strict = new TextDecoder('utf-8', { fatal: true });
  return files.flatMap(({ path, bytes }): EncodingDamage[] => {
    let content: string;
    try { content = strict.decode(bytes); } catch {
      const valid = new TextDecoder().decode(bytes).indexOf(replacement);
      const end = new TextEncoder().encode(new TextDecoder().decode(bytes).slice(0, valid)).length;
      return [{ path, line: lineAt(bytes, end), problem: 'not UTF-8' }];
    }
    const at = content.indexOf(replacement);
    return at < 0 ? [] : [{ path, line: content.slice(0, at).split('\n').length, problem: 'contains U+FFFD' }];
  });
}
