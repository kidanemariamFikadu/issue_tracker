import argon2 from 'argon2';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  Application,
  Category,
  CloseReason,
  IssueStatus,
  LershaAgent,
  Priority,
  Role,
  User,
} from '@prisma/client';
// Importing the shared client loads the root .env first (see src/env.ts).
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { formatIssueNumber } from '../src/domain/issue-number.js';
import { LOG_SAMPLES, makeLog, makePng } from './demo-files.js';
import { encryptSecret } from '../src/domain/integrations.js';

// The seed wipes the tables it owns and creates accounts with a known password,
// known two-factor secrets and fixed demo app keys. It must never run against
// production, whatever the command line says.
if (env.isProduction) {
  throw new Error('Refusing to seed: NODE_ENV is production. The seed is for development databases only.');
}

/**
 * Development seed.
 *
 * Builds a demo instance that is actually worth clicking through: accounts for
 * every role, issues spread across the lifecycle and across several months so
 * the dashboard (FR-6) and the reports (FR-7) have real shapes, comments,
 * followers, history, notifications and attachments that open.
 *
 * It wipes the tables it owns first, so re-running gives the same instance
 * every time. Development only — never point this at production.
 */

const DEMO_PASSWORD = 'Password123!';

/**
 * NFR-2 requires 2FA for admins and developers. Enrolling by phone just to look
 * around is a poor first run, so these accounts are pre-enrolled with fixed
 * secrets and `npm --workspace server run totp` prints the current codes. The
 * check itself is real; only the secret is known in advance.
 */
/**
 * FR-12.1 - fixed module keys for the demo app, so the README can quote them
 * and the module API can be tried without registering an app by hand. A real
 * registration generates random keys and reveals the secret once.
 */
export const DEMO_APP_PUBLIC_KEY = 'pk_demo0000000000000000000000000000000000';
export const DEMO_APP_SECRET = 'sk_demo00000000000000000000000000000000000000000000000000000000000000';

const DEMO_2FA: Record<string, string> = {
  'admin@example.com': 'JBSWY3DPEHPK3PXPJBSWY3DPEH',
  'dev@example.com': 'KRSXG5CTMVRXEZLUKRSXG5CTMV',
  'dev2@example.com': 'MFRGGZDFMZTWQ2LKMFRGGZDFMZ',
};

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A fixed-sequence generator, so every run produces the same instance. */
function makeRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}
const random = makeRandom(20_261_115);
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

const now = new Date();
const daysAgo = (days: number, hour = 9) => {
  const date = new Date(now.getTime() - days * DAY);
  date.setHours(hour, Math.floor(random() * 60), 0, 0);
  return date;
};

async function wipe() {
  // Child rows first; the rest cascade from issues and users.
  await prisma.webhookDelivery.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.issueEvent.deleteMany();
  await prisma.issueFollower.deleteMany();
  await prisma.commentAttachment.deleteMany();
  await prisma.issueComment.deleteMany();
  await prisma.attachment.deleteMany();
  await prisma.issueReport.deleteMany();
  await prisma.externalReporter.deleteMany();
  await prisma.appIntegration.deleteMany();
  await prisma.issueCounter.deleteMany();
  await prisma.apiToken.deleteMany();
  await prisma.session.deleteMany();
  await prisma.inviteToken.deleteMany();
  await prisma.applicationUser.deleteMany();
  await prisma.userManual.deleteMany();
  await prisma.lershaAgent.deleteMany();
  await prisma.category.deleteMany();
  await prisma.application.deleteMany();
  await prisma.user.deleteMany();

  // Clear generated attachment files from any earlier run.
  await fs.rm(path.join(env.storageRoot, 'issues'), { recursive: true, force: true });
  await fs.rm(path.join(env.storageRoot, 'comments'), { recursive: true, force: true });
}

/** Writes a file to the private disk the way the upload path would (NFR-3). */
async function storeDemoFile(
  scope: 'issues' | 'comments',
  originalName: string,
  mimeType: string,
  body: Buffer,
  when: Date,
) {
  const dir = path.posix.join(
    scope,
    String(when.getUTCFullYear()),
    String(when.getUTCMonth() + 1).padStart(2, '0'),
  );
  const name = `${crypto.randomUUID()}${path.extname(originalName)}`;
  await fs.mkdir(path.join(env.storageRoot, dir), { recursive: true });
  await fs.writeFile(path.join(env.storageRoot, dir, name), body);
  return {
    path: path.posix.join(dir, name),
    originalName,
    mimeType,
    sizeBytes: body.byteLength,
  };
}

type IssueSpec = {
  issue: string;
  description: string;
  steps: string;
  expected: string;
  app: number;
  category: number | null;
  status: IssueStatus;
  priority: Priority;
  reporter: number;
  assignee?: number;
  createdDaysAgo: number;
  /** Hours from creation to resolution, for resolved and closed issues. */
  resolveAfterHours?: number;
  closeReason?: CloseReason;
  agent?: number;
  comments?: { by: number; text: string; afterHours: number }[];
  attachment?: 'screenshot' | 'crash-log' | 'timeout-log' | 'api-log' | 'recording-note';
};

