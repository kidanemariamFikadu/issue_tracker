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
