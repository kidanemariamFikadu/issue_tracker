import { describe, expect, it } from 'vitest';
import {
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * The board view on the issue list drags cards between status columns. The list
 * hands back `availableTransitions` so the UI knows where a drop is possible;
 * the lifecycle is still the authority and PATCH /:id/status refuses the rest.
 */
describe('availableTransitions on the issue list (board view)', () => {
  it('lists the moves each role may make, and nothing for a reporter-role account', async () => {
    const app = await makeApplication('Board app');
    await ensureCounter(1);
    const issue = await makeIssue({ application: app, creator: await makeUser({ role: 'user' }), issue: 'Board card' });

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const asAdmin = await admin.get('/api/issues').expect(200);
    const row = asAdmin.body.data.find((r: { id: string }) => r.id === issue.id);
    expect([...row.availableTransitions].sort()).toEqual(['closed', 'in_progress']);

    const member = await makeUser({ role: 'user' });
    await attachToApplication(member, app);
    const asUser = await (await signIn(member)).get('/api/issues').expect(200);
    const seen = asUser.body.data.find((r: { id: string }) => r.id === issue.id);
    // Not the creator, so the reporter-role account has no move on Open.
    expect(seen?.availableTransitions ?? []).toEqual([]);
  });

  it('still refuses a move the list did not offer', async () => {
    const app = await makeApplication('Board app 2');
    await ensureCounter(1);
    const issue = await makeIssue({ application: app, creator: await makeUser({ role: 'user' }), issue: 'Open card' });
    const admin = await signIn(await makeUser({ role: 'admin' }));
    // Open -> Resolved is not a legal move.
    await admin.patch(`/api/issues/${issue.id}/status`).send({ status: 'resolved' }).expect(422);
  });

  it('filters one column by status and reports its own total', async () => {
    const app = await makeApplication('Board app 3');
    await ensureCounter(1);
    await makeIssue({ application: app, creator: await makeUser({ role: 'user' }), issue: 'One' });
    await makeIssue({ application: app, creator: await makeUser({ role: 'user' }), issue: 'Two' });
    const admin = await signIn(await makeUser({ role: 'admin' }));
    const res = await admin.get('/api/issues').query({ status: 'open', perPage: 20 }).expect(200);
    expect(res.body.meta.total).toBe(2);
    const none = await admin.get('/api/issues').query({ status: 'closed', perPage: 20 }).expect(200);
    expect(none.body.meta.total).toBe(0);
  });
});
