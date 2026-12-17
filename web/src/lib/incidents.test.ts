import { describe, expect, it } from 'vitest';
import {
  EMPTY_DETAILS,
  ackDueAt,
  ackTargetText,
  boardColumns,
  boardQuery,
  buildDetails,
  audienceList,
  externalFlag,
  describeIncident,
  detailForm,
  detailRows,
  exportQuery,
  formatDuration,
  formatHours,
  incidentSummary,
  isIncidentNotification,
  listQuery,
  localToIso,
  patchParams,
  readListState,
  readableInstants,
  reportRequest,
  statusPrompt,
  timeLeft,
  toLocalInput,
  transitionLabel,
} from './incidents';
import type { IncidentNotification } from './types';

const state = (qs: string, canSeeDeleted = false) =>
  readListState(new URLSearchParams(qs), canSeeDeleted);

describe('status moves (FR-13.6)', () => {
  it('asks for a reason on rejection and reopening, and a summary on resolving', () => {
    expect(statusPrompt('reported', 'rejected')).toBe('reason');
    expect(statusPrompt('resolved', 'investigating')).toBe('reason');
    expect(statusPrompt('closed', 'investigating')).toBe('reason');
    expect(statusPrompt('contained', 'resolved')).toBe('summary');
    expect(statusPrompt('acknowledged', 'investigating')).toBeNull();
    expect(statusPrompt('resolved', 'closed')).toBeNull();
  });

  it('names a reopen as a reopen', () => {
    expect(transitionLabel('closed', 'investigating')).toBe('Reopen');
    expect(transitionLabel('acknowledged', 'investigating')).toBe('Start investigating');
  });
});

describe('time', () => {
  const now = new Date('2026-12-03T12:00:00Z');

  it('formats a duration', () => {
    expect(formatDuration(30_000)).toBe('less than a minute');
    expect(formatDuration(12 * 60_000)).toBe('12 min');
    expect(formatDuration(3 * 3_600_000 + 20 * 60_000)).toBe('3 h 20 min');
    expect(formatDuration(47 * 3_600_000)).toBe('47 h');
    expect(formatDuration(53 * 3_600_000)).toBe('2 d 5 h');
  });

  it('counts down to a deadline and past it', () => {
    expect(timeLeft('2026-12-03T14:00:00Z', now)).toEqual({ overdue: false, text: '2 h left' });
    expect(timeLeft('2026-12-03T11:30:00Z', now)).toEqual({
      overdue: true,
      text: 'overdue by 30 min',
    });
  });

  it('states acknowledgement targets and only dates the hour-based ones', () => {
    expect(ackTargetText({ unit: 'hours', value: 1 })).toBe('within 1 hour');
    expect(ackTargetText({ unit: 'working_days', value: 3 })).toBe('within 3 working days');
    expect(ackDueAt('2026-12-03T12:00:00Z', { unit: 'hours', value: 4 })).toBe(
      '2026-12-03T16:00:00.000Z',
    );
    expect(ackDueAt('2026-12-03T12:00:00Z', { unit: 'working_days', value: 1 })).toBeNull();
  });

  it('round-trips a local input value and refuses an empty one', () => {
    expect(toLocalInput(localToIso('2026-11-30T08:05'))).toBe('2026-11-30T08:05');
    expect(localToIso('')).toBe('');
    expect(localToIso('nonsense')).toBe('');
  });

  it('formats report hours', () => {
    expect(formatHours(null)).toBe('—');
    expect(formatHours(0.5)).toBe('30 min');
    expect(formatHours(5)).toBe('5.0 h');
    expect(formatHours(48)).toBe('2.0 d');
  });

  it('rewrites instants inside a system entry', () => {
    expect(readableInstants('by 2026-12-05T08:00:00.000Z.', () => 'Saturday')).toBe('by Saturday.');
  });
});

describe('class-specific fields (FR-13.3)', () => {
  it('sends only the keys of the chosen class', () => {
    const form = { ...EMPTY_DETAILS, userImpact: ' no sign-in ', stillHappening: 'no' as const };
    expect(buildDetails('service', form)).toEqual({
      userImpact: 'no sign-in',
      usersAffected: undefined, // FR-13.3 - left for the server to demand
      stillHappening: false,
      workaround: null,
    });
    expect(Object.keys(buildDetails('security', form))).toEqual([
      'dataInvolved',
      'personalData',
      'howDiscovered',
      'containment',
    ]);
    expect(Object.keys(buildDetails('field_safety', form))).toEqual([
      'peopleInvolved',
      'anyoneHurt',
      'authoritiesInformed',
      'immediateAction',
    ]);
  });

  it('leaves an unanswered yes/no unset so the server asks', () => {
    expect(buildDetails('service', EMPTY_DETAILS).stillHappening).toBeUndefined();
  });

  it('round-trips stored details and hides empty rows', () => {
    const stored = { userImpact: 'x', usersAffected: 0, stillHappening: true, workaround: null };
    expect(buildDetails('service', detailForm(stored))).toEqual(stored);
    expect(detailRows('service', stored).map(([label]) => label)).toEqual([
      'What users could not do',
      'Estimated users affected',
      'Still happening when reported',
    ]);
  });
});

