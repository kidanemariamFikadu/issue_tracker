import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { ApiError, api } from '../lib/api';
import { Alert, Button, Card, EmptyState, Field, Spinner, inputClass } from './ui';
import { Chip, focusRing } from './design';
import {
  CalendarEditor,
  ETHIOPIC_COUNT,
  GREGORIAN_COUNT,
  calendarLabel,
  monthNamesNote,
  monthsChanged,
  monthsFilled,
  monthsToForm,
  type CalendarInfo,
  type CalendarKind,
  type CalendarReference,
} from './CalendarEditor';

/* FR-12.12 - module languages. The server owns every rule (review gate, placeholder
 * check, who reviewed); this screen only edits text and asks for those transitions.
 * Nothing here fills in or translates text. */

type LanguageSummary = CalendarInfo & {
  code: string;
  name: string;
  nativeName: string;
  reviewed: boolean;
  rtl: boolean;
  translated: number;
  totalKeys: number;
  offeredInProduction: boolean;
  note: string | null;
  custom: boolean;
  edited: boolean;
  /** FR-8.6 - who checked the interface text and who checked the month names, kept apart. */
  reviewers?: { interface: Reviewer | null; calendar: Reviewer | null };
};

type Reviewer = { by: string | null; at: string };

function reviewerText(what: string, who: Reviewer | null | undefined): string {
  return who
    ? `${what}: checked by ${who.by ?? 'someone'} on ${new Date(who.at).toLocaleString()}`
    : `${what}: not reviewed`;
}

type LanguageListResponse = {
  languages: LanguageSummary[];
  totalKeys: number;
  warnings: string[];
  previewHint: string;
};

type Problem = { key: string; message: string };

type LanguageDetail = LanguageSummary & {
  strings: Record<string, string>;
  source: Record<string, string>;
  problems: Problem[];
  reference?: CalendarReference;
};

const LIST_KEY = ['admin', 'module-languages'];
const PATH = '/admin/module-languages';
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
const placeholders = (text: string): string[] =>
  [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ""))].sort();

const message = (caught: unknown) =>
  caught instanceof ApiError ? caught.message : 'That did not go through.';

function problemsFrom(caught: unknown): Problem[] {
  if (!(caught instanceof ApiError)) return [];
  const details = caught.details as { problems?: Problem[] } | undefined;
  return Array.isArray(details?.problems) ? details.problems : [];
}

/** Drops blanks: a blank translation means "fall back to English". */
function nonEmpty(strings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(strings)) if (value.trim() !== '') out[key] = value;
  return out;
}

const sameStrings = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

function StatusChips({ language }: { language: LanguageSummary }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {language.offeredInProduction && (
        <Chip className="border-transparent bg-[#dcfce7] text-[#166534]">Live in production</Chip>
      )}
      {!language.reviewed && (
        <Chip className="border-transparent bg-[#ffedd5] text-[#9a3412]">
          Draft - not shown to users
        </Chip>
      )}
      {language.reviewed && (
        <Chip className="border-transparent bg-[#e0e7ff] text-[#3730a3]">
          Reviewed{language.reviewers?.interface?.by ? ` by ${language.reviewers.interface.by}` : ''}
        </Chip>
      )}
      {language.reviewers?.calendar && (
        <Chip className="border-transparent bg-[#e0e7ff] text-[#3730a3]">
          Months checked{language.reviewers.calendar.by ? ` by ${language.reviewers.calendar.by}` : ''}
        </Chip>
      )}
      {language.custom && <Chip>Added by admin</Chip>}
      {language.edited && <Chip>Edited</Chip>}
    </div>
  );
}

function Coverage({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-slate-500">
        <span>Translated</span>
        <span>
          {done} / {total}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Translation coverage"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Panel: the list, or the editor when ?lang= is set
 * ------------------------------------------------------------------------- */

export function LanguagesPanel() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('lang');

  const select = (code: string | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (code) next.set('lang', code);
      else next.delete('lang');
      return next;
    });

  if (selected) return <LanguageEditor code={selected} onBack={() => select(null)} />;
  return <LanguageList onOpen={select} />;
}

