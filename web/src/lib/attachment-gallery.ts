import { kindOf } from './attachment-kind';
import type { AttachmentScope } from './api';
import type { Attachment, Comment } from './types';

/** An attachment together with the route that serves it (issue file or comment file). */
export type GalleryItem = Attachment & { scope: AttachmentScope };

/**
 * The files of one list in the order the page shows them: images, then videos,
 * then everything else. Purged files are left out - there is nothing to open.
 */
export function displayOrder<T extends Attachment>(attachments: T[]): T[] {
  const live = attachments.filter((a) => !a.purgedAt);
  const of = (kind: string) => live.filter((a) => kindOf(a.mimeType) === kind);
  const others = live.filter((a) => !['image', 'video'].includes(kindOf(a.mimeType)));
  return [...of('image'), ...of('video'), ...others];
}

/**
 * FR-1.7 - everything the viewer can step through on an issue: the issue's own
 * files first, then each comment's files in thread order. A removed comment
 * has no files, so it contributes none.
 */
export function buildGallery(
  issueFiles: Attachment[],
  comments: Pick<Comment, 'removed' | 'attachments'>[],
): GalleryItem[] {
  return [
    ...displayOrder(issueFiles).map((a) => ({ ...a, scope: 'issue' as const })),
    ...comments.flatMap((c) =>
      c.removed ? [] : displayOrder(c.attachments).map((a) => ({ ...a, scope: 'comment' as const })),
    ),
  ];
}
