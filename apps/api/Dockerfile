# syntax=docker/dockerfile:1
# Образ api (NestJS). Контекст збірки — корінь монорепо: docker build -f apps/api/Dockerfile .
# Пакети воркспейсу (contracts, domain, db) — TypeScript-джерела: Node 24 запускає їх напряму (type stripping),
# тому структура воркспейсу зберігається (не pnpm deploy: у node_modules Node типи не прибирає).

FROM node:24.15.0-bookworm-slim AS base
ENV PNPM_HOME=/pnpm COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN corepack install

# Лише маніфести: шар із залежностями не перебудовується при зміні коду.
FROM base AS manifests
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/db/package.json packages/db/

FROM manifests AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@rental/api..." --filter rental
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY packages/domain packages/domain
COPY packages/db packages/db
COPY apps/api apps/api
RUN pnpm --filter @rental/api run build

FROM manifests AS runtime
ENV NODE_ENV=production
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@rental/api..."
COPY packages/contracts/src packages/contracts/src
COPY packages/domain/src packages/domain/src
COPY packages/db/src packages/db/src
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --chmod=0755 infra/docker/with-secrets.sh /usr/local/bin/with-secrets
USER node
WORKDIR /app/apps/api
EXPOSE 4000
# Liveness без зовнішніх утиліт: /health перевіряє PostgreSQL; стан Redis лише звітує (без Redis api працює).
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["with-secrets"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
