# Issue Tracker — notes for Claude

Read `README.md` first; it covers setup, scripts and the endpoint list. This file
holds the conventions that are easy to break.

## The source of truth is the PRD

`docs/PRD-v1.16.docx` is the specification (v1.1 to v1.15 are kept as previous
versions). v1.16 closes the last open questions: Q13 (the first adopter is the Lersha Agent App;
Kidanemariam Fikadu owns token signing and the webhook receiver) and Q16 (no review date committed;
languages stay English in production until reviewed). No question is open. v1.15 records the Docker verification of 17 December 2026 (image, backup, restore test,
recover-account run in Docker; two faults fixed: the migrate service mounts the attachments volume,
the backups directory is mode 0700). v1.14 records the scheduled backup and quarterly restore test (NFR-6; `domain/backup.ts`,
`commands/backup-jobs.ts`, `backup_runs`, `backup.failed`; the database password reaches pg tools only
as PGPASSWORD; the restore test never touches the live database). The image build, a backup and a
restore test were run in Docker (two compose/permission faults found and fixed); the scheduler's own nightly runs were not observed. v1.13 records the operator `recover-account` command (FR-10.4; no HTTP route, never add one;
removes every second factor, ends sessions, retires the password, issues a one-time link that does not
sign in; append-only `account_recovery_log`; `notifyAccount('account.recovered')`).
v1.12 records four built incident rules: a participant counts only while active and able
to lead (`actsAsParticipant`); open follow-up actions pass to the admin on a lead handover;
acknowledging a lead-less service incident makes the acknowledger lead (`acknowledgerBecomesLead`);
a class change that removes the 72-hour duty needs a written reason (`classChangeRemovesDuty`).
v1.11 answers Q25 (rejected and never-closed security/field records are removed 7 years
after closing, rejection, or reporting once quiet 6 months) and Q26 (triage is overdue only once a
whole working day has passed after the filing day, via `pastWorkingDayDeadline`); both are built.
v1.10 records what was built after v1.9: passkeys, Docker deployment with a bundled or
external PostgreSQL, the first-admin command, and the GAP-22 fixes (open: NFR-6 scheduled backups,
demoted participant access, action-owner handover, leaderless incidents, class-change duty removal,
Q13, Q16). v1.9 follows an audit against the system: it records the fixes’ rules, lists smaller
shortfalls as GAP-22 and raises Q25 (retention of unclosed restricted incidents) and Q26 (when
triage is overdue). v1.8 records the answers to Q23 and Q24 and adds rules that **are built** (GAP-20, GAP-21):
Saturday as a working day for every response target, first-response working hours
(Mon–Fri 08:30–17:30 less 12:30–13:30, Sat 08:30–12:30, East Africa Time; Not set takes the
medium target) (GAP-20); and, for incidents, rejected ones out of report figures, people's
details expiring on rejected and stale records, and external reporting recorded per audience
(national cyber security authority, affected partners, affected individuals) (GAP-21). Follow-up
actions on a rejected incident are ignored everywhere (FR-13.13).
v1.7 specifies the incident reporting module (3.13, FR-13, NFR-10) for
service, security and field/safety incidents, which **is built** (closes GAP-19; see "Incidents"
below). Q18–Q22 are answered (email for SEV1/SEV2, 7-year records, 72-hour external
reporting for serious security incidents, first-response targets by priority, GAP-20);
Q23 (who is told) and Q24 (working hours) are answered in v1.8. v1.7
also records the issue board view (FR-4.6) and guide chapters and printing (FR-8.7). v1.6 adds the response-time, reopen and backlog reports (3.7, FR-7.4–FR-7.7)
and records the admin Languages tab, the built-in guides and Settings → Branding
(FR-8.6–FR-8.8). v1.5 specified the redesigned dashboard (3.6, FR-6.1–FR-6.7): a
Week/Month/Year period and application filter kept in the URL, trend,
breakdown, triage, in-app and "your queue" panels — every figure scoped by
`buildIssueWhere`, and overdue counted through `domain/holidays.ts`. The module-language work after v1.4 (the code half of GAP-17, Q17's answer, `?preview=1`,
the admin language screen) is recorded in v1.6. v1.3 added the embedded reporting module (3.12, FR-12) and removed the
Lersha agent sync (3.9); that module **is** built, which closed GAP-16. v1.4
answers Q15: the module must offer English, Amharic, Afaan Oromo, Tigrinya,
Somali and Sidamo (FR-12.12). The **mechanism** is built — selection order,
tag matching, English fallback, translated server errors and a language picker
— which closes the code half of GAP-17. What is **not** done is human: the four
drafts in `docs/translations/module-strings-draft.json` are machine output
marked `reviewed: false`, and Sidamo is empty. A language stays English in
production until a native speaker checks it and sets `reviewed: true`; append
`?lang=<code>&preview=1` to the module URL to review one on a phone. Never fill
Sidamo with machine output. Q17 is answered: Amharic and Tigrinya show Ethiopian dates, behind a second
review of the month names (`ethiopicMonthsReviewed`). No PRD question is open; translation review, holiday verification and real-device checks are operator tasks.

