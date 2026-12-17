import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { PRIORITY_LABELS } from '../lib/types';
import type { Application, Category, NamedRef } from '../lib/types';
import type { ReportFiltersState } from '../lib/report-filters';
import type { ReportFilterValues } from '../lib/report-range';
import { Button, inputClass } from './ui';
import { Panel, Segmented, fieldLabel, focusRing } from './design';

const SOURCE_LABELS: Record<string, string> = { staff: 'Staff-filed', embed: 'From the module' };
const GRAIN_LABELS: Record<string, string> = { week: 'Weekly', month: 'Monthly', year: 'Yearly' };
const PERIOD_LABELS: Record<string, string> = { week: 'Week', month: 'Month', year: 'Year' };

type Chip = { key: string; label: string; clear: Partial<ReportFilterValues> };

/**
 * The one filter bar every report shares. All state lives in the URL through
 * `useReportFilters`; this only draws it. Controls a report does not use are
 * not rendered rather than disabled.
 */
export function ReportFilters({ state }: { state: ReportFiltersState }) {
  const { kind, controls, values, set } = state;
  const [copyNote, setCopyNote] = useState('');

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });
  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: Category[] }>('/categories'),
    staleTime: 300_000,
  });
  const assignees = useQuery({
    queryKey: ['assignees'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/admin/assignees'),
    staleTime: 300_000,
  });
  const people = useQuery({
    queryKey: ['users', 'lookup'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/users/lookup'),
    staleTime: 300_000,
    enabled: controls.user,
  });

  const nameOf = (list: { id: string | number; name: string }[] | undefined, id: string) =>
    list?.find((item) => String(item.id) === id)?.name ?? id;

  // These default to Week, as on the dashboard; the other two to the last twelve periods.
  const isFlow = kind !== 'general' && kind !== 'user';
  const dateMode = state.isCustom ? 'custom' : values.period || (isFlow ? 'week' : 'default');
  const dateOptions = isFlow
    ? [
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
        { value: 'year', label: 'Year' },
        { value: 'custom', label: 'Custom' },
      ]
    : [
        { value: 'default', label: 'Last 12 periods' },
        { value: 'custom', label: 'Custom' },
      ];

  function chooseDateMode(mode: string) {
    if (mode === 'custom') return state.openCustom();
    // The default period is omitted from the URL.
    if (mode === 'default' || (isFlow && mode === 'week')) return state.setPeriod('');
    state.setPeriod(mode as ReportFilterValues['period']);
  }

  const chips: Chip[] = [];
  if (controls.user && values.userId)
    chips.push({
      key: 'userId',
      label: `User: ${nameOf(people.data?.data, values.userId)}`,
      clear: { userId: '' },
    });
  if (controls.dates) {
    if (state.isCustom && (values.from || values.to))
      chips.push({
        key: 'range',
        label: `Dates: ${values.from || '…'} to ${values.to || '…'}`,
        clear: { from: '', to: '' },
      });
    else if (values.period && values.period !== 'week')
      chips.push({
        key: 'period',
        label: `Period: ${PERIOD_LABELS[values.period]}`,
        clear: { period: '' },
      });
  }
  if (values.applicationId)
    chips.push({
      key: 'applicationId',
      label: `Application: ${nameOf(applications.data?.data, values.applicationId)}`,
      clear: { applicationId: '' },
    });
  if (values.categoryId)
    chips.push({
      key: 'categoryId',
      label: `Category: ${nameOf(categories.data?.data, values.categoryId)}`,
      clear: { categoryId: '' },
    });
  if (values.priority)
    chips.push({
      key: 'priority',
      label: `Priority: ${PRIORITY_LABELS[values.priority as keyof typeof PRIORITY_LABELS]}`,
      clear: { priority: '' },
    });
  if (values.source)
    chips.push({
      key: 'source',
      label: `Source: ${SOURCE_LABELS[values.source]}`,
      clear: { source: '' },
    });
  if (values.assigneeId)
    chips.push({
      key: 'assigneeId',
      label: `Assignee: ${nameOf(assignees.data?.data, values.assigneeId)}`,
      clear: { assigneeId: '' },
    });
  if (controls.resolvedBy && values.resolvedById)
    chips.push({
      key: 'resolvedById',
      label: `Resolved by: ${nameOf(assignees.data?.data, values.resolvedById)}`,
      clear: { resolvedById: '' },
    });

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyNote('Link copied.');
    } catch {
      setCopyNote('Could not copy automatically. Copy the address from your browser instead.');
    }
  }

  const select = (
    label: string,
    key: keyof ReportFilterValues,
    allLabel: string,
    options: { value: string; label: string }[],
  ) => (
    <label className="min-w-0">
      <span className={fieldLabel}>{label}</span>
      <select
        className={inputClass}
        value={values[key]}
        onChange={(event) => set({ [key]: event.target.value })}
      >
        <option value="">{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );

  const personOptions = (assignees.data?.data ?? []).map((p) => ({
    value: p.id,
    label: p.name,
  }));

  return (
    <Panel>
      <div className="space-y-4">
        {(controls.user || controls.dates || controls.granularity) && (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
            {controls.user && (
              <div className="w-full sm:w-64">
                {select(
                  'User',
                  'userId',
                  'Choose a user…',
                  (people.data?.data ?? []).map((p) => ({ value: p.id, label: p.name })),
                )}
              </div>
            )}
            {controls.dates && (
              <div className="min-w-0 max-w-full">
                <span className={fieldLabel}>Date range</span>
                <Segmented
                  label="Date range"
                  value={dateMode}
                  options={dateOptions}
                  onChange={chooseDateMode}
                />
              </div>
            )}
            {/* FR-7.8 - a custom range sets its own step: days, or months beyond three. */}
            {controls.granularity && !state.isCustom && (
              <div className="w-full sm:w-44">
                <label>
                  <span className={fieldLabel}>Group by</span>
                  <select
                    className={inputClass}
                    value={values.granularity || 'month'}
                    onChange={(event) =>
                      set({
                        granularity:
                          event.target.value === 'month'
                            ? ''
                            : (event.target.value as ReportFilterValues['granularity']),
                      })
                    }
                  >
                    {Object.entries(GRAIN_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>
        )}

        {controls.dates && state.isCustom && (
          <div className="space-y-3 rounded-xl bg-secondary-soft p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-lg">
              <label className="min-w-0">
                <span className={fieldLabel}>From</span>
                <input
                  type="date"
                  className={inputClass}
                  value={values.from}
                  onChange={(event) => set({ from: event.target.value })}
                />
              </label>
              <label className="min-w-0">
                <span className={fieldLabel}>To</span>
                <input
                  type="date"
                  className={inputClass}
                  value={values.to}
                  onChange={(event) => set({ to: event.target.value })}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Quick ranges">
              {state.presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => state.applyPreset(preset.id)}
                  className={`rounded-full border border-[#E3E8EB] bg-white px-3 py-1 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900 ${focusRing}`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500">Both days are included.</p>
            {state.rangeError && (
              <p role="alert" className="text-sm font-medium text-red-700">
                {state.rangeError}
              </p>
            )}
          </div>
        )}

        {kind === 'triage' && (
          <p className="text-xs text-slate-500">
            The dates choose which new issues the share triaged in time is measured over. The queue
            below is always as of now.
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {select(
            'Application',
            'applicationId',
            'All applications',
            (applications.data?.data ?? []).map((a) => ({ value: String(a.id), label: a.name })),
          )}
          {select(
            'Category',
            'categoryId',
            'All categories',
            (categories.data?.data ?? []).map((c) => ({
              value: String(c.id),
              label: c.active ? c.name : `${c.name} (inactive)`,
            })),
          )}
          {select(
            'Priority',
            'priority',
            'All priorities',
            (['high', 'medium', 'low', 'not_set'] as const).map((p) => ({
              value: p,
              label: PRIORITY_LABELS[p],
            })),
          )}
          {select(
            'Source',
            'source',
            'All sources',
            Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label })),
          )}
          {select('Assignee', 'assigneeId', 'All assignees', personOptions)}
          {controls.resolvedBy && select('Resolved by', 'resolvedById', 'Anyone', personOptions)}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#E3E8EB] pt-3">
          <span className="text-xs font-semibold text-slate-500">Applied filters</span>
          {chips.length === 0 && <span className="text-xs text-slate-400">None</span>}
          {chips.map((chip) => (
            <FilterChip key={chip.key} label={chip.label} onRemove={() => set(chip.clear)} />
          ))}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {chips.length > 0 && (
              <Button size="sm" variant="ghost" onClick={state.clearAll}>
                Clear all filters
              </Button>
            )}
            <Button size="sm" onClick={() => void copyLink()}>
              Copy link
            </Button>
          </span>
        </div>
        {copyNote && (
          <p role="status" className="text-xs text-slate-500">
            {copyNote}
          </p>
        )}
      </div>
    </Panel>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }): ReactNode {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-secondary-soft py-1 pl-3 pr-1 text-xs font-medium text-[#171717]">
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove filter: ${label}`}
        className={`grid h-5 w-5 place-items-center rounded-full text-slate-500 hover:bg-white hover:text-slate-900 ${focusRing}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-3 w-3"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </span>
  );
}
