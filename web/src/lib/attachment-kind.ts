/** How the viewer presents an attachment, decided from its MIME type alone. */
export type AttachmentKind = 'image' | 'video' | 'pdf' | 'text' | 'other';

export function kindOf(mimeType: string): AttachmentKind {
  const type = mimeType.split(';')[0]!.trim().toLowerCase();
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type === 'application/pdf') return 'pdf';
  if (type === 'text/plain') return 'text';
  return 'other';
}

/**
 * Keep at most `maxBytes` of a list of chunks. Returns the kept bytes and
 * whether anything was dropped. Pure, so the 1 MB cap is testable.
 */
export function capText(
  chunks: Uint8Array[],
  maxBytes: number,
): { bytes: Uint8Array; truncated: boolean } {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const size = Math.min(total, maxBytes);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= size) break;
    const part = chunk.subarray(0, size - offset);
    bytes.set(part, offset);
    offset += part.length;
  }
  return { bytes, truncated: total > maxBytes };
}

/**
 * FR-1.2 - the first few lines of a text log, for the preview before upload.
 * Only the head of the file is read (see `PREVIEW_BYTES`), control characters
 * other than tab are dropped, and the result is shown as React text, never HTML.
 */
export const PREVIEW_BYTES = 2048;

export function firstLines(text: string, maxLines = 3, maxChars = 120): string[] {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .split(/\r?\n/)
    .map((line) => (line.length > maxChars ? `${line.slice(0, maxChars)}…` : line))
    .filter((line) => line.trim() !== '')
    .slice(0, maxLines);
}

/** What a picked file is, from its type or - for logs that arrive with none - its name. */
export function pickedKind(file: { type: string; name: string }): AttachmentKind {
  const byType = kindOf(file.type);
  if (byType !== 'other') return byType;
  return /\.(txt|log)$/i.test(file.name) ? 'text' : 'other';
}