Requirement ids (FR-1.1, NFR-2, G3, GAP-9, Q2) are referenced in comments
throughout the code. When you change behaviour that a requirement covers, update
the comment too, and if the code and the PRD disagree, say so rather than
quietly picking one.

Since v1.2 the PRD's NFR-1 names this stack (Node, React, Prisma, PostgreSQL),
so the whole PRD applies as written.

## Where the rules live

Business rules belong in `server/src/domain/`, not in route handlers:

- `lifecycle.ts` — the only place that decides whether a status change is allowed
- `permissions.ts` — the only role capability matrix
- `visibility.ts` — the only definition of which issues a user may see
- `notifications.ts` — the only fan-out table
- `uploads.ts` — the only allow-list and size table
- `issue-number.ts` — the only issue-number format and counter
- `holidays.ts` — the only definition of a working day (Sundays and holidays are not; Saturday
  is) and of working hours (FR-7.3, FR-7.4a)
- `response-targets.ts` — the only first-response targets for issues (FR-7.4a)
- `integrations.ts` — the only key handling and identity-token verification (FR-12)
- `webhooks.ts` — the only outbound event signing and retry policy (FR-12.10)
- `languages.ts` — the only language selection and review gate (FR-12.12); admin edits
  (the `module_languages` table) reach it through an in-memory overlay filled by
  `modules/admin/language-store.ts`, so it stays synchronous and database-free
- `ethiopic.ts` — the only Gregorian to Ethiopian calendar conversion (Q17)
- `brand-colors.ts` — the only rule for which brand colours an admin may pick (contrast)
- `incident-lifecycle.ts` — the only place that decides an incident status change (FR-13.6)
- `incident-visibility.ts` — the only definition of who sees an incident and which parts (NFR-10)
- `incident-rules.ts` — response targets, the 72-hour external duty, retention periods
- `incident-notifications.ts` — the only incident fan-out, in-app and email
- `incident-mail.ts` — the only text an incident email may carry

If you find yourself re-deriving one of these in a route, import it instead. Each
has unit tests beside it; a rule change should start with the test.

## Non-negotiables

- **Only the filer rewrites an issue’s text and attachments** (FR-1.5); staff triage fields only.
  A module-filed issue never changes application, and a webhook only goes to the reporter’s own app.
- **A notification is only for someone who can see the record**, when sent and when listed.

- **Check permissions on the server.** Every write route carries
  `requirePermission(...)`, and reads go through `issueVisibilityFilter`. The UI
  hides what a role cannot do, but hiding is never the control. This was GAP-2.
- **Never trust a client MIME type.** Uploads go through `validateUpload`, which
  sniffs the bytes. This was GAP-10.
- **Never serve the storage directory statically.** Attachments are reached only
  via `/api/attachments/:id`, which checks the viewer can see the issue. This was
  GAP-9.
- **Escape every CSV cell** with `csvCell` from `lib/http.ts`. This was GAP-11.
- **Reporting SQL is PostgreSQL-only** and always parameterised through
  `Prisma.sql`. There is no SQLite path. This was GAP-3.
- **Filter soft-deleted rows.** Use the `notDeleted` helper on issues and
  comments in lists, counts and reports. This was GAP-4.
- **Notify through `notify()`**, never by writing notification rows directly, so
  the "never notified" column of FR-5.1 cannot drift. This was GAP-12.
- **Check each issue individually in a bulk action.** FR-2.9 is not a shortcut
  past FR-2.5: `POST /issues/bulk` runs the same lifecycle and visibility checks
  per issue and reports what it skipped. Never apply a bulk change wholesale.
- **Deleting an issue is a soft delete** that records who and when (FR-8.5,
  NFR-5). The number is never reused. Only `issue.delete` holders may see or
  restore deleted issues; everyone else gets a 404, not a 403.
