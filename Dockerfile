FROM node:22-alpine
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-fund --no-audit && npm cache clean --force
COPY --chown=node:node . .
CMD ["npm", "run", "web"]
