import type { IncidentClass, IncidentSeverity, IncidentStatus } from '@prisma/client';
import {
  ackState,
  CLASS_LABELS,
  externalSettledAt,
  externalState,
  isLateNotice,
  outstandingAudiences,
  type ExternalAudience,
  type ExternalNotice,
  SEVERITY_LABELS,
} from '../../domain/incident-rules.js';

/**
 * FR-13.15 - the arithmetic of the incident report. Pure, so it is unit-tested
 * without a database; the route only fetches rows the viewer may see. Rejected
 * incidents are passed in with the rest and left out here; actions and external
 * duties of rejected incidents must not be passed in at all.
 */

const HOUR = 3_600_000;

/** Linear interpolation between closest ranks, as PostgreSQL's percentile_cont. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = p * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

export function durationStats(hours: number[]) {
  return {
    count: hours.length,
    medianHours: round(percentile(hours, 0.5)),
    p90Hours: round(percentile(hours, 0.9)),
  };
}

export type ReportIncident = {
  id: string;
  number: string;
  class: IncidentClass;
  severity: IncidentSeverity;
  status: IncidentStatus;
  typeId: number;
  typeName: string;
  createdAt: Date;
  acknowledgedAt: Date | null;
  containedAt: Date | null;
  resolvedAt: Date | null;
};

export type ReportEvent = { incidentId: string; fromValue: string | null; toValue: string | null };

export type ReportAction = { state: 'open' | 'done' | 'dropped'; dueDate: Date };

export type ReportExternal = {
  id: string;
  number: string;
  externalReportDueAt: Date | null;
  notices: Pick<ExternalNotice, 'audience' | 'settledAt'>[];
};

const CLASSES: IncidentClass[] = ['service', 'security', 'field_safety'];
const SEVERITIES: IncidentSeverity[] = ['sev1', 'sev2', 'sev3', 'sev4'];

/** A status event that takes a resolved or closed incident back to Investigating. */
export function isReopen(e: { fromValue: string | null; toValue: string | null }): boolean {
  return e.toValue === 'investigating' && (e.fromValue === 'resolved' || e.fromValue === 'closed');
}

const hoursBetween = (from: Date, to: Date | null) =>
  to === null ? null : Math.max(0, (to.getTime() - from.getTime()) / HOUR);

export function summariseIncidents(params: {
  incidents: ReportIncident[];
  statusEvents: ReportEvent[];
  actions: ReportAction[];
  externals: ReportExternal[];
  now?: Date;
}) {
  const now = params.now ?? new Date();
  // FR-13.15 - a rejected record is not an incident: it is left out of every
  // figure below, and only counted.
  const incidents = params.incidents.filter((i) => i.status !== 'rejected');
  const today = now.toISOString().slice(0, 10);

  const byClass = CLASSES.map((c) => ({
    class: c,
    label: CLASS_LABELS[c],
    count: incidents.filter((i) => i.class === c).length,
  }));

  const types = new Map<number, { typeId: number; name: string; class: IncidentClass; count: number }>();
  for (const i of incidents) {
    const t = types.get(i.typeId) ?? { typeId: i.typeId, name: i.typeName, class: i.class, count: 0 };
    t.count += 1;
    types.set(i.typeId, t);
  }

  const bySeverity = SEVERITIES.map((s) => ({
    severity: s,
    label: SEVERITY_LABELS[s],
    count: incidents.filter((i) => i.severity === s).length,
  }));

  // Every duration runs from when the incident was reported, as the targets do (FR-13.18).
  const times = (pick: (i: ReportIncident) => Date | null) =>
    durationStats(
      incidents.map((i) => hoursBetween(i.createdAt, pick(i))).filter((h): h is number => h !== null),
    );

  const ackTargets = SEVERITIES.map((s) => {
    const counts = { severity: s, label: SEVERITY_LABELS[s], met: 0, missed: 0, pending: 0 };
    for (const i of incidents.filter((x) => x.severity === s)) {
      const state = ackState(i, now);
      if (state !== 'none') counts[state] += 1;
    }
    return counts;
  });

  const ids = new Set(incidents.map((i) => i.id));
  const reopenCounts = new Map<string, number>();
  for (const e of params.statusEvents) {
    if (ids.has(e.incidentId) && isReopen(e)) {
      reopenCounts.set(e.incidentId, (reopenCounts.get(e.incidentId) ?? 0) + 1);
    }
  }
  const numbers = new Map(incidents.map((i) => [i.id, i.number]));

  const open = params.actions.filter((a) => a.state === 'open');
  const overdue = open.filter((a) => a.dueDate.toISOString().slice(0, 10) < today);

  const external = { outstanding: [] as ExternalRow[], overdue: [] as ExternalRow[], late: [] as ExternalRow[] };
  for (const x of params.externals) {
    const state = externalState(x, now);
    // FR-13.20 - which audiences are still to be told, and which were settled late.
    const row: ExternalRow = {
      id: x.id,
      number: x.number,
      dueAt: x.externalReportDueAt,
      reportedAt: externalSettledAt(x.notices),
      outstanding: x.externalReportDueAt ? outstandingAudiences(x.notices) : [],
      late: x.notices.filter((n) => isLateNotice(n, x.externalReportDueAt)).map((n) => n.audience),
    };
    if (state === 'outstanding') external.outstanding.push(row);
    else if (state === 'overdue') external.overdue.push(row);
    else if (state === 'reported_late') external.late.push(row);
  }

  return {
    total: incidents.length,
    rejected: params.incidents.length - incidents.length,
    byClass,
    byType: [...types.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    bySeverity,
    timeTo: {
      acknowledge: times((i) => i.acknowledgedAt),
      contain: times((i) => i.containedAt),
      resolve: times((i) => i.resolvedAt),
    },
    ackTargets,
    reopened: {
      count: reopenCounts.size,
      incidents: [...reopenCounts.entries()].map(([id, reopens]) => ({
        id,
        number: numbers.get(id)!,
        reopens,
      })),
    },
    actions: { open: open.length, overdue: overdue.length },
    external: {
      outstanding: external.outstanding.length,
      overdue: external.overdue.length,
      late: external.late.length,
      items: external,
    },
  };
}

type ExternalRow = {
  id: string;
  number: string;
  dueAt: Date | null;
  /** When the last audience was settled; null while any is outstanding. */
  reportedAt: Date | null;
  outstanding: ExternalAudience[];
  late: ExternalAudience[];
};