- **A working day is not just a weekday.** Anything measuring the G3 triage SLA
  goes through `domain/holidays.ts`. The movable dates live in
  `server/config/holidays.json` and are maintained by hand each year.
- **The `/embed` API is the only surface open to people without an account.**
  It authenticates on an app key plus a backend-signed identity token, never a
  staff session. Every query inside it is scoped to the calling reporter, and
  anything outside that scope returns **404, not 403** — a 403 would confirm the
  record exists (NFR-9). Never add an endpoint there that can reach another
  reporter's data.
- **App secrets are encrypted, not hashed**, because the tracker verifies
  signatures with them. They are returned exactly once, at registration and at
  rotation; nothing may re-read one. `INTEGRATION_SECRET_KEY` is as sensitive as
  the database.
- **A webhook fires only for a comment the reporter can read**, never an
  internal note. Queue them with `queueWebhook`, never by inserting a delivery
  row, so the "did the reporter cause this?" suppression stays in one place.
- **Staff comments on a module-filed issue are internal by default** (FR-3.6).
  Only `visibleToReporter` comments, plus the reporter's own replies, leave
  through the module. Getting this wrong sends an internal note to a customer.
- **Exactly one author column is set** on an issue and on a comment:
  `createdById` for staff, `externalReporterId` for an external reporter. Both
  are nullable, so handle a null creator rather than asserting it.
- **An unreviewed translation is never shown to a real user in production**
  (FR-12.12). `isOfferable` is the gate; `?preview=1` is the only way past it,
  so a reviewer can check a draft on a phone. Do not widen that, and do not
  write translations yourself — a wrong word reaches a farmer, not a developer.
  Saving edited text clears `reviewed`; only `POST /admin/module-languages/:code/review`
  sets it, so a save can never mark itself checked.
  Ethiopian month names are gated separately (`ethiopicMonthsReviewed`): a
  reviewer who checked the buttons has not necessarily checked the calendar.
- **An external reporter's email and phone are for developers and admins only**
  (FR-12.11). Issues leave the API through `shapeIssue`, which strips them;
  route them through it rather than selecting the fields by hand.

## Incidents (FR-13)

- **Being lead counts only while the person can lead** (`actsAsLead`); demoting or deactivating
  hands their open incidents to the admin (FR-13.7).
- **A restricted incident does not exist** for anyone outside it: filter every query, count,
  report, export and attachment through `incidentVisibilityFilter`, and answer **404**.
- Names and phone numbers of people involved live only in `incident_people` (lead and admins).
  Never copy them into `details`, a timeline entry, a notification or an email.
- The timeline is append-only. A close must write a `status` event with `toValue = 'closed'`;
  the retention job relies on it.
- External reporting is settled per audience (`incident_external_notices`); the authority can
  never be "none affected". `incident-rules.ts` decides what is outstanding or late.
- A rejected incident takes no follow-up actions: use `takesFollowUps` / `isActionOverdue`.
- Tell people only through `notifyIncident` and `queueIncidentEmail`. Email carries the number,
  class, severity, status and a sign-in link, nothing else, over an encrypted connection.
- Incidents never appear in the embedded module or a webhook, and their text is not logged.
- The access log has no foreign keys on purpose: it outlives a removed record.

## Deployment (Docker)

`docs/DEPLOYMENT.md` is the operator guide; `docker-compose.prod.yml`, `Dockerfile` and `docker/` build it.
One image runs the API (which also serves the built web app, `WEB_DIST`) and the scheduler. `PUBLIC_URL`
is the one setting that drives `WEB_ORIGIN`, the passkey origin and id, and the setup link. The first
admin is created by `create-admin` (or `ADMIN_EMAIL`/`ADMIN_NAME` at first start) as an invited account with a
one-time link, never with a password in a variable. Do not run the seed in production (it refuses). The
start script is `node dist/src/index.js`; keep the Dockerfile in step if the build output moves. Changing the
shape of `server/config` or `docs/translations` means checking the image still finds them.
The database is either the bundled `db` container (default; `DATABASE_URL` is built from `POSTGRES_*`) or an
external PostgreSQL (`-f docker-compose.external-db.yml` and `DATABASE_URL` in `.env.production`, which wins when
set). Keep `POSTGRES_PASSWORD` out of any `:?` check in the base compose file (external mode has none), print only
host, port and database from a database URL (`lib/database-url.ts`, never the password), and remember that
Prisma 6.3.1 verifies a server certificate only with `sslaccept=strict`; `sslmode=verify-full` merely encrypts.

