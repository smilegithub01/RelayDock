FROM node:24-bookworm-slim AS manifests
WORKDIR /app
RUN npm install --global pnpm@12.31.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/protocol/package.json packages/protocol/

FROM manifests AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY apps/ apps/
COPY packages/ packages/
RUN pnpm build

FROM manifests AS production-deps
RUN pnpm --filter @relaydock/server... install --prod --frozen-lockfile

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    RELAYDOCK_DATA_DIR=/data/state \
    RELAYDOCK_WORKSPACE_ROOT=/data/workspaces
RUN mkdir -m 0700 /data && chown node:node /data
COPY LICENSE ./
# Keep pnpm's relative links to the shared store and protocol workspace intact.
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=production-deps /app/apps/server ./apps/server
COPY --from=production-deps /app/packages/protocol/package.json ./packages/protocol/
COPY --from=build /app/packages/protocol/dist ./packages/protocol/dist
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "const url = 'http://127.0.0.1:8787'; Promise.all([fetch(url), fetch(url + '/api/overview')]).then(([web, api]) => process.exit(web.status === 200 && api.status === 401 ? 0 : 1))"
CMD ["node", "apps/server/dist/index.js", "--container"]
