import { describe, expect, it } from 'vitest';
import { durationStats, isReopen, percentile, summariseIncidents, type ReportIncident } from './report-metrics.js';

const H = 3_600_000;
const t0 = new Date('2026-11-02T08:00:00Z'); // a Monday

function incident(over: Partial<ReportIncident> = {}): ReportIncident {
  return {
    id: over.id ?? Math.random().toString(36).slice(2),
    number: over.number ?? 'INC-00001',
    class: 'service',
    severity: 'sev3',
    status: 'reported',
    typeId: 1,
    typeName: 'Outage',
    createdAt: t0,
    acknowledgedAt: null,
    containedAt: null,
    resolvedAt: null,
    ...over,
  };
}

describe('percentile (as percentile_cont)', () => {
  it('interpolates between ranks', () => {
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBeCloseTo(9.1);
    expect(percentile([7], 0.9)).toBe(7);
    expect(percentile([], 0.5)).toBeNull();
  });

  it('does not care about input order', () => {
    expect(percentile([4, 1, 3, 2], 0.5)).toBe(2.5);
  });

  it('summarises hours', () => {
    expect(durationStats([1, 3])).toEqual({ count: 2, medianHours: 2, p90Hours: 2.8 });
    expect(durationStats([])).toEqual({ count: 0, medianHours: null, p90Hours: null });
  });
});

describe('isReopen', () => {
  it('is a move from resolved or closed back to investigating', () => {
    expect(isReopen({ fromValue: 'resolved', toValue: 'investigating' })).toBe(true);
    expect(isReopen({ fromValue: 'closed', toValue: 'investigating' })).toBe(true);
    expect(isReopen({ fromValue: 'acknowledged', toValue: 'investigating' })).toBe(false);
  });
});

