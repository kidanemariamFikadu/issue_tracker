import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  EMPTY_FILTERS,
  PRESETS,
  REPORT_CONTROLS,
  buildReportQuery,
  hasCustomRange,
  presetRange,
  validateRange,
  type PresetId,
  type ReportFilterValues,
  type ReportKind,
} from './report-range';

const PERIODS = ['week', 'month', 'year'];
const PRIORITIES = ['high', 'medium', 'low', 'not_set'];
const SOURCES = ['staff', 'embed'];

/** Reads and validates the filter state from a URL's search params. */
function read(params: URLSearchParams): ReportFilterValues {
  const get = (k: string) => params.get(k) ?? '';
  const only = (value: string, allowed: string[]) => (allowed.includes(value) ? value : '');
  return {
    period: only(get('period'), PERIODS) as ReportFilterValues['period'],
    from: get('from'),
    to: get('to'),
    applicationId: get('applicationId'),
    categoryId: get('categoryId'),
    priority: only(get('priority'), PRIORITIES),
    source: only(get('source'), SOURCES),
    assigneeId: get('assigneeId'),
    resolvedById: get('resolvedById'),
    granularity: only(get('granularity'), PERIODS) as ReportFilterValues['granularity'],
    userId: get('userId'),
  };
}

/**
 * All report filter state, kept in the URL (FR-4.4: a shareable view). Default
 * (empty) values are omitted and every change uses replace navigation, so
 * clicking and typing do not fill the back button.
 */
export function useReportFilters(kind: ReportKind) {
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => read(params), [params]);
  const controls = REPORT_CONTROLS[kind];

  // Custom mode can be open before any date is typed, so it needs its own flag.
  const [customOpen, setCustomOpen] = useState(() => hasCustomRange(values));
  const isCustom = customOpen || hasCustomRange(values);

  const write = useCallback(
    (patch: Partial<ReportFilterValues>) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value as string);
            else next.delete(key);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const set = useCallback(
    (patch: Partial<ReportFilterValues>) => {
      // A custom range replaces the period; a period clears the range.
      if (patch.from || patch.to) write({ ...patch, period: '' });
      else if (patch.period) write({ ...patch, from: '', to: '' });
      else write(patch);
    },
    [write],
  );

  const setPeriod = useCallback(
    (period: ReportFilterValues['period']) => {
      setCustomOpen(false);
      write({ period, from: '', to: '' });
    },
    [write],
  );

  const openCustom = useCallback(() => {
    setCustomOpen(true);
    write({ period: '' });
  }, [write]);

  const applyPreset = useCallback(
    (id: PresetId) => {
      setCustomOpen(true);
      write({ ...presetRange(id, new Date()), period: '' });
    },
    [write],
  );

  /** Clears every filter that this report offers, keeping the person picker. */
  const clearAll = useCallback(() => {
    setCustomOpen(false);
    write({
      ...EMPTY_FILTERS,
      granularity: values.granularity,
      userId: values.userId,
    });
  }, [write, values.granularity, values.userId]);

  const rangeError = controls.dates && isCustom ? validateRange(values.from, values.to) : null;
  // Do not call the API with an incomplete or impossible range.
  const ready = !rangeError;
  const queryString = buildReportQuery(kind, values);

  return {
    kind,
    controls,
    values,
    set,
    setPeriod,
    openCustom,
    applyPreset,
    clearAll,
    isCustom,
    rangeError,
    ready,
    queryString,
    presets: PRESETS,
  };
}

export type ReportFiltersState = ReturnType<typeof useReportFilters>;
