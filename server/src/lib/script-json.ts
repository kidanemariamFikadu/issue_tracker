/**
 * Serialises a value for embedding inside an inline <script> block.
 *
 * `JSON.stringify` alone is not safe there: a string containing `</script>`
 * ends the block early, `<!--` can switch the parser into a comment state, and
 * U+2028 / U+2029 were illegal in JavaScript string literals before ES2019.
 * Escaping `<`, `>`, `&` and the two separators as \uXXXX keeps the output
 * valid JSON (so `JSON.parse` returns the original) and valid JavaScript, while
 * making it impossible for the data to contain markup.
 */
export function jsonForScript(value: unknown): string {
  return (JSON.stringify(value) ?? 'null').replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Escapes text for an HTML attribute value or element body. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
