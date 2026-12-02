FROM ghcr.io/denoland/celld:0.6.3@sha256:22bca1b40a9e4c434cc149d8913d7eaafa9792961a8c05f9fecf921d416216dc AS celld
FROM oven/bun:1.4.4 AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/runtime/package.json ./apps/runtime/package.json
# The lockfile covers every workspace, so install needs their manifests.
COPY examples/ ./examples/
# Dev dependencies stay: Bun bundles the GUI (React, Tailwind) when the service starts.
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    mkdir -p apps/web/node_modules && bun install --frozen-lockfile

FROM oven/bun:1.4.4
WORKDIR /app
COPY --from=celld /usr/local/bin/celld /usr/local/bin/celld
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies /app/apps/web/node_modules ./apps/web/node_modules
COPY package.json ./
COPY apps/runtime/ ./apps/runtime/
COPY apps/web/ ./apps/web/
RUN mkdir /data && chown bun:bun /data
ENV NODE_ENV=production
USER bun
# Run from the app directory so bunfig.toml (Tailwind plugin) applies.
WORKDIR /app/apps/web
ENTRYPOINT []
CMD ["bun", "src/index.ts"]
