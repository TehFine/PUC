# syntax=docker/dockerfile:1

# Stage 1: Build Next.js Frontend
FROM node:22.24.0-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund

COPY . .

ARG API_URL=http://backend:4000
ENV API_URL=${API_URL}
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN --mount=type=cache,target=/app/.next/cache \
    set -e; \
    if [ -f /app/.next/cache/tsconfig.tsbuildinfo ]; then cp /app/.next/cache/tsconfig.tsbuildinfo /app/tsconfig.tsbuildinfo; fi; \
    npm run build; \
    if [ -f /app/tsconfig.tsbuildinfo ]; then cp /app/tsconfig.tsbuildinfo /app/.next/cache/tsconfig.tsbuildinfo && rm -f /app/tsconfig.tsbuildinfo; fi

# Stage 2: Production Runner (Standalone)
FROM node:22.24.0-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--disable-proto=delete"
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV API_URL=http://backend:4000
ENV NEXT_TELEMETRY_DISABLED=1

RUN mkdir -p /app/.next/cache && chown -R node:node /app

COPY --from=builder --chown=node:node /app/next.config.ts ./next.config.ts
COPY --from=builder --chown=node:node /app/src/lib/csp.ts ./src/lib/csp.ts
COPY --from=builder --chown=node:node /app/src/lib/perf-bootstrap.ts ./src/lib/perf-bootstrap.ts
COPY --from=builder --chown=node:node /app/src/lib/a4-paginator-script.ts ./src/lib/a4-paginator-script.ts
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

USER node
EXPOSE 3000

CMD ["node", "server.js"]

