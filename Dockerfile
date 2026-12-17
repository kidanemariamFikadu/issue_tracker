# syntax=docker/dockerfile:1.7
#
# One image for the API and the scheduler (and the one-shot migrate job).
#
# Base: node:22-bookworm-slim (Debian, glibc). Chosen over Alpine because Prisma's
# query engine and the native argon2 module both ship prebuilt glibc binaries
# for Debian/OpenSSL 3, so nothing is compiled in the image and the engine
# detection has no musl special cases. It is ~100 MB larger than Alpine, which
# is the price of fewer surprises. Node 22 is the current LTS line.

ARG NODE_IMAGE=node:22-bookworm-slim
# Major version of the PostgreSQL client tools (pg_dump, pg_restore) in the runtime image, used by
# the backup job (NFR-6). It is the major version of the bundled database (postgres:16-alpine): a client
# must be at least as new as the server it dumps, and a custom-format dump can only be read by a
# pg_restore of the same or a newer major version. Debian bookworm ships only 15, so the tools come
# from the PostgreSQL project's apt repository. For an external server on a newer major version, build
# with --build-arg PG_CLIENT_MAJOR=17 (and so on).
ARG PG_CLIENT_MAJOR=16

# ---- build: compile the server and the web app --------------------------------
FROM ${NODE_IMAGE} AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV CI=true CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1

# Dependency layers first, so a source change does not reinstall everything.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund

COPY server/ server/
COPY web/ web/
RUN npm --workspace server exec -- prisma generate --schema prisma/schema.prisma \
 && npm --workspace server run build
# The web app is called at /api on its own origin (see docs/DEPLOYMENT.md).
ENV VITE_API_URL=/api
RUN npm --workspace web run build

# ---- runtime ------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG PG_CLIENT_MAJOR
# tar and gzip are in the base image. The PostgreSQL client adds roughly 40-60 MB (pg_dump, pg_restore,
# psql and libpq); curl and gnupg are only needed to add the repository and are removed again.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates tini curl gnupg \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-client-${PG_CLIENT_MAJOR}" \
 && apt-get purge -y --auto-remove curl gnupg \
 && rm -rf /var/lib/apt/lists/* \
 && pg_dump --version
WORKDIR /app
ENV NODE_ENV=production CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1

# Production dependencies only. `prisma` is a regular dependency of the server,
# because `prisma migrate deploy` runs from this same image.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server --no-audit --no-fund \
 && npm cache clean --force

COPY server/prisma server/prisma
COPY server/config server/config
# Generate the Prisma client for THIS image's OS and OpenSSL.
RUN cd server && ../node_modules/.bin/prisma generate --schema prisma/schema.prisma

# The module's draft translations are read at run time, relative to the server directory.
COPY docs/translations/module-strings-draft.json docs/translations/module-strings-draft.json
# Includes the operator commands, run as node dist/src/commands/<name>.js (create-admin,
# recover-account; see docs/DEPLOYMENT.md). Keep those paths in step with docker-compose.prod.yml.
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist

# The private attachments disk (NFR-3). Created and owned here so that a named
# volume mounted on it inherits the non-root owner on first use.
# /backups is where the scheduler writes the daily backups (NFR-6), a named volume in the compose file.
RUN mkdir -p /data/attachments /backups && chown -R node:node /data /backups /app/server/config
ENV PORT=4000 \
    WEB_DIST=/app/web/dist \
    STORAGE_ROOT=/data/attachments \
    BACKUP_DIR=/backups
VOLUME ["/data/attachments", "/backups"]

# The working directory matters: server/config/holidays.json is read relative to it.
WORKDIR /app/server
USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/src/index.js"]
