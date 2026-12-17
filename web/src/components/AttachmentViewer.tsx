import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { downloadUrl, viewUrl, type AttachmentScope as Scope } from '../lib/api';
import { capText, kindOf } from '../lib/attachment-kind';
import type { Attachment } from '../lib/types';
import { focusRing } from './design';
import { Alert, Spinner, formatBytes } from './ui';

const TEXT_CAP = 1024 * 1024;

const btn =
  'inline-flex items-center justify-center rounded-full border border-white/25 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40 ' +
  focusRing;

/**
 * An accessible modal for looking at an attachment. `items` are the non-purged
 * attachments in the order shown on screen, so Previous/Next follows the page.
 * Log text is untrusted: it is only ever rendered as React text nodes.
 */
export function AttachmentViewer({
  items,
  index,
  scope,
  onIndexChange,
  onClose,
  returnFocusTo,
}: {
  /** Each item may name its own route (issue or comment file), so one viewer can step through both. */
  items: (Attachment & { scope?: Scope })[];
  index: number;
  scope: Scope;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  returnFocusTo?: HTMLElement | null;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(
    returnFocusTo ?? (document.activeElement as HTMLElement | null),
  );
  const item = items[index];
  const itemScope = item?.scope ?? scope;
  const count = items.length;

  const go = useCallback(
    (delta: number) => {
      if (count < 2) return;
      onIndexChange((index + delta + count) % count);
    },
    [count, index, onIndexChange],
  );

  // Focus in, lock scroll, and give focus back on close.
  useEffect(() => {
    const previous = opener.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Tab') {
      const nodes = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input, select, textarea, iframe, video[controls], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (nodes.length === 0) {
        event.preventDefault();
        return;
      }
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      // Leave arrows alone inside the video controls and the scrolling text.
      const target = event.target as HTMLElement;
      if (target.closest('video, pre, input, textarea')) return;
      event.preventDefault();
      go(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }

  if (!item) return null;
  const titleId = 'attachment-viewer-title';

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-stretch justify-center bg-black/75 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex h-full w-full flex-col overflow-hidden bg-neutral-900 text-white focus:outline-none sm:h-auto sm:max-h-[94vh] sm:max-w-5xl sm:rounded-2xl"
      >
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/15 px-3 py-2">
          <div className="min-w-0 flex-1 basis-48">
            <h2 id={titleId} className="truncate text-sm font-semibold" title={item.originalName}>
              {item.originalName}
            </h2>
            <p className="text-xs text-white/70">
              {formatBytes(item.sizeBytes)} ·{' '}
              <span aria-live="polite">
                {index + 1} of {count}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className={btn}
              onClick={() => go(-1)}
              disabled={count < 2}
              aria-label="Previous attachment"
            >
              Previous
            </button>
            <button
              type="button"
              className={btn}
              onClick={() => go(1)}
              disabled={count < 2}
              aria-label="Next attachment"
            >
              Next
            </button>
            <a href={downloadUrl(item.id, itemScope)} download={item.originalName} className={btn}>
              Download
            </a>
            <a
              href={viewUrl(item.id, itemScope)}
              target="_blank"
              rel="noopener noreferrer"
              className={btn}
            >
              Open in new tab
            </a>
            <button type="button" className={btn} onClick={onClose} aria-label="Close viewer">
              Close
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">
          <ViewerBody key={item.id} item={item} scope={itemScope} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ViewerBody({ item, scope }: { item: Attachment; scope: Scope }) {
  const kind = kindOf(item.mimeType);
  const [actual, setActual] = useState(false);

  if (kind === 'image') {
    return (
      <div className="flex min-h-full flex-col">
        <div className="flex justify-end px-3 pt-2">
          <button
            type="button"
            className={btn}
            aria-pressed={actual}
            onClick={() => setActual((v) => !v)}
          >
            {actual ? 'Fit to screen' : '100%'}
          </button>
        </div>
        <div
          className={actual ? 'overflow-auto p-3' : 'flex flex-1 items-center justify-center p-3'}
        >
          <img
            src={viewUrl(item.id, scope)}
            alt={item.originalName}
            className={
              actual ? 'max-w-none' : 'max-h-[75vh] max-w-full object-contain sm:max-h-[78vh]'
            }
          />
        </div>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div className="flex items-center justify-center p-3">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video
          controls
          autoPlay={false}
          preload="metadata"
          className="max-h-[78vh] w-full bg-black"
        >
          <source src={downloadUrl(item.id, scope)} type={item.mimeType} />
        </video>
      </div>
    );
  }

  if (kind === 'pdf') {
    return (
      <div className="flex flex-col gap-2 p-3">
        <iframe
          title={item.originalName}
          src={viewUrl(item.id, scope)}
          className="min-h-[70vh] w-full rounded-lg bg-white"
        />
        <p className="text-xs text-white/70">
          Your browser cannot show this PDF here. Open in new tab or download.
        </p>
      </div>
    );
  }

  if (kind === 'text') return <TextBody item={item} scope={scope} />;

  return (
    <div className="space-y-3 p-6 text-sm">
      <p>This file type cannot be previewed.</p>
      <a href={downloadUrl(item.id, scope)} download={item.originalName} className={btn}>
        Download {item.originalName}
      </a>
    </div>
  );
}

type TextState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; text: string; truncated: boolean };

function TextBody({ item, scope }: { item: Attachment; scope: Scope }) {
  const [state, setState] = useState<TextState>({ status: 'loading' });
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(viewUrl(item.id, scope), {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!response.ok) {
          let message = `The file could not be loaded (${response.status}).`;
          try {
            const body = await response.json();
            if (body?.error?.message) message = String(body.error.message);
          } catch {
            /* keep the generic message */
          }
          setState({ status: 'error', message });
          return;
        }
        const chunks: Uint8Array[] = [];
        let received = 0;
        let truncated = false;
        const reader = response.body?.getReader();
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            if (received > TEXT_CAP) {
              truncated = true;
              await reader.cancel();
              break;
            }
          }
        } else {
          chunks.push(new Uint8Array(await response.arrayBuffer()));
        }
        const capped = capText(chunks, TEXT_CAP);
        setState({
          status: 'ready',
          text: new TextDecoder('utf-8').decode(capped.bytes),
          truncated: truncated || capped.truncated,
        });
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
        setState({
          status: 'error',
          message: 'Network error. Check your connection and try again.',
        });
      }
    })();
    return () => controller.abort();
  }, [item.id, scope]);

  if (state.status === 'loading') return <Spinner label="Loading file" />;
  if (state.status === 'error') {
    return (
      <div className="p-4 text-neutral-900">
        <Alert>{state.message}</Alert>
      </div>
    );
  }

  const text = state.text;
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btn}
          aria-pressed={wrap}
          onClick={() => setWrap((v) => !v)}
        >
          {wrap ? 'No wrap' : 'Wrap lines'}
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => {
            navigator.clipboard
              ?.writeText(text)
              .then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              })
              .catch(() => undefined);
          }}
        >
          Copy
        </button>
        <span role="status" className="text-xs text-white/70">
          {copied ? 'Copied' : ''}
        </span>
      </div>
      {state.truncated && (
        <p className="rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-900">
          Showing the first 1 MB. Download for the full file.
        </p>
      )}
      <pre
        tabIndex={0}
        aria-label={`Contents of ${item.originalName}`}
        className={`max-h-[65vh] overflow-auto rounded-lg bg-black/60 p-3 font-mono text-xs leading-relaxed ${
          wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
        } ${focusRing}`}
      >
        {text}
      </pre>
    </div>
  );
}
