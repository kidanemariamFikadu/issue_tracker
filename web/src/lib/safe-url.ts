/** True only for an absolute http: or https: URL. Anything else must not become an href. */
export function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  // Reject whitespace and control characters outright; browsers strip them before
  // parsing, which is how "\tjavascript:" style tricks slip past naive checks.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f-\u009f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