## Conventions

- The API answers `{ data, meta }` for paginated lists and
  `{ error: { code, message, details? } }` for failures. Throw the helpers in
  `lib/errors.ts`; the error middleware turns them into responses.
- Validate request input with a Zod schema at the top of the handler. Issue
  schemas live in `modules/issues/schemas.ts`.
- Prisma field names are camelCase in code and snake_case in the database via
  `@map`. Keep that, so the schema matches the PRD's Chapter 4 table.
- On the client, all list state (search, filters, sort, page) lives in the URL —
  FR-4.4 requires a shareable view. Do not move it into component state.
- Server state goes through TanStack Query; invalidate `['issues']`,
  `['dashboard']` and `['notifications']` after a mutation that touches them.

## Testing

Two suites. `npm test` runs the unit tests of the server **and** the web app, which need no
database — **keep them that way.** The web tests (`web/src/**/*.test.ts`, vitest) cover pure
functions only, such as `lib/palette.ts`; there is no component or browser test setup. They cover the domain rules and are what you run while editing, so
they must stay fast. A test that needs a database belongs in the other suite.

`npm run test:integration` drives the real app with Supertest against real
PostgreSQL (never SQLite, NFR-1), after a one-off `npm run test:db:setup`. Put a
test here when the rule only exists in SQL — visibility, the notification
fan-out, the atomic counter — or when the point is what the API *refuses*.
Name the file `*.integration.test.ts` or the unit config will pick it up.

**That suite truncates every table between tests.** `guardTestDatabase` refuses
any database whose name does not end in `_test`; do not weaken it. Helpers and
factories live in `server/src/test/`.

`npm --workspace server run verify:jobs` exercises the scheduled jobs against a
real database. It ages records on purpose, so point it at a development database
only.

## Built-in guides

The two manuals every build ships with — "Using the Issue Tracker" and "Adding the
reporting widget to your app" — live in `web/src/content/guides.tsx`, not in the
database, so they appear on production and no admin screen can remove them. They
are the only manuals that are not editable in Settings. When you change behaviour
a guide describes (roles, statuses, upload limits, the token or webhook format),
update the guide in the same change. Never put a real key or secret in one.

## Branding

The product name and logo are one row in `branding`, edited under Settings → Branding.
The logo is a raster image that goes through `validateAvatar` (bytes sniffed, SVG
refused because it can carry script), lives on the private disk, and is served only
by `GET /api/branding/logo` to a signed-in user. Do not show it on the login or
invite screens: those are the only open surface and must not serve files from disk.

Branding also holds a primary and a secondary colour (null = the shipped default).
Primary is a fill, active state or focus ring and must reach 3:1 against white;
secondary is used as text and must reach 4.5:1. `domain/brand-colors.ts` is the
only place that decides that, and the server refuses a colour that fails it. The
UI reads them as CSS variables (`bg-primary`, `text-primary-fg`, `text-secondary`),
so write new UI with those tokens, never a hex. Status, priority and chart-series
colours deliberately do not follow the theme: they carry meaning.

## Flow reports

`GET /reports/response`, `/reopens` and `/backlog` (FR-7.4–FR-7.6) are rebuilt from
`issue_events` (status and assignee changes) and `issue_comments`, so they are only as
good as that history: **write an event for every status or assignee change**, through the
existing services, or these reports drift. A reopen is a status event whose next move is
back to Open; the module's reopen records no actor, which is how it is told from staff.
Their arithmetic is pure and unit-tested in `modules/reports/flow-metrics.ts`.

Every report takes its filters from `modules/reports/filters.ts` (custom date range,
application, category, priority, source, assignee). **Add a new report filter there, once,**
and use `ormFilter` / `sqlFilter` in the query — never rebuild a filter by hand in a
report, or two reports will quietly disagree. A custom range is whole UTC days with both ends
included; dates are checked by reading them back, because `Date.parse` rolls 31 February over
to March.

## Viewing attachments

