import { useEffect, useMemo, useState } from 'react';
import { Alert, formatBytes } from './ui';
import { focusRing } from './design';

/**
 * FR-1.2 - up to 10 files: images (PNG, JPG, WebP, GIF), videos (MP4, WebM,
 * MOV), PDFs and text logs (.txt, .log); 10 MB per image, PDF or log, 50 MB per
 * video. Attachments are previewed before submission and can be removed
 * individually. The same limits are enforced on the server (GAP-10).
 */
export const MAX_FILES = 10;
const MB = 1024 * 1024;

const ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
  '.txt',
  '.log',
].join(',');

function limitFor(file: File): number {
  return file.type.startsWith('video/') ? 50 * MB : 10 * MB;
}

function isAllowed(file: File): boolean {
  const allowedTypes = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/pdf',
    'text/plain',
  ];
  if (allowedTypes.includes(file.type)) return true;
  // Logs often arrive with an empty or odd MIME type; fall back to the extension.
  return /\.(txt|log)$/i.test(file.name);
}

export function AttachmentPicker({
  files,
  onChange,
  existingCount = 0,
  label = 'Attachments',
  holder = 'an issue',
}: {
  files: File[];
  onChange: (files: File[]) => void;
  /** Files already on the record, which count towards the limit of 10. */
  existingCount?: number;
  label?: string;
  /** What holds the files, for the message when it is full. */
  holder?: string;
}) {
  const [rejected, setRejected] = useState<string[]>([]);

  // Object URLs for image previews, revoked when the selection changes.
  const previews = useMemo(
    () =>
      files.map((file) =>
        file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      ),
    [files],
  );

  useEffect(
    () => () => {
      previews.forEach((url) => url && URL.revokeObjectURL(url));
    },
    [previews],
  );

  const room = MAX_FILES - existingCount - files.length;

  const add = (incoming: FileList | null) => {
    if (!incoming) return;
    const problems: string[] = [];
    const accepted: File[] = [];

    for (const file of Array.from(incoming)) {
      if (!isAllowed(file)) {
        problems.push(`${file.name}: that file type is not accepted.`);
        continue;
      }
      if (file.size > limitFor(file)) {
        problems.push(
          `${file.name} is ${formatBytes(file.size)}; the limit for this type is ${
            limitFor(file) / MB
          } MB.`,
        );
        continue;
      }
      if (files.some((existing) => existing.name === file.name && existing.size === file.size)) {
        continue; // already picked
      }
      if (accepted.length >= room) {
        problems.push(`${file.name}: ${holder} can hold at most ${MAX_FILES} files.`);
        continue;
      }
      accepted.push(file);
    }

    setRejected(problems);
    if (accepted.length) onChange([...files, ...accepted]);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-semibold text-[#171717]">{label}</span>
        <span className="text-xs text-slate-500">
          {existingCount + files.length} of {MAX_FILES}
        </span>
      </div>

      <label
        className="flex cursor-pointer flex-col items-center justify-center rounded-[18px] border border-dashed border-[#E3E8EB] bg-slate-50/60 px-4 py-6 text-center transition hover:border-slate-400 hover:bg-slate-100/60"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          add(event.dataTransfer.files);
        }}
      >
        <input
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          disabled={room <= 0}
          onChange={(event) => {
            add(event.target.files);
            event.target.value = '';
          }}
        />
        <span className="text-sm font-medium text-slate-700">
          {room > 0 ? 'Choose files or drop them here' : 'Attachment limit reached'}
        </span>
        <span className="mt-1 text-xs text-slate-500">
          Screenshots, recordings, PDFs or logs. Images, PDFs and logs up to 10 MB; video up to
          50 MB.
        </span>
      </label>

      {rejected.length > 0 && (
        <Alert tone="warning" title="Some files were not added">
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {rejected.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Alert>
      )}

      {files.length > 0 && (
        <ul className="divide-y divide-[#E3E8EB] rounded-xl border border-[#E3E8EB]">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.size}`} className="flex items-center gap-3 px-3 py-2">
              {previews[index] ? (
                <img
                  src={previews[index]!}
                  alt=""
                  className="h-10 w-10 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-slate-100 text-[0.6rem] font-semibold uppercase text-slate-500">
                  {file.name.split('.').pop()?.slice(0, 4)}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-slate-800">{file.name}</span>
                <span className="block text-xs text-slate-500">{formatBytes(file.size)}</span>
              </span>
              <button
                type="button"
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                className={`rounded-full px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50 ${focusRing}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
