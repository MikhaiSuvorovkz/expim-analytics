FROM node:22-alpine AS dev
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-fund --no-audit && npm cache clean --force
COPY --chown=node:node . .
CMD ["npm", "run", "web"]

# Для сервера: готовые файлы интерфейса отдаёт Caddy, сервера разработки Vite здесь нет.
FROM dev AS bundle
RUN npm run build

FROM caddy:2-alpine AS site
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=bundle /app/dist /srv
