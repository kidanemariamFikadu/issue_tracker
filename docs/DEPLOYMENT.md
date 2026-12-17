# Deploying the Issue Tracker with Docker

This guide is for the person who runs the server. You do not need to have seen the code. You
need to be comfortable with a terminal, Docker and DNS.

The stack has four containers from one image plus the database (the bundled `db` container, or a PostgreSQL on another server; see 3.7):

| Service | What it does |
|---|---|
| `db` | Bundled mode only (the default): PostgreSQL 16. No published port; only the other containers reach it. With an external database (3.7) this container does not exist. |
| `migrate` | Runs once at every start: applies database migrations, then creates the first administrator if you asked it to. |
| `app` | The API **and** the web app, on one port (single origin, so the sign-in cookie is first-party). |
| `scheduler` | Background jobs: webhooks, incident email, auto-close, retention, holiday-file check. |
| `caddy` | Optional (`https` profile): HTTPS with an automatic certificate. |

## 1. Prerequisites and sizing

- A Linux server (or any host) with **Docker Engine 24+ and Docker Compose v2** (`docker compose version`).
- A **DNS name** such as `tracker.example.org` pointing at the server.
- For an external PostgreSQL (3.7): Docker Compose **2.24 or newer**, and a database server reachable from this host.
- Outbound internet access during the build (npm packages, Docker images).
- Sizing: 1 vCPU, 2 GB RAM and 20 GB of disk is enough for a small team to start. Disk grows with
  attachments (videos up to 50 MB each); the image itself is about 0.5 to 0.8 GB.
- An authenticator app on a phone (or a device that supports passkeys) for every administrator and
  developer: two-factor sign-in is mandatory for those roles.

## 2. DNS and firewall

- Create an `A` (and `AAAA`, if you have IPv6) record for your host name pointing at the server.
- Open **80 and 443** to the internet if you use the built-in Caddy (mode A below; port 80 is needed
  to obtain the certificate). With your own proxy (mode B), open only what that proxy needs.
- **Do not open 5432 (PostgreSQL)** to the internet; the compose file does not publish it. With an external database, 5432 on *that* server is opened to this host's address only (3.7). Do not open the app port
  (4000) to the internet unless it is behind TLS you control.

## 3. Step by step

### 3.1 Get the code

```bash
git clone <your repository url> issue-tracker
cd issue-tracker
```

### 3.2 Create `.env.production`

```bash
node scripts/init-env.mjs --url https://tracker.example.org \
  --admin-email you@example.org --admin-name "Your Name"
```

This writes `.env.production` with fresh random secrets (`POSTGRES_PASSWORD`, `JWT_SECRET`,
`INTEGRATION_SECRET_KEY`; with `--external-db`, see 3.7, no `POSTGRES_PASSWORD`), never prints them, and **refuses to overwrite an existing file**. Needs
Node 18 or newer on the host; without Node, `cp .env.production.example .env.production` and fill in
the three secrets by hand (`openssl rand -hex 32` for each; the database password must contain letters
and digits only).

Open the file and check:

- `PUBLIC_URL`: the exact `https://` address people will type. **One value drives everything**: the
  browser origin (CORS, CSRF) and the passkey origin and id. Do not set `WEB_ORIGIN` or `WEBAUTHN_*`
  yourself.
- `TRUST_PROXY_HOPS`: `1` for the built-in Caddy or one proxy in front; `0` if people reach the app port
  directly.
- `ADMIN_EMAIL` / `ADMIN_NAME`: the first administrator (see 3.5). May stay empty.
- `SMTP_*`: see section 6.

**Keep this file private** (`chmod 600`, never commit it; it is in `.gitignore`) and back it up with the
database. `INTEGRATION_SECRET_KEY` is as sensitive as the database: it decrypts every registered app's
secret, and losing it forces every app to rotate its secret.

Every command below uses this shorthand:

```bash
alias dc='docker compose --env-file .env.production -f docker-compose.prod.yml'
```

(Put it in your shell profile, or type the long form.) With an external database add `-f docker-compose.external-db.yml` to the alias (3.7). Without `--env-file` compose does not read
`.env.production` and stops with "Set POSTGRES_PASSWORD (bundled database) or DATABASE_URL (external database)...".

### 3.3 Choose how HTTPS is provided

Browsers only set the secure session cookie, and only allow passkeys, over HTTPS. The app itself
speaks plain HTTP, so something in front must terminate TLS.

**Mode A: built-in Caddy (simplest).** Needs ports 80 and 443 free on the host and DNS in place.

```bash
dc --profile https up -d --build
```

Caddy gets a certificate for the host in `PUBLIC_URL` and renews it automatically. Keep
`TRUST_PROXY_HOPS=1` and `APP_BIND=127.0.0.1` (the default; the app port is then reachable from the host
only).

