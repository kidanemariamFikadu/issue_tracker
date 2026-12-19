# Issue Tracker

Internal web application for collecting, triaging and resolving issues reported
against the organization's software products. Built to the requirements in
[`docs/PRD-v1.16.docx`](docs/PRD-v1.16.docx) (v1.1 to v1.15 are kept beside it). The
incident reporting module of v1.7 (3.13) is built; see [Incidents](#incidents).

End users of Lersha's own apps report problems from inside those apps, through
an embedded module that needs no tracker account (FR-12). The tracker-side half
of that is built (GAP-16): app registration, identity verification, external
reporters, the module API, the hosted module page, reporter-visible comments,
outbound webhooks with their delivery log, and module languages. What is left is
human work; see [Still to do](#still-to-do).

- **Backend** — Node.js + TypeScript, Express, Prisma
- **Frontend** — React + TypeScript, Vite, Tailwind CSS
- **Database** — PostgreSQL 16 (Docker Compose for local development)

> **Stack note.** Earlier PRD versions specified PHP / Laravel / Livewire. The
> rebuild replaced that stack with Node, React and Prisma at the project owner's
> request, and PRD v1.2's NFR-1 now names this stack. PostgreSQL remains the
> production database, and there is no SQLite path at all — the reporting SQL is
> written for PostgreSQL only.

## Getting started

Requires Node.js 20+ and Docker.

```bash
cp .env.example .env
# Set JWT_SECRET to a random value:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

npm install
npm run db:up                             # start PostgreSQL
npm --workspace server run prisma:migrate # create the schema
npm --workspace server run seed           # demo data
npm run dev                               # API on :4000, web on :5173
```

Open <http://localhost:5173>. The seed prints the sign-in details:

| Account | Role | What it is good for |
|---|---|---|
| `admin@example.com` | Administrator | reports, settings, assignment, CSV export |
| `dev@example.com` | Developer | triage, status changes, closing duplicates |
| `reporter@example.com` | Reporter | files issues; sees 2 of the 4 applications |
| `reporter2@example.com` | Reporter | sees the other 2 applications |

Password for every account: `Password123!` (development only).

### Signing in as an admin or developer

NFR-2 requires two-factor authentication for those two roles. Rather than make
you enrol a phone just to look around, the demo seeds those accounts with known
TOTP secrets. After the password, print the current code:

```bash
npm run totp
```

The check itself is real — only the secret is known in advance, and only because
the seed put it there. Reporters are never asked for a code, so
`reporter@example.com` signs in with a password alone.

### What the demo data contains

`npm run seed` wipes and rebuilds the same instance every time: 21 issues spread
across five months and all four statuses, so the dashboard, the monthly report
series and all three backlog-age buckets have real shapes. It also includes a
closed duplicate linked to its original, issues left untriaged long enough to
show up in the triage report, comments with inline image attachments, crash logs
you can download, change history, unread notifications, an inactive user whose
name still appears on past issues, and reporters attached to different
applications so the visibility rule (Q2) is visible in practice.

Back to a clean instance at any point:

```bash
npm run seed        # re-seed, keeping the schema
npm run db:reset    # drop, re-migrate and re-seed
```

## Layout

```
server/                 Express API
  config/holidays.json  movable public holidays, maintained by hand each year
  prisma/schema.prisma  the Chapter 4 data model
  prisma/migrations/    applied with prisma:deploy (one adds CHECK constraints: exactly one of created_by / external_reporter_id on issues and comments; it stops with a message if existing rows break that)
  prisma/seed.ts        demo data
  src/domain/           the rules (see the table below)
  src/modules/          one folder per area: admin, attachments, auth, catalog,
                        comments, dashboard, embed, incidents, issues, notifications,
                        reports
  src/middleware/       auth, error handling, upload
  src/commands/         console commands, the scheduler and the job bodies
                        (jobs.ts, incident-jobs.ts)
  src/test/             integration-test helpers and factories
  storage/              the private upload disk (never served statically)
web/                    React single-page app
  src/pages/            one file per screen
  src/components/       shared pieces (including the Settings panels)
  src/content/          the built-in guides (guides.tsx)
  src/layout/           the app shell, sidebar and notification bell
  src/lib/              API client, types, branding and theme, logo colour picker
  src/auth/             session and permission context
docs/                   the PRD (current: v1.9) and translations/ (module drafts)
```

The rules that the whole system depends on live in `server/src/domain/` rather
than being spread through the route handlers, so each one is stated once and can
be unit-tested without a database:

| File | Requirement |
|---|---|
| `lifecycle.ts` | FR-2.5 — the status transition table and the 14-day reopen window |
| `permissions.ts` | Chapter 2 — the role capability matrix |
| `visibility.ts` | Q2 — which issues a reporter may see |
| `notifications.ts` | FR-5.1 — who hears about what, and who never does |
| `uploads.ts` | FR-1.2, NFR-3 — allowed types, size limits, private storage |
| `issue-number.ts` | FR-1.3 — the atomic `IR-00000` counter |
| `holidays.ts` | FR-7.3, FR-7.4a — the working calendar: working days, working hours and Ethiopian public holidays |
| `response-targets.ts` | FR-7.4a — the first-response target of each priority |
| `integrations.ts` | FR-12.1/12.2 — module keys, secret encryption, identity tokens |
| `webhooks.ts` | FR-12.10 — outbound events, signing and the retry schedule |
| `languages.ts` | FR-12.12 — module language selection and the review gate |
| `ethiopic.ts` | Q17 — the Gregorian to Ethiopian calendar conversion |
| `brand-colors.ts` | Branding — which colours an admin may pick (contrast against white) |
| `incident-lifecycle.ts` | FR-13.6 — the incident status transitions |
| `incident-visibility.ts` | FR-13.8, NFR-10 — who may see an incident and which parts of it |
| `incident-rules.ts` | FR-13.18, FR-13.20, FR-13.16 — response targets, the 72-hour duty, retention periods |
| `incident-notifications.ts` | FR-13.14, FR-13.19 — in-app and email fan-out for incidents |
| `incident-mail.ts` | FR-13.19 — the only text an incident email may carry |
| `incident-number.ts` | FR-13.4 — the atomic `INC-00000` counter |
| `account-recovery.ts` | NFR-2 — the emergency `recover-account` operator command: who may be recovered, confirmation, what is cleared |
| `backup.ts` | NFR-6 — backup file names, retention selection, how stale is too stale, when a restore test is due, the throwaway database's safe name and the sanity checks |

## Scripts

Run from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | API and web app together, both watching |
| `npm run build` | Type-check and build both |
| `npm test` | Unit tests for the server and the web app — fast, no database |
| `npm run test:integration` | Integration tests against PostgreSQL (GAP-7) |
| `npm run test:all` | Unit and integration suites |
| `npm run lint` | Type-check both workspaces |
| `npm run setup` | Install, start PostgreSQL, migrate and seed in one go |
| `npm run demo:module` | Write a page that embeds the reporting module (development) |
| `npm run db:up` / `db:down` | Start / stop PostgreSQL |
| `npm run test:db:setup` | Create and migrate the throwaway test database |

And per workspace:

| Command | What it does |
|---|---|
| `npm --workspace server run prisma:migrate` | Create and apply a migration |
| `npm --workspace server run prisma:deploy` | Apply existing migrations (production) |
| `npm --workspace web run test` | Web unit tests (pure functions, e.g. the logo colour picker) |
| `npm --workspace web run typecheck` | Type-check the web app |
| `npm --workspace server run prisma:studio` | Browse the database |
| `npm run seed` | Rebuild the demo data |
| `npm run totp` | Print the current 2FA codes for the seeded admin and devs |
| `npm run db:reset` | Drop, re-migrate and re-seed |
| `npm --workspace server run schedule` | The scheduler (see below) |
| `npm --workspace server run verify:jobs` | Exercise the scheduled jobs against a dev database |
| `npm --workspace server run create-admin -- --email x@y --name "Name"` | Create the first administrator (one-time setup link; refuses if one is active) |
| `npm --workspace server run recover-account -- --email x@y` | **Emergency**: reset the sign-in of someone who lost every second factor and their recovery codes (see Account security) |
| `npm --workspace server run backup` | Take one backup now into `BACKUP_DIR` (needs `pg_dump`, `pg_restore` and `tar` on the PATH; in Docker: `dc run --rm migrate node dist/src/commands/backup.js`) |
| `npm --workspace server run restore-test` | Restore the newest backup into a throwaway `<db>_restore_check` database, check it, drop it (needs CREATEDB) |

## Scheduled work

`npm --workspace server run schedule` runs as its own process, so restarting the
API never skips a night:

| Job | When | Requirement |
|---|---|---|
| Send and retry outbound webhooks | every minute | FR-12.10 |
| Send and retry incident email | every minute (a failure is retried after 15 minutes, for about 24 hours) | FR-13.19 |
| Remind of external reporting deadlines and overdue follow-up actions | every 15 minutes | FR-13.13, FR-13.20 |
| Remove people's details from incidents 2 years after closing or rejection (or 2 years after reporting, if neither and quiet for 6 months), and security and field records 7 years after closing, rejection, or (if neither and quiet for 6 months) reporting | 02:45 daily | FR-13.16, FR-13.17 |
| Close issues resolved 14+ days ago | hourly | FR-2.5 |
| Delete attachments on issues closed 2+ years (file by file, so a file added later is removed too; a file is marked removed only once the disk delete worked, and a failure is counted and retried the next night) | 02:30 daily | NFR-7 |
| Prune expired sessions and invite links | 03:30 daily | housekeeping |
| Check the holiday file and warn if a year is unverified | 04:00 daily and at start | FR-7.3 |
| Back up the database (`pg_dump` custom format) and the attachments (tar.gz) into `BACKUP_DIR`, then delete our own files older than `BACKUP_KEEP_DAYS` (30). A failure is logged, recorded in `backup_runs` and sent to the administrators | 01:30 daily | NFR-6 |
| Check that the last successful backup is under 36 hours old; if not, tell the administrators | 09:00 daily | NFR-6 |
| Restore the newest dump into a throwaway database `<db>_restore_check`, check it and drop it; every 90 days (a week after a failed test) | checked 05:00 daily | NFR-6 |

In production, run it under the same supervisor as the API (systemd, pm2, or a
second container).

## Security notes

Chapter 6 lists the places where the previous build broke its own requirements.
All of the P0 and P1 defects are addressed here, and the ones that are easy to
regress are covered by tests:

| Gap | Fix |
|---|---|
| GAP-2 — role checks were UI-only | `requirePermission` on every write route, plus `domain/permissions.ts`; the UI reads the same matrix but never decides |
| GAP-9 — attachments on a public disk | files live outside any served directory under generated names, and `/api/attachments/:id` checks the viewer can see the issue |
| GAP-1 — issue number from the latest row id | `UPDATE … RETURNING` on a single counter row inside the create transaction |
| GAP-3 — SQLite-only report SQL | all reporting SQL is PostgreSQL (`date_trunc`, `percentile_cont`, `generate_series`), parameterised |
| GAP-10 — no file-type validation | content is sniffed with `file-type`; the declared MIME type is never trusted |
| GAP-11 — CSV formula injection | every exported cell starting `=`, `+`, `-`, `@`, tab or CR is prefixed with `'` |
| GAP-4 — missing soft deletes | `deletedAt` on issues and comments, filtered out of lists, counts and reports |
| GAP-12 — creator not notified of comments | one fan-out table in `domain/notifications.ts` |
| GAP-7 — no automated tests | unit tests over the domain rules (and the web colour picker), plus integration tests against PostgreSQL — run them to see the current counts |

Other things worth knowing:

- Passwords are hashed with Argon2id. Administrators never see or set them;
  a user sets their own from an invite or reset link.
- Sessions are httpOnly cookies backed by a `sessions` row, so deactivating an
  account or revoking a session takes effect on the next request.
- Changing a password revokes the user's other sessions.
- 2FA is a passkey (WebAuthn) or an authenticator app (TOTP), required for admins and
  developers, with single-use recovery codes. See [Account security](#account-security).
- Login is rate-limited to 10 attempts per 15 minutes per IP, and failures return
  one message so the endpoint does not enumerate accounts.
- API tokens are stored as SHA-256 hashes and act as their owner, with that
  owner's role (FR-11.1).
- Notifications are listed and counted only while the viewer can still see the
  issue or incident they are about (`modules/notifications/visible.ts`, using the
  rules in `domain/visibility.ts` and `domain/incident-visibility.ts`), and are only
  ever written for people who can see it.
- An issue filed through the module stays in its application: moving it is refused
  (422), and `queueWebhook` never sends to an app other than the reporter's own.
- A malformed or oversized request body gets 400 and is not logged; an unexpected
  error is logged by name, code and stack frames only, never its message or the
  request body (NFR-10).

### Invite and reset links

The only email the tracker sends is for SEV1 and SEV2 incidents (FR-13.19). Creating an
invite or a password reset returns the link to the administrator in the response,
and they pass it on themselves. The link is a one-time token, hashed at rest, and
expires in 72 hours.

## API

All routes are under `/api` and require an authenticated, verified, active
session, with three exceptions: the sign-in and invite endpoints under
`/api/auth`, the embedded module under `/api/embed` (it authenticates with an app
key and an identity token instead, FR-12), and `GET /health` (outside `/api`). Admins and developers
must have 2FA enrolled before any other route will answer (NFR-2).

Authenticate either with the session cookie or with `Authorization: Bearer it_…`
for a personal API token. Every endpoint enforces the same permissions as the
matching UI action (FR-11.2).

<details>
<summary><strong>Endpoint list</strong> (answers open question Q8)</summary>

**Auth and account** — `POST /auth/login`, `POST /auth/logout`,
`GET /auth/me`, `GET|POST /auth/invite/:token`, `PATCH /auth/profile`,
`PUT /auth/password`, `POST /auth/two-factor/start`,
`POST /auth/two-factor/confirm`, `POST /auth/two-factor/disable`,
`POST /auth/login/passkey-options`, `POST /auth/passkeys/register/options`,
`POST /auth/passkeys/register/verify`, `POST /auth/passkeys/challenge`,
`GET /auth/passkeys`, `PATCH /auth/passkeys/:id`, `POST /auth/passkeys/:id/remove`,
`POST|DELETE /auth/profile/photo`, `GET /auth/users/:id/photo`,
`GET /auth/sessions`, `DELETE /auth/sessions/:id`,
`GET|POST /auth/tokens`, `DELETE /auth/tokens/:id`

**Issues** — `GET /issues` (search, filter, sort, paginate),
`GET /issues/export` (admin), `GET /issues/similar`, `POST /issues`,
`GET /issues/:id`, `PATCH /issues/:id`, `GET /issues/:id/events`,
`PATCH /issues/:id/triage` (dev, admin), `PATCH /issues/:id/assign` (admin),
`PATCH /issues/:id/status`, `POST /issues/:id/duplicate` (dev, admin),
`POST /issues/bulk` (dev, admin; assignment within it admin-only; a request that changes nothing on an issue is skipped as "no change", and an assignment is judged against the status the issue will have, so reopen-and-assign works in one call),
`DELETE /issues/:id` and `POST /issues/:id/restore` (admin),
`PUT|DELETE /issues/:id/follow`.
`PATCH /issues/:id` rewrites a report (application, title, description, steps,
expected and actual result, attachments) and is for the person who filed it only,
while it is Open or In Progress (FR-1.5); the web screen is the issue page with
`?edit=1`. Staff change other people's issues through triage and status, so nobody
can rewrite a module-filed issue. Closing an issue that is not Resolved needs a
reason, singly or in bulk, and `duplicate` is accepted only through
`POST /issues/:id/duplicate`, which records the original (FR-2.6, FR-2.8)

**Comments** — `GET|POST /issues/:issueId/comments`,
`PATCH|DELETE /comments/:id`. On a module-filed issue only developers and admins
may set `visibleToReporter` or edit a comment the reporter can read; everyone
always sees their own comments (FR-3.6)

**Attachments** — `GET /attachments/:id`, `GET /attachments/comments/:id` (images and
videos are always shown inline; a PDF or text log downloads unless `?view=1` asks to view it,
which is what the in-app viewer and the module's View button send)

**Notifications** — `GET /notifications`, `GET /notifications/summary`,
`PATCH /notifications/:id/read`, `POST /notifications/read-all`

**Dashboard and reports** — `GET /dashboard`, `GET /reports/general` (admin),
`GET /reports/users/:id` (admin), `GET /reports/triage` (admin),
`GET /reports/response`, `GET /reports/reopens`, `GET /reports/backlog` (admin; all
reports share the filters under [Reports](#reports)), `GET /reports/holidays` (admin)

The dashboard's totals link to the issue list: `GET /issues` also takes `createdFrom` and
`createdTo` (UTC days, both included) and `status=done` (resolved or closed) (FR-6.1).

FR-4.2 / FR-4.4: `sourceApplicationId` lists the issues filed from one registered app (`GET /applications`
marks those apps `hasModule` for developers and admins); `externalReporterId` lists one reporter's
issues and is **refused with 403 to anyone who is not a developer or admin**; `sort` also takes
`application`, `category`, `source` and `assignee`. `GET /issues/:id/events` returns `reporter`
(`{ name, app }`) on a module filing or reopen, which have no actor (the scheduler's auto-close
stays "the system"), and a `people` map naming every assignee in the history, a deactivated one
included. `GET /issues/similar` matches Latin words of 4+ letters or digits and words of 3+
characters in any other script (`domain/similar-words.ts`). `POST /issues` refuses an inactive
category with 422. An admin can open the files of a deleted issue; everyone else gets 404.
Settings -> Languages keeps the interface reviewer and the calendar (month names) reviewer
separately (`calendar_reviewed_by_id`, `calendar_reviewed_at`).

**Embedded module** (FR-12, no staff session — app key + identity token) —
`GET|POST /embed/issues`, `GET /embed/issues/:number`,
`POST /embed/issues/:number/comments`, `POST /embed/issues/:number/reopen`,
`GET /embed/attachments/:id`, `GET /embed/unread`;
`GET /embed/module?key=pk_…` serves the hosted page itself (no token needed —
it is framed only by the app's allowed origins)

**App registration** (admin) — `GET|POST|PATCH|DELETE /admin/applications/:id/integration`,
`POST /admin/applications/:id/integration/rotate-secret`,
`GET /admin/applications/:id/webhook-deliveries`; **module languages** (admin) —
`GET|POST /admin/module-languages`, `GET|PUT|DELETE /admin/module-languages/:code`,
`POST /admin/module-languages/:code/review`; **branding** — `GET /branding` and `GET /branding/logo` (any signed-in
user), `PUT /admin/branding`, `POST|DELETE /admin/branding/logo` (admin);
`GET /external-reporters`, `GET /external-reporters/:id` (developer, admin)

**Reference data** — `GET /applications`, `GET /categories`, `GET /manuals`,
`GET /users/lookup`, `GET /admin/assignees`

**Administration** (admin) — `GET|POST /admin/users`,
`PATCH /admin/users/:id`, `POST /admin/users/:id/password-reset`,
`POST|PATCH|DELETE /admin/applications[/:id]`,
`POST|PATCH|DELETE /admin/categories[/:id]`,
`POST|PATCH|DELETE /admin/manuals[/:id]` and `POST /admin/manuals/:id/move` (`{ direction: "up"|"down" }`: swaps
neighbours and renumbers 0..n-1, so gaps and ties in `sequence` do not matter).
Deleting an application that anything uses (issues, incidents, external reporters, a
module registration or its delivery log), or a category in use, deactivates it
instead (FR-8.2, FR-8.3)

</details>

Errors come back as `{ "error": { "code", "message", "details"? } }`. Validation
failures use 422 with a `details` array of `{ field, message }`.

## Testing

Two suites, kept deliberately separate.

```bash
npm test                 # unit — server domain rules and web helpers, no database, seconds
npm run test:db:setup    # once: create and migrate the throwaway test database
npm run test:integration # integration — the HTTP layer against real PostgreSQL
npm run test:all         # both suites
```

**Unit tests** live beside the rule they cover in `server/src/domain`. They must
stay database-free and fast, because they are what you run while editing.

**Integration tests** (`*.integration.test.ts`) drive the real Express app with
Supertest against a real PostgreSQL database, because some rules cannot be
proved any other way: reporter visibility is a SQL filter, the notification
fan-out reads followers and earlier commenters, and the issue counter only
misbehaves under genuine concurrency. They also check what the API *refuses* —
every permission denial, every 404-not-403 on the module API.

They **truncate every table between tests**, so they will not run against a
database whose name does not end in `_test`:

```
Refusing to run integration tests against "issuetracker": the database name
must end in _test, because the suite truncates every table between tests.
```

Point them elsewhere with `TEST_DATABASE_URL`. Never SQLite (NFR-1).

## Integrating a Lersha app (FR-12)

An admin registers the app under **Settings → Applications → Embedded reporting
module** and receives a public key (`pk_…`) and a secret (`sk_…`). The secret is
shown once.

**The secret belongs on the app's backend and nowhere else.** It signs identity
tokens. Shipping it in a web page or a mobile binary would let anyone file and
read issues as any user of that app.

The app's backend signs a short-lived token for its signed-in user:

```js
jwt.sign(
  { name: user.name, email: user.email },  // at least one of email/phone
  APP_SECRET,                              // sk_… from registration
  { algorithm: 'HS256', subject: user.id, audience: APP_PUBLIC_KEY, expiresIn: 900 },
);
```

The app then calls the module API with both:

```
x-app-key:      pk_…
authorization:  Bearer <identity token>
```

Tokens may not outlive their issue time by more than an hour, must name the
app's public key as their audience, and must carry a user id, a name, and an
email or a phone number. A request from a browser origin that is not on the
app's allowed list is refused.

The browser preflight for `/embed` carries no app key, so it is allowed for any
origin on an enabled registration's list; the request that follows is held to the
list of the app whose key it carries. The rest of the API answers cross-origin
requests only to `WEB_ORIGIN`.

The demo seed registers **Lersha Agent App** with fixed keys so you can try this
without clicking through the admin screen:

```
pk_demo0000000000000000000000000000000000
sk_demo00000000000000000000000000000000000000000000000000000000000000
```

Those two exist only in development. A real registration generates random keys.

Rotation keeps the previous secret working for 24 hours, so a backend can roll
over without signing its users out. During that time each webhook also carries
`x-issue-tracker-signature-previous`, signed with the previous secret, so a receiver
that has not yet been given the new one can still verify.

Rate limits (NFR-9): 600 requests a minute per app key (counted once the identity
token is verified, so a stranger who knows the public key cannot spend an app's
budget), 3000 a minute per client address as abuse protection only (well above the
per-app cap, so a backend calling from one address is limited by the per-app cap),
and 20 new issues an hour per reporter. The counters are in each server process's
memory: with several processes each counts alone, and a restart resets them.

### Embedding the module (FR-12.4)

Frame the hosted page and hand it the token with `postMessage`. The page asks
for it as soon as it loads; never put a token in the iframe URL.

```html
<iframe id="report" src="https://tracker.example.com/api/embed/module?key=pk_…"></iframe>
<script>
  window.addEventListener('message', (event) => {
    if (event.origin !== 'https://tracker.example.com') return;
    if (event.data?.type !== 'issue-tracker:ready') return;
    event.source.postMessage(
      { type: 'issue-tracker:identity', token: tokenFromYourBackend },
      'https://tracker.example.com',
    );
  });
</script>
```

The tracker sends `frame-ancestors` built from that app's allowed-origin list,
so a site not on the list cannot frame the page at all.

A mobile app loads the same URL in a WebView and calls
`window.issueTrackerSetIdentity('<token>')` through its JavaScript bridge. An
app that would rather build its own screens can skip the page and call the
`/embed` endpoints directly with the same two headers.

The host can also say what it knows about itself, shown to developers and admins
on the issue (FR-12.6): add `context: { appVersion, platform, osVersion,
deviceModel, screen, language }` to the identity message, or pass it as the third
argument, `window.issueTrackerSetIdentity(token, language, context)`. `platform`
is `web`, `android` or `ios`; without it the page records `web` only when framed.

The page marks reports with news (a reply the reporter can read, or a status
change that was not theirs) using `GET /embed/unread`. What has been opened is
remembered in the browser's `localStorage` on that device, as issue numbers and
times; the tracker stores nothing about what a reporter reads.

### Languages (FR-12.12)

The module speaks English, Amharic, Afaan Oromo, Tigrinya, Somali and Sidamo. It
picks one in this order, taking the first it recognises:

1. the language the host app sends with the identity token — either a
   `language` claim in the token, or a `language` field alongside it in the
   `issue-tracker:identity` message
2. a `lang` parameter on the module URL
3. the browser's or WebView's `Accept-Language`
4. English

Tags match on their main part, so `am-ET` and `amh` both mean Amharic. Anything
not yet translated falls back to English, so a half-finished language never
leaves a blank on screen. Server errors are mapped to translated text by type —
an end user never reads a raw technical message.

**A language is English until someone has checked it.** The four non-English
drafts ship as machine output marked `"reviewed": false`, so in production they
are not offered: ask for Amharic today and you get English. That is deliberate —
the PRD requires a native speaker to check a draft, on a phone, before it
reaches users. To do that review:

```
https://tracker.example.com/api/embed/module?key=pk_…&lang=am&preview=1
```

**Settings → Languages** (admins) edits translations and adds languages without
touching the file. An edit is stored in the `module_languages` table and overrides
the file entry of the same code; a code the file does not know is a language you
added. English is read-only: its keys are what the code is written against.
Every saved string must keep the English placeholders (`{name}`, `{mb}`, `{date}`),
and **saving changed text clears `reviewed`** — only the separate "Mark as
reviewed" action sets it, and it records who did. Deleting an added language
removes it; deleting an edited file language resets it to the file draft.

You can still correct `docs/translations/module-strings-draft.json` directly: set
that language's `"reviewed": true` and it starts being offered. `GET
/api/admin/module-languages` shows the current state of each one — and answers
for production wherever you read it from, so a staging box does not report a
language as live when it is not.

**Ethiopian dates (Q17).** Amharic and Tigrinya show Ethiopian dates —
`ኅዳር 13, 2019` rather than `22/11/2026` — and every other language keeps the
Gregorian calendar. The conversion handles leap years and Pagume, the
thirteenth month of five days, six in a leap year.

This needs **two** reviews, not one. The month names are drafts like the rest,
and the Tigrinya spellings in particular vary by source, so a language shows
Ethiopian dates only once both `"reviewed"` and `"ethiopicMonthsReviewed"` are
true. Until then it shows Gregorian dates, which are at least unambiguous.
Someone who checked the buttons has not necessarily checked that Hedar is
spelled the way their readers spell it.

Sidamo is wired in but has no text: no trustworthy draft existed, and inventing
one is worse than showing English. It needs a translator.

### Receiving webhooks (FR-12.10)

When a reported issue gets a reply the reporter can see, or is resolved, closed
or reopened, the tracker POSTs to the app's webhook URL:

```json
{
  "event": "issue.resolved",
  "issueNumber": "IR-00042",
  "status": "resolved",
  "externalUserId": "lersha-user-88412",
  "application": "Lersha Agent App",
  "occurredAt": "2026-11-16T06:12:00.000Z"
}
```

Verify it before trusting it. The signature is HMAC-SHA256 over
`<timestamp>.<raw body>` using the app secret, so a captured request cannot be
replayed under a new timestamp:

```js
const expected = crypto
  .createHmac('sha256', APP_SECRET)
  .update(`${req.header('x-issue-tracker-timestamp')}.${rawBody}`)
  .digest('hex');
// compare with x-issue-tracker-signature using timingSafeEqual,
// and reject a timestamp far from your own clock
```

Answer 2xx once you have stored it. Anything else is retried with growing gaps
for 24 hours, then abandoned; every attempt is recorded and an admin can read
the log under Settings, Applications (`GET /admin/applications/:id/webhook-deliveries`).
An internal staff comment never triggers a webhook: only one marked visible to the
reporter does, whether when it is written or when it is edited to become visible.

## Deployment

**With Docker (recommended):** a production image, a compose file (PostgreSQL, migrations, API with the web app on one
origin, scheduler, optional Caddy for HTTPS) and a first-administrator command are described in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). In short:

```bash
node scripts/init-env.mjs --url https://tracker.example.org --admin-email you@example.org --admin-name "Your Name"
docker compose --env-file .env.production -f docker-compose.prod.yml --profile https up -d --build
docker compose --env-file .env.production -f docker-compose.prod.yml logs migrate   # the one-time setup link
```

The database is the bundled PostgreSQL container by default; to use PostgreSQL on another server or a managed service instead,
add `-f docker-compose.external-db.yml` and set `DATABASE_URL` (`node scripts/init-env.mjs --external-db`; see DEPLOYMENT.md, 3.7).

**Without Docker:**

```bash
npm ci
npm run build
npm --workspace server run prisma:deploy
NODE_ENV=production npm --workspace server start   # serves /api
npm --workspace server run schedule                # separate process
```

`web/dist` is static — serve it from nginx, a CDN, or any static host, with
`/api` proxied to the server. Set `WEB_ORIGIN` to the site's origin so CORS and
the session cookie line up, and run behind TLS: the session cookie sets `secure`
when `NODE_ENV=production`.

`STORAGE_ROOT` must be on persistent storage and **must not** be inside any
directory your web server serves (NFR-3). Back up the database and that directory
daily, keep 30 days, and test a restore quarterly (NFR-6).

**The server refuses to start in production with the development secrets**: an
`INTEGRATION_SECRET_KEY` that is a repeated character (the all-zero default), a
`JWT_SECRET` under 32 characters or still a placeholder such as `change-me-…`, or the two
being equal. Generate them with `openssl rand -hex 32`. The seed script also refuses to run
when `NODE_ENV=production`.

Before the first start set the secrets (see [Environment variables](#environment-variables)):
`JWT_SECRET` and `INTEGRATION_SECRET_KEY`. **Back up `INTEGRATION_SECRET_KEY` with the
database** — it encrypts every registered app's secret, and losing it forces every app
to rotate. The migrations must be applied with `prisma:deploy` on every release; the
Languages, Branding and colour features need their tables.

## Environment variables

Copy `.env.example` to `.env`. The server reads these (`server/src/env.ts`):

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | PostgreSQL connection string |
| `PORT` | `4000` | API port |
| `WEB_ORIGIN` | `http://localhost:5173` | The web app's origin, for CORS and the session cookie |
| `JWT_SECRET` | required, 16+ characters | Signs session tokens |
| `JWT_TTL` | `12h` | Session token lifetime; see the note below |
| `STORAGE_ROOT` | `./storage/attachments` | The private upload disk (NFR-3) |
| `INTEGRATION_SECRET_KEY` | all zeros (development only) | 64 hex characters; encrypts app secrets (FR-12). Set it in production |
| `TEST_DATABASE_URL` | — | Throwaway database for the integration tests; its name must end `_test` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | — | Used by `docker-compose.yml` |
| `TRUST_PROXY_HOPS` | `1` | Reverse proxies in front of the API (`0` if reached directly). The rate limits key on the client address, so set it to the real number: too high lets a caller forge `X-Forwarded-For` |
| `VITE_API_URL` | `/api` | Where the web app finds the API (build time) |
| `SMTP_HOST` / `SMTP_FROM` | — | Mail server and sender for incident email (FR-13.19). Without both, nothing is sent and the queued messages say so |
| `SMTP_PORT` | `587` | 465 uses TLS from the start; any other port requires STARTTLS |
| `SMTP_USER` / `SMTP_PASSWORD` | — | Mail sign-in. Production refuses a placeholder password |
| `WEBAUTHN_RP_ID` | host name of `WEB_ORIGIN` | The passkey relying-party id. Must be the origin's host name or a parent domain of it. Changing it later invalidates every registered passkey |
| `WEBAUTHN_ORIGIN` | `WEB_ORIGIN` | The exact origin (scheme, host, port) of the sign-in screen, which every passkey response must come from |
| `WEBAUTHN_RP_NAME` | `Issue Tracker` | The name a phone shows when it creates a passkey |

Production refuses to start with a passkey origin that is not `https`, an rpID of `localhost`,
or an rpID that does not match the origin (`lib/secrets-check.ts`). In development
`http://localhost:5173` works, since browsers treat localhost as secure.

The session row and cookie last one day (a constant in the auth module, not a
setting). `JWT_TTL` is the lifetime of the token inside the cookie: the code default
is 12h but `.env.example` sets 24h, so a token can end before the session does. Keep
`JWT_TTL` at 24h to match the one-day session.

## Still to do

Tracked against the PRD rather than pretending it is all finished.

- **Incidents (3.13)** are built but have not been checked in a browser, and no
  message has been sent through a real mail server.
- **GAP-22 — smaller shortfalls** found by auditing the system against the PRD:
  automated backups and the quarterly restore test (NFR-6) are now built (scheduler, `backup_runs`,
  Settings > Backups, docs/DEPLOYMENT.md section 9); what is still open there is copying the files off the
  server, which is the operator's job, and trying it all inside the real Docker image. The rest of that list is built on this branch. The full list is
  in PRD v1.9, chapter 6.

- **GAP-17 — module languages: the code is done, the review is not.** The
  mechanism is built and tested (FR-12.12): selection in the PRD's order, tag
  matching so `am-ET` and `amh` both mean Amharic, English fallback for any
  untranslated string, server errors mapped to translated text by type, and a
  picker listing each language in its own script.

  **What is left is not code.** The four drafts in
  [`docs/translations/module-strings-draft.json`](docs/translations/module-strings-draft.json)
  are machine output marked `"reviewed": false`, and Sidamo is empty. A language
  stays English in production until a native speaker checks it and sets
  `"reviewed": true` — so today a real user sees English whatever they ask for.
  To review one on a phone, append `?lang=am&preview=1` to the module URL.
  PRD Q16 asks for the reviewers and a date; Sidamo needs a translator.
- **Q13 — blocked on the Lersha teams.** Each Lersha app has to sign identity
  tokens on its backend and receive the webhooks.

One thing that needs a person, not a commit: the movable public holidays in
`server/config/holidays.json` ship marked `"verified": false`. Orthodox Easter is
computable, but Eid al-Fitr, Eid al-Adha and Mawlid are set by local moon
sighting. Check each year against the official calendar, correct anything that
moved, then set `"verified": true`. Until you do, the triage report and the
scheduler both say so.

### Recently closed (GAP-7 to GAP-16 recorded in PRD v1.4; the rest since)

- **GAP-7** — integration tests against PostgreSQL (`npm run test:integration`).
- **GAP-13** — profile photo upload (FR-10.1).
- **GAP-16** — the embedded reporting module (3.12).
- **GAP-8** — bulk triage (FR-2.9) and admin delete/restore (FR-8.5), below.
- **GAP-14** — `GET /users/lookup` is narrowed for reporters (FR-4.2, Q11).
- **GAP-15** — Ethiopian public holidays in the triage SLA (FR-7.3, Q12).
- **GAP-20** — first-response targets by priority and Saturday as a working day
  (FR-7.3, FR-7.4a, Q18, Q24). Not yet checked in a browser.
- **GAP-21** — the incident rules of PRD v1.8: rejected incidents out of the report
  (FR-13.15), people's details expiring on rejected and stale incidents (FR-13.16),
  external reporting recorded per audience (FR-13.20). Not yet checked in a browser.

## Incidents

Service, security and field or safety incidents (PRD 3.13) have their own numbers
(`INC-00001`), severity, lifecycle and timeline, and can be linked to issues. Any
signed-in user can report one. Service incidents are visible to developers, admins,
the reporter and users of an affected application; security and field or safety
incidents only to the reporter, the lead, named participants and admins. To anyone
else they do not exist.

When a lead is deactivated or demoted to reporter, the incidents they lead that are not
closed or rejected pass to the admin making the change (timeline entry, access log and
notice, as a lead change). Being named lead only counts while the person is an active
admin or developer, so the old lead of a closed record keeps their name on it but not
the people involved or a restricted record's visibility. The open follow-up actions that
person owns on those incidents pass to the same admin, with a timeline entry (the action's
text is never copied); a rejected incident takes none.

Participation never overrides role (decision of 17 Dec 2026): a named participant counts
only while they are active and an admin or developer. A participant demoted to reporter or
deactivated keeps their name on the record as history, but a restricted incident answers
404 for them, they are not told about it, and they get no response rights. Only active
admins and developers can be named. `domain/incident-visibility.ts` (`actsAsParticipant`,
`incidentVisibilityFilter`) is the one definition.

Acknowledging (Reported to Acknowledged) a **service** incident with no lead makes the
acknowledger its lead, if they are an admin or developer, and the timeline records it like
any lead change. Acknowledging a security or field/safety incident sets no lead: only an
admin assigns one (`acknowledgerBecomesLead` in `domain/incident-lifecycle.ts`).

Changing the class so that the 72-hour external reporting duty is removed (for example a
SEV1 or SEV2 security incident moved to service) needs a written reason
(`dutyRemovalReason` on `PATCH /incidents/:id`, 422 without it). The reason and the
removal go on the timeline and every admin except the actor is notified. No reason is asked
when no duty is removed, including when all three audiences are already settled
(`classChangeRemovesDuty` in `domain/incident-rules.ts`). The incident detail carries
`dutyRemovedByClass` (admins only) so the edit form asks only when needed.

SEV1 and SEV2 incidents send email, and security ones must be reported outside the
organization within 72 hours of being noticed. Both need the scheduler running, and
email needs the `SMTP_*` variables. An email carries only the number, class,
severity, status and a link.

External reporting (FR-13.20) is recorded per audience: the national cyber
security authority, affected partners and affected individuals. For each, an admin
records when they were told, to whom and under what reference
(`PATCH /incidents/:id/external-report` with `audience`, `outcome: "told"`,
`toldAt`, `recipient`, `reference`), or marks partners or individuals as none
affected with a reason (`outcome: "none_affected"`, `reason`; never the
authority). Sending it again corrects the record and adds a timeline entry. The
duty is overdue until all three are settled, and the 48-hour and deadline
reminders go out while any is open; the in-app reminder names the audiences still
to be told, the email does not. All three settled, it is reported, or reported
late if any was settled after the deadline. A "none affected" decision is dated
when it is recorded (it cannot be backdated), so one recorded after the deadline
counts as late. Lowering the severity, changing the class or rejecting removes a
duty that is not fully settled; a fully settled one keeps its deadline so the
on-time or late verdict stays. What was recorded is never removed. The admins
write and send the report themselves; the incident shows the checklist (what
happened and when, data and people affected, containment so far, a contact). The
CSV export has one column per audience (how and when it was settled, or
outstanding), but not the recipient, reference or reason.

The admin report leaves rejected incidents out of every figure and shows only how
many there were; the list, board and CSV export still include them (FR-13.15).

A rejected incident takes no follow-up actions (FR-13.13, FR-13.15). Those it
already has stay on the record as history: none can be added or changed (the API
answers 409), none is ever overdue or reminded about, and none is listed in
`GET /incidents/actions/mine`. Rejection is terminal.

Acknowledgement targets in working days use the FR-7.3 calendar, so Saturday
counts.

Names and contacts of people involved are removed 2 years after an incident is
closed or rejected. For one that is neither (a reopened one included), they are
removed 2 years after it was reported, unless a person added to its timeline in
the last 6 months (every change a person makes does). Security and field or safety
records go 7 years after closing or rejection, or after reporting if neither and quiet for 6 months (Q25); service incidents are kept indefinitely
(FR-13.16, FR-13.17).

After pulling this change run `npm install` (adds `nodemailer`) and
`npm --workspace server run prisma:deploy`. The migration
`20261203120000_external_notices_per_audience` moves each earlier single external
report into the authority's record and then drops the old `externally_reported_at`,
`external_recipient` and `external_reference` columns; run `npm run test:db:setup`
for the test database too.

## Branding

Admins can change the product name and logo under **Settings → Branding**. The logo
must be a PNG, JPG, WebP or GIF up to 2 MB (SVG is refused). It appears in the
sidebar for signed-in users; the login page stays unbranded. API:
`GET /branding`, `GET /branding/logo`, `PUT /admin/branding`,
`POST|DELETE /admin/branding/logo`.

Under **Settings → Branding** an admin also picks a primary colour (buttons, the
active menu item) and a secondary colour (links, highlights). The server refuses a
colour too pale to read on white. Status and priority colours do not change.

After you upload a logo, Branding offers colours picked from it (the two most
prominent colours, darkened if needed to pass the readability rules). They only
fill the two fields — review them, then Save. "Suggest colours from logo" does the
same on demand. A black, white or grey logo has no colour to pick. The picking is
`web/src/lib/palette.ts`; `npm test` now runs the web tests as well as the server's.

## Built-in guides

Two guides ship with every build and appear on the Manuals page for any signed-in
user: **Using the Issue Tracker** and **Adding the reporting widget to your app**.
They are written in `web/src/content/guides.tsx`, not stored in the database, so
they exist on production and no Settings screen can remove them. The manuals admins
add under Settings → User manuals (links) show below them as "More manuals".

## Reports

Admins see these under **Reports** (FR-7). The first four existed before v1.6:

- **General** — created and resolved over the last twelve weeks, months or years (or a
  custom range), the median time to resolve over every resolution in it, resolved per
  person, open issues by age.
- **User** (FR-7.2) — one person as reporter and resolver, with the median time to
  resolve, open issues by age (reported by them, and assigned to them) and every issue
  ever assigned to them, from the assignment history. All take the shared filters; the
  dates apply to what was created or resolved.
- **Triage** (G3, FR-7.3) — the live queue of untriaged issues past their day, and the
  share of issues created in the period (default Week) that got both a priority and an
  assignee within it, rebuilt from `issue_events`. An issue is late once
  `workingDaysBetween` from filing reaches 1, as in the queue; one still inside that is
  pending and left out. Also the holiday check.
- **Response time** (FR-7.4, FR-7.4a) — median and 90th percentile from creation to first
  assignment and to first response, the share answered within target and the share
  answered before the next working day began, by priority and by application. A first
  response is the first staff comment the reporter can read (on a module-filed issue,
  one marked visible to the reporter). Targets follow the issue's current priority:
  high 4 working hours, medium and Not set 1 working day, low 3 working days. A target
  of N working days runs to the end of the Nth working day after the day of filing (UTC
  days), as incident acknowledgement does: a filing on a day off gets no extra day, and
  an answer on a day off after the deadline day is late. The older one-working-day share
  is one day stricter. An unanswered issue still inside its target is counted as pending and left
  out of the share.

**Working calendar** (FR-7.3, `domain/holidays.ts`): Sundays and Ethiopian public
holidays are the only non-working days, for the triage target, the dashboard, first
response and incident acknowledgement alike. Working hours are Monday to Friday
08:30–17:30 less 12:30–13:30 and Saturday 08:30–12:30, East Africa Time. Figures for
earlier periods are calculated by this rule too.
- **Reopen rate** (FR-7.5) — how many resolutions were followed by a reopen, by
  application, category and resolver, split into reopened by the reporter and by staff,
  plus the issues reopened more than once. An automatic close is not a reopen.
- **Backlog trend** (FR-7.6) — Open plus In Progress at the end of each day (Week,
  Month) or month (Year), rebuilt from the change history in `issue_events`, with
  created, left, reopened and net change.

In the sidebar, **Reports** and **Settings** expand into a sub-menu with one entry per
report or settings section (`/settings/users`, `/applications`, `/categories`, `/manuals`,
`/languages`, `/branding`). A tabbed page is one entry in `web/src/lib/sections.ts` plus
one in the sidebar config, so a new section needs no new menu markup. The Reports entries
each have their own address
(`/reports/general`, `/user`, `/triage`, `/response`, `/reopens`, `/backlog`).

**Filters (FR-7.8)** are the same on every report and live in the page address, so a view
can be bookmarked or shared:

| Filter | Query | Notes |
|---|---|---|
| Period | `period=week\|month\|year` | As on the dashboard; General and User take `granularity` instead and show the last twelve |
| Custom range | `from=YYYY-MM-DD&to=YYYY-MM-DD` | Both days included, UTC, up to 5 years; needs both ends. Up to about 3 months is drawn per day, longer per month |
| Application, category | `applicationId`, `categoryId` | |
| Priority | `priority=high\|medium\|low\|not_set` | |
| Source | `source=staff\|embed` | Filed in the tracker, or through the module |
| Assignee | `assigneeId` | The issue's current assignee |
| Resolved by | `resolvedById` | Reopen report only |

Filters apply to an issue's *current* attributes. The **Triage** queue is a live snapshot,
so dates never narrow it; they choose only which new issues its share is measured over.
A bad range (one end only, backwards, a date
that does not exist such as 31 February, or over five years) is refused with a 422 and a
message. The rules are in `modules/reports/filters.ts`; the three new reports count days in
UTC, leave out deleted issues, and never return an external reporter's contact details. The
arithmetic is in `modules/reports/flow-metrics.ts`.

## Outbound requests (webhooks)

The server POSTs to the webhook URL an admin registers, from inside your network, so the URL
is checked (`domain/outbound.ts`) when it is saved **and** before every delivery. It must be
`https`, must not contain a user name or password, and every address its host name resolves
to must be public: private ranges, loopback, link-local (including the cloud metadata address
169.254.169.254), carrier-grade NAT and reserved ranges are refused, and so are internal
names such as `.local` and `.internal`. A redirect is never followed; it counts as a failed
attempt. `localhost` is accepted only outside production, to develop a receiver. One window
remains, DNS rebinding between the check and the connection: run the scheduler on a host with
no route to internal services to close it.

## Account security

- **Two-factor** (admins and developers must have it; reporters may) is either kind of factor:
  an authenticator app (TOTP) or one or more **passkeys** (WebAuthn: a phone's fingerprint, face
  or screen lock, or a security key). "Enrolled" means a confirmed app **or** at least one passkey,
  and `domain/second-factor.ts` is the only place that decides it (the `requireTwoFactor` gate,
  `mustEnrollTwoFactor`, sign-in, step-up, the admin Users list). A six-digit code is accepted
  **once**: the time step is recorded, so a watched or phished code cannot be replayed. Each
  account gets eight single-use **recovery codes** when its **first** factor of either kind is
  enrolled (a passkey-only account has them too); entering one in place of a code signs you in
  and uses it up, so losing the phone does not mean editing the database. Re-doing the app setup
  issues a fresh set; adding another passkey keeps the codes you saved.
- **Passkeys are a second factor, never a replacement for the password.** Sign-in checks the
  password, answers `{ twoFactorRequired: true, methods: ['passkey', 'totp'] }`, and the second
  request repeats the password with the passkey assertion, so an assertion alone never opens a
  session. A wrong password or unknown email gets the same 401 from `/login` and from
  `/login/passkey-options`. Every ceremony uses a server-issued challenge stored in
  `webauthn_challenges`: bound to one user and one purpose (`register`, `login`, `step_up`),
  deleted when it is checked (single use, even on failure), replaced by a newer one for the same
  purpose, and expired after five minutes (the prune job removes leftovers). Verification
  (`@simplewebauthn/server`) checks the origin and rpID, requires user verification, refuses a
  credential that belongs to another user, and refuses a signature counter that did not move
  forward (authenticators that keep no counter report 0 and are accepted while the stored value
  is 0). Only the credential id, public key, counter, transports, name, dates and backup flags
  are stored; challenges and credentials are never logged. Registration asks for user
  verification, no attestation, a discoverable credential where possible, and any kind of
  authenticator (phone, laptop, security key), and excludes the user's existing passkeys.
- **Removing a factor** (a passkey, or the authenticator app) needs the step-up and is refused
  with 403 when it would leave an admin or developer with none. A reporter who removes their last
  factor has two-factor turned off, recovery codes included.
- **A reset link never signs you in.** For an existing user it sets the new password and sends
  them to sign in, authenticator code included; only a brand-new account (no password yet) is
  signed in, so it can enrol. A reset also revokes sessions and API tokens.
- **Lost every factor and the recovery codes?** There is no web route for that on purpose. Whoever
  runs the server uses the emergency `recover-account` command
  (`npm --workspace server run recover-account -- --email x@y`, or in Docker
  `dc run --rm migrate node dist/src/commands/recover-account.js --email x@y`; see
  docs/DEPLOYMENT.md section 12). It asks for the email to be typed back (or `--yes`), refuses an
  unknown or inactive account, removes every second factor (authenticator app, pending secret,
  replay guard, passkeys, pending passkey challenges, recovery codes), revokes every session and
  API token, retires the old password, and prints a one-time reset link (72 h, only its hash
  stored). The link does not sign in: the person sets a password, signs in, and `requireTwoFactor`
  forces enrolment of a new factor. Each run writes a row to the append-only
  `account_recovery_log` table and tells the other active admins in-app (`account.recovered`,
  listed only to `user.manage` holders). Rules: `domain/account-recovery.ts`; database work:
  `modules/admin/account-recovery.ts`.
- **Sensitive changes need the password.** Starting two-factor setup, adding or removing a
  passkey, removing the authenticator app, changing the email, changing the password and creating
  an API token all re-check the current password (and a second factor where two-factor is on: a
  passkey, an authenticator code or a recovery code). The new authenticator secret is held as
  "pending" and replaces the active one only when a code from it is confirmed. A **personal API
  token can do none of these**.
- **Brute force.** Sign-in is limited per client address (10 / 15 min) **and** per account (10
  failures / 15 min, wherever they come from); the sensitive routes above are limited per user.
  The counters are in the API process's memory: a restart clears them and two instances count
  separately, so put a shared store behind them before scaling out.
- **Cross-site writes are refused.** A write (`POST`/`PUT`/`PATCH`/`DELETE`) whose `Origin` is not
  `WEB_ORIGIN` gets 403, on top of the `SameSite=Lax` session cookie. Requests with no `Origin`
  (API tokens, scripts, tests) are unaffected. `/api/embed` is separate.
- **Sessions** last one day; the session token is signed and verified with HS256 only.
  `NODE_ENV` defaults to `production`, so forgetting to set it fails safe.
- A half-enrolled admin or developer can reach `/me`, the two-factor setup and passkey
  registration (`/auth/passkeys/register/*`, `/auth/passkeys/challenge`), nothing else (the
  profile photo routes included). Listing, renaming and removing passkeys need an enrolled account.
- The step-up fields are `currentPassword` plus either `code` (an authenticator or recovery code)
  or `passkey` (an assertion for the challenge from `POST /auth/passkeys/challenge`) on
  `POST /auth/tokens`, `PATCH /auth/profile` (when the email changes), `PUT /auth/password`,
  `POST /auth/two-factor/start`, `POST /auth/two-factor/disable`,
  `POST /auth/passkeys/register/options` and `POST /auth/passkeys/:id/remove`; the second factor
  is needed only where two-factor is on.
- **Phones.** The setup screen returns the `otpauth://` link as well as the QR code, so someone
  setting up on the phone that holds the authenticator app taps "Open in my authenticator app"
  (scanning your own screen is impossible). Code boxes open the number pad and accept
  `one-time-code` autofill. Passkey challenges are fetched before the tap that shows the
  fingerprint or face prompt, because Safari on iOS only shows it straight from a tap. If the
  browser has no WebAuthn, the passkey options are hidden. Passkeys need HTTPS in production (see
  the `WEBAUTHN_*` variables).

### Known dependency advisories

`npm audit` still lists advisories that are **not reachable in production** or **not exploitable
here**: `vite`/`esbuild` (dev server only; it is bound to localhost, never use `--host` on a
shared network), the `vitest` family (test runner only; do not run its UI or API server on a
shared network), and `react-router` 6.x (open redirects need an attacker-controlled path passed to
a link or `navigate`; no call site does, and `zod` is covered below). Upgrade them when the major
versions are scheduled; none blocks release.

## Calendar translation (every language)

In **Settings → Languages**, every language — not only Amharic and Tigrinya — has a
**Calendar and month names** card:

- **Calendar** — which calendar the language's dates use. Until someone chooses, Amharic and
  Tigrinya use the Ethiopian calendar and every other language the Gregorian one.
- **Gregorian month names (12)** and **Ethiopian month names (13)** — both can be filled in for
  any language, with the English names beside each box as a reference (never pre-filled). They
  are reviewed separately from the interface text and from each other.
- A list is used only when it is **complete**, and in production only when both it and the
  interface text are **reviewed**. Until then dates use the device's own month names (Gregorian)
  or Gregorian dates (Ethiopian). Editing a list clears only that list's review.
- Nothing is machine-translated for you: the boxes stay empty until a person fills them.

### Finding missing translations

```bash
npm --workspace server run translations:missing            # draft file + edits made in Settings
npm --workspace server run translations:missing -- --file  # draft file only, no database
```

It lists, per language, the strings English has that the language lacks, and which month-name
lists are still empty. It exits 1 if a drafted language is missing a string (Sidamo is listed but
never fails the run: it is undrafted on purpose). The same rule runs in `npm test`
(`languages.coverage.test.ts`), so a new module string without drafts in Amharic, Afaan Oromo,
Tigrinya and Somali fails the build. Drafts are machine-written and stay unreviewed until a native
speaker marks them reviewed in Settings → Languages.

### Adding demo history

```bash
npm --workspace server run seed:history                      # issues from 2025-01-01 to now
npm --workspace server run seed:history -- --from 2025-06-01 --force
```

`seed` wipes and rebuilds the demo data; `seed:history` only **adds** issues (with the status,
priority and assignee events and staff replies the dashboard trend and the response-time, reopen and
backlog reports are rebuilt from). Run `seed` first so there are applications and users. It refuses
production, and refuses to run twice unless you pass `--force`. Issue numbers follow the existing ones,
so older dates carry higher numbers.
