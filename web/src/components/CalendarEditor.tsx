import type { ReactNode } from 'react';
import clsx from 'clsx';
import { Button, Card, inputClass } from './ui';
import { Chip } from './design';

/* FR-12.12 / Q17 - calendar choice and month names, for every language. The server owns
 * the review gate; this card only edits names and asks for review transitions. Reference
 * names are labels for the translator, never values: no input is ever pre-filled. */

export type CalendarKind = 'gregorian' | 'ethiopic';

export type CalendarInfo = {
  calendar: CalendarKind;
  calendarIsDefault: boolean;
  gregorianMonths: string[] | null;
  gregorianMonthsReviewed: boolean;
  gregorianNamesInProduction: boolean;
  ethiopicMonths: string[] | null;
  ethiopicMonthsReviewed: boolean;
  ethiopicDatesInProduction: boolean;
};

export type CalendarReference = { gregorianMonths: string[]; ethiopicMonths: string[] };

export const GREGORIAN_COUNT = 12;
export const ETHIOPIC_COUNT = 13;

/** Pads or trims a saved list to the editing shape: always `count` strings. */
export const monthsToForm = (saved: string[] | null | undefined, count: number): string[] =>
  Array.from({ length: count }, (_, i) => saved?.[i] ?? '');

export const monthsFilled = (months: string[]) => months.every((m) => m.trim() !== '');
export const monthsChanged = (months: string[], saved: string[] | null | undefined) =>
  months.some((m, i) => m !== (saved?.[i] ?? ''));
const monthsCount = (months: string[]) => months.filter((m) => m.trim() !== '').length;

/** Note for a list card when the active list still needs translating. */
export function monthNamesNote(info: CalendarInfo): string | null {
  const list = info.calendar === 'ethiopic' ? info.ethiopicMonths : info.gregorianMonths;
  const reviewed =
    info.calendar === 'ethiopic' ? info.ethiopicMonthsReviewed : info.gregorianMonthsReviewed;
  if (!list) return 'Month names: not filled in';
  if (!reviewed) return 'Month names: draft';
  return null;
}

export const calendarLabel = (calendar: CalendarKind) =>
  calendar === 'ethiopic' ? 'Ethiopian' : 'Gregorian';

function listStatus(saved: string[] | null, reviewed: boolean, inProduction: boolean) {
  if (!saved) return { text: 'Not filled in', className: 'border-transparent bg-slate-100 text-slate-700' };
  if (inProduction)
    return { text: 'Live in production', className: 'border-transparent bg-[#dcfce7] text-[#166534]' };
  if (reviewed)
    return { text: 'Reviewed', className: 'border-transparent bg-[#e0e7ff] text-[#3730a3]' };
  return {
    text: 'Draft - not shown to users',
    className: 'border-transparent bg-[#ffedd5] text-[#9a3412]',
  };
}

type ListProps = {
  idPrefix: string;
  title: string;
  count: number;
  reference: string[];
  values: string[];
  onChange: (next: string[]) => void;
  saved: string[] | null;
  reviewed: boolean;
  inProduction: boolean;
  inUse: boolean;
  otherCalendarName: string;
  rtl: boolean;
  unsaved: boolean; // anything in the whole editor is unsaved
  busy: boolean;
  onReview: (reviewed: boolean) => void;
  children?: ReactNode;
};