Files are served only by `GET /api/attachments/...` (and the module's `/embed/attachments/:id`),
and **`fileHeaders` in `domain/uploads.ts` is the only place their headers are decided**. Images
and videos are inline; a PDF or text log is a download unless the request has `?view=1`; nothing
else is ever inline. Every file keeps `nosniff` and `default-src 'none'; sandbox`, with one
deliberate exception: a PDF opened for viewing drops `sandbox` (Chromium will not draw a sandboxed
PDF) and is framable by our own origin only. Do not widen that to other types. The viewer shows a
text log as React text, never HTML, because log content is untrusted.

## Outbound requests and production secrets

- **Any server-side request to an admin- or user-supplied URL goes through
  `assertSafeWebhookUrl` (`domain/outbound.ts`)** — at save time and again just before the
  call — and never follows a redirect (`redirect: 'manual'`). Do not call `fetch` on such a URL
  directly. Webhooks are the only outbound call today; a new one (an import, a "test this
  URL" button) must use the same guard.
- **Production refuses development secrets** (`lib/secrets-check.ts`, run from `env.ts`): the
  all-zero `INTEGRATION_SECRET_KEY`, a short or placeholder `JWT_SECRET`. Do not add a default
  for a new secret that would also be acceptable in production.
- **The seed refuses `NODE_ENV=production`.** It wipes tables and creates known passwords and
  two-factor secrets.
- `TRUST_PROXY_HOPS` must match the real proxy count, or the rate limits can be dodged by a
  forged `X-Forwarded-For`.

## Account security (do not weaken)

- **A reset or invite link never signs an existing user in** (`POST /auth/invite/:token`): it
  would skip their second factor. Only first-time setup (`passwordHash == null`) gets a session.
- **"Has two-factor" is decided in one place, `domain/second-factor.ts`**: a confirmed authenticator app or at
  least one passkey. Never test `twoFactorConfirmedAt` on its own. A passkey is only ever a second factor:
  it is sent with the password at sign-in and never opens a session by itself, its challenge is single-use,
  and origin and site id come from `WEBAUTHN_*` (production refuses http or a mismatching id).
- **The second factor is checked only through `checkSecondFactor`** (`modules/auth/two-factor.ts`):
  it records the used time step (no replay) and consumes recovery codes. Never call `otplib`'s
  `verify` directly on a login path.
- **Starting, confirming or disabling two-factor, changing the email or password, and creating
  an API token** need `authenticate`, `notViaApiToken`, the `sensitiveLimiter`, and a re-check of
  the current password (plus a current code where two-factor is on). The new secret stays in
  `twoFactorPendingSecret` until confirmed. A stolen cookie or token must not be able to swap the
  second factor.
- **Auth routes other than `/me`, `/two-factor/*`, `/passkeys/register/*`, `/passkeys/challenge`, `/logout` and
  the invite/login pair carry `requireTwoFactor`**, so a half-enrolled staff account cannot use them
  (the passkey routes listed are how it enrols). Removing a factor is refused if it would leave an admin
  or developer with none.
- **Cookie-authenticated writes pass `sameOriginWrites`** (`middleware/csrf.ts`) — mounted on
  `/api/auth` and on the guarded router, not on `/api/embed`.
- Sign-in always does a password hash (`timingHash`) so response time does not reveal which emails
  exist. Failed attempts count per account as well as per address (`modules/auth/limits.ts`).

Calendar names follow the same review gate as the interface text, for **every** language:
`calendarOf`, `showsEthiopicDates*` and `showsGregorianMonthNames*` in `domain/languages.ts`
are the only place that decides whether a month name reaches a user. A list needs all 12 (or
13) names and, in production, its own reviewed flag plus the language's. Never prefill the
month boxes; the English reference names are labels only.

## Adding a string to the module (do this every time)

The module's text lives in `docs/translations/module-strings-draft.json`, English first, and is
shown through `t('key')` in `modules/embed/module-page.ts`. When a new component needs text:

1. Add the English key.
2. **Add a draft for `am`, `om`, `ti` and `so` in the same change.** Use the wording a human already
   entered for a language in Settings → Languages when there is one (read it with
   `npm --workspace server run translations:missing`); otherwise write a plain, polite draft in the
   style of the neighbouring strings. Drafts stay `reviewed: false` in the file; a native speaker
   reviews them in Settings. **Never fill Sidamo** (`sid`), and never edit a language that has already
   been reviewed in Settings — a new string in a reviewed language is unreviewed text, so tell the
   owner to review it instead of slipping it in.
3. Run `npm --workspace server run translations:missing` (add `-- --file` to skip the database).

`domain/languages.coverage.test.ts` fails when a `t('key')` has no English entry, or when a drafted
language lacks an English key, so forgetting step 2 fails `npm test`. The tracker's own screens
(everything outside the module) are English only; this rule is about the module.
