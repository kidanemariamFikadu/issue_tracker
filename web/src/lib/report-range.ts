/**
 * Pure helpers for the report filters: quick date presets, range validation
 * and the query string. No React and no clock of its own, so it is unit-tested
 * with a fixed "now". All date maths is UTC, matching the server, which reads
 * `from`/`to` as UTC days (both inclusive).
 */

export type ReportPeriod = 'week' | 'month' | 'year';
export type ReportGranularity = 'week' | 'month' | 'year';

export type ReportFilterValues = {
  period: ReportPeriod | '';
  from: string;
  to: string;
  applicationId: string;
  categoryId: string;
  priority: string;
  source: string;
  assigneeId: string;
  resolvedById: string;
  granularity: ReportGranularity | '';
  userId: string;
};

export const EMPTY_FILTERS: ReportFilterValues = {
  period: '',
  from: '',
  to: '',
  applicationId: '',
  categoryId: '',
  priority: '',
  source: '',
  assigneeId: '',
  resolvedById: '',
  granularity: '',
  userId: '',
};

/** Same ceiling as the server (366 * 5 days, inclusive). */
export const MAX_RANGE_DAYS = 366 * 5;
const DAY_MS = 86_400_000;

export const PRESETS = [
  { id: 'last7', label: 'Last 7 days' },
  { id: 'last30', label: 'Last 30 days' },
  { id: 'last90', label: 'Last 90 days' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'ytd', label: 'Year to date' },
] as const;
export type PresetId = (typeof PRESETS)[number]['id'];

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** A Date's UTC calendar day as YYYY-MM-DD. */
export function toIsoDay(date: Date): string {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Parses a strict YYYY-MM-DD that is a real calendar day; null otherwise. */
export function parseIsoDay(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date;
}

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/** The from/to (inclusive, UTC days) a quick preset stands for. */
export function presetRange(id: PresetId, now: Date): { from: string; to: string } {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  switch (id) {
    case 'last7':
      return { from: toIsoDay(addDays(today, -6)), to: toIsoDay(today) };
    case 'last30':
      return { from: toIsoDay(addDays(today, -29)), to: toIsoDay(today) };
    case 'last90':
      return { from: toIsoDay(addDays(today, -89)), to: toIsoDay(today) };
    case 'thisMonth':
      return { from: toIsoDay(new Date(Date.UTC(y, m, 1))), to: toIsoDay(today) };
    case 'lastMonth':
      return {
        from: toIsoDay(new Date(Date.UTC(y, m - 1, 1))),
        // Day 0 of this month is the last day of the previous one (leap-safe).
        to: toIsoDay(new Date(Date.UTC(y, m, 0))),
      };
    case 'ytd':
      return { from: toIsoDay(new Date(Date.UTC(y, 0, 1))), to: toIsoDay(today) };
  }
}

/** Why a custom range cannot be sent yet, or null when it can. */
export function validateRange(from: string, to: string): string | null {
  if (!from && !to) return 'Choose a start and an end date.';
  if (!from) return 'Choose a start date.';
  if (!to) return 'Choose an end date.';
  const start = parseIsoDay(from);
  if (!start) return 'The start date is not a real date.';
  const end = parseIsoDay(to);
  if (!end) return 'The end date is not a real date.';
  const days = (end.getTime() - start.getTime()) / DAY_MS + 1;
  if (days < 1) return 'The end date is before the start date.';
  if (days > MAX_RANGE_DAYS) return 'Choose a range of five years or less.';
  return null;
}

export type ReportKind = 'general' | 'user' | 'triage' | 'response' | 'reopens' | 'backlog';

/** Which controls each report offers. */
export const REPORT_CONTROLS: Record<
  ReportKind,
  { dates: boolean; granularity: boolean; user: boolean; resolvedBy: boolean }
> = {
  general: { dates: true, granularity: true, user: false, resolvedBy: false },
  user: { dates: true, granularity: true, user: true, resolvedBy: false },
  // FR-7.3 - the dates choose the new issues of the G3 share; the queue ignores them.
  triage: { dates: true, granularity: false, user: false, resolvedBy: false },
  response: { dates: true, granularity: false, user: false, resolvedBy: false },
  reopens: { dates: true, granularity: false, user: false, resolvedBy: true },
  backlog: { dates: true, granularity: false, user: false, resolvedBy: false },
};

export const hasCustomRange = (f: Pick<ReportFilterValues, 'from' | 'to'>) => Boolean(f.from || f.to);

/**
 * The query string for one report. Empty values are left out. A custom range
 * (from and to) replaces `period`; an incomplete one is not sent at all, and
 * the caller should not be fetching until validateRange passes.
 */
export function buildReportQuery(kind: ReportKind, f: ReportFilterValues): string {
  const controls = REPORT_CONTROLS[kind];
  const search = new URLSearchParams();
  const put = (key: string, value: string) => {
    if (value) search.set(key, value);
  };
  if (controls.dates) {
    if (f.from && f.to) {
      put('from', f.from);
      put('to', f.to);
    } else if (kind !== 'general' && kind !== 'user') {
      put('period', f.period);
    }
  }
  if (controls.granularity) put('granularity', f.granularity);
  put('applicationId', f.applicationId);
  put('categoryId', f.categoryId);
  put('priority', f.priority);
  put('source', f.source);
  put('assigneeId', f.assigneeId);
  if (controls.resolvedBy) put('resolvedById', f.resolvedById);
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

/** "1 Nov 2026 – 20 Nov 2026" from an exclusive-end range, shown inclusive. */
export function inclusiveRangeText(since: string, until: string): string {
  const fmt = (d: Date) =>
    `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const start = new Date(since);
  const end = addDays(new Date(until), -1);
  return `${fmt(start)} – ${fmt(end)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
