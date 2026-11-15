# Issue Tracker

Internal web application for collecting, triaging and resolving issues reported
against the organization's software products. Built to the requirements in
[`docs/PRD-v1.2.docx`](docs/PRD-v1.2.docx).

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
  prisma/schema.prisma  the Chapter 4 data model
  prisma/seed.ts        demo data
  src/domain/           the rules: lifecycle, permissions, visibility,
                        notifications, uploads, issue numbering
  src/modules/          one folder per area of the API
  src/commands/         console commands and the scheduler
web/                    React single-page app
  src/pages/            one file per screen
  src/components/       shared pieces
  src/auth/             session and permission context
server/storage/          the private upload disk (never served statically)
docs/                   the PRD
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
| `holidays.ts` | FR-7.3 — Ethiopian public holidays for the triage SLA |

## Scripts

Run from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | API and web app together, both watching |
| `npm run build` | Type-check and build both |
| `npm test` | Server unit tests |
| `npm run lint` | Type-check both workspaces |
| `npm run db:up` / `db:down` | Start / stop PostgreSQL |

And per workspace:

| Command | What it does |
|---|---|
| `npm --workspace server run prisma:migrate` | Create and apply a migration |
| `npm --workspace server run prisma:studio` | Browse the database |
| `npm run seed` | Rebuild the demo data |
| `npm run totp` | Print the current 2FA codes for the seeded admin and devs |
| `npm run db:reset` | Drop, re-migrate and re-seed |
| `npm --workspace server run schedule` | The scheduler (see below) |
| `npm --workspace server run lersha:sync` | FR-9.1 — import the agent roster now |
| `npm --workspace server run lersha:clear` | FR-9.2 — clear local agents, keeping referenced ones |
| `npm --workspace server run verify:jobs` | Exercise the scheduled jobs against a dev database |

## Scheduled work

`npm --workspace server run schedule` runs as its own process, so restarting the
API never skips a night:

| Job | When | Requirement |
|---|---|---|
| Lersha roster import | 01:15 daily | FR-9.1 |
| Close issues resolved 14+ days ago | hourly | FR-2.5 |
| Delete attachments on issues closed 2+ years | 02:30 daily | NFR-7 |
| Prune expired sessions and invite links | 03:30 daily | housekeeping |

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
| GAP-7 — no automated tests | 52 unit tests over the lifecycle, permissions, numbering, upload validation and CSV escaping |

Other things worth knowing:

- Passwords are hashed with Argon2id. Administrators never see or set them;
  a user sets their own from an invite or reset link.
- Sessions are httpOnly cookies backed by a `sessions` row, so deactivating an
  account or revoking a session takes effect on the next request.
- Changing a password revokes the user's other sessions.
- 2FA is TOTP, required for admins and developers, with single-use recovery codes.
- Login is rate-limited to 10 attempts per 15 minutes per IP, and failures return
  one message so the endpoint does not enumerate accounts.
- API tokens are stored as SHA-256 hashes and act as their owner, with that
  owner's role (FR-11.1).

### Invite and reset links

The PRD rules out email (1.3, Q5), so there is no mail channel. Creating an
invite or a password reset returns the link to the administrator in the response,
and they pass it on themselves. The link is a one-time token, hashed at rest, and
expires in 72 hours. If you later add SMTP, that is the one place to change.

## API

All routes are under `/api` and require an authenticated, verified, active
session except `/api/auth/login` and the invite endpoints. Admins and developers
must have 2FA enrolled before any other route will answer (NFR-2).

Authenticate either with the session cookie or with `Authorization: Bearer it_…`
for a personal API token. Every endpoint enforces the same permissions as the
matching UI action (FR-11.2).

<details>
<summary><strong>Endpoint list</strong> (answers open question Q8)</summary>

**Auth and account** — `POST /auth/login`, `POST /auth/logout`,
`GET /auth/me`, `GET|POST /auth/invite/:token`, `PATCH /auth/profile`,
`PUT /auth/password`, `POST /auth/two-factor/start`,
`POST /auth/two-factor/confirm`, `DELETE /auth/two-factor`,
`GET /auth/sessions`, `DELETE /auth/sessions/:id`,
`GET|POST /auth/tokens`, `DELETE /auth/tokens/:id`

