import argon2 from 'argon2';
import type { Prisma } from '@prisma/client';
// Importing the shared client loads the root .env first (see src/env.ts).
import { prisma } from '../src/prisma.js';
import { formatIssueNumber } from '../src/domain/issue-number.js';

/**
 * Development seed. Creates the Lersha application line the system is deployed
 * against (Chapter 1), the triage taxonomy, one account per role, and a handful
 * of issues spread across the lifecycle so the dashboard and reports have
 * something to show.
 *
 * The seeded password is for local development only.
 */
const DEV_PASSWORD = 'Password123!';

async function main() {
  const passwordHash = await argon2.hash(DEV_PASSWORD, { type: argon2.argon2id });
  const now = new Date();

  // FR-8.2 - applications.
  const appNames = ['Lersha Agent App', 'Lersha Admin Portal', 'Lersha Marketplace'];
  const applications = [];
  for (const name of appNames) {
    applications.push(
      await prisma.application.upsert({ where: { name }, create: { name }, update: {} }),
    );
  }

  // FR-8.3 - categories.
  const categoryNames = ['Bug', 'Data issue', 'Performance', 'UI / Usability', 'Feature request'];
  const categories = [];
  for (const name of categoryNames) {
    categories.push(
      await prisma.category.upsert({ where: { name }, create: { name }, update: {} }),
    );
  }

  // Chapter 2 - one account per role.
  const people: { name: string; email: string; role: 'admin' | 'dev' | 'user' }[] = [
    { name: 'Kidanemariam Fikadu', email: 'admin@example.com', role: 'admin' },
    { name: 'Dawit Bekele', email: 'dev@example.com', role: 'dev' },
    { name: 'Sara Haile', email: 'dev2@example.com', role: 'dev' },
    { name: 'Meron Tesfaye', email: 'reporter@example.com', role: 'user' },
    { name: 'Abel Girma', email: 'reporter2@example.com', role: 'user' },
  ];

  const users = [];
  for (const person of people) {
    const user = await prisma.user.upsert({
      where: { email: person.email },
      create: {
        ...person,
        passwordHash,
        status: 'active',
        emailVerifiedAt: now,
        invitedAt: now,
        // 2FA is required for admin and dev (NFR-2) but cannot be pre-enrolled
        // without a shared secret; these accounts enrol on first sign-in.
      },
      update: { passwordHash, emailVerifiedAt: now, status: 'active' },
    });
    users.push(user);
  }

  const [admin, dev, dev2, reporter, reporter2] = users as [
    (typeof users)[0],
    (typeof users)[0],
    (typeof users)[0],
    (typeof users)[0],
    (typeof users)[0],
  ];

  // Q2 - reporters only see the applications they are attached to.
  await prisma.applicationUser.deleteMany({
    where: { userId: { in: [reporter.id, reporter2.id] } },
  });
  await prisma.applicationUser.createMany({
    data: [
      { userId: reporter.id, applicationId: applications[0]!.id },
      { userId: reporter.id, applicationId: applications[1]!.id },
      { userId: reporter2.id, applicationId: applications[2]!.id },
    ],
  });

  // FR-9.1 - a few agents, as the nightly sync would leave them.
  const agentSeed = [
    { lershaId: 'LA-1001', firstName: 'Tigist', lastName: 'Alemu', phone: '+251911000001' },
    { lershaId: 'LA-1002', firstName: 'Yohannes', lastName: 'Desta', phone: '+251911000002' },
    { lershaId: 'LA-1003', firstName: 'Hanna', lastName: 'Mulugeta', phone: '+251911000003' },
  ];
  const agents = [];
  for (const agent of agentSeed) {
    agents.push(
      await prisma.lershaAgent.upsert({
        where: { lershaId: agent.lershaId },
        create: agent,
        update: agent,
      }),
    );
  }

  // FR-8.4 - user manuals.
  const manuals = [
    { title: 'Reporting an issue', url: 'https://example.com/manuals/reporting', sequence: 1 },
    { title: 'Triage guide for developers', url: 'https://example.com/manuals/triage', sequence: 2 },
    { title: 'Priority definitions', url: 'https://example.com/manuals/priorities', sequence: 3 },
  ];
  if ((await prisma.userManual.count()) === 0) {
    await prisma.userManual.createMany({ data: manuals });
  }

  // Issues, only if the table is empty, so re-seeding does not pile them up.
  if ((await prisma.issueReport.count()) > 0) {
    console.log('Issues already present; leaving them alone.');
    await summary();
    return;
  }

  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

  type Draft = {
    issue: string;
    description: string;
    steps: string;
    expected: string;
    app: number;
    category: number;
    status: 'open' | 'in_progress' | 'resolved' | 'closed';
    priority: 'not_set' | 'low' | 'medium' | 'high';
    createdBy: string;
    assignedTo?: string;
    resolvedBy?: string;
    createdDaysAgo: number;
    resolvedDaysAgo?: number;
    agent?: number;
  };

  const drafts: Draft[] = [
    {
      issue: 'Agent app crashes when saving a farm visit offline',
      description:
        'The app closes without warning when a visit is saved while the device has no connection. The visit is lost.',
      steps: '1. Turn on airplane mode.\n2. Open a farmer record.\n3. Add a visit and press Save.',
      expected: 'Expected: the visit queues and syncs later. Actual: the app closes and the visit is gone.',
      app: 0,
      category: 0,
      status: 'open',
      priority: 'high',
      createdBy: reporter.id,
      createdDaysAgo: 1,
      agent: 0,
    },
    {
      issue: 'Farmer phone numbers show without the country code',
      description: 'Numbers in the farmer list are missing the +251 prefix, so calls from the app fail.',
      steps: '1. Open the farmer list.\n2. Look at the phone column.',
      expected: 'Expected: +251911234567. Actual: 911234567.',
      app: 0,
      category: 1,
      status: 'in_progress',
      priority: 'medium',
      createdBy: reporter.id,
      assignedTo: dev.id,
      createdDaysAgo: 3,
      agent: 1,
    },
    {
      issue: 'Admin portal export times out on large date ranges',
      description: 'Exporting a full year of records returns a 504 after about 60 seconds.',
      steps: '1. Go to Reports.\n2. Choose a one-year range.\n3. Press Export.',
      expected: 'Expected: a CSV download. Actual: a gateway timeout.',
      app: 1,
      category: 2,
      status: 'resolved',
      priority: 'high',
      createdBy: admin.id,
      assignedTo: dev2.id,
      resolvedBy: dev2.id,
      createdDaysAgo: 12,
      resolvedDaysAgo: 4,
    },
    {
      issue: 'Marketplace price filter resets after paging',
      description: 'Moving to page 2 clears the price filter and shows all listings again.',
      steps: '1. Filter listings by price.\n2. Go to page 2.',
      expected: 'Expected: the filter stays applied. Actual: it is cleared.',
      app: 2,
      category: 3,
      status: 'open',
      priority: 'not_set',
      createdBy: reporter2.id,
      createdDaysAgo: 2,
    },
    {
      issue: 'Login screen shows a blank page on older Android versions',
      description: 'On Android 8 the login screen renders empty; nothing is tappable.',
      steps: '1. Install on an Android 8 device.\n2. Open the app.',
      expected: 'Expected: the login form. Actual: a blank white screen.',
      app: 0,
      category: 0,
      status: 'resolved',
      priority: 'high',
      createdBy: reporter.id,
      assignedTo: dev.id,
      resolvedBy: dev.id,
      createdDaysAgo: 20,
      resolvedDaysAgo: 16,
    },
    {
      issue: 'Duplicate farmer records created by double tap on Save',
      description: 'Tapping Save twice quickly creates two identical farmer records.',
      steps: '1. Create a farmer.\n2. Tap Save twice in quick succession.',
      expected: 'Expected: one record. Actual: two.',
      app: 0,
      category: 0,
      status: 'closed',
      priority: 'medium',
      createdBy: reporter.id,
      assignedTo: dev.id,
      resolvedBy: dev.id,
      createdDaysAgo: 40,
      resolvedDaysAgo: 30,
    },
    {
      issue: 'Dashboard totals disagree with the issue list',
      description: 'The admin dashboard shows 14 open issues but the list shows 12.',
      steps: '1. Open the dashboard.\n2. Compare with the filtered list.',
      expected: 'Expected: the same number in both places. Actual: they differ by two.',
      app: 1,
      category: 1,
      status: 'open',
      priority: 'low',
      createdBy: admin.id,
      createdDaysAgo: 35,
    },
  ];

  let counter = 1;
  for (const draft of drafts) {
    const createdAt = daysAgo(draft.createdDaysAgo);
    const resolvedAt = draft.resolvedDaysAgo != null ? daysAgo(draft.resolvedDaysAgo) : null;

    const data: Prisma.IssueReportCreateInput = {
      issueNumber: formatIssueNumber(counter),
      application: { connect: { id: applications[draft.app]!.id } },
      category: { connect: { id: categories[draft.category]!.id } },
      issue: draft.issue,
      description: draft.description,
      stepsToReproduce: draft.steps,
      expectedActual: draft.expected,
      status: draft.status,
      priority: draft.priority,
      creator: { connect: { id: draft.createdBy } },
      createdAt,
      updatedAt: resolvedAt ?? createdAt,
      ...(draft.assignedTo ? { assignee: { connect: { id: draft.assignedTo } } } : {}),
      ...(draft.resolvedBy ? { resolver: { connect: { id: draft.resolvedBy } } } : {}),
      ...(resolvedAt ? { resolvedAt } : {}),
      ...(draft.status === 'closed' ? { closedAt: resolvedAt ?? createdAt, closeReason: 'resolved_timeout' } : {}),
      ...(draft.agent != null ? { agent: { connect: { id: agents[draft.agent]!.id } } } : {}),
      followers: { create: { userId: draft.createdBy } },
    };

    const issue = await prisma.issueReport.create({ data });

    // NFR-5 - a plausible history for each seeded issue.
    await prisma.issueEvent.create({
      data: {
        issueReportId: issue.id,
        actorId: draft.createdBy,
        field: 'status',
        oldValue: null,
        newValue: 'open',
        createdAt,
      },
    });
    if (draft.assignedTo) {
      await prisma.issueEvent.create({
        data: {
          issueReportId: issue.id,
          actorId: admin.id,
          field: 'assignee',
          oldValue: null,
          newValue: draft.assignedTo,
          createdAt: new Date(createdAt.getTime() + 3_600_000),
        },
      });
    }
    if (resolvedAt) {
      await prisma.issueEvent.create({
        data: {
          issueReportId: issue.id,
          actorId: draft.resolvedBy ?? dev.id,
          field: 'status',
          oldValue: 'in_progress',
          newValue: 'resolved',
          createdAt: resolvedAt,
        },
      });
    }

    counter += 1;
  }

  // FR-1.3 - the counter continues from the last seeded number.
  await prisma.issueCounter.upsert({
    where: { id: 1 },
    create: { id: 1, nextNumber: counter },
    update: { nextNumber: counter },
  });

  // FR-3.1 - a short thread on the first issue.
  const first = await prisma.issueReport.findFirstOrThrow({ orderBy: { issueNumber: 'asc' } });
  await prisma.issueComment.createMany({
    data: [
      {
        issueReportId: first.id,
        comment: 'Reproduced on a Tecno Spark 8 running Android 11. Logs attached to the next comment.',
        createdById: dev.id,
        createdAt: daysAgo(1),
      },
      {
        issueReportId: first.id,
        comment: 'The offline queue write throws before the transaction commits. Looking at it today.',
        createdById: dev.id,
        createdAt: new Date(now.getTime() - 3_600_000 * 6),
      },
    ],
  });

  await summary();
}

async function summary() {
  const [users, applications, categories, issues, agents] = await Promise.all([
    prisma.user.count(),
    prisma.application.count(),
    prisma.category.count(),
    prisma.issueReport.count(),
    prisma.lershaAgent.count(),
  ]);

  console.log('\nSeed complete.');
  console.log(`  ${users} users, ${applications} applications, ${categories} categories`);
  console.log(`  ${issues} issues, ${agents} Lersha agents\n`);
  console.log('Sign in with any of these, password: ' + DEV_PASSWORD);
  console.log('  admin@example.com      (admin - will be asked to enrol in 2FA)');
  console.log('  dev@example.com        (developer - will be asked to enrol in 2FA)');
  console.log('  reporter@example.com   (reporter - 2FA optional)\n');
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
