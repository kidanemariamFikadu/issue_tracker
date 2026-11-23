import { Link, useParams, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { C, Page, Panel, focusRing } from '../components/design';
import { GuideView } from '../components/GuideView';
import { findGuide, headingIds } from '../content/guides';

function BackLink({ printable = false }: { printable?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 print:hidden">
      <Link
        to="/manuals"
        className={clsx('inline-block rounded text-sm font-medium', focusRing)}
        style={{ color: C.indigo }}
      >
        ← Back to manuals
      </Link>
      {printable && (
        // Prints the guide alone: the menus, the contents list and this bar are hidden by print styles.
        <button
          type="button"
          onClick={() => window.print()}
          className={clsx(
            'inline-flex items-center gap-2 rounded-full border border-[#E3E8EB] bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-900',
            focusRing,
          )}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5a1 1 0 0 1-1 1h-2M7 14h10v6H7z" />
          </svg>
          Print
        </button>
      )}
    </div>
  );
}

/** A built-in guide, rendered from code (see content/guides.tsx). */
export function GuidePage() {
  const { slug } = useParams();
  const guide = findGuide(slug);
  const [params, setParams] = useSearchParams();

  if (!guide) {
    return (
      <Page>
        <BackLink />
        <Panel title="Guide not found">
          <p className="text-sm text-slate-600">
            There is no guide at this address. It may have been renamed.{' '}
            <Link to="/manuals" className="font-medium underline">
              Go back to the manuals
            </Link>
            .
          </p>
        </Panel>
      </Page>
    );
  }

  const toc = headingIds(guide.blocks);
  // One chapter at a time on screen; the chosen one is kept in the address (?chapter=).
  const found = toc.findIndex((item) => item.id === params.get('chapter'));
  const index = found >= 0 ? found : 0;
  const active = toc[index]?.id ?? null;
  const open = (id: string) => {
    setParams(id === toc[0]?.id ? {} : { chapter: id }, { replace: true });
    window.scrollTo({ top: 0 });
  };

  return (
    <Page>
      <BackLink printable />
      <div className="lg:grid print:block lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-8">
        <nav
          aria-label="On this page"
          className="mb-5 print:hidden lg:sticky lg:top-6 lg:mb-0 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto"
        >
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
            On this page
          </p>
          <ul className="space-y-1 text-sm">
            {toc.map((item, index) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  aria-current={item.id === active ? 'true' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    open(item.id);
                  }}
                  className={clsx(
                    'flex gap-2 rounded px-1 py-0.5 hover:text-slate-900',
                    item.id === active ? 'font-semibold text-[#171717]' : 'text-slate-600',
                    focusRing,
                  )}
                >
                  <span className="w-5 shrink-0 text-right tabular-nums text-slate-400">
                    {index + 1}.
                  </span>
                  <span>{item.text}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <article className="min-w-0">
          <h1 className="text-3xl font-bold leading-[1.1] tracking-tight sm:text-[2.5rem]">
            {guide.title}
          </h1>
          <p className="mb-4 mt-3 text-[15px] text-slate-500">{guide.summary}</p>
          <GuideView guide={guide} chapter={index} />
          <ChapterPager toc={toc} active={active} onOpen={open} />
        </article>
      </div>
    </Page>
  );
}

/** Previous and next chapter, below the one being read, so a reader can step through in order. */
function ChapterPager({
  toc,
  active,
  onOpen,
}: {
  toc: { id: string; text: string }[];
  active: string | null;
  onOpen: (id: string) => void;
}) {
  const at = toc.findIndex((item) => item.id === active);
  const previous = at > 0 ? toc[at - 1] : undefined;
  const next = at >= 0 ? toc[at + 1] : undefined;
  if (!previous && !next) return null;
  const button = clsx(
    'flex min-w-0 flex-1 flex-col rounded-xl border border-[#E3E8EB] bg-white px-4 py-3 text-left text-sm transition hover:border-slate-300',
    focusRing,
  );
  return (
    <nav aria-label="Chapters" className="mt-10 flex gap-3 print:hidden">
      {previous ? (
        <button type="button" className={button} onClick={() => onOpen(previous.id)}>
          <span className="text-xs text-slate-500">← Previous chapter</span>
          <span className="truncate font-medium text-[#171717]">{previous.text}</span>
        </button>
      ) : (
        <span className="flex-1" />
      )}
      {next ? (
        <button type="button" className={clsx(button, 'items-end text-right')} onClick={() => onOpen(next.id)}>
          <span className="text-xs text-slate-500">Next chapter →</span>
          <span className="max-w-full truncate font-medium text-[#171717]">{next.text}</span>
        </button>
      ) : (
        <span className="flex-1" />
      )}
    </nav>
  );
}
