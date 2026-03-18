# ==============================================
# Hyperion Docs — base image
# ==============================================
# Build:  docker build -f apps/docs/Dockerfile -t hyperion-docs-base .
# Push:   docker push <registry>/hyperion-docs-base:<tag>
#
# This image is consumed by:
#   - docker-compose.dev.yml for local development
#   - The content repo pipeline to inject real docs and build for production

FROM node:22-alpine

RUN apk upgrade --no-cache && \
    apk add --no-cache dumb-init

RUN corepack enable && corepack prepare pnpm@10 --activate

WORKDIR /app

# Copy workspace config and lockfile
COPY pnpm-workspace.yaml pnpm-lock.yaml .npmrc package.json turbo.json ./

# Copy full docs app (source + sample content)
# Sample content ensures postinstall (fumadocs-mdx, typegen) succeeds.
# The content repo pipeline will overwrite apps/docs/content/docs/ with real docs.
# Copy pnpm patches (referenced by pnpm-lock.yaml)
COPY patches/ ./patches/

COPY apps/docs/ ./apps/docs/

# Install deps — triggers postinstall (fumadocs-mdx + typegen)
RUN pnpm install --frozen-lockfile
