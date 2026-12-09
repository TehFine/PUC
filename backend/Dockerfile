# syntax=docker/dockerfile:1

# Stage 1: Build NestJS Backend
FROM node:22.23.5-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY db ./db

RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# Stage 2: Production Runner
FROM node:22.23.5-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--disable-proto=delete"
ENV PORT=4000

RUN mkdir -p /app/uploads && chown -R node:node /app

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/db ./db

USER node
EXPOSE 4000

CMD ["node", "dist/main.js"]