async function main() {
  console.log('Clearing the existing demo data…');
  await wipe();

  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });

  // ---- FR-8.2 applications -------------------------------------------------
  const applications: Application[] = [];
  for (const name of [
    'Lersha Agent App',
    'Lersha Admin Portal',
    'Lersha Marketplace',
    'Lersha Payments',
  ]) {
    applications.push(await prisma.application.create({ data: { name } }));
  }

  // ---- FR-8.3 categories ---------------------------------------------------
  const categories: Category[] = [];
  for (const name of [
    'Bug',
    'Data issue',
    'Performance',
    'UI / Usability',
    'Feature request',
  ]) {
    categories.push(await prisma.category.create({ data: { name } }));
  }

  // ---- Chapter 2 accounts --------------------------------------------------
  const people: {
    name: string;
    email: string;
    role: Role;
    status?: 'active' | 'inactive';
  }[] = [
    { name: 'Kidanemariam Fikadu', email: 'admin@example.com', role: 'admin' },
    { name: 'Dawit Bekele', email: 'dev@example.com', role: 'dev' },
    { name: 'Sara Haile', email: 'dev2@example.com', role: 'dev' },
    { name: 'Meron Tesfaye', email: 'reporter@example.com', role: 'user' },
    { name: 'Abel Girma', email: 'reporter2@example.com', role: 'user' },
    { name: 'Hanna Yosef', email: 'reporter3@example.com', role: 'user' },
    { name: 'Bereket Alemu', email: 'former.staff@example.com', role: 'user', status: 'inactive' },
  ];

  const users: User[] = [];
  for (const person of people) {
    const secret = DEMO_2FA[person.email];
    users.push(
      await prisma.user.create({
        data: {
          name: person.name,
          email: person.email,
          role: person.role,
          status: person.status ?? 'active',
          passwordHash,
          emailVerifiedAt: daysAgo(120),
          invitedAt: daysAgo(121),
          ...(secret ? { twoFactorSecret: secret, twoFactorConfirmedAt: daysAgo(119) } : {}),
        },
      }),
    );
  }
  const [admin, dev, dev2, meron, abel, hanna, former] = users as [
    (typeof users)[number],
    (typeof users)[number],
    (typeof users)[number],
    (typeof users)[number],
    (typeof users)[number],
    (typeof users)[number],
    (typeof users)[number],
  ];

  // ---- Q2: which applications each reporter is attached to ------------------
  await prisma.applicationUser.createMany({
    data: [
      { userId: meron.id, applicationId: applications[0]!.id },
      { userId: meron.id, applicationId: applications[1]!.id },
      { userId: abel.id, applicationId: applications[2]!.id },
      { userId: abel.id, applicationId: applications[3]!.id },
      { userId: hanna.id, applicationId: applications[0]!.id },
      { userId: former.id, applicationId: applications[0]!.id },
    ],
  });

  // ---- FR-9.1 Lersha agents -------------------------------------------------
  const agents: LershaAgent[] = [];
  for (const agent of [
    { lershaId: 'LA-1001', firstName: 'Tigist', lastName: 'Alemu', phone: '+251911000001' },
    { lershaId: 'LA-1002', firstName: 'Yohannes', lastName: 'Desta', phone: '+251911000002' },
    { lershaId: 'LA-1003', firstName: 'Hanna', lastName: 'Mulugeta', phone: '+251911000003' },
    { lershaId: 'LA-1004', firstName: 'Samuel', lastName: 'Girma', phone: '+251911000004' },
    { lershaId: 'LA-1005', firstName: 'Rahel', lastName: 'Tadesse', phone: '+251911000005' },
    {
      lershaId: 'LA-0899',
      firstName: 'Getachew',
      lastName: 'Abebe',
      phone: '+251911000006',
      active: false,
    },
  ]) {
    agents.push(await prisma.lershaAgent.create({ data: agent }));
  }

  /**
   * FR-12.1 - a registered app for the embedded reporting module.
   *
   * The keys are fixed so the demo and the docs can quote them. A real
   * registration generates random ones and shows the secret only once; these
   * exist purely so you can try the module API without clicking through the
   * admin screen first.
   */
  const moduleApp = applications[0]!;
  await prisma.appIntegration.create({
    data: {
      applicationId: moduleApp.id,
      publicKey: DEMO_APP_PUBLIC_KEY,
      secretEncrypted: encryptSecret(DEMO_APP_SECRET),
      allowedOrigins: ['http://localhost:5173', 'https://app.example.com'],
      webhookUrl: 'https://app.example.com/hooks/issue-tracker',
      enabled: true,
      createdById: admin.id,
    },
  });

  // FR-12.3 - end users of that app, as their first valid token would create them.
  const externalReporters = [];
  for (const person of [
    {
      externalUserId: 'lersha-user-88412',
      name: 'Almaz Worku',
      email: 'almaz.worku@example.com',
      phone: '+251911778801',
    },
    {
      externalUserId: 'lersha-user-90233',
      name: 'Getnet Assefa',
      email: null,
      phone: '+251911778802',
    },
    {
      externalUserId: 'lersha-user-91077',
      name: 'Birtukan Kassa',
      email: 'birtukan.kassa@example.com',
      phone: null,
    },
  ]) {
    externalReporters.push(
      await prisma.externalReporter.create({
        data: {
          applicationId: moduleApp.id,
          ...person,
          firstSeenAt: daysAgo(30),
          lastSeenAt: daysAgo(1),
        },
      }),
    );
  }

  // ---- FR-8.4 user manuals --------------------------------------------------
  await prisma.userManual.createMany({
    data: [
      { title: 'Reporting an issue', url: 'https://example.com/manuals/reporting', sequence: 1 },
      { title: 'What makes a good bug report', url: 'https://example.com/manuals/good-reports', sequence: 2 },
      { title: 'Triage guide for developers', url: 'https://example.com/manuals/triage', sequence: 3 },
      { title: 'Priority definitions', url: 'https://example.com/manuals/priorities', sequence: 4 },
    ],
  });

  // ---- The issues -----------------------------------------------------------
  const R = { meron: 3, abel: 4, hanna: 5, admin: 0, former: 6 } as const;
  const A = { dawit: 1, sara: 2, admin: 0 } as const;

  const specs: IssueSpec[] = [
    // --- Recent, open, properly triaged (healthy part of the queue) ---
    {
      issue: 'Agent app crashes when saving a farm visit offline',
      description:
        'The app closes without warning when a visit is saved while the device has no connection. The visit is lost and the agent has to re-enter everything.',
      steps: '1. Turn on airplane mode.\n2. Open a farmer record.\n3. Add a visit and press Save.',
      expected:
        'Expected: the visit is queued and syncs when the connection returns.\nActual: the app closes and the visit is gone.',
      app: 0,
      category: 0,
      status: 'in_progress',
      priority: 'high',
      reporter: R.meron,
      assignee: A.dawit,
      createdDaysAgo: 2,
      agent: 0,
      attachment: 'crash-log',
      comments: [
        {
          by: A.dawit,
          text: 'Reproduced on a Tecno Spark 8 running Android 11. The offline queue write throws before the transaction commits, so the row never lands.',
          afterHours: 4,
        },
        {
          by: R.meron,
          text: 'Two more agents hit this yesterday in Oromia. Both lost a full morning of visits.',
          afterHours: 20,
        },
        {
          by: A.dawit,
          text: 'Fix is in review. Holding the write lock for the whole flush was the problem.',
          afterHours: 28,
        },
      ],
    },
    {
      issue: 'Farmer phone numbers show without the country code',
      description:
        'Numbers in the farmer list are missing the +251 prefix, so tapping to call fails on most handsets.',
      steps: '1. Open the farmer list.\n2. Look at the phone column.\n3. Tap a number.',
      expected: 'Expected: +251911234567 and the dialler opens.\nActual: 911234567 and the call fails.',
      app: 0,
      category: 1,
      status: 'in_progress',
      priority: 'medium',
      reporter: R.meron,
      assignee: A.sara,
      createdDaysAgo: 4,
      agent: 1,
      attachment: 'screenshot',
      comments: [
        {
          by: A.sara,
          text: 'The numbers are stored without the prefix upstream. I will normalise on read rather than migrate, so old rows keep working.',
          afterHours: 6,
        },
      ],
    },
    {
      issue: 'Marketplace price filter resets after paging',
      description: 'Moving to page 2 clears the price filter and shows every listing again.',
      steps: '1. Filter listings by price.\n2. Go to page 2.',
      expected: 'Expected: the filter stays applied.\nActual: it is cleared and all listings return.',
      app: 2,
      category: 3,
      status: 'open',
      priority: 'low',
      reporter: R.abel,
      assignee: A.sara,
      createdDaysAgo: 3,
      comments: [
        {
          by: R.abel,
          text: 'Also happens with the region filter, if that helps narrow it down.',
          afterHours: 30,
        },
      ],
    },
    {
      issue: 'Payment confirmation SMS arrives twice',
      description:
        'Agents receive two identical confirmation messages for a single payout, which makes reconciliation confusing.',
      steps: '1. Complete a payout to an agent.\n2. Watch the handset.',
      expected: 'Expected: one confirmation.\nActual: two, a few seconds apart.',
      app: 3,
      category: 0,
      status: 'open',
      priority: 'medium',
      reporter: R.abel,
      assignee: A.dawit,
      createdDaysAgo: 5,
      agent: 3,
      attachment: 'api-log',
    },

    // --- Awaiting triage: no priority or no assignee, over a working day old
    //     (these drive the FR-7.3 triage report) ---
    {
      issue: 'Dashboard totals disagree with the issue list',
      description: 'The admin dashboard shows 14 open issues but the filtered list shows 12.',
      steps: '1. Open the dashboard.\n2. Compare with the issue list filtered to Open.',
      expected: 'Expected: the same number in both places.\nActual: they differ by two.',
      app: 1,
      category: 1,
      status: 'open',
      priority: 'not_set',
      reporter: R.admin,
      createdDaysAgo: 6,
    },
    {
      issue: 'Cannot attach photos larger than about 8 MB',
      description:
        'Attaching a photo from a newer handset fails silently. Nothing appears and no message is shown.',
      steps: '1. Open an issue.\n2. Attach a 12 MP photo straight from the camera.',
      expected: 'Expected: it uploads, or an explanation if it is too large.\nActual: nothing happens.',
      app: 0,
      category: 0,
      status: 'open',
      priority: 'not_set',
      reporter: R.hanna,
      createdDaysAgo: 8,
      agent: 4,
    },
    {
      issue: 'Region dropdown lists woredas in the wrong zone',
      description: 'Several woredas appear under the wrong zone, so agents file visits against the wrong area.',
      steps: '1. Open a farmer record.\n2. Change the region.\n3. Expand the zone list.',
      expected: 'Expected: woredas grouped under their own zone.\nActual: about a dozen are misplaced.',
      app: 0,
      category: 1,
      status: 'open',
      priority: 'high',
      reporter: R.hanna,
      createdDaysAgo: 9,
      attachment: 'screenshot',
    },

    // --- Old and still open: the "over 30 days" backlog bucket ---
    {
      issue: 'Search ignores farmer nicknames',
      description:
        'Agents know many farmers by a nickname, but searching one returns nothing even when it is stored on the record.',
      steps: '1. Open search.\n2. Enter a nickname recorded on a farmer.',
      expected: 'Expected: the farmer is found.\nActual: no results.',
      app: 0,
      category: 4,
      status: 'open',
      priority: 'low',
      reporter: R.meron,
      createdDaysAgo: 47,
    },
    {
      issue: 'Export column order changes between downloads',
      description:
        'Two exports taken minutes apart have their columns in a different order, which breaks the finance team spreadsheet.',
      steps: '1. Export the issue list.\n2. Export it again.\n3. Compare the headers.',
      expected: 'Expected: a stable column order.\nActual: the order varies.',
      app: 1,
      category: 1,
      status: 'open',
      priority: 'medium',
      reporter: R.admin,
      assignee: A.sara,
      createdDaysAgo: 38,
    },

    // --- Resolved recently: the reporter can still reopen (FR-2.5) ---
    {
      issue: 'Admin portal export times out on large date ranges',
      description: 'Exporting a full year of records returns a gateway timeout after about a minute.',
      steps: '1. Go to Reports.\n2. Choose a one-year range.\n3. Press Export.',
      expected: 'Expected: a CSV download.\nActual: a 504 after roughly 60 seconds.',
      app: 1,
      category: 2,
      status: 'resolved',
      priority: 'high',
      reporter: R.admin,
      assignee: A.sara,
      createdDaysAgo: 14,
      resolveAfterHours: 96,
      attachment: 'timeout-log',
      comments: [
        {
          by: A.sara,
          text: 'The worksheet was being built in memory before anything was sent. It streams now, and a year of data comes back in about nine seconds.',
          afterHours: 90,
        },
      ],
    },
    {
      issue: 'Agent list slow to open on older handsets',
      description: 'Opening the agent list takes 8 to 10 seconds on a 2 GB device.',
      steps: '1. Sign in on an older handset.\n2. Open the agent list.',
      expected: 'Expected: under two seconds.\nActual: eight to ten.',
      app: 0,
      category: 2,
      status: 'resolved',
      priority: 'medium',
      reporter: R.hanna,
      assignee: A.dawit,
      createdDaysAgo: 11,
      resolveAfterHours: 54,
      agent: 2,
    },

    // --- Closed: duplicates, not-a-bug, and ordinary completions ---
    {
      issue: 'Login screen blank on older Android versions',
      description: 'On Android 8 the login screen renders empty and nothing is tappable.',
      steps: '1. Install on an Android 8 device.\n2. Open the app.',
      expected: 'Expected: the login form.\nActual: a blank white screen.',
      app: 0,
      category: 0,
      status: 'closed',
      priority: 'high',
      reporter: R.meron,
      assignee: A.dawit,
      createdDaysAgo: 34,
      resolveAfterHours: 72,
      attachment: 'screenshot',
      comments: [
        {
          by: A.dawit,
          text: 'A CSS feature we rely on is not supported there. Added a fallback and tested on an Android 8 emulator.',
          afterHours: 60,
        },
      ],
    },
    {
      issue: 'Duplicate farmer records from a double tap on Save',
      description: 'Tapping Save twice quickly creates two identical farmer records.',
      steps: '1. Create a farmer.\n2. Tap Save twice in quick succession.',
      expected: 'Expected: one record.\nActual: two.',
      app: 0,
      category: 0,
      status: 'closed',
      priority: 'medium',
      reporter: R.meron,
      assignee: A.dawit,
      createdDaysAgo: 56,
      resolveAfterHours: 120,
      attachment: 'api-log',
    },
    {
      issue: 'Marketplace shows prices without a currency',
      description: 'Listing prices appear as bare numbers with no currency, which is ambiguous for cross-border sellers.',
      steps: '1. Open the marketplace.\n2. Look at any listing.',
      expected: 'Expected: a currency alongside the amount.\nActual: a bare number.',
      app: 2,
      category: 3,
      status: 'closed',
      priority: 'low',
      reporter: R.abel,
      assignee: A.sara,
      createdDaysAgo: 62,
      resolveAfterHours: 200,
    },
    {
      issue: 'Request: dark mode for the agent app',
      description: 'Agents working at dawn would like a dark theme to save battery and reduce glare.',
      steps: 'n/a — this is a request rather than a fault.',
      expected: 'Expected: a dark theme option.\nActual: light only.',
      app: 0,
      category: 4,
      status: 'closed',
      priority: 'low',
      reporter: R.hanna,
      createdDaysAgo: 29,
      closeReason: 'not_a_bug',
      comments: [
        {
          by: A.admin,
          text: 'Worth doing, but it belongs in the product backlog rather than here. Closing so it does not sit in triage.',
          afterHours: 48,
        },
      ],
    },

    // --- Issues from the reporter who has since been deactivated ---
    {
      issue: 'Visit notes lose their line breaks',
      description: 'Notes entered across several lines appear as one run-on paragraph after syncing.',
      steps: '1. Add a visit note with line breaks.\n2. Sync and reopen it.',
      expected: 'Expected: the line breaks are kept.\nActual: everything is on one line.',
      app: 0,
      category: 0,
      status: 'resolved',
      priority: 'low',
      reporter: R.former,
      assignee: A.dawit,
      createdDaysAgo: 75,
      resolveAfterHours: 140,
    },

    // --- Older history, for the monthly report series ---
    {
      issue: 'Payout totals rounded inconsistently',
      description: 'Some payouts round to two decimals and others to whole birr, so statements do not reconcile.',
      steps: '1. Run a payout batch.\n2. Compare the statement with the ledger.',
      expected: 'Expected: one rounding rule everywhere.\nActual: two.',
      app: 3,
      category: 1,
      status: 'closed',
      priority: 'high',
      reporter: R.abel,
      assignee: A.sara,
      createdDaysAgo: 88,
      resolveAfterHours: 60,
    },
    {
      issue: 'Admin portal session expires while typing',
      description: 'A long report write-up is lost when the session expires mid-edit.',
      steps: '1. Start a long note in the portal.\n2. Leave it for half an hour.\n3. Save.',
      expected: 'Expected: a warning before anything is lost.\nActual: the text is gone.',
      app: 1,
      category: 3,
      status: 'closed',
      priority: 'medium',
      reporter: R.admin,
      assignee: A.dawit,
      createdDaysAgo: 96,
      resolveAfterHours: 180,
    },
    {
      issue: 'Agent photos upload at full resolution over mobile data',
      description: 'Photos are sent uncompressed, which burns through an agent data bundle in a morning.',
      steps: '1. Attach a photo on mobile data.\n2. Watch the data counter.',
      expected: 'Expected: compressed before sending.\nActual: full resolution.',
      app: 0,
      category: 2,
      status: 'closed',
      priority: 'high',
      reporter: R.hanna,
      assignee: A.dawit,
      createdDaysAgo: 104,
      resolveAfterHours: 96,
      agent: 4,
    },
    {
      issue: 'Marketplace listing images appear rotated',
      description: 'Portrait photos from some handsets display sideways in listings.',
      steps: '1. Upload a portrait photo from an iPhone.\n2. View the listing.',
      expected: 'Expected: upright.\nActual: rotated 90 degrees.',
      app: 2,
      category: 3,
      status: 'closed',
      priority: 'low',
      reporter: R.abel,
      assignee: A.sara,
      createdDaysAgo: 112,
      resolveAfterHours: 240,
      attachment: 'screenshot',
    },
  ];

  console.log(`Creating ${specs.length} issues…`);

  const created: { id: string; issueNumber: string; spec: IssueSpec }[] = [];
  let counter = 1;

  for (const spec of specs) {
    const createdAt = daysAgo(spec.createdDaysAgo);
    const resolvedAt =
      spec.resolveAfterHours != null
        ? new Date(createdAt.getTime() + spec.resolveAfterHours * HOUR)
        : null;
    const resolver = spec.assignee != null ? users[spec.assignee]! : dev;

    const isClosed = spec.status === 'closed';
    const closeReason: CloseReason | null = isClosed
      ? (spec.closeReason ?? (resolvedAt ? 'resolved_timeout' : 'other'))
      : null;
    const closedAt = isClosed
      ? new Date((resolvedAt ?? createdAt).getTime() + 14 * DAY)
      : null;

    const issue = await prisma.issueReport.create({
      data: {
        issueNumber: formatIssueNumber(counter),
        applicationId: applications[spec.app]!.id,
        categoryId: spec.category == null ? null : categories[spec.category]!.id,
        issue: spec.issue,
        description: spec.description,
        stepsToReproduce: spec.steps,
        expectedActual: spec.expected,
        status: spec.status,
        priority: spec.priority,
        createdById: users[spec.reporter]!.id,
        assignedTo: spec.assignee != null ? users[spec.assignee]!.id : null,
        agentId: spec.agent != null ? agents[spec.agent]!.id : null,
        resolvedAt,
        resolvedBy: resolvedAt ? resolver.id : null,
        closedAt,
        closeReason,
        createdAt,
        updatedAt: closedAt ?? resolvedAt ?? createdAt,
        // FR-1.3 - the creator follows their own issue.
        followers: { create: { userId: users[spec.reporter]!.id } },
      },
    });

    // ---- NFR-5 history ----
    const events: {
      actorId: string | null;
      field: string;
      oldValue: string | null;
      newValue: string | null;
      createdAt: Date;
    }[] = [
      {
        actorId: users[spec.reporter]!.id,
        field: 'status',
        oldValue: null,
        newValue: 'open',
        createdAt,
      },
    ];

    if (spec.priority !== 'not_set') {
      events.push({
        actorId: admin.id,
        field: 'priority',
        oldValue: 'not_set',
        newValue: spec.priority,
        createdAt: new Date(createdAt.getTime() + 2 * HOUR),
      });
    }
    if (spec.assignee != null) {
      events.push({
        actorId: admin.id,
        field: 'assignee',
        oldValue: null,
        newValue: users[spec.assignee]!.id,
        createdAt: new Date(createdAt.getTime() + 3 * HOUR),
      });
    }
    if (spec.status === 'in_progress' || resolvedAt) {
      events.push({
        actorId: resolver.id,
        field: 'status',
        oldValue: 'open',
        newValue: 'in_progress',
        createdAt: new Date(createdAt.getTime() + 5 * HOUR),
      });
    }
    if (resolvedAt) {
      events.push({
        actorId: resolver.id,
        field: 'status',
        oldValue: 'in_progress',
        newValue: 'resolved',
        createdAt: resolvedAt,
      });
    }
    if (isClosed && closedAt) {
      events.push({
        // FR-2.8 - the 14-day auto-close shows the system, not a user.
        actorId: closeReason === 'resolved_timeout' ? null : admin.id,
        field: 'status',
        oldValue: resolvedAt ? 'resolved' : 'open',
        newValue: 'closed',
        createdAt: closedAt,
      });
    }
    await prisma.issueEvent.createMany({ data: events.map((e) => ({ ...e, issueReportId: issue.id })) });

    // ---- FR-1.2 attachments ----
    if (spec.attachment) {
      const stored = await (async () => {
        switch (spec.attachment) {
          case 'screenshot':
            return storeDemoFile(
              'issues',
              'screenshot.png',
              'image/png',
              makePng(480, 300, [
                40 + Math.floor(random() * 120),
                90 + Math.floor(random() * 110),
                160 + Math.floor(random() * 80),
              ]),
              createdAt,
            );
          case 'crash-log':
            return storeDemoFile('issues', 'crash.log', 'text/plain', makeLog(LOG_SAMPLES.crash!), createdAt);
          case 'timeout-log':
            return storeDemoFile('issues', 'export-timeout.log', 'text/plain', makeLog(LOG_SAMPLES.timeout!), createdAt);
          case 'api-log':
            return storeDemoFile('issues', 'api.log', 'text/plain', makeLog(LOG_SAMPLES.api!), createdAt);
          default:
            return storeDemoFile(
              'issues',
              'recording-notes.txt',
              'text/plain',
              makeLog(['Screen recording notes', 'The freeze happens at 00:14.']),
              createdAt,
            );
        }
      })();
      await prisma.attachment.create({
        data: { ...stored, issueReportId: issue.id, createdAt },
      });
    }

    // ---- FR-3.1 comments, with a screenshot on the first one ----
    for (const [index, comment] of (spec.comments ?? []).entries()) {
      const commentAt = new Date(createdAt.getTime() + comment.afterHours * HOUR);
      const row = await prisma.issueComment.create({
        data: {
          issueReportId: issue.id,
          comment: comment.text,
          createdById: users[comment.by]!.id,
          createdAt: commentAt,
          updatedAt: commentAt,
        },
      });
      if (index === 0 && spec.attachment === 'crash-log') {
        const stored = await storeDemoFile(
          'comments',
          'device-info.png',
          'image/png',
          makePng(420, 260, [200, 120, 60]),
          commentAt,
        );
        await prisma.commentAttachment.create({
          data: { ...stored, issueCommentId: row.id, createdAt: commentAt },
        });
      }
      // FR-3.2 - a commenter who is not the creator ends up following along.
      if (users[comment.by]!.id !== users[spec.reporter]!.id) {
        await prisma.issueFollower.upsert({
          where: {
            issueReportId_userId: { issueReportId: issue.id, userId: users[comment.by]!.id },
          },
          create: { issueReportId: issue.id, userId: users[comment.by]!.id },
          update: {},
        });
      }
    }

    created.push({ id: issue.id, issueNumber: issue.issueNumber, spec });
    counter += 1;
  }

  /**
   * FR-12.5 - issues filed from inside a Lersha app. These have no staff
   * creator: an external reporter filed them, the app sent the context, and
   * the thread mixes internal staff notes with replies the reporter can see
   * (FR-3.6).
   */
  const moduleDrafts: {
    issue: string;
    description: string;
    reporter: number;
    status: IssueStatus;
    priority: Priority;
    assignee?: number;
    createdDaysAgo: number;
    resolveAfterHours?: number;
    context: Record<string, string>;
    comments?: { byStaff?: number; visible: boolean; text: string; afterHours: number }[];
  }[] = [
    {
      issue: 'I cannot upload my harvest photo',
      description:
        'Every time I choose a photo of my harvest the screen spins and then nothing happens. I tried four times.',
      reporter: 0,
      status: 'in_progress',
      priority: 'high',
      assignee: A.dawit,
      createdDaysAgo: 1,
      context: {
        appVersion: '4.2.1',
        platform: 'android',
        osVersion: 'Android 13',
        deviceModel: 'Samsung A14',
        screen: '/harvest/new',
        language: 'am',
      },
      comments: [
        {
          byStaff: A.dawit,
          visible: false,
          text: 'Internal: same signature as IR-00001, the offline queue write. Not telling them that yet.',
          afterHours: 3,
        },
        {
          byStaff: A.dawit,
          visible: true,
          text: 'Thank you for reporting this. We have found the cause and a fix is on the way. In the meantime, please try again once you have a stronger signal.',
          afterHours: 4,
        },
        {
          visible: true,
          text: 'Thank you. It worked when I moved closer to town.',
          afterHours: 9,
        },
      ],
    },
    {
      issue: 'Wrong price shown for teff',
      description: 'The marketplace shows 4,200 birr but the buyer says it should be 4,800.',
      reporter: 1,
      status: 'open',
      priority: 'medium',
      createdDaysAgo: 2,
      context: {
        appVersion: '4.2.0',
        platform: 'ios',
        osVersion: 'iOS 17.4',
        deviceModel: 'iPhone 12',
        screen: '/market/listing/8841',
        language: 'en',
      },
      comments: [
        {
          byStaff: A.admin,
          visible: false,
          text: 'Internal: likely the same rounding fault as the payout one. Checking with finance before replying.',
          afterHours: 5,
        },
      ],
    },
    {
      issue: 'App logs me out every morning',
      description:
        'I have to sign in again every day. It did not do this before the last update.',
      reporter: 2,
      status: 'resolved',
      priority: 'medium',
      assignee: A.sara,
      createdDaysAgo: 9,
      resolveAfterHours: 60,
      context: {
        appVersion: '4.1.9',
        platform: 'android',
        osVersion: 'Android 11',
        deviceModel: 'Tecno Spark 8',
        screen: '/home',
        language: 'om',
      },
      comments: [
        {
          byStaff: A.sara,
          visible: true,
          text: 'This is fixed in version 4.2.1. Please update the app from the store and let us know if it happens again.',
          afterHours: 58,
        },
      ],
    },
  ];

  for (const draft of moduleDrafts) {
    const createdAt = daysAgo(draft.createdDaysAgo);
    const resolvedAt =
      draft.resolveAfterHours != null
        ? new Date(createdAt.getTime() + draft.resolveAfterHours * HOUR)
        : null;
    const reporter = externalReporters[draft.reporter]!;

    const issue = await prisma.issueReport.create({
      data: {
        issueNumber: formatIssueNumber(counter),
        applicationId: moduleApp.id,
        issue: draft.issue,
        description: draft.description,
        // FR-12.5 - optional in the module, so they arrive empty.
        stepsToReproduce: '',
        expectedActual: '',
        status: draft.status,
        priority: draft.priority,
        source: 'embed',
        externalReporterId: reporter.id,
        clientContext: draft.context,
        assignedTo: draft.assignee != null ? users[draft.assignee]!.id : null,
        resolvedAt,
        resolvedBy: resolvedAt && draft.assignee != null ? users[draft.assignee]!.id : null,
        createdAt,
        updatedAt: resolvedAt ?? createdAt,
      },
    });
    counter += 1;

    await prisma.issueEvent.create({
      data: {
        issueReportId: issue.id,
        // No tracker account filed it.
        actorId: null,
        field: 'status',
        oldValue: null,
        newValue: 'open',
        createdAt,
      },
    });
    if (resolvedAt && draft.assignee != null) {
      await prisma.issueEvent.create({
        data: {
          issueReportId: issue.id,
          actorId: users[draft.assignee]!.id,
          field: 'status',
          oldValue: 'in_progress',
          newValue: 'resolved',
          createdAt: resolvedAt,
        },
      });
    }

    for (const comment of draft.comments ?? []) {
      const commentAt = new Date(createdAt.getTime() + comment.afterHours * HOUR);
      await prisma.issueComment.create({
        data: {
          issueReportId: issue.id,
          comment: comment.text,
          // Exactly one author column is set (PRD Chapter 4).
          ...(comment.byStaff != null
            ? { createdById: users[comment.byStaff]!.id }
            : { externalReporterId: reporter.id }),
          visibleToReporter: comment.visible,
          createdAt: commentAt,
          updatedAt: commentAt,
        },
      });
    }
  }

  // ---- FR-2.6 a duplicate pair, so the link is visible in the UI ----
  const duplicateSource = created.find((c) => c.spec.issue.startsWith('Duplicate farmer records'))!;
  const duplicateTarget = created.find((c) => c.spec.issue.startsWith('Agent app crashes'))!;
  const extraCreatedAt = daysAgo(3, 11);
  const duplicate = await prisma.issueReport.create({
    data: {
      issueNumber: formatIssueNumber(counter),
      applicationId: applications[0]!.id,
      categoryId: categories[0]!.id,
      issue: 'App closes when I save a visit with no signal',
      description:
        'Reported by a second agent: saving a visit with no bars closes the app and the visit is lost.',
      stepsToReproduce: '1. No signal.\n2. Save a visit.',
      expectedActual: 'Expected: it saves.\nActual: the app closes.',
      status: 'closed',
      priority: 'high',
      createdById: hanna.id,
      duplicateOfId: duplicateTarget.id,
      closeReason: 'duplicate',
      closedAt: daysAgo(2, 15),
      createdAt: extraCreatedAt,
      updatedAt: daysAgo(2, 15),
      agentId: agents[2]!.id,
      followers: { create: { userId: hanna.id } },
    },
  });
  counter += 1;
  await prisma.issueEvent.createMany({
    data: [
      {
        issueReportId: duplicate.id,
        actorId: hanna.id,
        field: 'status',
        oldValue: null,
        newValue: 'open',
        createdAt: extraCreatedAt,
      },
      {
        issueReportId: duplicate.id,
        actorId: admin.id,
        field: 'status',
        oldValue: 'open',
        newValue: 'closed',
        createdAt: daysAgo(2, 15),
      },
      {
        issueReportId: duplicate.id,
        actorId: admin.id,
        field: 'duplicate_of',
        oldValue: null,
        newValue: duplicateTarget.issueNumber,
        createdAt: daysAgo(2, 15),
      },
    ],
  });
  // FR-2.6 - the duplicate's reporter follows the original.
  await prisma.issueFollower.upsert({
    where: { issueReportId_userId: { issueReportId: duplicateTarget.id, userId: hanna.id } },
    create: { issueReportId: duplicateTarget.id, userId: hanna.id },
    update: {},
  });
  void duplicateSource;

  // ---- FR-1.3 the counter continues from the last seeded number ----
  await prisma.issueCounter.create({ data: { id: 1, nextNumber: counter } });

  // ---- FR-5.1 notifications, so the bell has unread items ----
  const notifications: {
    type: string;
    notifiableId: string;
    data: object;
    readAt: Date | null;
    createdAt: Date;
  }[] = [];

  const notifyFor = (
    entry: (typeof created)[number],
    type: string,
    recipientIndex: number,
    actorIndex: number,
    at: Date,
    read: boolean,
    extra: Record<string, unknown> = {},
  ) => {
    notifications.push({
      type,
      notifiableId: users[recipientIndex]!.id,
      readAt: read ? new Date(at.getTime() + 2 * HOUR) : null,
      createdAt: at,
      data: {
        issueId: entry.id,
        issueNumber: entry.issueNumber,
        title: entry.spec.issue,
        application: applications[entry.spec.app]!.name,
        status: entry.spec.status,
        priority: entry.spec.priority,
        actorId: users[actorIndex]!.id,
        actorName: users[actorIndex]!.name,
        ...extra,
      },
    });
  };

  for (const entry of created) {
    const createdAt = daysAgo(entry.spec.createdDaysAgo);
    // The admins hear about every new issue (FR-1.4), unless they filed it.
    if (entry.spec.reporter !== R.admin) {
      notifyFor(entry, 'issue.created', R.admin, entry.spec.reporter, createdAt, entry.spec.createdDaysAgo > 7);
    }
    // The assignee hears about the assignment (FR-2.3).
    if (entry.spec.assignee != null) {
      notifyFor(
        entry,
        'issue.assigned',
        entry.spec.assignee,
        R.admin,
        new Date(createdAt.getTime() + 3 * HOUR),
        entry.spec.createdDaysAgo > 5,
      );
    }
    // The reporter hears about comments (FR-3.2, GAP-12) and resolutions.
    for (const comment of entry.spec.comments ?? []) {
      if (comment.by !== entry.spec.reporter) {
        notifyFor(
          entry,
          'comment.added',
          entry.spec.reporter,
          comment.by,
          new Date(createdAt.getTime() + comment.afterHours * HOUR),
          entry.spec.createdDaysAgo > 5,
          { excerpt: comment.text.slice(0, 140) },
        );
      }
    }
    if (entry.spec.resolveAfterHours != null && entry.spec.assignee != null) {
      notifyFor(
        entry,
        'issue.resolved',
        entry.spec.reporter,
        entry.spec.assignee,
        new Date(createdAt.getTime() + entry.spec.resolveAfterHours * HOUR),
        entry.spec.createdDaysAgo > 12,
      );
    }
  }

  await prisma.notification.createMany({ data: notifications });

  await summary();
}

