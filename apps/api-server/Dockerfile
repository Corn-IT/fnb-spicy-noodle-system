FROM node:24-alpine AS builder
WORKDIR /app
ENV COREPACK_HOME=/usr/local/share/corepack
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client libcrypto3 libssl3 zlib \
  && apk add --no-cache openssl \
  && npm install -g corepack@latest \
  && corepack enable \
  && corepack prepare pnpm@12.18.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/api-server/package.json ./apps/api-server/package.json
COPY apps/web-app/package.json ./apps/web-app/package.json
RUN pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY apps/api-server ./apps/api-server

RUN pnpm --filter @fnb/shared build \
  && pnpm --filter @fnb/api-server build

FROM builder AS maintenance
ENV NODE_ENV=production
USER node
WORKDIR /app/apps/api-server
ENTRYPOINT ["./node_modules/.bin/prisma"]
CMD ["migrate", "deploy"]

FROM builder AS runtime-package
RUN pnpm --filter @fnb/api-server --prod deploy --ignore-scripts /runtime/api \
  && prisma_build="$(cd /app/apps/api-server && node -p 'require("node:path").resolve(require.resolve("@prisma/client/package.json"), "../../../.prisma/client")')" \
  && prisma_runtime="$(cd /runtime/api && node -p 'require("node:path").resolve(require.resolve("@prisma/client/package.json"), "../../../.prisma/client")')" \
  && mkdir -p "$prisma_runtime" \
  && cp -a "$prisma_build"/. "$prisma_runtime"/ \
  && sed -i 's/\r$//' /runtime/api/docker-entrypoint.sh \
  && chmod +x /runtime/api/docker-entrypoint.sh

FROM node:24-alpine AS runner
ENV NODE_ENV=production
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client libcrypto3 libssl3 zlib \
  && apk add --no-cache openssl

COPY --from=runtime-package /runtime/api/ /app/apps/api-server/
RUN mkdir -p /var/cache/fnb-tts && chown node:node /var/cache/fnb-tts

USER node
WORKDIR /app/apps/api-server
COPY --chmod=0444 scripts/handbook/check-runtime.mjs ./check-handbook.mjs
RUN --network=none node --import tsx ./check-handbook.mjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 CMD ["node", "dist/health/probe.js"]
ENTRYPOINT ["./docker-entrypoint.sh"]
