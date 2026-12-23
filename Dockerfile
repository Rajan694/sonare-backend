# Production image for the Sonare backend.
#   docker build -t sonare-backend .
# Render builds it from main (../render.yaml in the root repo); docker-compose.prod.yml runs it
# next to Postgres and Redis on a server of your own.

# ---- build: compile TypeScript and native modules (bcrypt), then drop devDependencies ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node drizzle ./drizzle
USER node
EXPOSE 3010
# Slim images have no curl; Node 24 has fetch. /ping, not /healthz: a check every 30 s that
# queried the database would keep Neon's compute from ever suspending.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3010) + '/api/v1/ping').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Apply pending migrations, then serve.
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/server.js"]
