# syntax=docker/dockerfile:1

FROM docker.io/library/node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS base
WORKDIR /app

# -------------------------
# API dependencies
# -------------------------
FROM base AS api-deps
COPY server/package.json server/package-lock.json ./server/
RUN npm ci --prefix server

# -------------------------
# API build
# -------------------------
FROM api-deps AS api-build
COPY server/ ./server/
# Generate Prisma Client before TypeScript compilation
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build" npm run db:generate --prefix server

# Compile API (the build script runs "prisma generate" again, which needs DATABASE_URL to be set)
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build" npm run build --prefix server

# Remove development dependencies
RUN npm prune --omit=dev --prefix server

# -------------------------
# Migrate (prisma CLI retained; not pruned)
# -------------------------
FROM api-deps AS migrate
COPY server/ ./server/
WORKDIR /app/server
# prisma.config.ts + migrations come from the server copy above
CMD ["npx", "prisma", "migrate", "deploy"]

# -------------------------
# API production runtime
# -------------------------
FROM base AS api
ARG PG_MAJOR=16
ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    | gpg --dearmor -o /usr/share/keyrings/postgresql-pgdg.gpg \
  && echo "deb [signed-by=/usr/share/keyrings/postgresql-pgdg.gpg] http://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends "postgresql-client-${PG_MAJOR}" \
  && rm -rf /var/lib/apt/lists/*

COPY --from=api-build /app/server/node_modules ./server/node_modules
COPY --from=api-build /app/server/dist ./server/dist
COPY --from=api-build /app/server/prisma ./server/prisma
COPY --from=api-build /app/server/prisma.config.ts ./server/prisma.config.ts
COPY server/package.json ./server/package.json

RUN mkdir -p /app/server/var/backups /app/server/var/receipts /app/server/var/receipts-staging \
  && chown -R node:node /app/server/var

WORKDIR /app/server
USER node
VOLUME ["/app/server/var/backups", "/app/server/var/receipts", "/app/server/var/receipts-staging"]
EXPOSE 4000
CMD ["node", "dist/index.js"]

# -------------------------
# Web dependencies
# -------------------------
FROM base AS web-deps
COPY web/package.json web/package-lock.json ./web/
RUN npm ci --prefix web

# -------------------------
# Web production build
# -------------------------
FROM web-deps AS web-build
COPY web/ ./web/
RUN npm run build --prefix web

# -------------------------
# Web static output
# -------------------------
FROM docker.io/library/caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
COPY --from=web-build /app/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
