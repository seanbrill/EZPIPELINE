# EZPIPELINE, built as one shipped image: client compiled to static files and
# served by the server, one process, one port.
#
#   docker build -t ezpipeline .          (or npm run package)
#   docker compose --profile prod up app
#
# This is NOT the development image. For a dev loop with hot reload use
# `node scripts/docker.mjs`, which builds apps/server/Dockerfile and
# apps/client/Dockerfile against bind-mounted source. This file is the
# artifact: what runs is exactly what was built.
#
# It was rewritten rather than replaced. Four things in the previous version
# meant it could not produce a working container, and all four are fixed below
# with the reason next to the fix.

# ---------------------------------------------------------------------------
# base
# ---------------------------------------------------------------------------
# node:22-bookworm-slim, not node:18-alpine. FIX 1 of 4, and the one that
# stopped the build dead: better-sqlite3 12.5 declares
# `node: 20.x || 22.x || 23.x || 24.x || 25.x`, so on Node 18 + musl npm found
# no prebuilt binary, fell back to node-gyp, and failed with
# "Could not find any Python installation to use". Alpine ships no Python.
# Debian is glibc, so better-sqlite3 downloads a prebuild and this image needs
# no C toolchain at all. Rejected: alpine plus python3 and build-essential,
# which bakes a 180 MB compiler into the image to build something Debian
# simply fetches.
FROM node:22-bookworm-slim AS base

# ---------------------------------------------------------------------------
# builder
# ---------------------------------------------------------------------------
FROM base AS builder
WORKDIR /app

# A compiler for native modules (better-sqlite3), for when npm finds no prebuilt binary
# for this Node and CPU: without it npm ci falls back to node-gyp and fails, as it did when
# better-sqlite3 13 met a newer node:22 image.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/client/package.json ./apps/client/
COPY apps/server/package.json ./apps/server/
# `npm ci`, with a LOUD fallback rather than a silent one.
#
# npm ci is the right command: it installs exactly what package-lock.json
# pins, so an image built today and one built next month contain the same
# tree. But it refuses to run at all when the lock does not match
# package.json, and at the time of writing this repo's lock is missing six
# packages that apps/server/package.json asks for - @anthropic-ai/sdk and its
# dependencies, added without a matching `npm install` at the root.
#
# Failing the build there would leave nobody able to start a container over
# someone else's uncommitted lock file. Falling back QUIETLY would be worse:
# the image would be built from a resolution nothing recorded, and no one
# would know. So it falls back and says so, in the build log, every time,
# until the lock is fixed.
RUN npm ci || { \
      echo; \
      echo "=============================================================="; \
      echo "npm ci failed: package-lock.json does not match package.json."; \
      echo "Falling back to npm install so this image can still be built."; \
      echo "This image is NOT reproducible: its dependency tree is not the"; \
      echo "one the lock file records."; \
      echo "Fix on the host with:  npm install   then commit package-lock.json"; \
      echo "=============================================================="; \
      echo; \
      npm install --no-audit --no-fund; \
    }

COPY . .

# `npm run build -ws`: apps/client runs `tsc -b && vite build` and apps/server
# runs `tsc --build --force && node esbuild.config.js`.
#
# Note where the client output lands. vite.config.ts sets
# outDir: '../../apps/server/public', so the built client is at
# apps/server/public and NOT at apps/client/dist. The previous version of this
# file copied apps/client/dist, which on this machine still holds a build from
# a week before the current one - so the shipped image served a stale client
# and nothing said so. FIX 2 of 4.
RUN npm run build

# ---------------------------------------------------------------------------
# runner
# ---------------------------------------------------------------------------
FROM base AS runner
WORKDIR /app

