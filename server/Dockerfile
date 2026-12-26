FROM ghcr.io/immich-app/base-server-dev:202612190043@sha256:e71d7c0dd51e25069d7b295b698bd5a91156df4d917250debb42790c6c459d5b AS builder
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  CI=1 \
  COREPACK_HOME=/tmp \
  PNPM_HOME=/buildcache/pnpm-store \
  PATH="/buildcache/pnpm-store:$PATH"

RUN npm install --global corepack@latest && \
  corepack enable pnpm && \
  pnpm config set store-dir "$PNPM_HOME"

WORKDIR /usr/src/app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./

FROM builder AS sdk

COPY ./packages/sdk/package.json ./packages/sdk/package.json
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter @immich/sdk install --frozen-lockfile

COPY ./packages/sdk ./packages/sdk/
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter @immich/sdk build

FROM sdk AS plugin-sdk

COPY ./packages/plugin-sdk/package.json ./packages/plugin-sdk/package.json
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter @immich/plugin-sdk install --frozen-lockfile

COPY ./packages/plugin-sdk ./packages/plugin-sdk/
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter @immich/plugin-sdk build

FROM ghcr.io/immich-app/base-server-dev:202612190043@sha256:e71d7c0dd51e25069d7b295b698bd5a91156df4d917250debb42790c6c459d5b AS rust

COPY --from=ghcr.io/jdx/mise:2026.12.15@sha256:a91c955b883f6ea1f24d595685e2e5d5b59e5c664b90fa9145f309e596ce16e2 /usr/local/bin/mise /usr/local/bin/mise
COPY ./mise.toml ./mise.lock /usr/src/app/
COPY ./native/mise.toml /usr/src/app/native/
ENV MISE_TRUSTED_CONFIG_PATHS=/usr/src/app/mise.toml:/usr/src/app/native/mise.toml \
  RUSTUP_HOME=/usr/local/rustup \
  CARGO_HOME=/usr/local/cargo
RUN mise --cd /usr/src/app/native install --locked rust conda:nasm

FROM rust AS native-compile

ENV PATH=/usr/local/cargo/bin:$PATH
COPY ./native /usr/src/app/native/
WORKDIR /usr/src/app/native/crates/native_core_node
RUN --mount=type=cache,id=cargo-registry,target=/usr/local/cargo/registry \
  cargo build --release --locked --target "$(rustc --print host-tuple)" && \
  cargo clean --release --target "$(rustc --print host-tuple)" --package codecs --package native_core --package native_core_node

FROM builder AS native

COPY --from=native-compile /usr/local/rustup /usr/local/rustup
COPY --from=native-compile /usr/local/cargo /usr/local/cargo
ENV RUSTUP_HOME=/usr/local/rustup \
  CARGO_HOME=/usr/local/cargo \
  PATH=/usr/local/cargo/bin:$PATH
RUN cat /proc/sys/kernel/random/uuid | tr -d - > /etc/machine-id

COPY ./native/crates/native_core_node/package.json ./native/crates/native_core_node/package.json
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter @immich/native-core install --frozen-lockfile

COPY ./native ./native/
COPY --from=native-compile /usr/src/app/native/target ./native/target
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store \
  --mount=type=cache,id=cargo-registry,target=/usr/local/cargo/registry \
  pnpm --filter @immich/native-core build

FROM plugin-sdk AS server

COPY ./server/package.json ./server/immich-walkrs-0.0.19-pr103.tgz ./server/
COPY ./native/crates/native_core_node/package.json ./native/crates/native_core_node/package.json
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter immich install --frozen-lockfile

COPY ./server ./server/
COPY --from=native /usr/src/app/native/crates/native_core_node/dist ./native/crates/native_core_node/dist
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store \
  pnpm --filter immich build && \
  pnpm --filter immich --prod --no-optional deploy /output/server-pruned

FROM sdk AS web

COPY ./web/package.json ./web/package.json
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter immich-web install --frozen-lockfile

COPY ./i18n ./i18n/
COPY ./web ./web/

ARG BUILD_ID
ENV IMMICH_BUILD=${BUILD_ID}

RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter immich-web build

FROM sdk AS cli