**Issues** — `GET /issues` (search, filter, sort, paginate),
`GET /issues/export` (admin), `GET /issues/similar`, `POST /issues`,
`GET /issues/:id`, `PATCH /issues/:id`, `GET /issues/:id/events`,
`PATCH /issues/:id/triage` (dev, admin), `PATCH /issues/:id/assign` (admin),
`PATCH /issues/:id/status`, `POST /issues/:id/duplicate` (dev, admin),
`POST /issues/bulk` (dev, admin; assignment within it admin-only),
`DELETE /issues/:id` and `POST /issues/:id/restore` (admin),
`PUT|DELETE /issues/:id/follow`

**Comments** — `GET|POST /issues/:issueId/comments`,
`PATCH|DELETE /comments/:id`

**Attachments** — `GET /attachments/:id`, `GET /attachments/comments/:id`

**Notifications** — `GET /notifications`, `GET /notifications/summary`,
`PATCH /notifications/:id/read`, `POST /notifications/read-all`

**Dashboard and reports** — `GET /dashboard`, `GET /reports/general` (admin),
`GET /reports/users/:id` (admin), `GET /reports/triage` (admin),
`GET /reports/holidays` (admin)

**Reference data** — `GET /applications`, `GET /categories`, `GET /manuals`,
`GET /agents`, `GET /users/lookup`, `GET /admin/assignees`

**Administration** (admin) — `GET|POST /admin/users`,
`PATCH /admin/users/:id`, `POST /admin/users/:id/password-reset`,
`POST|PATCH|DELETE /admin/applications[/:id]`,
`POST|PATCH|DELETE /admin/categories[/:id]`,
`POST|PATCH|DELETE /admin/manuals[/:id]`

</details>

Errors come back as `{ "error": { "code", "message", "details"? } }`. Validation
failures use 422 with a `details` array of `{ field, message }`.

## Lersha integration

Credentials live in the environment only (FR-9.4):

```
LERSHA_BASE_URL=
LERSHA_CLIENT_ID=
LERSHA_CLIENT_SECRET=
```

With those unset, the nightly sync logs a warning and skips; everything else
works, and agent tagging simply has no agents to offer.

**One thing to confirm before you point this at the real platform:** the PRD does
not pin down the Lersha endpoint paths or response field names.
`server/src/commands/lersha.ts` assumes `POST /oauth/token` with
`client_credentials` and `GET /api/agents?page=&per_page=`, and accepts either
`snake_case` or `camelCase` name fields. If the real API differs, that one file is
where to adjust it.

## Deployment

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

## Still to do

Tracked against the PRD rather than pretending it is all finished. Every item
below is due **2026-12-15, before go-live** (PRD Q9).

- **GAP-7 — integration tests.** The 64 unit tests cover the rules in
  `src/domain`. The HTTP layer was verified by hand against a real PostgreSQL
  database during development, but those checks are not yet automated. A
  Supertest suite against a throwaway database is the remaining half.
- **GAP-13 — profile photos.** `users.profile_photo` is in the schema and the API
  returns it, but there is no upload route or UI for it yet.
- **Q10 — Lersha API contract.** Still open. Keep the nightly sync disabled in
  production until the real API documentation confirms the paths and fields.

One thing that needs a person, not a commit: the movable public holidays in
`server/config/holidays.json` ship marked `"verified": false`. Orthodox Easter is
computable, but Eid al-Fitr, Eid al-Adha and Mawlid are set by local moon
sighting. Check each year against the official calendar, correct anything that
moved, then set `"verified": true`. Until you do, the triage report and the
scheduler both say so.

### Closed since the last PRD revision

- **GAP-8** — bulk triage (FR-2.9) and admin delete/restore (FR-8.5), below.
- **GAP-14** — `GET /users/lookup` is narrowed for reporters (FR-4.2, Q11).
- **GAP-15** — Ethiopian public holidays in the triage SLA (FR-7.3, Q12).
