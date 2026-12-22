FROM --platform=$BUILDPLATFORM node:22-alpine AS dev
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-fund --no-audit && npm cache clean --force
COPY --chown=node:node . .
CMD ["npm", "run", "web"]

# Для сервера: сборка без инструментов разработки, чтобы занимать меньше места и памяти.
FROM dev AS bundle
RUN npm run build && npm run build:services && cp services/operations/*.sql dist-services/operations/

# Один образ для обоих сервисов, нужный выбирается командой запуска.
FROM node:22-alpine AS api
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=96
COPY --from=bundle /app/dist-services ./
USER node
CMD ["node", "operations/index.mjs"]

FROM caddy:2-alpine AS site
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=bundle /app/dist /srv
