import { describe, expect, it } from 'vitest';
import {
  availableIncidentTransitions,
  canIncidentTransition,
  type IncidentState,
} from './incident-lifecycle.js';
import { ackState, externalReportDueAt, externalState, timeProblem } from './incident-rules.js';
import { canSeeIncidentShape, incidentRights, offeredRights } from './incident-visibility.js';
import { formatIncidentNumber } from './incident-number.js';

const admin = { role: 'admin' as const, userId: 'a' };
const dev = { role: 'dev' as const, userId: 'd' };
const user = { role: 'user' as const, userId: 'u' };

const base: IncidentState = {
  class: 'service',
  severity: 'sev3',
  status: 'reported',
  leadId: null,
  hasReview: false,
};

describe('incident lifecycle (FR-13.6)', () => {
  it('lets a developer acknowledge a service incident only', () => {
    expect(canIncidentTransition({ to: 'acknowledged', actor: dev, incident: base }).ok).toBe(true);
    expect(
      canIncidentTransition({ to: 'acknowledged', actor: dev, incident: { ...base, class: 'security' } }).ok,
    ).toBe(false);
  });

  it('gives a plain user nothing', () => {
    expect(availableIncidentTransitions(user, base)).toEqual([]);
  });

  it('lets only an admin reject, and asks for a reason', () => {
    expect(canIncidentTransition({ to: 'rejected', actor: dev, incident: base }).ok).toBe(false);
    expect(canIncidentTransition({ to: 'rejected', actor: admin, incident: base })).toMatchObject({
      ok: true,
      needsReason: true,
    });
  });

  it('lets the lead work it and asks for a resolution summary', () => {
    const incident = { ...base, status: 'contained' as const, leadId: 'u' };
    expect(canIncidentTransition({ to: 'resolved', actor: user, incident })).toMatchObject({
      ok: true,
      needsSummary: true,
    });
  });

  it('refuses skipped steps', () => {
    expect(canIncidentTransition({ to: 'resolved', actor: admin, incident: base }).ok).toBe(false);
  });

  it('closes SEV1 and SEV2 only after the review (FR-13.12)', () => {
    const incident = { ...base, status: 'resolved' as const, severity: 'sev2' as const };
    expect(canIncidentTransition({ to: 'closed', actor: admin, incident }).ok).toBe(false);
    expect(
      canIncidentTransition({ to: 'closed', actor: admin, incident: { ...incident, hasReview: true } }).ok,
    ).toBe(true);
  });

  it('does not let a lead close', () => {
    const incident = { ...base, status: 'resolved' as const, leadId: 'd' };
    expect(canIncidentTransition({ to: 'closed', actor: dev, incident }).ok).toBe(false);
    expect(availableIncidentTransitions(dev, incident)).toEqual(['investigating']);
  });
});

describe('incident visibility (FR-13.8)', () => {
  const shape = {
    class: 'security' as const,
    reporterId: 'r',
    leadId: 'l',
    participantIds: ['p'],
    applicationIds: [1],
  };

  it('hides a restricted incident from developers and application users', () => {
    expect(canSeeIncidentShape({ id: 'd', role: 'dev' }, shape, [1])).toBe(false);
    expect(canSeeIncidentShape({ id: 'u', role: 'user' }, shape, [1])).toBe(false);
  });

  it('shows it to the reporter, lead, participants and admins', () => {
    for (const id of ['r', 'l', 'p']) {
      expect(canSeeIncidentShape({ id, role: 'user' }, shape, [])).toBe(true);
    }
    expect(canSeeIncidentShape({ id: 'x', role: 'admin' }, shape, [])).toBe(true);
  });

  it('shows a service incident to developers and users of an affected application', () => {
    const service = { ...shape, class: 'service' as const };
    expect(canSeeIncidentShape({ id: 'd', role: 'dev' }, service, [])).toBe(true);
    expect(canSeeIncidentShape({ id: 'u', role: 'user' }, service, [1])).toBe(true);
    expect(canSeeIncidentShape({ id: 'u', role: 'user' }, service, [2])).toBe(false);
  });

  it('keeps people details to the lead and admins (FR-13.16)', () => {
    const incident = { leadId: 'l', participantIds: ['p'] };
    expect(incidentRights({ id: 'p', role: 'dev' }, incident).seePeople).toBe(false);
    expect(incidentRights({ id: 'p', role: 'dev' }, incident).respond).toBe(true);
    expect(incidentRights({ id: 'l', role: 'dev' }, incident).seePeople).toBe(true);
    expect(incidentRights({ id: 'r', role: 'user' }, incident).respond).toBe(false);
  });

  it('offers no write right on a deleted incident (FR-13.17)', () => {
    const rights = incidentRights({ id: 'a', role: 'admin' }, { leadId: null, participantIds: [] });
    expect(offeredRights(rights, false)).toEqual(rights);
    // admin and seePeople stay: restoring, the access log and reading.
    expect(offeredRights(rights, true)).toEqual({ admin: true, seePeople: true, manage: false, respond: false });
  });
});

