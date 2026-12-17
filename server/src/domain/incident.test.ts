import { describe, expect, it } from 'vitest';
import {
  availableIncidentTransitions,
  acknowledgerBecomesLead,
  canIncidentTransition,
  type IncidentState,
} from './incident-lifecycle.js';
import {
  ackState,
  activityCutoff,
  actionPassesOnHandover,
  canMarkNoneAffected,
  classChangeRemovesDuty,
  EXTERNAL_AUDIENCES,
  externalReportDueAt,
  externalSettledAt,
  externalState,
  isLateNotice,
  keepsDueDate,
  outstandingAudiences,
  type ExternalAudience,
  type ExternalNotice,
  PEOPLE_RETENTION_YEARS,
  retentionCutoff,
  timeProblem,
  isActionOverdue,
  takesFollowUps,
} from './incident-rules.js';
import { actsAsParticipant, canLead, canSeeIncidentShape, incidentRights, offeredRights } from './incident-visibility.js';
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
    const incident = { ...base, class: 'security' as const, status: 'contained' as const, leadId: 'd' };
    expect(canIncidentTransition({ to: 'resolved', actor: dev, incident })).toMatchObject({
      ok: true,
      needsSummary: true,
    });
  });

  it('gives a lead who was demoted to reporter no lead moves (FR-13.7)', () => {
    const incident = { ...base, class: 'security' as const, status: 'contained' as const, leadId: 'u' };
    expect(canIncidentTransition({ to: 'resolved', actor: user, incident }).ok).toBe(false);
    expect(availableIncidentTransitions(user, { ...incident, status: 'closed' })).toEqual([]);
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
    expect(canSeeIncidentShape({ id: 'r', role: 'user' }, shape, [])).toBe(true);
    expect(canSeeIncidentShape({ id: 'p', role: 'dev' }, shape, [])).toBe(true);
    expect(canSeeIncidentShape({ id: 'l', role: 'dev' }, shape, [])).toBe(true);
    expect(canSeeIncidentShape({ id: 'x', role: 'admin' }, shape, [])).toBe(true);
  });

  it('counts the lead as lead only while they can lead (FR-13.7)', () => {
    // Demoted to reporter: being named lead no longer opens a restricted incident.
    expect(canSeeIncidentShape({ id: 'l', role: 'user' }, shape, [])).toBe(false);
    expect(canLead('user')).toBe(false);
    expect(canLead('dev')).toBe(true);
    expect(canLead('admin')).toBe(true);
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

  it('withdraws lead rights from a lead demoted to reporter (FR-13.7, FR-13.16)', () => {
    const incident = { leadId: 'l', participantIds: ['p'] };
    expect(incidentRights({ id: 'l', role: 'user' }, incident)).toEqual({
      admin: false,
      manage: false,
      respond: false,
      seePeople: false,
    });
    // Decision of 17 Dec 2026 - participation never overrides role: a demoted participant responds to nothing.
    expect(incidentRights({ id: 'p', role: 'user' }, incident).respond).toBe(false);
    expect(incidentRights({ id: 'p', role: 'dev' }, incident).respond).toBe(true);
  });

  it('counts a participant only while their current role and state let them take part (17 Dec 2026)', () => {
    // Demoted to reporter: a restricted incident no longer exists for them, and nor does the service one
    // unless their application is affected.
    expect(canSeeIncidentShape({ id: 'p', role: 'user' }, shape, [])).toBe(false);
    expect(canSeeIncidentShape({ id: 'p', role: 'user' }, { ...shape, class: 'service' }, [])).toBe(false);
    expect(canSeeIncidentShape({ id: 'p', role: 'user' }, { ...shape, class: 'service' }, [1])).toBe(true);
    // Deactivated: nothing at all, even an admin.
    expect(canSeeIncidentShape({ id: 'p', role: 'dev', active: false }, shape, [])).toBe(false);
    expect(canSeeIncidentShape({ id: 'x', role: 'admin', active: false }, shape, [])).toBe(false);
    expect(actsAsParticipant({ id: 'p', role: 'dev' }, ['p'])).toBe(true);
    expect(actsAsParticipant({ id: 'p', role: 'user' }, ['p'])).toBe(false);
    expect(actsAsParticipant({ id: 'p', role: 'dev' }, [])).toBe(false);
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

  it('measures SEV3 in working days: Saturday counts, Sunday does not (Q24)', () => {
    // 2026-12-04 is a Friday.
    const incident = { severity: 'sev3' as const, status: 'reported' as const, createdAt: at('2026-12-04T15:00:00Z') };
    expect(ackState({ ...incident, acknowledgedAt: at('2026-12-05T15:00:00Z') })).toBe('met');
    expect(ackState({ ...incident, acknowledgedAt: at('2026-12-07T09:00:00Z') })).toBe('missed');
    const saturday = { ...incident, createdAt: at('2026-12-05T10:00:00Z') };
    expect(ackState({ ...saturday, acknowledgedAt: at('2026-12-07T15:00:00Z') })).toBe('met');
  });

  it('never counts a follow-up action on a rejected record as overdue (FR-13.13, FR-13.15)', () => {
    const action = { state: 'open', dueDate: at('2026-12-01T00:00:00Z') };
    const now = at('2026-12-03T12:00:00Z');
    expect(isActionOverdue(action, 'closed', now)).toBe(true);
    expect(isActionOverdue(action, 'rejected', now)).toBe(false);
    expect(isActionOverdue({ ...action, state: 'done' }, 'closed', now)).toBe(false);
    expect(isActionOverdue({ ...action, dueDate: at('2026-12-03T00:00:00Z') }, 'closed', now)).toBe(false);
    expect(takesFollowUps('rejected')).toBe(false);
    expect(takesFollowUps('closed')).toBe(true);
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

  describe('external reporting per audience (FR-13.20, GAP-21)', () => {
    const due = at('2026-12-04T00:00:00Z');
    const before = at('2026-12-03T00:00:00Z');
    const after = at('2026-12-05T00:00:00Z');
    const told = (audience: ExternalAudience, settledAt = before): ExternalNotice => ({
      audience,
      outcome: 'told',
      settledAt,
    });
    const none = (audience: ExternalAudience, settledAt = before): ExternalNotice => ({
      audience,
      outcome: 'none_affected',
      settledAt,
    });

    it('is outstanding, then overdue, until all three audiences are settled', () => {
      const two = [told('authority'), told('partners')];
      expect(externalState({ externalReportDueAt: due, notices: [] }, before)).toBe('outstanding');
      expect(externalState({ externalReportDueAt: due, notices: two }, before)).toBe('outstanding');
      expect(externalState({ externalReportDueAt: due, notices: two }, after)).toBe('overdue');
      expect(outstandingAudiences(two)).toEqual(['individuals']);
      expect(outstandingAudiences([])).toEqual([...EXTERNAL_AUDIENCES]);
      expect(externalSettledAt(two)).toBeNull();
    });

    it('is reported once each audience is told or has none affected, all in time', () => {
      const all = [told('authority'), none('partners'), told('individuals', at('2026-12-03T12:00:00Z'))];
      expect(externalState({ externalReportDueAt: due, notices: all }, after)).toBe('reported');
      expect(externalSettledAt(all)).toEqual(at('2026-12-03T12:00:00Z'));
    });

    it('is reported late when any audience was settled after the deadline', () => {
      const lateTold = [told('authority'), none('partners'), told('individuals', after)];
      expect(externalState({ externalReportDueAt: due, notices: lateTold }, after)).toBe('reported_late');
      expect(isLateNotice(lateTold[2]!, due)).toBe(true);
      expect(isLateNotice(lateTold[0]!, due)).toBe(false);
    });

    it('counts "none affected" recorded after the deadline as late', () => {
      const lateNone = [told('authority'), none('partners', after), none('individuals')];
      expect(externalState({ externalReportDueAt: due, notices: lateNone }, after)).toBe('reported_late');
    });

    it('settles exactly on the deadline in time', () => {
      const onTime = EXTERNAL_AUDIENCES.map((a) => told(a, due));
      expect(externalState({ externalReportDueAt: due, notices: onTime }, after)).toBe('reported');
    });

    it('reads a complete record without a duty as reported, and a partial one or nothing as none', () => {
      const all = EXTERNAL_AUDIENCES.map((a) => told(a));
      expect(externalState({ externalReportDueAt: null, notices: all }, after)).toBe('reported');
      expect(externalState({ externalReportDueAt: null, notices: [told('authority')] }, after)).toBe('none');
      expect(externalState({ externalReportDueAt: null, notices: [] }, after)).toBe('none');
    });

    it('keeps the due date through a duty-ending change only once every audience is settled', () => {
      expect(keepsDueDate(EXTERNAL_AUDIENCES.map((a) => told(a)))).toBe(true);
      expect(keepsDueDate([told('authority'), none('partners')])).toBe(false);
      expect(keepsDueDate([])).toBe(false);
    });

    it('never lets the authority be marked as none affected', () => {
      expect(canMarkNoneAffected('authority')).toBe(false);
      expect(canMarkNoneAffected('partners')).toBe(true);
      expect(canMarkNoneAffected('individuals')).toBe(true);
    });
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

describe('retention dates (FR-13.16)', () => {
  const at = (iso: string) => new Date(iso);

  it('counts the 2 years back from now, leaving the input alone', () => {
    const now = at('2026-12-03T02:45:00Z');
    expect(retentionCutoff(PEOPLE_RETENTION_YEARS, now)).toEqual(at('2024-12-03T02:45:00Z'));
    expect(now).toEqual(at('2026-12-03T02:45:00Z'));
  });

  it('counts the 6 quiet months back from now, across a year end', () => {
    expect(activityCutoff(at('2026-12-03T02:45:00Z'))).toEqual(at('2026-06-03T02:45:00Z'));
    expect(activityCutoff(at('2026-03-15T00:00:00Z'))).toEqual(at('2025-09-15T00:00:00Z'));
  });

  it('stops at the end of a shorter month instead of rolling into the next', () => {
    expect(activityCutoff(at('2026-08-31T12:00:00Z'))).toEqual(at('2026-02-28T12:00:00Z'));
    expect(activityCutoff(at('2028-08-31T12:00:00Z'))).toEqual(at('2028-02-29T12:00:00Z'));
    expect(activityCutoff(at('2026-12-31T12:00:00Z'))).toEqual(at('2026-06-30T12:00:00Z'));
  });
});

describe('acknowledgement targets around days off (FR-13.18)', () => {
  const state = (severity: 'sev3' | 'sev4', filed: string, acknowledged: string) =>
    ackState({
      severity,
      status: 'acknowledged',
      createdAt: new Date(`${filed}T09:00:00Z`),
      acknowledgedAt: new Date(`${acknowledged}T09:00:00Z`),
    });

  it('gives a Sunday report no extra working day', () => {
    expect(state('sev3', '2026-11-22', '2026-11-23')).toBe('met');
    expect(state('sev3', '2026-11-22', '2026-11-24')).toBe('missed');
    expect(state('sev4', '2026-11-22', '2026-11-25')).toBe('met');
    expect(state('sev4', '2026-11-22', '2026-11-26')).toBe('missed');
  });

  it('misses on the Sunday after a Saturday deadline', () => {
    expect(state('sev3', '2026-11-20', '2026-11-22')).toBe('missed');
  });
});

describe('who becomes lead by acknowledging (17 Dec 2026)', () => {
  const asDev = { role: 'dev' as const, userId: 'd' };
  const asUser = { role: 'user' as const, userId: 'u' };
  it('hands the lead of a service incident with none to an acknowledger who can lead', () => {
    const incident = { class: 'service' as const, leadId: null };
    expect(acknowledgerBecomesLead({ to: 'acknowledged', actor: asDev, incident })).toBe(true);
    expect(acknowledgerBecomesLead({ to: 'acknowledged', actor: admin, incident })).toBe(true);
    expect(acknowledgerBecomesLead({ to: 'acknowledged', actor: asUser, incident })).toBe(false);
  });
  it('never sets a lead on a security or field/safety acknowledgement, or when there is one, or on another move', () => {
    for (const cls of ['security', 'field_safety'] as const) {
      expect(acknowledgerBecomesLead({ to: 'acknowledged', actor: admin, incident: { class: cls, leadId: null } })).toBe(false);
    }
    expect(acknowledgerBecomesLead({ to: 'acknowledged', actor: admin, incident: { class: 'service', leadId: 'l' } })).toBe(false);
    expect(acknowledgerBecomesLead({ to: 'investigating', actor: admin, incident: { class: 'service', leadId: null } })).toBe(false);
  });
});

describe('a class change that removes the external duty (17 Dec 2026)', () => {
  const detectedAt = new Date('2026-03-02T08:00:00Z');
  const duty = {
    class: 'security' as const,
    severity: 'sev1' as const,
    status: 'investigating' as const,
    detectedAt,
    externalReportDueAt: new Date('2026-03-05T08:00:00Z'),
    notices: [] as { audience: ExternalAudience }[],
  };
  it('removes the duty when it exists and the new class has none', () => {
    expect(classChangeRemovesDuty(duty, 'service')).toBe(true);
    expect(classChangeRemovesDuty(duty, 'field_safety')).toBe(true);
    expect(classChangeRemovesDuty({ ...duty, severity: 'sev2' }, 'service')).toBe(true);
  });
  it('does not when there was no duty, the class is unchanged, or every audience is settled', () => {
    expect(classChangeRemovesDuty({ ...duty, severity: 'sev3', externalReportDueAt: null }, 'service')).toBe(false);
    expect(classChangeRemovesDuty({ ...duty, class: 'service', externalReportDueAt: null }, 'security')).toBe(false);
    expect(classChangeRemovesDuty(duty, 'security')).toBe(false);
    const settled = EXTERNAL_AUDIENCES.map((audience) => ({ audience }));
    expect(classChangeRemovesDuty({ ...duty, notices: settled }, 'service')).toBe(false);
    // Partly settled is still removed.
    expect(classChangeRemovesDuty({ ...duty, notices: settled.slice(0, 1) }, 'service')).toBe(true);
  });
});

describe('actions that pass on a lead handover (17 Dec 2026)', () => {
  it('passes open actions on a record that takes follow-ups, not done, dropped or rejected ones', () => {
    expect(actionPassesOnHandover({ state: 'open' }, 'investigating')).toBe(true);
    expect(actionPassesOnHandover({ state: 'done' }, 'investigating')).toBe(false);
    expect(actionPassesOnHandover({ state: 'dropped' }, 'investigating')).toBe(false);
    expect(actionPassesOnHandover({ state: 'open' }, 'rejected')).toBe(false);
  });
});
