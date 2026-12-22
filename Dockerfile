# tierguard HTTP server (@tierguard/server) with its workspace packages, built from
# this repo. Every one-click deploy (Render, Railway, DigitalOcean, Docker Compose)
# builds this file. Needs DATABASE_URL, TIERGUARD_HMAC_SECRET and API keys at runtime;
# see packages/server/src/bin.ts. Migrations run on start.

FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@10.4.1 --activate
COPY . .
# Only the server, the packages it depends on, and the root build tools.
RUN pnpm install --frozen-lockfile --filter "@tierguard/server..." --filter "."
RUN pnpm --filter "@tierguard/server..." run build
RUN pnpm --filter @tierguard/server deploy --prod --legacy /out

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=build /out .
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/bin.js"]