describe('list state in the URL (FR-4.4, FR-13.15)', () => {
  it('defaults to the table, newest first', () => {
    expect(listQuery(state(''))).toBe('?sort=createdAt&direction=desc&page=1&perPage=25');
    expect(state('').view).toBe('table');
  });

  it('keeps valid filters and drops junk', () => {
    const read = state('class=security&severity=sev9&typeId=abc&from=2026-02-31&region=Oromia');
    expect(read.filters).toMatchObject({
      class: 'security',
      severity: '',
      typeId: '',
      from: '',
      region: 'Oromia',
    });
  });

  it('reads the deleted view only for those who may see it', () => {
    expect(state('deleted=true&view=board').deleted).toBe(false);
    const admin = state('deleted=true&view=board', true);
    expect(admin.deleted).toBe(true);
    expect(admin.view).toBe('table');
  });

  it('resets the page on a filter change, and the type with the class', () => {
    const next = patchParams(new URLSearchParams('page=3&typeId=4&class=service'), {
      class: 'security',
    });
    expect(next.toString()).toBe('class=security');
    expect(patchParams(new URLSearchParams('class=service'), { page: '2' }).get('page')).toBe('2');
  });

  it('exports people only when asked, and never a page', () => {
    const read = state('status=closed&page=2');
    expect(exportQuery(read, false)).toBe('?status=closed&sort=createdAt&direction=desc');
    expect(exportQuery(read, true)).toContain('includePeople=true');
  });

  it('gives each board column its own status', () => {
    expect(boardColumns('')).toHaveLength(7);
    expect(boardColumns('closed')).toEqual(['closed']);
    expect(boardQuery(state('class=service'), 'reported', 20)).toBe(
      '?class=service&status=reported&sort=updatedAt&direction=desc&perPage=20',
    );
  });
});

describe('report period', () => {
  it('sends nothing by default and a range only when it is complete', () => {
    expect(reportRequest(new URLSearchParams()).query).toBe('');
    const half = reportRequest(new URLSearchParams('from=2026-11-01&class=service'));
    expect(half.error).toBe('Choose an end date.');
    expect(half.query).toBe('?class=service');
    expect(reportRequest(new URLSearchParams('from=2026-11-01&to=2026-11-30')).query).toBe(
      '?from=2026-11-01&to=2026-11-30',
    );
  });
});

describe('notifications (FR-13.14)', () => {
  const n: IncidentNotification = {
    id: '1',
    type: 'incident.status',
    readAt: null,
    createdAt: '2026-12-03T00:00:00Z',
    data: {
      incidentId: 'a',
      incidentNumber: 'INC-00001',
      incidentClass: 'security',
      severity: 'sev2',
      status: 'contained',
      actorName: 'Meron',
    },
  };

  it('is told apart from an issue notification and described without a title', () => {
    expect(isIncidentNotification(n)).toBe(true);
    expect(describeIncident(n)).toBe('was moved to Contained by Meron.');
    expect(incidentSummary(n)).toBe('Security incident · SEV2 High · Contained');
    expect(describeIncident({ ...n, type: 'incident.action_overdue' })).not.toContain('Meron');
  });

  it('names the audiences still to be told on an external reminder (FR-13.20)', () => {
    const reminder: IncidentNotification = {
      ...n,
      type: 'incident.external_overdue',
      data: { ...n.data, outstandingAudiences: ['partners', 'individuals'] },
    };
    expect(describeIncident(reminder)).toBe(
      'is past its deadline for reporting outside the organization. Still to be told: affected partners and affected individuals.',
    );
    expect(describeIncident({ ...n, type: 'incident.external_reminder' })).toBe(
      'must soon be reported outside the organization.',
    );
    expect(audienceList(['authority', 'partners', 'individuals'])).toBe(
      'national cyber security authority, affected partners and affected individuals',
    );
    expect(audienceList(['authority'])).toBe('national cyber security authority');
  });

  it('marks an open duty in the list with the audiences left (FR-13.20)', () => {
    expect(externalFlag({ state: 'overdue', outstanding: ['individuals'] })).toBe(
      'External report overdue: 1 of 3 audience to tell',
    );
    expect(externalFlag({ state: 'outstanding', outstanding: ['authority', 'partners', 'individuals'] })).toBe(
      'External report due: 3 of 3 audiences to tell',
    );
    expect(externalFlag({ state: 'reported_late', outstanding: [] })).toBeNull();
  });
});

describe('FR-13.3 - estimated users affected', () => {
  it('sends 0 as a real answer, not as empty', () => {
    const form = { ...EMPTY_DETAILS, userImpact: 'x', usersAffected: '0', stillHappening: 'yes' as const };
    expect(buildDetails('service', form).usersAffected).toBe(0);
  });
});
