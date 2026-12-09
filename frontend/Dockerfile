# syntax=docker/dockerfile:1

# ---- Build the static site ----
FROM docker.io/library/node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build

# ---- Serve it with unprivileged nginx ----
FROM docker.io/library/nginx:1.30-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
LABEL org.opencontainers.image.base.name="docker.io/library/nginx:1.30-alpine" \
      org.opencontainers.image.title="live-polling-demo-frontend" \
      org.opencontainers.image.description="Live polling UI: create polls, vote and watch results update live."
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
USER 101
# Skip the image's entrypoint scripts: they rewrite config files, which a read-only filesystem forbids.
ENTRYPOINT ["nginx", "-g", "daemon off;"]
