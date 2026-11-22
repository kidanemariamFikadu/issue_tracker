import { attachmentUrl, commentAttachmentUrl } from '../lib/api';
import { formatBytes } from './ui';
import type { Attachment } from '../lib/types';

/**
 * NFR-3 - files come from the authenticated route, images and videos inline,
 * PDFs and logs as downloads. NFR-7 - a purged file shows its retention notice
 * rather than a broken link.
 */
export function AttachmentList({
  attachments,
  scope = 'issue',
}: {
  attachments: Attachment[];
  scope?: 'issue' | 'comment';
}) {
  if (attachments.length === 0) return null;

  const urlFor = (id: string) =>
    scope === 'issue' ? attachmentUrl(id) : commentAttachmentUrl(id);

  const images = attachments.filter((a) => !a.purgedAt && a.mimeType.startsWith('image/'));
  const videos = attachments.filter((a) => !a.purgedAt && a.mimeType.startsWith('video/'));
  const others = attachments.filter(
    (a) => a.purgedAt || (!a.mimeType.startsWith('image/') && !a.mimeType.startsWith('video/')),
  );

  return (
    <div className="space-y-3">
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {images.map((attachment) => (
            <li key={attachment.id}>
              <a
                href={urlFor(attachment.id)}
                target="_blank"
                rel="noreferrer"
                className="group block overflow-hidden rounded-xl border border-[#E3E8EB]"
                title={attachment.originalName}
              >
                <img
                  src={urlFor(attachment.id)}
                  alt={attachment.originalName}
                  loading="lazy"
                  className="h-28 w-full bg-slate-100 object-cover transition group-hover:opacity-90"
                />
                <span className="block truncate px-2 py-1 text-xs text-slate-600">
                  {attachment.originalName}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {videos.map((attachment) => (
        <figure key={attachment.id} className="overflow-hidden rounded-xl border border-[#E3E8EB]">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video controls preload="metadata" className="w-full bg-black">
            <source src={urlFor(attachment.id)} type={attachment.mimeType} />
          </video>
          <figcaption className="px-2 py-1 text-xs text-slate-600">
            {attachment.originalName} · {formatBytes(attachment.sizeBytes)}
          </figcaption>
        </figure>
      ))}

      {others.length > 0 && (
        <ul className="divide-y divide-[#E3E8EB] rounded-xl border border-[#E3E8EB]">
          {others.map((attachment) => (
            <li key={attachment.id} className="flex items-center gap-3 px-3 py-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-[0.6rem] font-semibold uppercase text-slate-500">
                {attachment.originalName.split('.').pop()?.slice(0, 4)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-slate-800">
                  {attachment.originalName}
                </span>
                <span className="block text-xs text-slate-500">
                  {formatBytes(attachment.sizeBytes)}
                </span>
              </span>
              {attachment.purgedAt ? (
                <span className="text-xs italic text-slate-500">
                  File removed after retention period
                </span>
              ) : (
                <a
                  href={urlFor(attachment.id)}
                  className="rounded-full px-3 py-1 text-xs font-medium text-secondary hover:bg-secondary-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
                >
                  Download
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
