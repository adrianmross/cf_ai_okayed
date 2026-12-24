# okayed in one container: the API, the web app, the playground, and remote MCP. See docs/self-hosting.md.
FROM node:22-slim AS build
WORKDIR /src
RUN npm install -g pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build:site && pnpm --filter @okayed/node build

FROM node:22-slim
ENV NODE_ENV=production PORT=8080 OKAYED_DB=/data/okayed.sqlite SITE_DIR=/app/site
WORKDIR /app
COPY --from=build /src/apps/node/dist ./
COPY --from=build /src/apps/web/dist ./site
COPY LICENSE ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --start-period=10s CMD ["node", "-e", "fetch(`http://localhost:${process.env.PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.mjs"]
