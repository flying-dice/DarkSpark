FROM ghcr.io/denoland/celld:0.6.3@sha256:22bca1b40a9e4c434cc149d8913d7eaafa9792961a8c05f9fecf921d416216dc AS celld

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=celld /usr/local/bin/celld /usr/local/bin/celld
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && \
    mkdir /data && chown node:node /data
COPY control/ ./control/
COPY runtime/ ./runtime/
ENV NODE_ENV=production
USER node
CMD ["node", "control/server.mjs"]
