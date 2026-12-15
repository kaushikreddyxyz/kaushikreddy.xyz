// HTTP, MCP and static WebMCP all use the same RE2 syntax. Never pass
// a visitor's expression to the native RegExp engine on the server.
export class InvalidPattern extends Error {}

export async function compilePattern(query: string, caseSensitive = false, wholeWord = false) {
  // Bound counted repetition before compilation, including nested repeats.
  // This deliberately overestimates expansion for independent repeats.
  let expansion = 1;
  for (const [, min, max] of query.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
    expansion *= Math.max(1, Number(max || min));
    if (expansion > 512) throw new InvalidPattern('Reduce the repetition counts in the regex.');
  }

  const { RE2JS } = await import('re2js');
  const boundary = String.raw`[^\p{L}\p{N}\p{M}_]`;
  const source = wholeWord ? `(?:^|${boundary})(?:${query})(?:$|${boundary})` : query;
  let pattern;
  try {
    pattern = RE2JS.compile(source, caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE);
  } catch {
    throw new InvalidPattern('Invalid RE2 pattern. Check the syntax and omit lookaround and backreferences.');
  }
  const size = pattern.programSize();
  if (size > 256) throw new InvalidPattern('Regex is too complex. Simplify the pattern.');
  if (pattern.test('')) throw new InvalidPattern('Use a regex that cannot match empty text.');

  // Count work instead of relying on timers to interrupt synchronous matches.
  // Only the first hit in each field is needed, regardless of the result limit.
  let remaining = Math.min(1_000_000, Math.floor(16_000_000 / size));
  return (text: string) => {
    if (!text) return;
    remaining -= text.length;
    if (remaining < 0) throw new InvalidPattern('Regex search budget exceeded. Filter by collection or tag, or simplify the pattern.');
    const match = pattern.matcher(text);
    if (!match.find() || match.end() === match.start()) return;
    const start = Math.max(0, match.start() - 70);
    const end = Math.min(text.length, match.end() + 90, start + 320);
    return (start ? '… ' : '') + text.slice(start, end).trim() + (end < text.length ? ' …' : '');
  };
}