# Everything the server and its pipelines shell out to at run time: the SAME
# list as apps/server/Dockerfile, whose comments give each one's reason
# (test/release-image.test.ts fails when the two drift apart). In short:
# TerminalService spawns the literal '/bin/bash'; pipeline steps run git;
# rollback runs `unzip -o`; services/bridge.py needs python3 to allocate a PTY;
# the aws and azure plugins need python3-venv; psql lets a pipeline create its
# app's database role; Bicep (az bicep) is .NET and will not start without ICU.
# 2.0.0 and 2.0.1 shipped without the last three, so a deploy that worked on
# the development image failed on the release one. make and g++ too (2.2.0): since
# 2.1.0 this image is where This computer's pipelines run, and a step's `npm ci` that
# meets a native module with no prebuilt binary for this Node and CPU (better-sqlite3
# on Arm) compiles it, or fails with "not found: make".
RUN apt-get update && apt-get install -y --no-install-recommends \
      tini bash git unzip python3 python3-venv postgresql-client libicu72 \
      openssh-client curl ca-certificates make g++ \
    && rm -rf /var/lib/apt/lists/*

# GitHub's host keys, checked against the fingerprints GitHub publishes, so a
# step's `git clone git@github.com:…` neither prompts nor trusts blindly; and the
# key EZPipeline keeps in its data folder (Settings › Git) as the identity for
# github.com. As apps/server/Dockerfile.
RUN mkdir -p /root/.ssh \
    && ssh-keyscan -t rsa,ecdsa,ed25519 github.com > /root/.ssh/known_hosts 2>/dev/null \
    && for fp in \
         "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU" \
         "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s" \
         "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM" ; do \
         ssh-keygen -lf /root/.ssh/known_hosts | grep -q "$fp" \
           || { echo "github.com host key $fp not found in keyscan output"; exit 1; }; \
       done \
    && chmod 700 /root/.ssh && chmod 600 /root/.ssh/known_hosts \
    && printf '%s\n' \
      'Host github.com' \
      '  User git' \
      '  IdentityFile /app/apps/server/data/ssh/id_ed25519' \
      '  IdentitiesOnly yes' \
      '  StrictHostKeyChecking yes' \
      > /root/.ssh/config \
    && chmod 600 /root/.ssh/config

# Docker CLI, because docker-compose.yml mounts the host Docker socket into
# this container for pipeline steps that build and push images. Same pinned
# static tarball as apps/server/Dockerfile, and the same limit applies: the
# daemon is the host's, so a `docker build` context path that only exists
# inside this container will not resolve.
ARG DOCKER_CLI_VERSION=27.5.1
ARG TARGETARCH
RUN set -eux; \
    case "${TARGETARCH}" in \
      amd64) arch=x86_64 ;; \
      arm64) arch=aarch64 ;; \
      *) echo "no Docker CLI build for TARGETARCH=${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://download.docker.com/linux/static/stable/${arch}/docker-${DOCKER_CLI_VERSION}.tgz" \
      | tar -xzf - -C /usr/local/bin --strip-components=1 docker/docker; \
    docker --version

# Docker's buildx plugin (2.2.0): one image for x86 and Arm is `docker buildx build
# --platform linux/amd64,linux/arm64`, which EZPipeline's own release runs from this
# container. Pinned, and checked against the checksums buildx publishes.
ARG BUILDX_VERSION=0.39.1
RUN set -eux; \
    f="buildx-v${BUILDX_VERSION}.linux-${TARGETARCH}"; \
    mkdir -p /usr/local/lib/docker/cli-plugins; \
    cd /usr/local/lib/docker/cli-plugins; \
    curl -fsSLO "https://github.com/docker/buildx/releases/download/v${BUILDX_VERSION}/${f}"; \
    curl -fsSL "https://github.com/docker/buildx/releases/download/v${BUILDX_VERSION}/checksums.txt" \
      | grep -E " \*?${f}\$" | sha256sum -c -; \
    mv "${f}" docker-buildx; \
    chmod +x docker-buildx; \
    docker buildx version

ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/server/package.json ./apps/server/
COPY --from=builder /app/apps/server/ecosystem.config.cjs ./apps/server/

# FIX 4 of 4 is an omission. The previous version also copied
# /app/apps/server/yaml and /app/apps/server/env. Neither directory exists in
# this repository and neither ever has, and COPY fails the build when its
# source is missing - so even with a working base image this file could not
# have reached the end. They are simply gone.
#
# apps/server/node_modules is not copied either: this is an npm workspaces
# tree, so every dependency hoists to /app/node_modules, which is copied above.

# ezpipeline.config.json and docs/ are read at run time from the repo root:
# config/index.ts computes ROOT_DIR from __dirname and reads the config there,
# and DOCS_DIR is ROOT_DIR/docs, which the docs viewer and the MCP server both
# list. Neither was in the previous image, so the server silently fell back to
# its built-in defaults and the docs pages were empty.
COPY --from=builder /app/ezpipeline.config.json ./
COPY --from=builder /app/docs ./docs

# The compiled server is installed at apps/server/src, NOT apps/server/compile.
# FIX 3 of 4, and the least obvious one.
#
# Five modules compute their paths from __dirname plus a fixed number of '..'
# segments - config/index.ts walks four levels up to find the repo root,
# Database.ts walks two to find data/app.db, and PUBLIC_DIR walks two to find
# the client build. tsc writes to compile/, which inserts ONE EXTRA DIRECTORY
# between those modules and everything they are counting toward. In the
# previous image that shifted every one of them: ROOT_DIR resolved to
# /app/apps, so ezpipeline.config.json was never found; DATA_DIR became
# /app/apps/apps/server/data; and PUBLIC_DIR pointed at a directory the build
# never wrote to, so the server served no client at all.
#
# Installing the compiled JavaScript at the path its TypeScript occupied makes
# every one of those counts land exactly where it does in development.
# Rejected: patching the five path expressions - they are in apps/server/src,
# which this task does not own, and a layout fix in the file that creates the
# layout is the smaller change. The real fix is still worth making in source;
# it is written up in the report that accompanies this work.
COPY --from=builder /app/apps/server/compile/src ./apps/server/src

# The built client. PUBLIC_DIR resolves to apps/server/public relative to the
# compiled config module above.
COPY --from=builder /app/apps/server/public ./apps/server/public

WORKDIR /app/apps/server

# 5000 by default, matching ezpipeline.config.json's ports.client, which is
# the port the previous compose file published. The server reads process.env
# PORT first, so docker-compose.yml can move it.
ENV PORT=5000
EXPOSE 5000

# tini as PID 1 so SIGTERM reaches node and the terminal sessions and pipeline
# children it spawned get cleaned up, instead of Docker killing the container
# ten seconds later with everything still running.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/server.js"]