**Mode B: your own proxy or load balancer.** Start without the profile:

```bash
dc up -d --build
```

The app listens on `127.0.0.1:${APP_PORT:-4000}`. Point your proxy at it, terminate TLS there, and pass
the original host and scheme. Set `TRUST_PROXY_HOPS` to the number of proxies between the browser and
the app (1 for one proxy; 2 for a load balancer plus nginx). Too low shows every user as the proxy's
address (they share one rate limit); too high lets a caller forge `X-Forwarded-For`. If the proxy runs on
another machine, set `APP_BIND` to an address it can reach and firewall the port to that machine only.

Example nginx server block (certificates from your own tooling):

```nginx
server {
    listen 443 ssl http2;
    server_name tracker.example.org;
    ssl_certificate     /etc/letsencrypt/live/tracker.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/tracker.example.org/privkey.pem;

    client_max_body_size 100m;   # attachments: up to 50 MB each

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
server { listen 80; server_name tracker.example.org; return 301 https://$host$request_uri; }
```

The first start builds the image (a few minutes). Later starts reuse it.

### 3.4 Check it is healthy

```bash
dc ps                                   # db (bundled mode only), app: healthy; migrate: exited (0); scheduler: running
dc logs migrate                         # "All migrations have been successfully applied"
curl -s http://127.0.0.1:4000/health    # {"status":"ok",...}
curl -sI https://tracker.example.org/ | head -n 3
```

If the `app` or `scheduler` container is restarting, read `dc logs app`: an "Unsafe production
configuration" message names the variable that is wrong (it never prints the value).

### 3.5 Create the first administrator

There is no default account and no password in any file. The first administrator is created in an
invited state and given a **one-time setup link** that is valid for 72 hours.

*Automatic:* if `ADMIN_EMAIL` and `ADMIN_NAME` were set when the stack started, the `migrate` container
has already created the account and printed the link:

```bash
dc logs migrate | grep -A4 "One-time setup link"
```

It only creates the account when no active administrator exists, so restarts do nothing.

*By command* (same result; use it when you left the variables empty):

```bash
dc run --rm migrate node dist/src/commands/create-admin.js --email you@example.org --name "Your Name"
```

Behaviour:

- It creates an administrator **only if no active administrator exists**; otherwise it refuses and exits
  with status 1.
- If the link expired or was lost and the administrator has not yet set a password, issue a new one
  (the old link stops working):
  `dc run --rm migrate node dist/src/commands/create-admin.js --reissue --email you@example.org`
- The email is lower-cased and validated. No password is accepted or printed. The link is the only secret
  it prints.

> **The link is a credential until it is used.** Anyone who can read the container log or your terminal
> history of this command can use it. `dc logs migrate` keeps showing the link (log rotation keeps about
> 50 MB). Use the link promptly. Once it has been used it is dead, and if you wish you can remove the old
> log with `dc rm -f migrate` (the next `up` recreates it, and prints nothing because an administrator
> exists).

### 3.6 Set a password and enrol two-factor

1. Open the link (it starts with your `PUBLIC_URL` and ends in `/invite/<long token>`).
2. Choose a password (at least the length the form asks for).
3. You are signed in and sent to **two-factor setup**, which administrators cannot skip. Choose one:
   - **Authenticator app.** On the phone you are using, press **Open in my authenticator app**; or scan the
     QR code from another device, or type the secret key. Enter the six-digit code to confirm.
   - **Passkey.** Use the device's fingerprint, face or PIN. A passkey is bound to the **exact HTTPS host
     name** in `PUBLIC_URL`: it will not work on an IP address, on `localhost`, or on a different domain, and
     changing the domain later invalidates all passkeys (people then use their authenticator app or recovery
     codes and register again).
4. **Save the recovery codes** shown once at the end, somewhere other than the phone. They are the way back in
   if the phone is lost.

Then invite the other users from Settings > Users, and register your applications.

### 3.7 External PostgreSQL (instead of the bundled database)

By default the stack runs its own PostgreSQL container (`db`) and you do nothing more. If the database
lives on another server, or on a managed service (a cloud "PostgreSQL" product), use it instead.

| | Bundled (default) | External |
|---|---|---|
| Setup | None: `dc up -d --build` | You create a database and a role, open the network path, set `DATABASE_URL` |
| Start command | `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build` | the same, plus `-f docker-compose.external-db.yml` |
| Backups | `docker/backup.sh` (dump from the container) | the same script (dumps over the network), or the provider's snapshots |
| Who patches and monitors PostgreSQL | You, with the host | You or the provider |
| Failure domain | One machine: if it is lost, the database goes with it unless the backups are elsewhere | Separate: the app host can be rebuilt without touching the data |
| Prefer it when | One server, a small team, the simplest thing that works | You already run a database server or a managed service, you need point-in-time recovery or replicas, or policy says data stays on a managed database |