describe('incident targets and deadlines', () => {
  const at = (iso: string) => new Date(iso);

  it('measures SEV1 in clock hours (FR-13.18)', () => {
    const incident = { severity: 'sev1' as const, status: 'reported' as const, createdAt: at('2026-12-05T10:00:00Z') };
    expect(ackState({ ...incident, acknowledgedAt: at('2026-12-05T10:59:00Z') })).toBe('met');
    expect(ackState({ ...incident, acknowledgedAt: at('2026-12-05T11:01:00Z') })).toBe('missed');
    expect(ackState({ ...incident, acknowledgedAt: null }, at('2026-12-05T10:30:00Z'))).toBe('pending');
  });

  it('measures SEV3 in working days, so a weekend does not count', () => {
    const incident = { severity: 'sev3' as const, status: 'reported' as const, createdAt: at('2026-12-04T15:00:00Z') };
    expect(ackState({ ...incident, acknowledgedAt: at('2026-12-07T15:00:00Z') })).toBe('met');
    expect(ackState({ ...incident, acknowledgedAt: at('2026-12-08T09:00:00Z') })).toBe('missed');
  });

  it('measures no target on a rejected record, however old (FR-13.6, FR-13.18)', () => {
    const incident = { severity: 'sev1' as const, status: 'rejected' as const, createdAt: at('2026-12-05T10:00:00Z') };
    expect(ackState({ ...incident, acknowledgedAt: null }, at('2026-12-05T10:30:00Z'))).toBe('none');
    expect(ackState({ ...incident, acknowledgedAt: null }, at('2026-12-09T10:00:00Z'))).toBe('none');
  });

  it('puts no external duty on a rejected record (FR-13.20)', () => {
    const detectedAt = at('2026-12-01T00:00:00Z');
    expect(externalReportDueAt({ class: 'security', severity: 'sev1', status: 'rejected', detectedAt })).toBeNull();
  });

  it('counts 72 hours from when a serious security incident was noticed (FR-13.20)', () => {
    const detectedAt = at('2026-12-01T00:00:00Z');
    expect(externalReportDueAt({ class: 'security', severity: 'sev2', status: 'reported', detectedAt })).toEqual(
      at('2026-12-04T00:00:00Z'),
    );
    expect(externalReportDueAt({ class: 'security', severity: 'sev3', status: 'reported', detectedAt })).toBeNull();
    expect(externalReportDueAt({ class: 'service', severity: 'sev1', status: 'reported', detectedAt })).toBeNull();
  });

  it('names the state of an external report', () => {
    const due = at('2026-12-04T00:00:00Z');
    const now = at('2026-12-05T00:00:00Z');
    expect(externalState({ externalReportDueAt: due, externallyReportedAt: null }, now)).toBe('overdue');
    expect(externalState({ externalReportDueAt: due, externallyReportedAt: now }, now)).toBe('reported_late');
    expect(externalState({ externalReportDueAt: null, externallyReportedAt: null }, now)).toBe('none');
  });

  it('refuses impossible times (FR-13.2)', () => {
    const now = at('2026-12-02T12:00:00Z');
    expect(timeProblem(at('2026-12-03T00:00:00Z'), at('2026-12-03T00:00:00Z'), now)).toMatch(/future/);
    expect(timeProblem(at('2026-12-02T10:00:00Z'), at('2026-12-02T09:00:00Z'), now)).toMatch(/before/);
    expect(timeProblem(at('2026-12-02T09:00:00Z'), at('2026-12-02T10:00:00Z'), now)).toBeNull();
  });

  it('formats numbers as INC-00001 (FR-13.4)', () => {
    expect(formatIncidentNumber(1)).toBe('INC-00001');
  });
});
