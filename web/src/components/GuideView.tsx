import { useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { focusRing } from './design';
import { headingIds, readingMinutes, type Guide, type GuideBlock } from '../content/guides';

const LINE = 'border-[#E3E8EB]';
const MONO = { fontFamily: "ui-monospace, 'Geist Mono', SFMono-Regular, Menlo, monospace" };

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
    <div className={clsx('overflow-hidden rounded-xl border bg-slate-50 text-[#171717]', LINE)}>
      <div className={clsx('flex items-center justify-between border-b px-3 py-1.5', LINE)}>
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {language ?? 'code'}
        </span>
        <button
          type="button"
          onClick={copy}
          className={clsx(
            'rounded-full border bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:text-slate-900',
            LINE,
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
        className={clsx('relative overflow-x-auto p-3 text-[13px] leading-relaxed', focusRing)}
        style={MONO}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** A small card shell used by the richer blocks. */
function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={clsx('rounded-xl border bg-white p-4 text-[#171717]', LINE, className)}>
      {children}
    </div>
  );
}

function NumberBadge({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs text-primary-fg"
    >
      {n}
    </span>
  );
}

function Table({
  caption,
  headers,
  rows,
  mono,
}: {
  caption: string;
  headers: string[];
  rows: string[][];
  mono?: number[];
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={caption}
      className={clsx('relative overflow-x-auto rounded-xl border bg-white text-[#171717]', LINE, focusRing)}
    >
      <table className="w-full min-w-[480px] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className={clsx('border-b bg-slate-50', LINE)}>
            {headers.map((head) => (
              <th key={head} scope="col" className="px-3 py-2 align-bottom font-semibold">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className={clsx('border-b last:border-b-0', LINE)}>
              {row.map((cell, c) => {
                const content =
                  cell === '@yes' ? (
                    <>
                      <span aria-hidden="true" className="font-bold text-primary">
                        ✓
                      </span>
                      <span className="sr-only">Yes</span>
                    </>
                  ) : cell === '@no' ? (
                    <>
                      <span aria-hidden="true" className="text-slate-400">
                        —
                      </span>
                      <span className="sr-only">No</span>
                    </>
                  ) : (
                    cell
                  );
                const isMono = mono?.includes(c) ?? false;
                const className = clsx(
                  'px-3 py-2 align-top',
                  (cell === '@yes' || cell === '@no') && 'text-center',
                  isMono && 'break-words text-[13px]',
                );
                const style = isMono ? MONO : undefined;
                return c === 0 ? (
                  <th key={c} scope="row" className={clsx(className, 'font-medium')} style={style}>
                    {content}
                  </th>
                ) : (
                  <td key={c} className={className} style={style}>
                    {content}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STATUS_NODES = ['Open', 'In Progress', 'Resolved', 'Closed'];
const STATUS_LINKS = ['Developer or admin', 'Developer or admin', 'Automatic after 14 days, or staff'];

/** The lifecycle of FR-2.5 drawn with boxes; the table after it says the same in words. */
function StatusFlow() {
  return (
    <figure
      role="group"
      aria-label="Status flow: Open to In Progress to Resolved to Closed. Staff can also close an Open or In Progress issue directly. A Resolved issue can be reopened. The table that follows lists every move and who may make it."
      className={clsx('rounded-xl border bg-white p-4 text-[#171717]', LINE)}
    >
      <div
        aria-hidden="true"
        className="flex flex-col items-stretch gap-1 sm:flex-row sm:flex-wrap sm:items-center"
      >
        {STATUS_NODES.map((node, i) => (
          <div key={node} className="flex flex-col items-stretch gap-1 sm:flex-row sm:items-center">
            <div
              className={clsx(
                'rounded-xl border-2 px-4 py-2 text-center font-semibold',
                node === 'Closed'
                  ? 'border-slate-300 bg-slate-100'
                  : 'border-secondary bg-secondary-soft',
              )}
            >
              {node}
            </div>
            {i < STATUS_LINKS.length && (
              <div className="flex flex-col items-center px-1 text-xs text-slate-600 sm:w-28">
                <span className="text-lg font-bold leading-none text-primary sm:hidden">↓</span>
                <span className="hidden text-lg font-bold leading-none text-primary sm:inline">→</span>
                <span className="text-center">{STATUS_LINKS[i]}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <ul
        aria-hidden="true"
        className={clsx('mt-4 space-y-1 border-t pt-3 text-sm text-slate-700', LINE)}
      >
        <li>
          <strong className="text-primary">Reopen:</strong> Resolved back to Open. The reporter may do it
          within 14 days of resolution; developers and admins may do it too.
        </li>
        <li>
          <strong className="text-primary">Pick back up:</strong> In Progress back to Open (developer or
          admin).
        </li>
        <li>
          <strong className="text-primary">Shortcut to Closed:</strong> an Open or In Progress issue can be
          closed straight away, for example a duplicate (developer or admin).
        </li>
        <li>
          <strong>Not allowed:</strong> Open straight to Resolved, and anything out of Closed.
        </li>
      </ul>
    </figure>
  );
}

function Sequence({ actors, messages }: Extract<GuideBlock, { type: 'sequence' }>) {
  const label = (id: string) => actors.find((a) => a.id === id)?.label ?? id;
  return (
    <div className="space-y-3">
      <ul className="grid gap-2 sm:grid-cols-2">
        {actors.map((actor) => (
          <li key={actor.id}>
            <Card className="h-full !p-3">
              <p className="font-semibold">{actor.label}</p>
              <p className="text-sm text-slate-700">{actor.detail}</p>
              <p
                className={clsx(
                  'mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold',
                  actor.secret ? 'bg-primary text-primary-fg' : 'bg-slate-100 text-slate-700',
                )}
              >
                {actor.secret ? 'Holds the secret' : 'Never sees the secret'}
              </p>
            </Card>
          </li>
        ))}
      </ul>
      <ol className="space-y-2">
        {messages.map((m, i) => (
          <li key={i}>
            <Card className="!p-3">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                <NumberBadge n={i + 1} />
                <span className="sr-only">Step {i + 1}. </span>
                <span>{label(m.from)}</span>
                <span aria-label="sends to" className="text-primary">
                  →
                </span>
                <span>{label(m.to)}</span>
              </p>
              <p className="mt-1 text-sm text-slate-700">{m.text}</p>
            </Card>
          </li>
        ))}
      </ol>
    </div>
  );
}

function calloutClasses(tone: 'note' | 'warning' | 'success') {
  if (tone === 'warning') return 'border-orange-200 bg-orange-50 text-orange-900';
  if (tone === 'success') return 'border-green-200 bg-green-50 text-green-900';
  return 'border-secondary bg-secondary-soft text-[#171717]';
}

function renderBlock(block: GuideBlock, i: number, guide: Guide, headingId?: string): ReactNode {
  switch (block.type) {
    case 'heading':
      return (
        <h2
          key={i}
          id={headingId}
          className="scroll-mt-24 pt-6 text-xl font-bold tracking-tight text-[#171717]"
        >
          {block.text}
        </h2>
      );
    case 'subheading':
      return (
        <h3 key={i} className="pt-2 text-base font-semibold text-[#171717]">
          {block.text}
        </h3>
      );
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
          className={clsx('rounded-xl border px-4 py-3 text-sm', calloutClasses(block.tone))}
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
    case 'startHere':
      return (
        <section
          key={i}
          aria-label="Start here"
          className="rounded-xl border-2 border-secondary bg-secondary-soft p-4 text-[#171717]"
        >
          <p className="text-sm font-bold uppercase tracking-wide text-primary">Start here</p>
          <dl className="mt-2 space-y-2 text-sm">
            <div>
              <dt className="font-semibold">Who this is for</dt>
              <dd>{block.who}</dd>
            </div>
            <div>
              <dt className="font-semibold">After reading you will be able to</dt>
              <dd>
                <ul className="list-disc space-y-0.5 pl-5">
                  {block.outcomes.map((o, j) => (
                    <li key={j}>{o}</li>
                  ))}
                </ul>
              </dd>
            </div>
            <div>
              <dt className="font-semibold">Reading time</dt>
              <dd>
                About {readingMinutes(guide)} minutes (estimated from the word count, not counting code).
              </dd>
            </div>
          </dl>
        </section>
      );
    case 'inShort':
      return (
        <p
          key={i}
          className="rounded-lg border-l-4 border-primary bg-slate-50 px-3 py-2 text-sm text-[#171717]"
        >
          <strong>In short: </strong>
          {block.text}
        </p>
      );
    case 'statusFlow':
      return <StatusFlow key={i} />;
    case 'table':
      return (
        <Table
          key={i}
          caption={block.caption}
          headers={block.headers}
          rows={block.rows}
          mono={block.mono}
        />
      );
    case 'story':
      return (
        <ol key={i} className="space-y-3">
          {block.items.map((item, j) => (
            <li key={j}>
              <Card>
                <p className="flex items-start gap-2 font-semibold">
                  <NumberBadge n={j + 1} />
                  <span className="min-w-0">
                    <span className="sr-only">Step {j + 1}. </span>
                    {item.title}
                  </span>
                </p>
                <dl className="mt-2 space-y-1 text-sm">
                  <div>
                    <dt className="inline font-semibold">Who acts: </dt>
                    <dd className="inline">{item.who}</dd>
                  </div>
                  <div>
                    <dt className="inline font-semibold">What happens: </dt>
                    <dd className="inline">{item.sees}</dd>
                  </div>
                  <div>
                    <dt className="inline font-semibold">Who is notified: </dt>
                    <dd className="inline">{item.notified}</dd>
                  </div>
                </dl>
              </Card>
            </li>
          ))}
        </ol>
      );
    case 'compare':
      return (
        <div key={i} className="space-y-3">
          {block.items.map((item, j) => (
            <Card key={j}>
              <p className="font-semibold">{item.field}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900">
                  <p className="font-semibold">Weak</p>
                  <p className="whitespace-pre-line">{item.weak}</p>
                </div>
                <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
                  <p className="font-semibold">Strong</p>
                  <p className="whitespace-pre-line">{item.strong}</p>
                </div>
              </div>
              <p className="mt-2 text-sm text-slate-700">
                <strong>Why: </strong>
                {item.why}
              </p>
            </Card>
          ))}
        </div>
      );
    case 'glossary':
      return (
        <dl
          key={i}
          className={clsx('divide-y divide-[#E3E8EB] rounded-xl border bg-white text-[#171717]', LINE)}
        >
          {block.items.map((item) => (
            <div key={item.term} className="px-4 py-2.5">
              <dt className="font-semibold">{item.term}</dt>
              <dd className="text-sm text-slate-700">{item.def}</dd>
            </div>
          ))}
        </dl>
      );
    case 'faq':
      return (
        <div key={i} className="space-y-2">
          {block.items.map((item) => (
            <details
              key={item.q}
              className={clsx('group rounded-xl border bg-white text-[#171717]', LINE)}
            >
              <summary
                className={clsx(
                  'cursor-pointer list-none rounded-xl px-4 py-3 font-semibold marker:content-none',
                  focusRing,
                )}
              >
                <span aria-hidden="true" className="mr-2 text-primary group-open:hidden">
                  +
                </span>
                <span aria-hidden="true" className="mr-2 hidden text-primary group-open:inline">
                  −
                </span>
                {item.q}
              </summary>
              <p className="px-4 pb-3 text-sm text-slate-700">{item.a}</p>
            </details>
          ))}
        </div>
      );
    case 'callout':
      return (
        <section
          key={i}
          aria-label={block.title}
          className={clsx('rounded-xl border px-4 py-3 text-sm', calloutClasses(block.tone))}
        >
          <p className="font-bold">{block.title}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {block.items.map((item, j) => (
              <li key={j}>{item}</li>
            ))}
          </ul>
        </section>
      );
    case 'walkthrough':
      return (
        <ol key={i} className="space-y-3">
          {block.items.map((item, j) => (
            <li key={j}>
              <Card className="space-y-2">
                <p className="flex items-start gap-2 font-semibold">
                  <NumberBadge n={j + 1} />
                  <span className="min-w-0">
                    <span className="sr-only">Step {j + 1}. </span>
                    {item.title}
                  </span>
                </p>
                <p className="text-sm">{item.text}</p>
                {item.code && <CodeBlock code={item.code} language={item.language} />}
                <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900">
                  <strong>How to know it worked: </strong>
                  {item.check}
                </p>
              </Card>
            </li>
          ))}
        </ol>
      );
    case 'sequence':
      return <Sequence key={i} actors={block.actors} messages={block.messages} type="sequence" />;
  }
}

/** Renders a guide's blocks. No markdown: a fixed set of block types only. */
export function GuideView({ guide, chapter }: { guide: Guide; chapter?: number }) {
  const ids = headingIds(guide.blocks);
  let headingIndex = 0;
  let chapterAt = 0;

  return (
    <div className="min-w-0 space-y-4 text-[15px] leading-relaxed text-slate-700">
      {guide.blocks.map((block, i) => {
        // Blocks before the first heading (the introduction) belong to the first chapter.
        if (block.type === 'heading') chapterAt = headingIndex;
        const rendered = renderBlock(
          block,
          i,
          guide,
          block.type === 'heading' ? ids[headingIndex++]?.id : undefined,
        );
        // On screen only the chapter being read shows; printing shows them all.
        const shown = chapter === undefined || chapter === chapterAt;
        return (
          <div key={i} className={shown ? undefined : 'hidden print:block'}>
            {rendered}
          </div>
        );
      })}
    </div>
  );
}
