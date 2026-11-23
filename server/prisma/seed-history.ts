import type { CloseReason, IssueStatus, Priority } from '@prisma/client';
// Importing the shared client loads the root .env first (see src/env.ts).
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { nextIssueNumber } from '../src/domain/issue-number.js';

/**
 * Development history.
 *
 *   npm --workspace server run seed:history              (Jan 2025 to now)
 *   npm --workspace server run seed:history -- --from 2025-01-01 --force
 *
 * ADDS issues dated from January 2025 onwards to the database you already have,
 * so the dashboard trend, the response-time, reopen and backlog reports (FR-6,
 * FR-7.4-7.6) have a long history to draw. Unlike `seed` it wipes nothing.
 *
 * Each issue carries the events the reports are rebuilt from (status, priority,
 * assignee), staff comments for the response-time report, and some are reopened
 * once. The numbers come from the real counter, so they follow the existing issues
 * even though the dates reach further back. Random, but with a fixed seed, so a
 * run is repeatable. Development only: it refuses production.
 */
if (env.isProduction) {
  throw new Error('Refusing to add demo history: NODE_ENV is production.');
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const argValue = (flag: string) => {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const from = new Date(`${argValue('--from') ?? '2025-01-01'}T00:00:00.000Z`);
const force = process.argv.includes('--force');
if (Number.isNaN(from.getTime())) throw new Error('--from must look like 2025-01-01');

/** Small deterministic generator so two runs make the same shape of data. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20250101);
const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!;
const between = (min: number, max: number) => min + rand() * (max - min);
const chance = (p: number) => rand() < p;

const PROBLEMS: { issue: string; description: string; steps: string; expected: string }[] = [
  {
    issue: 'Page does not load after sign-in',
    description: 'After signing in the screen stays blank until the page is refreshed.',
    steps: '1. Sign in\n2. Wait for the home screen',
    expected: 'The home screen appears. Instead it stays blank.',
  },
  {
    issue: 'Payment confirmation not received',
    description: 'The payment went through but no confirmation message arrived.',
    steps: '1. Pay for an order\n2. Wait for the confirmation',
    expected: 'A confirmation within a minute. None arrived.',
  },
  {
    issue: 'Search returns no results',
    description: 'Searching for an item that exists returns an empty list.',
    steps: '1. Open search\n2. Type a known item name',
    expected: 'The item is listed. The list is empty.',
  },
  {
    issue: 'Wrong total shown on the order summary',
    description: 'The total on the summary does not match the sum of the lines.',
    steps: '1. Add two items\n2. Open the summary',
    expected: 'The total equals the lines added up.',
  },
  {
    issue: 'Cannot upload a photo',
    description: 'Choosing a photo shows a spinner that never finishes.',
    steps: '1. Open the profile\n2. Choose a photo',
    expected: 'The photo is saved. The spinner never stops.',
  },
  {
    issue: 'Notification arrives twice',
    description: 'The same notification is delivered two times on the phone.',
    steps: '1. Trigger an update\n2. Check the notifications',
    expected: 'One notification. Two arrive.',
  },
  {
    issue: 'Date shown in the wrong month',
    description: 'A date entered on the form is displayed a month off on the next screen.',
    steps: '1. Enter a date\n2. Save\n3. Open the record',
    expected: 'The same date. A different month is shown.',
  },
  {
    issue: 'App closes when opening the map',
    description: 'The application closes by itself as soon as the map screen opens.',
    steps: '1. Tap Map',
    expected: 'The map opens. The app closes.',
  },
  {
    issue: 'Slow to save a record',
    description: 'Saving takes more than half a minute on a normal connection.',
    steps: '1. Fill in the form\n2. Press Save',
    expected: 'Saved within a few seconds.',
  },
  {
    issue: 'Text cut off on a small screen',
    description: 'Button labels are cut off on a small phone.',
    steps: '1. Open the form on a small phone',
    expected: 'All labels are readable.',
  },
  {
    issue: 'Report export is empty',
    description: 'The exported file has headings but no rows.',
    steps: '1. Open Reports\n2. Export',
    expected: 'A file with the rows shown on screen.',
  },
  {
    issue: 'Password reset email does not arrive',
    description: 'No email arrives after asking for a password reset.',
    steps: '1. Choose Forgot password\n2. Wait ten minutes',
    expected: 'A reset email. Nothing arrives.',
  },
];

type Plan = {
  createdAt: Date;
  priority: Priority;
};

function plan(now: Date): Plan[] {
  const plans: Plan[] = [];
  const months = Math.max(
    1,
    (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + now.getUTCMonth() - from.getUTCMonth() + 1,
  );
  for (let m = 0; m < months; m++) {
    const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + m, 1);
    const end = Math.min(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + m + 1, 1), now.getTime() - DAY);
    const lower = Math.max(start, from.getTime());
    if (end <= lower) continue;
    // A little more reported each month, so the trend is not flat.
    const count = Math.round(8 + (m / months) * 8 + between(-2, 3));
    for (let i = 0; i < count; i++) {
      let at = new Date(between(lower, end));
      // Mostly working days, mostly daytime.
      if ([0, 6].includes(at.getUTCDay()) && chance(0.7)) at = new Date(at.getTime() + 2 * DAY);
      at = new Date(Math.min(at.getTime(), now.getTime() - HOUR));
      at.setUTCHours(Math.floor(between(6, 16)), Math.floor(between(0, 60)), 0, 0);
      const r = rand();
      const priority: Priority = r < 0.1 ? 'not_set' : r < 0.35 ? 'low' : r < 0.75 ? 'medium' : 'high';
      plans.push({ createdAt: at, priority });
    }
  }
  return plans.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

async function main() {
  const now = new Date();
  const [applications, categories, staff, reporters, admins] = await Promise.all([
    prisma.application.findMany({ where: { active: true } }),
    prisma.category.findMany({ where: { active: true } }),
    prisma.user.findMany({ where: { role: 'dev' } }),
    prisma.user.findMany({ where: { role: 'user' } }),
    prisma.user.findMany({ where: { role: 'admin' } }),
  ]);
  if (applications.length === 0 || staff.length === 0 || admins.length === 0) {
    throw new Error('Run `npm run seed` first: there are no applications, developers or admins to attach history to.');
  }
  const authors = reporters.length > 0 ? reporters : admins;

  const earlier = await prisma.issueReport.count({ where: { createdAt: { lt: new Date('2026-01-01T00:00:00Z') } } });
  if (earlier > 0 && !force) {
    console.log(`There are already ${earlier} issues dated before 2026. Add --force to add more history anyway.`);
    return;
  }

  const plans = plan(now);
  let created = 0;
  const byStatus: Record<string, number> = {};

  for (const p of plans) {
    const problem = pick(PROBLEMS);
    const application = pick(applications);
    const reporter = pick(authors);
    const dev = pick(staff);
    const admin = pick(admins);
    const createdAt = p.createdAt;

    // Where does this one end up? Older issues are almost all finished.
    const ageDays = (now.getTime() - createdAt.getTime()) / DAY;
    const stillOpen = chance(ageDays > 60 ? 0.05 : ageDays > 14 ? 0.15 : 0.5);
    const closedDirect = !stillOpen && chance(0.08);

    const hours =
      p.priority === 'high' ? between(4, 48) : p.priority === 'low' ? between(48, 400) : between(12, 120);
    const respondAt = new Date(createdAt.getTime() + between(1, 30) * HOUR);
    const startAt = new Date(createdAt.getTime() + Math.min(hours / 2, 24) * HOUR);

    let status: IssueStatus = 'open';
    let closeReason: CloseReason | null = null;
    let resolvedAt: Date | null = null;
    let closedAt: Date | null = null;
    let assigned = false;
    const events: { actorId: string | null; field: string; oldValue: string | null; newValue: string | null; createdAt: Date }[] = [
      { actorId: reporter.id, field: 'status', oldValue: null, newValue: 'open', createdAt },
    ];
    if (p.priority !== 'not_set') {
      events.push({
        actorId: admin.id,
        field: 'priority',
        oldValue: 'not_set',
        newValue: p.priority,
        createdAt: new Date(createdAt.getTime() + 2 * HOUR),
      });
    }

    if (closedDirect) {
      // Closed from Open: not a bug, or another reason (FR-2.5).
      closeReason = pick<CloseReason>(['not_a_bug', 'other']);
      closedAt = new Date(createdAt.getTime() + between(6, 72) * HOUR);
      status = 'closed';
      events.push({ actorId: admin.id, field: 'status', oldValue: 'open', newValue: 'closed', createdAt: closedAt });
    } else if (stillOpen) {
      if (chance(0.5)) {
        assigned = true;
        status = 'in_progress';
        events.push({ actorId: admin.id, field: 'assignee', oldValue: null, newValue: dev.id, createdAt: new Date(createdAt.getTime() + 3 * HOUR) });
        events.push({ actorId: dev.id, field: 'status', oldValue: 'open', newValue: 'in_progress', createdAt: startAt });
      }
    } else {
      assigned = true;
      events.push({ actorId: admin.id, field: 'assignee', oldValue: null, newValue: dev.id, createdAt: new Date(createdAt.getTime() + 3 * HOUR) });
      events.push({ actorId: dev.id, field: 'status', oldValue: 'open', newValue: 'in_progress', createdAt: startAt });
      resolvedAt = new Date(createdAt.getTime() + hours * HOUR);
      events.push({ actorId: dev.id, field: 'status', oldValue: 'in_progress', newValue: 'resolved', createdAt: resolvedAt });
      status = 'resolved';

      // Now and then the reporter reopens within 14 days (FR-2.5), and it is fixed again.
      if (chance(0.08) && resolvedAt.getTime() + 3 * DAY < now.getTime()) {
        const reopenedAt = new Date(resolvedAt.getTime() + between(4, 60) * HOUR);
        events.push({ actorId: null, field: 'status', oldValue: 'resolved', newValue: 'open', createdAt: reopenedAt });
        const againAt = new Date(reopenedAt.getTime() + between(2, 24) * HOUR);
        events.push({ actorId: dev.id, field: 'status', oldValue: 'open', newValue: 'in_progress', createdAt: againAt });
        resolvedAt = new Date(againAt.getTime() + between(6, 96) * HOUR);
        events.push({ actorId: dev.id, field: 'status', oldValue: 'in_progress', newValue: 'resolved', createdAt: resolvedAt });
      }

      // FR-2.8 - a resolved issue closes by itself after 14 days.
      if (resolvedAt.getTime() > now.getTime()) {
        // Never end in the future.
        resolvedAt = new Date(now.getTime() - HOUR);
        events.length = 0;
        status = 'open';
        resolvedAt = null;
        events.push({ actorId: reporter.id, field: 'status', oldValue: null, newValue: 'open', createdAt });
        assigned = false;
      } else if (resolvedAt.getTime() + 14 * DAY <= now.getTime()) {
        closedAt = new Date(resolvedAt.getTime() + 14 * DAY);
        closeReason = 'resolved_timeout';
        status = 'closed';
        events.push({ actorId: null, field: 'status', oldValue: 'resolved', newValue: 'closed', createdAt: closedAt });
      }
    }

    const last = events.reduce((max, e) => Math.max(max, e.createdAt.getTime()), createdAt.getTime());
    const respond = respondAt.getTime() <= Math.min(last, now.getTime()) ? respondAt : null;

    await prisma.$transaction(async (tx) => {
      const issueNumber = await nextIssueNumber(tx);
      const issue = await tx.issueReport.create({
        data: {
          issueNumber,
          applicationId: application.id,
          categoryId: categories.length > 0 ? pick(categories).id : null,
          issue: `${problem.issue} (${application.name})`,
          description: problem.description,
          stepsToReproduce: problem.steps,
          expectedActual: problem.expected,
          status,
          priority: p.priority,
          createdById: reporter.id,
          assignedTo: assigned ? dev.id : null,
          resolvedAt,
          resolvedBy: resolvedAt ? dev.id : null,
          closedAt,
          closeReason,
          createdAt,
          updatedAt: new Date(last),
          followers: { create: { userId: reporter.id } },
        },
      });
      await tx.issueEvent.createMany({ data: events.map((e) => ({ ...e, issueReportId: issue.id })) });
      if (respond) {
        await tx.issueComment.create({
          data: {
            issueReportId: issue.id,
            comment: 'Thanks for the report. We are looking into this now.',
            createdById: dev.id,
            visibleToReporter: true,
            createdAt: respond,
            updatedAt: respond,
          },
        });
      }
    });
    created++;
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  }

  console.log(`Added ${created} issues dated ${from.toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)}.`);
  console.log('By status:', byStatus);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
