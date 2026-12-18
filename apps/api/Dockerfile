# syntax=docker/dockerfile:1
# linux/amd64 only. Do not build ARM64 for the external VPS path.

FROM node:24.24.0-bookworm-slim AS build

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

ENV PNPM_HOME=/pnpm
ENV PATH="${PNPM_HOME}:${PATH}"
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

WORKDIR /src

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json packages/shared/tsconfig.build.json packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/tsconfig.worker.json apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web

RUN pnpm --filter @split-the-g/shared build \
  && pnpm --filter @split-the-g/api build \
  && pnpm --filter @split-the-g/web build \
  && pnpm --filter @split-the-g/api deploy --prod /out \
  && cp -a apps/api/dist /out/dist \
  && rm -rf /out/drizzle \
  && mkdir -p /out/drizzle \
  && cp -a apps/api/drizzle/*.sql /out/drizzle/ \
  && cd /out \
  && node --input-type=module -e "import Database from 'better-sqlite3'; const db = new Database(':memory:'); db.close();" \
  && test -f /out/drizzle/0001_init.sql \
  && test -f /src/apps/web/dist/index.html

FROM node:24.24.0-bookworm-slim AS runtime

RUN groupadd --system --gid 10001 splitg \
  && useradd --system --uid 10001 --gid splitg --home-dir /app --shell /usr/sbin/nologin splitg \
  && mkdir -p /app /data /certs \
  && chown splitg:splitg /app /data

WORKDIR /app

COPY --from=build --chown=splitg:splitg /out/ ./
COPY --from=build --chown=splitg:splitg /src/apps/web/dist ./web-dist

ENV NODE_ENV=production
ENV PORT=8080
ENV DB_PATH=/data/rooms.sqlite
ENV WEB_DIST=/app/web-dist
ENV CV_SERVICE_URL=http://cv:8001
ENV CV_BACKEND=onnx

USER splitg
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "const https=require('https'); const req=https.get({hostname:'127.0.0.1', port:Number(process.env.PORT||8080), path:'/api/health', rejectUnauthorized:false}, (res)=>{res.resume(); process.exit(res.statusCode===200?0:1);}); req.on('error', ()=>process.exit(1));"

CMD ["node", "dist/index.js"]
