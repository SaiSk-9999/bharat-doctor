# Node 24 LTS: built-in SQLite (no native build step). Node 20 reached end of life in April 2026.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data
COPY package.json package-lock.json ./
# The archive holds public package tarballs pinned by the lockfile.
# npm checks their integrity when installing with build networking disabled.
ADD vendor/npm-cache.tar.gz /opt/npm-cache/
RUN --network=none npm ci --omit=dev --offline --cache /opt/npm-cache --no-audit --no-fund && rm -rf /opt/npm-cache
COPY . .
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:3000/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