COPY ./packages/cli/package.json ./packages/cli/package.json
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store pnpm --filter @immich/cli install --frozen-lockfile

COPY ./packages/cli ./packages/cli/
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store \
  pnpm --filter @immich/cli build && \
  pnpm --filter @immich/cli --prod --no-optional deploy /output/cli-pruned

FROM plugin-sdk AS plugins

ARG TARGETPLATFORM

COPY --from=ghcr.io/jdx/mise:2026.12.15@sha256:a91c955b883f6ea1f24d595685e2e5d5b59e5c664b90fa9145f309e596ce16e2 /usr/local/bin/mise /usr/local/bin/mise

COPY ./mise.toml ./mise.toml
COPY ./mise.lock ./mise.lock
COPY ./.mise ./.mise
COPY ./packages/plugin-core/mise.toml ./packages/plugin-core/
ENV MISE_TRUSTED_CONFIG_PATHS=/usr/src/app/mise.toml
ENV MISE_DATA_DIR=/buildcache/mise
ENV MISE_DISABLE_TOOLS=flutter,rust
RUN --mount=type=cache,id=mise-tools-${TARGETPLATFORM},target=/buildcache/mise \
  mise install --locked
COPY ./packages/plugin-core ./packages/plugin-core/

# Build plugins
RUN --mount=type=cache,id=pnpm,target=/buildcache/pnpm-store \
  --mount=type=cache,id=mise-tools-${TARGETPLATFORM},target=/buildcache/mise \
  mise //:plugins

FROM ghcr.io/immich-app/base-server-prod:202612190043@sha256:ebb91b9309e41bace24fc3f51c313c7e904ac9af4c3a4307302ae26ab361fc4c

WORKDIR /usr/src/app
ENV NODE_ENV=production \
  NVIDIA_DRIVER_CAPABILITIES=all \
  NVIDIA_VISIBLE_DEVICES=all

COPY --from=server /output/server-pruned ./server
COPY --from=web /usr/src/app/web/build /build/www
COPY --from=cli /output/cli-pruned ./cli
COPY --from=plugins /usr/src/app/packages/plugin-core/dist /build/plugins/immich-plugin-core/dist
COPY --from=plugins /usr/src/app/packages/plugin-core/manifest.json /build/plugins/immich-plugin-core/manifest.json
RUN ln -s ../../cli/bin/immich server/bin/immich
COPY LICENSE /licenses/LICENSE.txt
COPY LICENSE /LICENSE

ENV PATH="${PATH}:/usr/src/app/server/bin"

ARG BUILD_ID
ARG BUILD_IMAGE
ARG BUILD_SOURCE_REF
ARG BUILD_SOURCE_COMMIT

ENV IMMICH_BUILD=${BUILD_ID}
ENV IMMICH_BUILD_URL=https://github.com/immich-app/immich/actions/runs/${BUILD_ID}
ENV IMMICH_BUILD_IMAGE=${BUILD_IMAGE}
ENV IMMICH_BUILD_IMAGE_URL=https://github.com/immich-app/immich/pkgs/container/immich-server
ENV IMMICH_REPOSITORY=immich-app/immich
ENV IMMICH_REPOSITORY_URL=https://github.com/immich-app/immich
ENV IMMICH_SOURCE_REF=${BUILD_SOURCE_REF}
ENV IMMICH_SOURCE_COMMIT=${BUILD_SOURCE_COMMIT}
ENV IMMICH_SOURCE_URL=https://github.com/immich-app/immich/commit/${BUILD_SOURCE_COMMIT}

COPY --from=ghcr.io/futo-org/backups/restic-proxy:v1.47.0@sha256:1550f2197b216e603db0b5cd260ade10fbf99d85a97faf1ce33970aac0552109 /usr/local/bin/restic-proxy /usr/local/bin/restic-proxy
COPY --from=ghcr.io/futo-org/restic:0.20.0-futo.3@sha256:83dcadb9335a7580bea85c350fd979ddc75711f53bfad17c44c9fccefea1c87e /usr/bin/restic /usr/local/bin/restic

VOLUME /data
EXPOSE 2283
ENTRYPOINT ["tini", "--", "/bin/bash", "-c"]
CMD ["start.sh"]

HEALTHCHECK CMD immich-healthcheck