describe('summariseIncidents (FR-13.15)', () => {
  const now = new Date('2026-11-10T12:00:00Z');

  it('counts by class, type and severity', () => {
    const s = summariseIncidents({
      incidents: [
        incident({ class: 'security', severity: 'sev1', typeId: 2, typeName: 'Data exposure' }),
        incident({ typeId: 1 }),
        incident({ typeId: 1 }),
      ],
      statusEvents: [],
      actions: [],
      externals: [],
      now,
    });
    expect(s.total).toBe(3);
    expect(s.byClass.find((c) => c.class === 'service')!.count).toBe(2);
    expect(s.byClass.find((c) => c.class === 'field_safety')!.count).toBe(0);
    expect(s.byType[0]).toMatchObject({ typeId: 1, count: 2 });
    expect(s.bySeverity.map((x) => x.count)).toEqual([1, 0, 2, 0]);
  });

  it('measures times from when it was reported, only for stamped ones', () => {
    const s = summariseIncidents({
      incidents: [
        incident({ acknowledgedAt: new Date(t0.getTime() + 1 * H), resolvedAt: new Date(t0.getTime() + 10 * H) }),
        incident({ acknowledgedAt: new Date(t0.getTime() + 3 * H) }),
        incident(),
      ],
      statusEvents: [],
      actions: [],
      externals: [],
      now,
    });
    expect(s.timeTo.acknowledge).toEqual({ count: 2, medianHours: 2, p90Hours: 2.8 });
    expect(s.timeTo.resolve.count).toBe(1);
    expect(s.timeTo.contain.count).toBe(0);
  });

  it('sorts acknowledgement into met, missed and pending per severity (FR-13.18)', () => {
    const s = summariseIncidents({
      incidents: [
        incident({ severity: 'sev1', acknowledgedAt: new Date(t0.getTime() + 0.5 * H) }),
        incident({ severity: 'sev1', acknowledgedAt: new Date(t0.getTime() + 2 * H) }),
        incident({ severity: 'sev2', createdAt: new Date(now.getTime() - H) }),
      ],
      statusEvents: [],
      actions: [],
      externals: [],
      now,
    });
    expect(s.ackTargets.find((x) => x.severity === 'sev1')).toMatchObject({ met: 1, missed: 1, pending: 0 });
    expect(s.ackTargets.find((x) => x.severity === 'sev2')).toMatchObject({ pending: 1 });
  });

  it('leaves a rejected record out of the acknowledgement targets', () => {
    const s = summariseIncidents({
      incidents: [incident({ severity: 'sev1', status: 'rejected' })],
      statusEvents: [],
      actions: [],
      externals: [],
      now,
    });
    expect(s.ackTargets.find((x) => x.severity === 'sev1')).toMatchObject({ met: 0, missed: 0, pending: 0 });
  });

  it('leaves rejected incidents out of every figure and only counts them (FR-13.15)', () => {
    const s = summariseIncidents({
      incidents: [
        incident({ id: 'a' }),
        incident({
          id: 'r',
          class: 'security',
          severity: 'sev1',
          status: 'rejected',
          typeId: 2,
          typeName: 'Data exposure',
          acknowledgedAt: new Date(t0.getTime() + H),
          containedAt: new Date(t0.getTime() + 2 * H),
          resolvedAt: new Date(t0.getTime() + 3 * H),
        }),
      ],
      statusEvents: [{ incidentId: 'r', fromValue: 'resolved', toValue: 'investigating' }],
      actions: [],
      externals: [],
      now,
    });
    expect(s.total).toBe(1);
    expect(s.rejected).toBe(1);
    expect(s.byClass.find((c) => c.class === 'security')!.count).toBe(0);
    expect(s.byType.map((t) => t.typeId)).toEqual([1]);
    expect(s.bySeverity.map((x) => x.count)).toEqual([0, 0, 1, 0]);
    expect([s.timeTo.acknowledge.count, s.timeTo.contain.count, s.timeTo.resolve.count]).toEqual([0, 0, 0]);
    expect(s.reopened.count).toBe(0);
  });

  it('counts reopened incidents once each, only those in the period', () => {
    const s = summariseIncidents({
      incidents: [incident({ id: 'a', number: 'INC-00001' }), incident({ id: 'b' })],
      statusEvents: [
        { incidentId: 'a', fromValue: 'resolved', toValue: 'investigating' },
        { incidentId: 'a', fromValue: 'closed', toValue: 'investigating' },
        { incidentId: 'b', fromValue: 'acknowledged', toValue: 'investigating' },
        { incidentId: 'elsewhere', fromValue: 'resolved', toValue: 'investigating' },
      ],
      actions: [],
      externals: [],
      now,
    });
    expect(s.reopened).toEqual({ count: 1, incidents: [{ id: 'a', number: 'INC-00001', reopens: 2 }] });
  });

  it('counts open and overdue actions; the due day itself is on time', () => {
    const s = summariseIncidents({
      incidents: [],
      statusEvents: [],
      actions: [
        { state: 'open', dueDate: new Date('2026-11-10T00:00:00Z') },
        { state: 'open', dueDate: new Date('2026-11-09T00:00:00Z') },
        { state: 'done', dueDate: new Date('2026-11-01T00:00:00Z') },
      ],
      externals: [],
      now,
    });
    expect(s.actions).toEqual({ open: 2, overdue: 1 });
  });

  it('sorts external duties into outstanding, overdue and late', () => {
    const due = (h: number) => new Date(now.getTime() + h * H);
    const s = summariseIncidents({
      incidents: [],
      statusEvents: [],
      actions: [],
      externals: [
        { id: '1', number: 'INC-00001', externalReportDueAt: due(5), notices: [] },
        {
          id: '2',
          number: 'INC-00002',
          externalReportDueAt: due(-5),
          notices: [{ audience: 'authority', settledAt: due(-10) }],
        },
        {
          id: '3',
          number: 'INC-00003',
          externalReportDueAt: due(-50),
          notices: [
            { audience: 'authority', settledAt: due(-60) },
            { audience: 'partners', settledAt: due(-60) },
            { audience: 'individuals', settledAt: due(-10) },
          ],
        },
        {
          id: '4',
          number: 'INC-00004',
          externalReportDueAt: due(-50),
          notices: [
            { audience: 'authority', settledAt: due(-60) },
            { audience: 'partners', settledAt: due(-60) },
            { audience: 'individuals', settledAt: due(-55) },
          ],
        },
      ],
      now,
    });
    expect(s.external).toMatchObject({ outstanding: 1, overdue: 1, late: 1 });
    // FR-13.20 - the lists name the audiences still to tell, and those told late.
    expect(s.external.items.outstanding[0]!.outstanding).toEqual(['authority', 'partners', 'individuals']);
    expect(s.external.items.overdue[0]!.outstanding).toEqual(['partners', 'individuals']);
    expect(s.external.items.late[0]).toMatchObject({ number: 'INC-00003', late: ['individuals'], outstanding: [] });
    expect(s.external.items.late[0]!.reportedAt).toEqual(due(-10));
  });
});
