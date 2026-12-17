import { useRef, useState } from 'react';
import { downloadUrl, type AttachmentScope } from '../lib/api';
import { kindOf } from '../lib/attachment-kind';
import { displayOrder, type GalleryItem } from '../lib/attachment-gallery';
import type { Attachment } from '../lib/types';
import { AttachmentAction } from './AttachmentAction';
import { AttachmentViewer } from './AttachmentViewer';
import { focusRing } from './design';
import { formatBytes } from './ui';

/**
 * NFR-3 - files come from the authenticated route. Every file can be viewed in
 * the viewer and downloaded. NFR-7 - a purged file shows its retention notice
 * rather than a broken link.
 */
export function AttachmentList({
  attachments,
  scope = 'issue',
  gallery,
}: {
  attachments: Attachment[];
  scope?: AttachmentScope;
  /** FR-1.7 - every file of the issue, issue and comments, in order; the viewer steps through all of them. */
  gallery?: GalleryItem[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  if (attachments.length === 0) return null;

  const live = attachments.filter((a) => !a.purgedAt);
  const images = live.filter((a) => kindOf(a.mimeType) === 'image');
  const videos = live.filter((a) => kindOf(a.mimeType) === 'video');
  const others = attachments.filter(
    (a) => a.purgedAt || !['image', 'video'].includes(kindOf(a.mimeType)),
  );
  // The viewer follows the order on screen: images, videos, then the rest - or, with a
  // gallery, every file of the issue so Previous and Next cross from the issue to its comments.
  const local = displayOrder(attachments).map((a) => ({ ...a, scope }));
  const ordered: GalleryItem[] =
    gallery && gallery.some((g) => g.id === openId) ? gallery : local;
  const openIndex = ordered.findIndex((a) => a.id === openId);

  const open = (id: string, event: React.MouseEvent<HTMLElement>) => {
    opener.current = event.currentTarget;
    setOpenId(id);
  };

  return (
    <div className="space-y-3">
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {images.map((attachment) => (
            <li key={attachment.id} className="overflow-hidden rounded-xl border border-[#E3E8EB]">
              <button
                type="button"
                onClick={(event) => open(attachment.id, event)}
                className={`group block w-full text-left ${focusRing}`}
                title={attachment.originalName}
                aria-label={`View ${attachment.originalName}`}
              >
                <img
                  src={downloadUrl(attachment.id, scope)}
                  alt=""
                  loading="lazy"
                  className="h-28 w-full bg-slate-100 object-cover transition group-hover:opacity-90"
                />
                <span className="block truncate px-2 pt-1 text-xs text-slate-600">
                  {attachment.originalName}
                </span>
              </button>
              <div className="flex gap-1 px-1 pb-1">
                <AttachmentAction onClick={(event) => open(attachment.id, event)}>
                  View
                </AttachmentAction>
                <AttachmentAction
                  href={downloadUrl(attachment.id, scope)}
                  download={attachment.originalName}
                >
                  Download
                </AttachmentAction>
              </div>
            </li>
          ))}
        </ul>
      )}

      {videos.map((attachment) => (
        <figure key={attachment.id} className="overflow-hidden rounded-xl border border-[#E3E8EB]">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video controls preload="metadata" className="w-full bg-black">
            <source src={downloadUrl(attachment.id, scope)} type={attachment.mimeType} />
          </video>
          <figcaption className="flex flex-wrap items-center gap-x-2 px-2 py-1 text-xs text-slate-600">
            <span className="min-w-0 flex-1 truncate">
              {attachment.originalName} · {formatBytes(attachment.sizeBytes)}
            </span>
            <AttachmentAction onClick={(event) => open(attachment.id, event)}>View</AttachmentAction>
            <AttachmentAction
              href={downloadUrl(attachment.id, scope)}
              download={attachment.originalName}
            >
              Download
            </AttachmentAction>
          </figcaption>
        </figure>
      ))}

      {others.length > 0 && (
        <ul className="divide-y divide-[#E3E8EB] rounded-xl border border-[#E3E8EB]">
          {others.map((attachment) => (
            <li key={attachment.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-[0.6rem] font-semibold uppercase text-slate-500">
                {attachment.originalName.split('.').pop()?.slice(0, 4)}
              </span>
              <span className="min-w-0 flex-1 basis-32">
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
                <span className="flex gap-1">
                  <AttachmentAction onClick={(event) => open(attachment.id, event)}>
                    View
                  </AttachmentAction>
                  <AttachmentAction
                    href={downloadUrl(attachment.id, scope)}
                    download={attachment.originalName}
                  >
                    Download
                  </AttachmentAction>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {openIndex >= 0 && (
        <AttachmentViewer
          items={ordered}
          index={openIndex}
          scope={scope}
          returnFocusTo={opener.current}
          onIndexChange={(i) => setOpenId(ordered[i]!.id)}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
