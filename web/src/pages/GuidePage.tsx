import { Link, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { C, Page, Panel, focusRing } from '../components/design';
import { GuideView } from '../components/GuideView';
import { findGuide, headingIds } from '../content/guides';

function BackLink() {
  return (
    <Link
      to="/manuals"
      className={clsx('inline-block rounded text-sm font-medium', focusRing)}
      style={{ color: C.indigo }}
    >
      ← Back to manuals
    </Link>
  );
}

/** A built-in guide, rendered from code (see content/guides.tsx). */
export function GuidePage() {
  const { slug } = useParams();
  const guide = findGuide(slug);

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

  return (
    <Page>
      <BackLink />
      <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-8">
        <nav
          aria-label="On this page"
          className="mb-5 lg:sticky lg:top-6 lg:mb-0 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto"
        >
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
            On this page
          </p>
          <ul className="space-y-1 text-sm">
            {toc.map((item) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(item.id)?.scrollIntoView({ block: 'start' });
                  }}
                  className={clsx(
                    'block rounded px-1 py-0.5 text-slate-600 hover:text-slate-900',
                    focusRing,
                  )}
                >
                  {item.text}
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
          <GuideView guide={guide} />
        </article>
      </div>
    </Page>
  );
}
