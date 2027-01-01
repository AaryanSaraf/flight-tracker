# The whole site in one container: the API, which also serves the page. docs/LAUNCH.md says how it goes online.
FROM node:22-slim AS base
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/

FROM base AS page
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web
RUN pnpm build

FROM base AS packages
RUN pnpm install --frozen-lockfile --prod --filter api...

FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0 WEB_ROOT=/app/apps/web/out
WORKDIR /app
COPY --from=packages /app ./
COPY packages/contracts packages/contracts
COPY apps/api/src apps/api/src
COPY --from=page /app/apps/web/out apps/web/out
USER node
# Not through pnpm, which would keep the signal to stop for itself.
CMD ["node", "apps/api/src/main.ts"]