Either way the application is the same and the data model is the same. Pick one and do not mix them
for one installation: the two modes do not share data.

**How the switch works.** `docker-compose.external-db.yml` is a second file that parks the `db` service
(no container starts, no `depends_on` waits for it) and mounts an optional CA certificate. The connection
string is **`DATABASE_URL`**: when it is set in `.env.production` it wins; when it is empty, it is built
from `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` for the bundled database. So with the bundled
database leave `DATABASE_URL` out, and with an external one `POSTGRES_PASSWORD` is not needed. If you start
the stack without the second file but with `DATABASE_URL` set, the app still uses `DATABASE_URL`, but an
unused `db` container also starts: always use the same two files every time (put them in the `dc` alias).
The second file needs Docker Compose 2.24 or newer.

**Step 1: write `.env.production`.**

```bash
# the URL is read from an environment variable, so it never appears in your shell history
# or in the process list; skip INIT_DATABASE_URL to get a placeholder to edit instead
read -rs INIT_DATABASE_URL && export INIT_DATABASE_URL     # paste the URL, press Enter
node scripts/init-env.mjs --external-db --url https://tracker.example.org \
  --admin-email you@example.org --admin-name "Your Name"
unset INIT_DATABASE_URL
```

It generates `JWT_SECRET` and `INTEGRATION_SECRET_KEY` (no database password) and writes your URL as
`DATABASE_URL`. It never prints the password and still refuses to overwrite an existing file. There is no
`--database-url` option on purpose. Or copy `.env.production.example` and fill in the "external database" block.

```bash
alias dc='docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.external-db.yml'
```

**Step 2: create the database and a limited role on the server.** Do not use a superuser for the
application. Connect as the server's administrator and run (use a long random password of letters and
digits, which is also the easiest to put in a URL):

```sql
CREATE ROLE issuetracker LOGIN PASSWORD 'REPLACE-WITH-A-LONG-RANDOM-PASSWORD'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE issuetracker OWNER issuetracker ENCODING 'UTF8';
REVOKE ALL ON DATABASE issuetracker FROM PUBLIC;
GRANT CONNECT ON DATABASE issuetracker TO issuetracker;
\c issuetracker
GRANT ALL ON SCHEMA public TO issuetracker;
```

That is everything `prisma migrate deploy` needs: it creates its `_prisma_migrations` table, tables, indexes,
enum types and foreign keys in schema `public`, as the owner of the database. It does **not** need a
shadow database (that is only for `migrate dev`), `CREATEDB`, `CREATEROLE` or superuser rights. The SQL
above was run on PostgreSQL 16 and all migrations were applied as that role (section 15). No migration and no
query of the application uses an extension (`CREATE EXTENSION` does not appear anywhere), so a managed
service needs no extension enabled. On a managed service where your administrator account is not a
superuser, `CREATE DATABASE ... OWNER issuetracker` may need `GRANT issuetracker TO <your admin role>;`
first; the provider's console can usually create the database and user for you, and then only the
`GRANT ALL ON SCHEMA public` line (needed on PostgreSQL 14 and older, harmless on newer) remains.

**Step 3: let the app host in, and nobody else.** On a server you run yourself:

