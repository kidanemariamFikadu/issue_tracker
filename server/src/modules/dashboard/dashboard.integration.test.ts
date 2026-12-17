import { describe, expect, it } from 'vitest';
import { makeApplication, makeExternalReporter, makeIssue, makeUser, signIn } from '../../test/factories.js';

/** FR-12.11 - the dashboard's recent list never carries an external reporter's contact details. */
describe('dashboard recent list', () => {
  it.each(['admin', 'dev'] as const)('keeps the contact details of an external reporter from a %s', async (role) => {
    const app = await makeApplication();
    const ext = await makeExternalReporter(app, { name: 'Abebe', email: 'abebe@example.test', phone: '+251911000000' });
    await makeIssue({ application: app, externalReporterId: ext.id });

    const agent = await signIn(await makeUser({ role }));
    const body = (await agent.get('/api/dashboard').expect(200)).body;
    expect(body.recent).toHaveLength(1);
    expect(body.recent[0].externalReporter).toEqual(
      expect.objectContaining({ name: 'Abebe' }),
    );
    const text = JSON.stringify(body);
    expect(text).not.toContain('abebe@example.test');
    expect(text).not.toContain('+251911000000');
    expect(body.recent[0].externalReporter.externalUserId).toBeUndefined();
  });
});