async function summary() {
  const [users, apps, cats, issues, comments, attachments, notifications, agents] =
    await Promise.all([
      prisma.user.count(),
      prisma.application.count(),
      prisma.category.count(),
      prisma.issueReport.count(),
      prisma.issueComment.count(),
      prisma.attachment.count(),
      prisma.notification.count(),
      prisma.lershaAgent.count(),
    ]);

  const byStatus = await prisma.issueReport.groupBy({ by: ['status'], _count: { _all: true } });

  console.log('\n' + '='.repeat(68));
  console.log('  Demo data ready');
  console.log('='.repeat(68));
  console.log(
    `  ${issues} issues (${byStatus
      .map((s) => `${s._count._all} ${s.status}`)
      .join(', ')})`,
  );
  console.log(
    `  ${users} users · ${apps} applications · ${cats} categories · ${agents} agents`,
  );
  console.log(`  ${comments} comments · ${attachments} attachments · ${notifications} notifications`);

  const [embedIssues, reporters] = await Promise.all([
    prisma.issueReport.count({ where: { source: 'embed' } }),
    prisma.externalReporter.count(),
  ]);
  console.log(
    `  ${embedIssues} filed through the embedded module by ${reporters} external reporters`,
  );
  console.log('');
  console.log(`  Password for every account:  ${DEMO_PASSWORD}`);
  console.log('');
  console.log('  admin@example.com      Administrator  — reports, settings, assignment, export');
  console.log('  dev@example.com        Developer      — triage, status changes, duplicates');
  console.log('  reporter@example.com   Reporter       — files issues, sees 2 of 4 applications');
  console.log('  reporter2@example.com  Reporter       — sees the other 2 applications');
  console.log('');
  console.log('  Admin and developer accounts need a 2FA code (NFR-2). Print one with:');
  console.log('      npm --workspace server run totp');
  console.log('='.repeat(68) + '\n');
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

export { DEMO_2FA, DEMO_PASSWORD };