- `postgresql.conf`: `listen_addresses = '*'` (or the server's own address), and turn TLS on:
  `ssl = on`, `ssl_cert_file`, `ssl_key_file`.
- `pg_hba.conf`: allow exactly one line for this database and role from the app host's address, TLS only,
  and no broader line before it:
  `hostssl  issuetracker  issuetracker  203.0.113.10/32  scram-sha-256`
  (the containers reach the database from the app host's own address). Reload PostgreSQL afterwards.
- Firewall: allow TCP 5432 (or your port) **only** from the app host's address, for example
  `ufw allow from 203.0.113.10 to any port 5432 proto tcp`. Never open it to the internet. On a managed
  service use its "allowed IP addresses" or private-network setting for the same effect.

**Step 4: `DATABASE_URL` and TLS.**

```
DATABASE_URL=postgresql://issuetracker:PASSWORD@db.example.org:5432/issuetracker?schema=public&sslmode=require
```

Percent-encode special characters in the password (`@` is `%40`, `/` is `%2F`, `:` is `%3A`, `$` is `%24`,
`#` is `%23`), or choose letters and digits only. What this version of Prisma (6.3.1) does with TLS
options was tested against a server with a self-signed certificate (section 15):

| URL parameter | Effect |
|---|---|
| none | TLS if the server offers it, otherwise **plain text**, and the certificate is not checked. The app prints a warning at start for a remote host. |
| `sslmode=disable` | Plain text. Warned about for a remote host. |
| `sslmode=require` | TLS is mandatory. The server's certificate is **not verified**: this protects against listening, not against an attacker who impersonates the server. **Minimum for anything off the machine.** |
| `sslmode=verify-ca`, `verify-full` | Accepted but behave exactly like `require` in this version (tested): they do not verify. The app warns about it. |
| `sslaccept=strict` | The certificate chain **and** the host name are verified. With a private CA it needs `sslcert` below; with a certificate from a public CA (most managed services) it uses the container's system certificates (not tested against a real public CA). |
| `sslcert=/certs/db-ca.crt` | The CA certificate (PEM) to trust, used together with `sslaccept=strict`. |
| `connection_limit`, `pool_timeout`, `connect_timeout` | Pool size (Prisma picks a default from the CPU count), seconds to wait for a free connection, seconds to connect. Accepted; defaults are fine for a small team. Keep the pool under the server's `max_connections` (the API and the scheduler each hold a pool). |
| `schema=public` | The schema used. Keep it. |

**Strongly recommended:** `sslmode=require&sslaccept=strict`, plus a CA file when the certificate is not from
a public CA. To use a CA file, put the PEM on the app host and set in `.env.production`:

```
DB_CA_FILE=/etc/ssl/certs/my-db-ca.pem
DATABASE_URL=postgresql://issuetracker:PASSWORD@db.example.org:5432/issuetracker?schema=public&sslmode=require&sslaccept=strict&sslcert=/certs/db-ca.crt
```

`DB_CA_FILE` (an absolute host path) is mounted read-only into `migrate`, `app` and `scheduler` at
`/certs/db-ca.crt`. The host name in the URL must be one of the certificate's names. Production does not
refuse an unencrypted external URL (a private network or a tunnel cannot be detected reliably); it prints a
one-line warning at start of `migrate`, `app` and `scheduler` and carries on.

**Step 5: start.**

```bash
dc up -d --build        # add --profile https for built-in Caddy
dc logs migrate         # "[migrate] Database is reachable." then the migrations
dc ps                   # no db container; app healthy
```

**If the database is unreachable.** `migrate` retries for 60 seconds, then stops with exit status 1 and a
message such as `Cannot use the database at db.example.org:5432/issuetracker (gave up after 30 attempts over
60s, P1001)` followed by the likely cause (cannot reach, refused credentials, no such database, TLS refused).
Host, port and database are shown; the password never is. `app` and `scheduler` check for 30 seconds at
start, print the same kind of message and exit, and Docker restarts them. Wrong credentials, a missing
database and a TLS failure are not retried, because waiting will not fix them. If the database goes away while
the app is running, requests fail until it returns; the connection pool reconnects by itself.

## 4. Variable reference

Set in `.env.production`. "Req." means compose refuses to start without it.

| Variable | Req. | Default | Meaning |
|---|---|---|---|
| `PUBLIC_URL` | yes | none | The `https://host` people use. Source of `WEB_ORIGIN`, the passkey origin and id, the Caddy site address and the setup link. |
| `POSTGRES_PASSWORD` | bundled: yes | none | Bundled database password. Letters and digits only. Not used, not required with an external database. |
| `POSTGRES_USER`, `POSTGRES_DB` | no | `issuetracker` | Bundled database user and name; `DATABASE_URL` is built from these, with the password. Only used when the database is first created. |
| `DATABASE_URL` | external: yes | built from `POSTGRES_*` | Connection string. **When set it wins** over `POSTGRES_*`. Leave it out for the bundled database. Percent-encode the password. See 3.7 for the TLS parameters. |
| `DB_CA_FILE` | no | none | External database: absolute host path of the CA certificate (PEM), mounted at `/certs/db-ca.crt`; use with `sslaccept=strict&sslcert=/certs/db-ca.crt`. |
| `JWT_SECRET` | yes | none | Signs sessions. 32+ characters, not a placeholder, different from the next one. |
| `INTEGRATION_SECRET_KEY` | yes | none | 64 hex characters; encrypts app secrets. Not a repeated character. |
| `ADMIN_EMAIL`, `ADMIN_NAME` | no | empty | First administrator, created by `migrate` when none exists. |
| `APP_BIND` | no | `127.0.0.1` | Host address the app port is published on. |
| `APP_PORT` | no | `4000` | Host port for the app. |
| `TRUST_PROXY_HOPS` | no | `1` | Number of proxies in front of the app (0 to 5). |
| `CADDY_HTTP_PORT`, `CADDY_HTTPS_PORT` | no | `80`, `443` | Host ports of the Caddy profile. Keep the defaults for real certificates. |
| `TZ` | no | `Africa/Addis_Ababa` | Time zone of the scheduled jobs (their times are local, for example retention at 02:30 and the holiday check at 04:00). |
| `JWT_TTL` | no | `24h` | Session length; keep it at one day. |
| `WEBAUTHN_RP_NAME` | no | `Issue Tracker` | Name shown in passkey prompts. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | no | empty, `587` | Mail for SEV1/SEV2 incident email. Without host and from, nothing is sent. |
| `IMAGE_TAG` | no | `latest` | Tag of the locally built image; set a release number to keep old images for a rollback. |

Fixed inside the compose file (do not set): `NODE_ENV=production`, `STORAGE_ROOT=/data/attachments`,
`WEB_DIST`, `PORT`, `WEB_ORIGIN`.

**Production refuses development secrets.** A repeated-character `INTEGRATION_SECRET_KEY` (such as the
all-zero development value), a `JWT_SECRET` shorter than 32 characters or containing a placeholder word
(`change-me`, `example`, `password`...), equal secrets, an `http://` origin or `localhost` passkey id all
stop the `app` and `scheduler` with a message naming the problem.

## 5. SMTP setup and test

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM` (for example
`Issue Tracker <tracker@your-domain.org>`) in `.env.production`, then:

```bash
dc up -d            # recreates app and scheduler with the new values
dc logs scheduler | head
```

The scheduler warns "mail is not configured" at start if the host or sender is missing. Port 465 uses TLS
from the start; any other port must support STARTTLS, and the server certificate is checked. Mail is used
only for SEV1 and SEV2 incident notices. To test: report a SEV2 test incident to a lead who has an email
address, and watch `dc logs -f scheduler` for `incident-email` lines (they run every minute; a failed
message is retried every 15 minutes for about 24 hours). The email contains the number, class, severity,
status and a sign-in link only.

## 6. The scheduler

The `scheduler` container runs the cron jobs listed in the README ("Scheduled work"). It runs in the
`TZ` time zone. It has no HTTP port, so it has no health check; look at it with:

```bash
dc logs --tail 50 scheduler
```

A healthy start prints `Scheduler started. Jobs: ...` and a `holiday-config` line. Run exactly one
scheduler. The jobs are safe to restart.

## 7. Yearly: verify the movable holidays

Working days for the response targets depend on `server/config/holidays.json`. The movable Ethiopian
holidays (for example Eid and Easter dates) are maintained **by hand**. Each year, before it starts:

1. Edit `server/config/holidays.json`, add the new year and check the dates against the official
   calendar; then set `"verified": true` for that year.
2. Rebuild and restart: `dc up -d --build` (the file is baked into the image).
3. `dc logs scheduler | grep holiday-config` should say this year and next are configured. The scheduler
   warns every day at 04:00 while a year is missing or unverified.

## 8. Translation review reminder

The embedded module's Amharic, Afaan Oromo, Tigrinya and Somali texts are machine drafts until a native
speaker reviews them in Settings > Languages and marks them reviewed; **in production an unreviewed
language is shown in English**. Sidamo is empty and must be written by a person. Calendar (month) names are
reviewed separately. Plan the review before telling farmers the module is available in their language.

## 9. Backups and restore

The state is: the **database** (volume `db-data`, or your external server), the **attachments** (volume `attachments`) and
`.env.production` (especially `INTEGRATION_SECRET_KEY`). The PRD (NFR-6) asks for daily backups kept for
30 days and a restore test every quarter.

### Back up by hand

```bash
mkdir -p backups
# database (bundled)
dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' | gzip > backups/db-$(date +%F).sql.gz
# attachments
docker run --rm --volumes-from "$(dc ps -q app)":ro -v "$PWD/backups:/backup" alpine \
  tar czf /backup/attachments-$(date +%F).tar.gz -C /data/attachments .
```

### Back up an external database

Two options; you can use both.

1. **The provider's snapshots and point-in-time recovery** (managed service). Check the retention covers
   30 days, and run `SKIP_DB=1 ./docker/backup.sh` for the attachments only.
2. **`pg_dump` over the network**, which `docker/backup.sh` does automatically when `DATABASE_URL` is set: it
   turns the URL into libpq settings with a small command in the app image (`pg-env`), writes them to a
   private temporary file (the password is never on a command line), runs `pg_dump` in a throwaway
   `postgres` container and deletes the file. The client must be at least as new as the server: set
   `PG_CLIENT_IMAGE=postgres:17-alpine` if your server runs 17. The dump uses `--no-owner --no-acl`, so it
   loads under any role. By hand, the same thing is `docker run --rm --env-file <file> postgres:16-alpine pg_dump --no-owner --no-acl`
   with the file made by `dc run --rm --no-deps -T migrate node dist/src/commands/pg-env.js > <file>`
   (it refuses to print to a terminal, because it contains the password).

### Example automation

`docker/backup.sh` does both and deletes files older than 30 days. It is an **example**: adapt it, and
copy `backups/` to another machine, because a backup on the same disk is not a backup. Example cron line
(daily 01:30):

```cron
30 1 * * * cd /opt/issue-tracker && ./docker/backup.sh >> /var/log/issue-tracker-backup.log 2>&1
```

### Restore

Restore on a spare machine first (that is also your quarterly restore test). On the target, with the stack
**stopped except the database**:

```bash
dc stop app scheduler
# 1. recreate an empty database
dc exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
# 2. load the dump
gunzip -c backups/db-2026-01-31.sql.gz | dc exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'
# 3. restore attachments into the volume
docker run --rm --volumes-from "$(dc ps -aq app)" -v "$PWD/backups:/backup" alpine \
  sh -c 'rm -rf /data/attachments/* && tar xzf /backup/attachments-2026-01-31.tar.gz -C /data/attachments && chown -R 1000:1000 /data/attachments'
# 4. start again
dc up -d
```

**External database:** stop `app` and `scheduler`, then, with the settings file from `pg-env` (see above) as
`<file>`, empty the schema as the application's own role and load the dump (an owner of the database may do
this; no superuser is needed). Use a spare database first if you can:

```bash
dc stop app scheduler
PSQL='docker run --rm -i --env-file <file> --add-host host.docker.internal:host-gateway postgres:16-alpine psql -v ON_ERROR_STOP=1'
echo 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;' | $PSQL
gunzip -c backups/db-2026-01-31.sql.gz | $PSQL -q
# then step 3 (attachments) and  dc up -d
```

From a provider snapshot, follow the provider's restore (usually into a new instance) and change
`DATABASE_URL`.

Then check that you can sign in, an old issue opens and an old attachment downloads. Write the date and
result of the test down. The restore needs the same `INTEGRATION_SECRET_KEY` as the backup, or app
secrets cannot be decrypted.

## 10. Upgrading

```bash
git pull
dc up -d --build        # add --profile https if you use Caddy
dc logs migrate         # migrations are applied automatically at every start
```

- Take a backup first (section 9). With an external database take it before every upgrade too: a migration changes
  that database, and rolling back the code does not undo it.
- To roll back to the previous version: `dc down` (not `-v`), check out the previous version of the code,
  restore the database backup taken before the upgrade (a migration may have changed the schema), then
  `dc up -d --build`.
- **Never** run `db:reset` or the seed in production: they erase data. The seed refuses to run when
  `NODE_ENV=production`. Never use `dc down -v` (it deletes the volumes, so the attachments and, in bundled mode, the database; an external database is not touched by it).

## 11. Logs

```bash
dc logs -f app           # API and web server
dc logs -f scheduler
dc logs migrate
docker stats             # resource use
```

Logs rotate automatically (5 files of 10 MB per container). Incident text is deliberately not logged.

## 12. Locked-out administrator

**First, the normal ways back in.** Someone who lost their phone or passkey signs in with one of their recovery
codes, then sets up a new factor under *My profile and security*. Someone who only forgot their password gets a
reset link from another administrator (*Settings > Users > Reset password*); the link does not skip two-factor.

**When nothing else works** — an administrator (or developer) has lost every second factor **and** their recovery
codes, and no other administrator can help — the operator of the server can reset that account's sign-in with the
`recover-account` command. There is no web page or API for it on purpose: being able to run it already means having
the server and its database credentials.

```bash
dc run --rm migrate node dist/src/commands/recover-account.js --email person@example.org
```

(With an external database the `dc` alias already includes the second compose file, 3.7. Outside Docker, from the
repository: `npm --workspace server run recover-account -- --email person@example.org`.)

What it does, all in one transaction:

1. Prints the database it is connected to as `host:port/database` (never the URL or a password) and the account's
   name and role, and asks you to **type the account's email address** to confirm. Anything else, or no terminal
   (`run -T`, a script, a pipe) without `--yes`, refuses and changes nothing. Add `--yes` only in a script you have
   checked.
2. Refuses an unknown, deleted or inactive account (exit status 1). To recover an inactive one, an administrator must
   make it active first; if there is no administrator left at all, see "Every administrator is locked out" below.
3. Removes **every** second factor: the authenticator app (confirmed and any half-finished one), all passkeys, any
   pending passkey challenge and the recovery codes.
4. Signs the account out everywhere (every session revoked) and revokes its API tokens.
5. **Retires the old password.** It stops working at once, so somebody who knows it cannot sign in and enrol their own
   factor before the owner does.
6. Prints a **one-time reset link**, valid for 72 hours (the same kind of link as an invite; only its hash is stored).
   An earlier unused link for the account stops working.
7. Writes a row to the `account_recovery_log` table (who, when, on which host, what was removed; no secret, no link).
   The table is append-only: the database refuses to change or delete a row.
8. Tells every **other** active administrator in the app ("account recovered by the server operator"). If there is
   none, it says so and carries on.

Hand the link to the person through a trusted channel, after confirming who is asking (in person, or a call you
placed). Following the link only sets a new password: **it does not sign them in**. They then sign in with the new
password, and an administrator or developer is sent straight to two-factor setup; every other page and API call is
refused until a new authenticator app or passkey is enrolled, which also issues new recovery codes. Exit codes:
0 done, 1 refused, 2 bad arguments. Anyone who can read the command's output can use the link until it is used or
expires, so do not paste it into a ticket, and `dc run --rm` leaves no container log behind.

**Why another route cannot lock out the last administrator.** The application refuses to remove the last second factor of
an administrator or developer (they can replace a factor, not drop to none), refuses to let an administrator demote or
deactivate themselves, and refuses to demote or deactivate the last active administrator. So the only ways to end up
here are lost devices plus lost recovery codes, which this command is for.

**Every administrator is locked out or gone.** If an administrator account still exists and is active, recover it as
above. If none is active, `create-admin` (3.5) creates a new one, because it only refuses while an active administrator
exists.

## 13. Common problems

| Symptom | Cause and fix |
|---|---|
| `Set POSTGRES_PASSWORD (bundled database) or DATABASE_URL (external database)` | You ran compose without `--env-file .env.production`, or the file has neither. |
| `Cannot use the database at host:port/db (gave up after ... P1001)` | The external server cannot be reached: wrong host or port, server down, firewall or `pg_hba.conf` not allowing this host's address, or a host name that does not resolve inside the container. Test from this host with `nc -vz host 5432`. |
| `... refused the user name or password` (P1000) | Wrong role or password in `DATABASE_URL` (percent-encode special characters), or `pg_hba.conf` has no matching line. |
| `... database named in DATABASE_URL does not exist` (P1003) | Run the SQL of 3.7 step 2, or fix the database name. |
| `The TLS connection failed` (P1011) | The server does not offer TLS, the certificate is not trusted (add `DB_CA_FILE` and `sslcert`), the host name in the URL is not in the certificate, or `DB_CA_FILE` is wrong. For a quick test drop `sslaccept=strict`, never in production. |
| A `WARNING DATABASE_URL: ...` line at start | The URL does not force TLS, or uses `verify-full` which does not verify here. See the table in 3.7 step 4. It does not stop anything. |
| `db` container is running although I use an external database | The second compose file is missing from the command (use the `dc` alias with both files). |
| App container restarts, log says `Unsafe production configuration` | A development secret or an `http://` / `localhost` `PUBLIC_URL`. Fix `.env.production` and `dc up -d`. |
| Passkey registration or sign-in fails | The page is not on the exact HTTPS domain in `PUBLIC_URL` (IP address, other host name, `http`). Open the site via `PUBLIC_URL`. Changing the domain invalidates passkeys. |
| Sign-in works but you are logged out at once, or the cookie is not set | The site is opened over `http`. The session cookie is `Secure` in production: use HTTPS. |
| "This request came from another site and was refused" | The browser's address does not match `PUBLIC_URL` (for example `www.` or another port). Use the exact address or fix `PUBLIC_URL`. |
| Everyone is rate-limited together, or sign-in limits can be dodged | `TRUST_PROXY_HOPS` does not match the number of proxies in front. |
| `port is already allocated` | Another program uses 4000, 80 or 443. Set `APP_PORT` or stop the other program. |
| Caddy cannot get a certificate | DNS does not point at this host, or 80/443 are blocked. See `dc logs caddy`. |
| Setup link says "no longer valid" | Used or older than 72 hours. Reissue it (3.5). |
| An administrator lost their phone, passkeys **and** recovery codes | Recover the account with the operator command (section 12). |
| `recover-account` says "No terminal to confirm on" | It was run without a terminal (`run -T`, a script) and without `--yes`. Run it in a terminal, or add `--yes` once you are sure. |
| The migrate container failed | `dc logs migrate`. The app and scheduler wait for it and will not start until it succeeds. |
| Uploads fail with a permission error | The attachments volume must belong to uid 1000 (`node`). The image does this for a new volume; for a restored or bind-mounted directory run `chown -R 1000:1000` on it. |

## 14. Security checklist

- Firewall: only 80/443 (or your proxy's ports) and SSH are reachable from outside. Never publish 5432. With an external database, its port accepts this host's address only (firewall **and** `pg_hba.conf`), over TLS (`sslmode=require` at least, `sslaccept=strict` with a CA ideally), for a role that is not a superuser.
- Keep `.env.production` readable by the administrator only; keep it out of git and chat. Store a copy
  with your backups. With an external database `.env.production` also holds the database password inside `DATABASE_URL`.
- `INTEGRATION_SECRET_KEY` is as sensitive as the database. To rotate `JWT_SECRET`, change it and
  restart (everyone signs in again). Rotating `INTEGRATION_SECRET_KEY` means every registered app must be
  re-registered or have its secret rotated.
- Use the setup link promptly; treat `dc logs migrate` as sensitive until it has been used.
- Keep Docker, the host OS and the images up to date: `docker pull postgres:16-alpine`, then rebuild
  with `dc build --pull` and `dc up -d`.
- The app trusts forwarded headers from exactly `TRUST_PROXY_HOPS` proxies. Do not publish the app port to
  the internet next to a proxy.
- Every administrator and developer must have two-factor enabled (enforced); keep recovery codes safe.
- Run `recover-account` (section 12) only after confirming who is asking, and treat its output as sensitive until
  the link has been used. Review `account_recovery_log` from time to time: every recovery is recorded there.

## 15. What has been tested

**Bundled database.** Tested with Docker on a development machine, with a throwaway project: image build; migrations on an
empty database; the first administrator created from `ADMIN_EMAIL` with the link printed once, and nothing
created on restart; `/health`; the web app at `/` and at deep links such as `/issues`; 401 for the API
without a session; the setup link working once and the new administrator being sent to two-factor
enrolment (every other route refuses until it is done); `create-admin` refusing a second administrator and
a reissue for one who has a password; the production secret checks refusing a placeholder; a stack restart
keeping data; the scheduler running in the Addis Ababa time zone; the attachments volume writable by the
non-root user; the Caddy configuration validating and proxying, with a locally issued certificate. After the
external-database work the bundled stack was started again from scratch (migrations, first administrator,
`/health`, no connection warning) and `docker/backup.sh` was run against it from a Linux shell (WSL).

**External PostgreSQL** (a separate `postgres:16-alpine` container with TLS and a self-signed certificate, reached
through `host.docker.internal` on a published port, as another host would be). Tested: `docker compose config` for
bundled and external, each with and without the `https` profile (services, `DATABASE_URL`, no `depends_on` on `db`, no
`db` container, no `POSTGRES_PASSWORD` needed) and the message for a missing variable; the SQL of 3.7 step 2, then
all 10 migrations applied by `prisma migrate deploy` **as that non-superuser role** (all tables owned by it, no shadow
database, no extension), first administrator created and the link printed, `/health`, `app` and `scheduler` running,
connections confirmed encrypted in `pg_stat_ssl`; `create-admin` refusing a second administrator; a stack restart
keeping the data; the server stopped: `migrate` gave up after 60 s with the host, port and database and no password and
exit status 1, `app` and `scheduler` printed the same kind of message after 30 s and exited; the server stopped for a few
seconds while the app ran: requests failed (500) and worked again afterwards with no restart; `docker/backup.sh` against
the remote database (dump of all 39 tables, no `OWNER TO`, no password in it) and a restore into a spare database as the
application role (schema dropped and recreated, dump loaded, twice); `scripts/init-env.mjs --external-db` with and without
`INIT_DATABASE_URL` (password never printed, bad URLs refused, existing file not overwritten).

TLS options with Prisma 6.3.1, in the application's client (and, for the `sslaccept=strict` cases, also in
`prisma migrate`): no parameter, `sslmode=require`, `sslmode=prefer` and `sslcert` without `sslaccept=strict` all
connected over TLS **without** verifying the certificate; `sslmode=disable` gave plain
text; `sslmode=verify-ca` and `verify-full` also connected to a server with a self-signed certificate, and with the wrong
host name (they do not verify); `sslaccept=strict` without a CA failed with a certificate error; `sslaccept=strict` with
`sslcert=<CA file>` connected, and failed on a host name that is not in the certificate. The CA file mounted through
`DB_CA_FILE` worked for `migrate`, `app` and `scheduler`.

**`recover-account`** (section 12): its rules and its database work are covered by the unit and integration suites
(factors, sessions and tokens cleared, the link single-use and expiring, the link not signing in, two-factor enrolment
forced, the audit row and the administrators' notification, refusals), and the compiled command was run outside Docker
(`node dist/src/commands/recover-account.js`: help, bad arguments, an unknown account, and the refusal without a
terminal). It has **not** been run inside the container (`dc run --rm migrate ...`).

**Not tested:** a real browser; real certificate issuance (needs public DNS); a real phone (authenticator
app, passkeys); SMTP delivery; the nginx example; a managed database service of any provider (only a PostgreSQL
container on this machine, version 16; other server versions and a public CA with `sslaccept=strict` are untested);
the `pg_hba.conf` and firewall lines of 3.7 step 3 (standard syntax, not applied); `PG_CLIENT_IMAGE` for another
version; the restore commands for the bundled database as written and `dc run --rm migrate create-admin` for an
external one beyond the refusal above; `docker/backup.sh` from Git Bash on Windows (it targets Linux; the Windows path
conversion of that shell breaks it). Do a first run, a backup and a restore on a staging host before going live.
