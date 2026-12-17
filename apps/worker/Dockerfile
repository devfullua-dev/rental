# syntax=docker/dockerfile:1
# Образ воркера (BullMQ). Контекст збірки — корінь монорепо: docker build -f apps/worker/Dockerfile .
# Воркер і пакети воркспейсу — TypeScript-джерела, Node 24 запускає їх напряму (type stripping); збірки немає.
# Цей же образ виконує міграції й сід (packages/db/src/setup.ts) в одноразовому сервісі setup у docker compose.

FROM node:24.15.0-bookworm-slim AS base
ENV PNPM_HOME=/pnpm COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN corepack install

FROM base AS runtime
ENV NODE_ENV=production
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/db/package.json packages/db/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@rental/worker..."
COPY packages/contracts/src packages/contracts/src
COPY packages/domain/src packages/domain/src
COPY packages/db/src packages/db/src
COPY apps/worker/src apps/worker/src
COPY --chmod=0755 infra/docker/with-secrets.sh /usr/local/bin/with-secrets
USER node
WORKDIR /app/apps/worker
# Живий, поки пульс (час останньої успішної звірки з PostgreSQL) не старший за три інтервали звірки.
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "const f=require('fs');const t=Date.parse(f.readFileSync(process.env.HEALTH_FILE,'utf8'));process.exit(Date.now()-t<3000*Number(process.env.RECONCILE_INTERVAL_SECONDS)?0:1)"]
ENTRYPOINT ["with-secrets"]
CMD ["node", "src/main.ts"]