function MonthList(p: ListProps) {
  const filled = monthsCount(p.values);
  const partial = filled > 0 && filled < p.count;
  const status = listStatus(p.saved, p.reviewed, p.inProduction);
  const savedComplete = !!p.saved && p.saved.length === p.count && monthsFilled(p.saved);

  return (
    <section
      aria-labelledby={`${p.idPrefix}-title`}
      className="space-y-3 rounded-xl border border-[#E3E8EB] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${p.idPrefix}-title`} className="text-sm font-bold">
          {p.title}
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip className={status.className}>{status.text}</Chip>
          <span className="text-xs text-slate-500">
            {filled} of {p.count} filled
          </span>
        </div>
      </div>
      <p className={clsx('text-xs', p.inUse ? 'font-semibold text-slate-700' : 'text-slate-500')}>
        {p.inUse
          ? 'Used for dates in this language'
          : `Not used while this language is set to the ${p.otherCalendarName} calendar - you can still prepare it`}
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {p.values.map((value, index) => {
          const id = `${p.idPrefix}-${index}`;
          const english = p.reference[index] ?? `Month ${index + 1}`;
          return (
            <div key={index} className="min-w-0">
              <label htmlFor={id} className="mb-1 block text-xs text-slate-500">
                {english}
              </label>
              <input
                id={id}
                className={inputClass}
                dir={p.rtl ? 'rtl' : undefined}
                value={value}
                onChange={(event) =>
                  p.onChange(p.values.map((m, i) => (i === index ? event.target.value : m)))
                }
              />
            </div>
          );
        })}
      </div>

      {partial && (
        <p className="text-xs font-medium text-amber-700">
          Fill in all {p.count} to save these names. Until then this list is not saved; the rest
          of the form still is.
        </p>
      )}

      {p.children}

      <div className="space-y-2 border-t border-[#E3E8EB] pt-3 text-sm">
        <p className="text-slate-600">
          A native speaker should check these names before they are shown to users. Changing a
          name withdraws the review.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!p.reviewed ? (
            <Button
              size="sm"
              disabled={p.busy || p.unsaved || !savedComplete}
              onClick={() => p.onReview(true)}
            >
              Mark these names as reviewed
            </Button>
          ) : (
            <Button size="sm" disabled={p.busy || p.unsaved} onClick={() => p.onReview(false)}>
              Withdraw review
            </Button>
          )}
          {p.unsaved && <span className="text-xs text-slate-500">Save your changes first.</span>}
          {!p.unsaved && !savedComplete && !p.reviewed && (
            <span className="text-xs text-slate-500">
              Save a complete list of {p.count} names to review it.
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

export type CalendarEditorProps = {
  info: CalendarInfo;
  reference: CalendarReference | undefined;
  rtl: boolean;
  calendar: CalendarKind;
  onCalendar: (calendar: CalendarKind) => void;
  gregorian: string[];
  onGregorian: (next: string[]) => void;
  ethiopic: string[];
  onEthiopic: (next: string[]) => void;
  unsaved: boolean;
  busy: boolean;
  onReview: (body: { gregorianMonthsReviewed?: boolean; ethiopicMonthsReviewed?: boolean }) => void;
};

export function CalendarEditor(props: CalendarEditorProps) {
  const { info, reference, rtl, calendar } = props;
  const greg = props.gregorian.map((m) => m.trim());
  const now = new Date();
  const sample = monthsFilled(greg)
    ? `${greg[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`
    : null;

  return (
    <Card title="Calendar and month names">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Choose which calendar dates use in this language, and translate the month names. Type
          each name yourself; nothing is filled in for you. The English names beside each box only
          show which month it is. These are checked separately from the buttons and messages.
        </p>

        <div className="max-w-sm">
          <label htmlFor="lang-calendar" className="mb-1.5 block text-sm font-semibold">
            Dates are shown in
          </label>
          <select
            id="lang-calendar"
            className={inputClass}
            value={calendar}
            onChange={(event) => props.onCalendar(event.target.value as CalendarKind)}
            aria-describedby={info.calendarIsDefault ? 'lang-calendar-hint' : undefined}
          >
            <option value="gregorian">Gregorian calendar</option>
            <option value="ethiopic">Ethiopian calendar</option>
          </select>
          {info.calendarIsDefault && (
            <p id="lang-calendar-hint" className="mt-1.5 text-xs text-slate-500">
              Default for this language. Change it only if its readers use the other calendar.
            </p>
          )}
        </div>

        <MonthList
          idPrefix="lang-greg"
          title="Gregorian month names (12)"
          count={GREGORIAN_COUNT}
          reference={reference?.gregorianMonths ?? []}
          values={props.gregorian}
          onChange={props.onGregorian}
          saved={info.gregorianMonths}
          reviewed={info.gregorianMonthsReviewed}
          inProduction={info.gregorianNamesInProduction}
          inUse={calendar === 'gregorian'}
          otherCalendarName="Ethiopian"
          rtl={rtl}
          unsaved={props.unsaved}
          busy={props.busy}
          onReview={(reviewed) => props.onReview({ gregorianMonthsReviewed: reviewed })}
        >
          <p className="text-xs text-slate-600" aria-live="polite">
            {sample ? (
              <>
                Sample, today&apos;s date with these names:{' '}
                <span className="font-semibold" dir={rtl ? 'rtl' : undefined}>
                  {sample}
                </span>
              </>
            ) : (
              'A sample date appears here once all 12 names are filled in.'
            )}
          </p>
        </MonthList>

        <MonthList
          idPrefix="lang-eth"
          title="Ethiopian month names (13)"
          count={ETHIOPIC_COUNT}
          reference={reference?.ethiopicMonths ?? []}
          values={props.ethiopic}
          onChange={props.onEthiopic}
          saved={info.ethiopicMonths}
          reviewed={info.ethiopicMonthsReviewed}
          inProduction={info.ethiopicDatesInProduction}
          inUse={calendar === 'ethiopic'}
          otherCalendarName="Gregorian"
          rtl={rtl}
          unsaved={props.unsaved}
          busy={props.busy}
          onReview={(reviewed) => props.onReview({ ethiopicMonthsReviewed: reviewed })}
        >
          <p className="text-xs text-slate-600">
            Dates on the Ethiopian calendar are converted by the server, so there is no sample
            here.
          </p>
        </MonthList>
      </div>
    </Card>
  );
}
