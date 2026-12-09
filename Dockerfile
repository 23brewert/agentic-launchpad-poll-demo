# syntax=docker/dockerfile:1

# ---- Install production dependencies from the lockfile ----
FROM docker.io/library/node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- Runtime ----
FROM docker.io/library/node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
LABEL org.opencontainers.image.base.name="docker.io/library/node:26-alpine" \
      org.opencontainers.image.title="live-polling-demo" \
      org.opencontainers.image.description="Create a poll, share the link, watch votes arrive live."
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=deps --chown=0:0 /app/node_modules ./node_modules
COPY --chown=0:0 package.json server.js ./
COPY --chown=0:0 public ./public
EXPOSE 8080
USER 10001
CMD ["node", "server.js"]
