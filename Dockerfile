# AURELIA by Abuya — container image. NOTE: not built/tested in the authoring sandbox (no Docker there).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci || npm install
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DB_PATH=/data/aurelia.db
WORKDIR /app
RUN addgroup -S aurelia && adduser -S aurelia -G aurelia && mkdir -p /data && chown aurelia:aurelia /data
COPY --from=build --chown=aurelia:aurelia /app/dist ./dist
COPY --from=build --chown=aurelia:aurelia /app/node_modules ./node_modules
COPY --from=build --chown=aurelia:aurelia /app/package.json ./package.json
USER aurelia
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD sh -c 'wget -qO- http://127.0.0.1:${PORT:-3000}/api/ping || exit 1'
CMD ["node", "dist/server/index.js"]