function LanguageList({ onOpen }: { onOpen: (code: string) => void }) {
  const [adding, setAdding] = useState(false);

  const list = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api.get<LanguageListResponse>(PATH),
  });

  return (
    <div className="space-y-4">
      {list.isError && <Alert tone="error">{message(list.error)}</Alert>}
      {list.data && list.data.warnings.length > 0 && (
        <Alert tone="warning" title="Needs attention">
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {list.data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-500">
          Languages for the embedded reporting module. English is always available. A language
          stays hidden from real users until a native speaker has reviewed it.
        </p>
        <Button variant="primary" size="sm" onClick={() => setAdding((open) => !open)}>
          {adding ? 'Close' : 'Add language'}
        </Button>
      </div>

      {adding && (
        <AddLanguageForm
          onClose={() => setAdding(false)}
          onAdded={(code) => {
            setAdding(false);
            onOpen(code);
          }}
        />
      )}

      {list.isLoading ? (
        <Card>
          <Spinner label="Loading languages" />
        </Card>
      ) : (list.data?.languages ?? []).length === 0 ? (
        <Card>
          <EmptyState title="No languages besides English yet" />
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.data!.languages.map((language) => (
            <li key={language.code} className="rounded-[18px] border border-[#E3E8EB] bg-white p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold tracking-tight">{language.nativeName}</p>
                  <p className="truncate text-sm text-slate-500">
                    {language.name} · <span className="font-mono">{language.code}</span>
                  </p>
                </div>
                <Button size="sm" onClick={() => onOpen(language.code)}>
                  Open
                  <span className="sr-only"> {language.name}</span>
                </Button>
              </div>
              <div className="mt-4">
                <Coverage done={language.translated} total={language.totalKeys} />
              </div>
              <div className="mt-4">
                <StatusChips language={language} />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <Chip>Calendar: {calendarLabel(language.calendar)}</Chip>
                {monthNamesNote(language) && (
                  <span className="text-xs text-slate-500">{monthNamesNote(language)}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AddLanguageForm({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (code: string) => void;
}) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [nativeName, setNativeName] = useState('');
  const [rtl, setRtl] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api.post<LanguageSummary>(PATH, {
        code: code.trim(),
        name: name.trim(),
        nativeName: nativeName.trim(),
        rtl,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: LIST_KEY });
      onAdded(created.code);
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught : message(caught)),
  });

  const fields = error instanceof ApiError ? error.fieldErrors : {};
  const general =
    typeof error === 'string' ? error : error instanceof ApiError ? error.message : null;

  return (
    <Card title="Add a language">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          create.mutate();
        }}
      >
        {general && <Alert tone="error">{general}</Alert>}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Code" required hint="For example ar or pt-BR." error={fields.code}>
            <input
              className={`${inputClass} font-mono`}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              maxLength={12}
              required
            />
          </Field>
          <Field label="Name in English" required error={fields.name}>
            <input
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </Field>
          <Field label="Name in the language itself" required error={fields.nativeName}>
            <input
              className={inputClass}
              value={nativeName}
              onChange={(event) => setNativeName(event.target.value)}
              required
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={rtl}
            onChange={(event) => setRtl(event.target.checked)}
            className={clsx('h-4 w-4 rounded border-[#E3E8EB]', focusRing)}
          />
          Written right to left
        </label>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" size="sm" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add language'}
          </Button>
          <Button type="button" size="sm" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ---------------------------------------------------------------------------
 * Editor
 * ------------------------------------------------------------------------- */

function LanguageEditor({ code, onBack }: { code: string; onBack: () => void }) {
  const detail = useQuery({
    queryKey: [...LIST_KEY, code],
    queryFn: () => api.get<LanguageDetail>(`${PATH}/${encodeURIComponent(code)}`),
    // A background refetch must not replace what the admin is typing.
    refetchOnWindowFocus: false,
  });

  return (
    <div className="space-y-4">
      <div>
        <Button size="sm" onClick={onBack}>
          Back to languages
        </Button>
      </div>
      {detail.isLoading && (
        <Card>
          <Spinner label="Loading language" />
        </Card>
      )}
      {detail.isError && <Alert tone="error">{message(detail.error)}</Alert>}
      {detail.data && (
        <EditorBody key={`${code}:${detail.dataUpdatedAt}`} detail={detail.data} onGone={onBack} />
      )}
    </div>
  );
}

type Status = { tone: 'success' | 'error' | 'info'; text: string };

function EditorBody({ detail, onGone }: { detail: LanguageDetail; onGone: () => void }) {
  const queryClient = useQueryClient();
  const { code } = detail;

  const [name, setName] = useState(detail.name);
  const [nativeName, setNativeName] = useState(detail.nativeName);
  const [rtl, setRtl] = useState(detail.rtl);
  const [strings, setStrings] = useState<Record<string, string>>(detail.strings);
  const [calendar, setCalendar] = useState<CalendarKind>(detail.calendar);
  const [gregorian, setGregorian] = useState<string[]>(
    monthsToForm(detail.gregorianMonths, GREGORIAN_COUNT),
  );
  const [ethiopic, setEthiopic] = useState<string[]>(
    monthsToForm(detail.ethiopicMonths, ETHIOPIC_COUNT),
  );
  const [onlyUntranslated, setOnlyUntranslated] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [serverProblems, setServerProblems] = useState<Problem[]>(detail.problems ?? []);

  const keys = useMemo(() => Object.keys(detail.source), [detail.source]);

  const calendarDirty = calendar !== detail.calendar;
  const gregorianDirty = monthsChanged(gregorian, detail.gregorianMonths);
  const ethiopicDirty = monthsChanged(ethiopic, detail.ethiopicMonths);
  const monthsDirty = calendarDirty || gregorianDirty || ethiopicDirty;
  const stringsDirty = !sameStrings(nonEmpty(strings), nonEmpty(detail.strings));
  const metaDirty = name !== detail.name || nativeName !== detail.nativeName || rtl !== detail.rtl;
  const dirty = stringsDirty || metaDirty || monthsDirty;

  const rowProblem = (key: string): string | null => {
    const value = strings[key] ?? '';
    if (value.trim() === '') return null;
    const want = placeholders(detail.source[key] ?? "");
    const have = placeholders(value);
    if (want.join(',') === have.join(',')) return null;
    return `Placeholders must match the English text: ${
      want.length ? want.map((p) => `{${p}}`).join(' ') : 'none'
    }.`;
  };
  const brokenCount = keys.filter((key) => rowProblem(key)).length;
  const translatedNow = Object.keys(nonEmpty(strings)).length;

  const needle = search.trim().toLowerCase();
  const visible = keys.filter((key) => {
    if (onlyUntranslated && (strings[key] ?? '').trim() !== '') return false;
    if (!needle) return true;
    return (
      key.toLowerCase().includes(needle) ||
      (detail.source[key] ?? "").toLowerCase().includes(needle) ||
      (strings[key] ?? '').toLowerCase().includes(needle)
    );
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: LIST_KEY });

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        name: name.trim(),
        nativeName: nativeName.trim(),
        rtl,
        strings: nonEmpty(strings),
      };
      if (calendarDirty) body.calendar = calendar;
      if (gregorianDirty && monthsFilled(gregorian)) {
        body.gregorianMonths = gregorian.map((m) => m.trim());
      }
      if (ethiopicDirty && monthsFilled(ethiopic)) {
        body.ethiopicMonths = ethiopic.map((m) => m.trim());
      }
      return api.put<LanguageSummary & { reviewCleared: boolean }>(
        `${PATH}/${encodeURIComponent(code)}`,
        body,
      );
    },
    onSuccess: (result) => {
      setServerProblems([]);
      setStatus({
        tone: 'success',
        text: result.reviewCleared
          ? 'Saved. This language was marked reviewed before - it needs a new review before users see it.'
          : 'Saved.',
      });
      void refresh();
    },
    onError: (caught) => {
      setServerProblems(problemsFrom(caught));
      setStatus({ tone: 'error', text: message(caught) });
    },
  });

  const review = useMutation({
    mutationFn: (body: {
      reviewed?: boolean;
      ethiopicMonthsReviewed?: boolean;
      gregorianMonthsReviewed?: boolean;
    }) =>
      api.post<LanguageSummary>(`${PATH}/${encodeURIComponent(code)}/review`, body),
    onSuccess: (_result, body) => {
      setServerProblems([]);
      const monthFlag = body.ethiopicMonthsReviewed ?? body.gregorianMonthsReviewed;
      setStatus({
        tone: 'success',
        text:
          monthFlag !== undefined
            ? monthFlag
              ? 'Month names marked as reviewed.'
              : 'Month names review withdrawn.'
            : body.reviewed
              ? 'Marked as reviewed.'
              : 'Review withdrawn. The language is no longer shown to users.',
      });
      void refresh();
    },
    onError: (caught) => {
      setServerProblems(problemsFrom(caught));
      setStatus({ tone: 'error', text: message(caught) });
    },
  });

  const remove = useMutation({
    mutationFn: () => api.delete<void>(`${PATH}/${encodeURIComponent(code)}`),
    onSuccess: () => {
      void refresh();
      if (detail.custom) onGone();
      else setStatus({ tone: 'success', text: 'Reset to the original draft.' });
    },
    onError: (caught) => setStatus({ tone: 'error', text: message(caught) }),
  });

  const busy = save.isPending || review.isPending || remove.isPending;
  const previewUrl = `${window.location.origin}/api/embed/module?key=<PUBLIC_KEY>&lang=${code}&preview=1`;
  const canRemove = detail.custom || detail.edited;

  return (
    <div className="space-y-4">
      <Card
        title={
          <div>
            <h2 className="text-base font-bold tracking-tight">
              {detail.nativeName}{' '}
              <span className="font-normal text-slate-500">({detail.name})</span>
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">{code}</p>
          </div>
        }
        action={<StatusChips language={detail} />}
      >
        <div className="space-y-4">
          <div aria-live="polite" aria-atomic="true">
            {status && <Alert tone={status.tone}>{status.text}</Alert>}
          </div>
          {detail.note && <Alert tone="info">{detail.note}</Alert>}
          {serverProblems.length > 0 && (
            <Alert tone="error" title="Some translations have problems">
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {serverProblems.map((problem) => (
                  <li key={`${problem.key}:${problem.message}`}>
                    <span className="font-mono text-xs">{problem.key}</span>: {problem.message}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name in English">
              <input
                className={inputClass}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label="Name in the language itself">
              <input
                className={inputClass}
                value={nativeName}
                onChange={(event) => setNativeName(event.target.value)}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={rtl}
              onChange={(event) => setRtl(event.target.checked)}
              className={clsx('h-4 w-4 rounded border-[#E3E8EB]', focusRing)}
            />
            Written right to left
          </label>
        </div>
      </Card>

      <Card title="Review">
        <div className="space-y-3 text-sm">
          <p className="text-slate-600">
            A native speaker should read this language on a phone, inside the module, before it
            goes live. Until it is marked reviewed it is never shown to real users. Marking it
            reviewed is recorded against your account, and saving any changed text withdraws it
            again.
          </p>
          <ul className="space-y-0.5 text-xs text-slate-600">
            <li>{reviewerText('Interface text', detail.reviewers?.interface)}</li>
            <li>{reviewerText('Month names', detail.reviewers?.calendar)}</li>
          </ul>
          <div>
            <p className="mb-1 text-xs font-semibold text-slate-700">Preview address</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-800">
                {previewUrl}
              </code>
              <CopyButton value={previewUrl} />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Replace <span className="font-mono">&lt;PUBLIC_KEY&gt;</span> with the{' '}
              <span className="font-mono">pk_...</span> public key of an application, shown on the
              Applications tab.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!detail.reviewed ? (
              <Button
                variant="primary"
                size="sm"
                disabled={busy || dirty || translatedNow === 0 || brokenCount > 0}
                onClick={() => review.mutate({ reviewed: true })}
              >
                Mark as reviewed
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={busy || dirty}
                onClick={() => review.mutate({ reviewed: false })}
              >
                Withdraw review
              </Button>
            )}
            {dirty && <span className="text-xs text-slate-500">Save your changes first.</span>}
            {!dirty && translatedNow === 0 && !detail.reviewed && (
              <span className="text-xs text-slate-500">There are no translations to review.</span>
            )}
          </div>
        </div>
      </Card>

      <CalendarEditor
        info={detail}
        reference={detail.reference}
        rtl={rtl}
        calendar={calendar}
        onCalendar={setCalendar}
        gregorian={gregorian}
        onGregorian={setGregorian}
        ethiopic={ethiopic}
        onEthiopic={setEthiopic}
        unsaved={dirty}
        busy={busy}
        onReview={(body) => review.mutate(body)}
      />

      <Card
        title="Translations"
        action={
          <span className="text-xs text-slate-500">
            {translatedNow} / {keys.length} translated
          </span>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-[12rem] flex-1">
              <span className="mb-1.5 block text-sm font-semibold">Search</span>
              <input
                type="search"
                className={inputClass}
                placeholder="Key or text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 pb-2.5 text-sm">
              <input
                type="checkbox"
                checked={onlyUntranslated}
                onChange={(event) => setOnlyUntranslated(event.target.checked)}
                className={clsx('h-4 w-4 rounded border-[#E3E8EB]', focusRing)}
              />
              Show only untranslated
            </label>
          </div>

          {visible.length === 0 ? (
            <EmptyState title="Nothing matches" />
          ) : (
            <ul className="divide-y divide-[#E3E8EB]">
              {visible.map((key) => {
                const problem = rowProblem(key);
                const english = detail.source[key] ?? "";
                const holders = placeholders(english);
                const id = `lang-${code}-${key}`;
                return (
                  <li key={key} className="grid gap-2 py-3 md:grid-cols-2 md:gap-4">
                    <div className="min-w-0">
                      <p className="break-all font-mono text-[11px] text-slate-400">{key}</p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-500">
                        {english}
                      </p>
                      {holders.length > 0 && (
                        <p className="mt-1 text-xs text-slate-500">
                          Keep:{' '}
                          {holders.map((p) => (
                            <code key={p} className="mr-1 rounded bg-slate-100 px-1 font-mono">
                              {`{${p}}`}
                            </code>
                          ))}
                        </p>
                      )}
                    </div>
                    <div className="min-w-0">
                      <label htmlFor={id} className="sr-only">
                        {`${detail.name} translation of ${key}`}
                      </label>
                      <textarea
                        id={id}
                        rows={2}
                        dir={rtl ? 'rtl' : undefined}
                        className={clsx(inputClass, problem && 'border-red-300')}
                        aria-invalid={problem ? true : undefined}
                        aria-describedby={problem ? `${id}-err` : undefined}
                        value={strings[key] ?? ''}
                        onChange={(event) =>
                          setStrings((current) => ({ ...current, [key]: event.target.value }))
                        }
                      />
                      {problem && (
                        <p id={`${id}-err`} className="mt-1 text-xs font-medium text-[#e11d48]">
                          {problem}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center gap-3 rounded-b-[18px] border-t border-[#E3E8EB] bg-white px-5 py-3">
            <Button
              variant="primary"
              disabled={
                busy ||
                !dirty ||
                brokenCount > 0 ||
                name.trim() === '' ||
                nativeName.trim() === ''
              }
              onClick={() => {
                setStatus(null);
                save.mutate();
              }}
            >
              {save.isPending ? 'Saving…' : 'Save changes'}
            </Button>
            <span className="text-xs text-slate-500" aria-live="polite">
              {brokenCount > 0
                ? `${brokenCount} translation${brokenCount === 1 ? ' has' : 's have'} placeholders that do not match English.`
                : dirty
                  ? 'You have unsaved changes.'
                  : 'No unsaved changes.'}
            </span>
          </div>
        </div>
      </Card>

      {canRemove && (
        <Card title={detail.custom ? 'Remove language' : 'Reset to draft'}>
          <p className="mb-3 text-sm text-slate-600">
            {detail.custom
              ? 'This language was added by an administrator. Removing it deletes all of its translations and it disappears from the module.'
              : 'This discards every change saved here and returns the language to its original draft. It will need reviewing again.'}
          </p>
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => {
              const text = detail.custom
                ? `Remove ${detail.name} (${code}) and all of its translations? This cannot be undone.`
                : `Reset ${detail.name} (${code}) to its original draft? Your saved changes will be lost.`;
              if (window.confirm(text)) remove.mutate();
            }}
          >
            {detail.custom ? 'Remove language' : 'Reset to draft'}
          </Button>
        </Card>
      )}
    </div>
  );
}
