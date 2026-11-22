import { useState } from 'react';
import clsx from 'clsx';
import { focusRing } from './design';
import { headingIds, type Guide } from '../content/guides';

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[#E3E8EB] bg-slate-50">
      <div className="flex items-center justify-between border-b border-[#E3E8EB] px-3 py-1.5">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {language ?? 'code'}
        </span>
        <button
          type="button"
          onClick={copy}
          className={clsx(
            'rounded-full border border-[#E3E8EB] bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:text-slate-900',
            focusRing,
          )}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <span className="sr-only" role="status">
          {copied ? 'Copied to clipboard' : ''}
        </span>
      </div>
      <pre
        tabIndex={0}
        className={clsx('overflow-x-auto p-3 text-[13px] leading-relaxed', focusRing)}
        style={{ fontFamily: "ui-monospace, 'Geist Mono', SFMono-Regular, Menlo, monospace" }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** Renders a guide's blocks. No markdown: a handful of block types only. */
export function GuideView({ guide }: { guide: Guide }) {
  const ids = headingIds(guide.blocks);
  let headingIndex = 0;

  return (
    <div className="space-y-4 text-[15px] leading-relaxed text-slate-700">
      {guide.blocks.map((block, i) => {
        switch (block.type) {
          case 'heading': {
            const id = ids[headingIndex++]?.id;
            return (
              <h2
                key={i}
                id={id}
                className="scroll-mt-24 pt-4 text-xl font-bold tracking-tight text-[#171717]"
              >
                {block.text}
              </h2>
            );
          }
          case 'paragraph':
            return <p key={i}>{block.text}</p>;
          case 'steps':
            return (
              <ol key={i} className="list-decimal space-y-1.5 pl-6 marker:font-semibold">
                {block.items.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ol>
            );
          case 'bullets':
            return (
              <ul key={i} className="list-disc space-y-1.5 pl-6">
                {block.items.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            );
          case 'code':
            return <CodeBlock key={i} code={block.code} language={block.language} />;
          case 'note':
            return (
              <div
                key={i}
                role="note"
                className={clsx(
                  'rounded-xl border px-4 py-3 text-sm',
                  block.tone === 'warning'
                    ? 'border-orange-200 bg-orange-50 text-orange-900'
                    : 'border-secondary bg-secondary-soft text-[#171717]',
                )}
              >
                <strong>{block.tone === 'warning' ? 'Important: ' : 'Note: '}</strong>
                {block.text}
              </div>
            );
          case 'origin':
            return (
              <div
                key={i}
                role="note"
                className="break-words rounded-xl border border-secondary bg-secondary-soft px-4 py-3 text-sm text-[#171717]"
              >
                <strong>This tracker&rsquo;s address: </strong>
                <span className="font-mono">{window.location.origin}</span>
              </div>
            );
        }
      })}
    </div>
  );
}
