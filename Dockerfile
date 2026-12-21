# syntax=docker/dockerfile:1
# check=skip=SecretsUsedInArgOrEnv
# Bublex in one container: the backend serves the API, the MCP endpoint and the built web interface on port 8000.
# Data lives outside the image, on two mounts: /data (database, search index, settings, logs) and /backups.
# Ready-made image: docker.io/aseelert/bublex (amd64, arm64). Build it yourself:
#   docker compose -f compose.yaml -f docker/compose.build.yaml up -d --build
# Guide: https://aseelert.github.io/bublex/getting-started/install-docker/

# ---- 1. the web interface
# Built on the machine's own processor: the files of the web interface are the same for every platform.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
ARG APP_GIT_COMMIT=""
ARG APP_GIT_BRANCH=""
RUN APP_GIT_COMMIT="${APP_GIT_COMMIT}" APP_GIT_BRANCH="${APP_GIT_BRANCH}" npm run build

# ---- 2. the Python packages (without the test tools at the end of requirements.txt)
FROM python:3.11-slim-bookworm AS python
COPY backend/requirements.txt /tmp/requirements.txt
RUN sed '/^# Development\/Testing Dependencies/,$d' /tmp/requirements.txt > /tmp/runtime.txt \
    && python -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir -r /tmp/runtime.txt

# ---- 3. the image
FROM python:3.11-slim-bookworm
ARG APP_GIT_COMMIT=""
ARG APP_GIT_BRANCH=""
ARG APP_VERSION=""
LABEL org.opencontainers.image.title="Bublex" \
      org.opencontainers.image.description="Where notes become answers: local notes, activities and AI answers" \
      org.opencontainers.image.source="https://github.com/aseelert/bublex" \
      org.opencontainers.image.url="https://hub.docker.com/r/aseelert/bublex" \
      org.opencontainers.image.documentation="https://aseelert.github.io/bublex/getting-started/install-docker/" \
      org.opencontainers.image.licenses="Elastic-2.0" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${APP_GIT_COMMIT}"

# git: the update check reads the release tags with `git ls-remote`. tzdata: backups run at local time (TZ).
RUN apt-get update \
    && apt-get install -y --no-install-recommends git tzdata \
    && rm -rf /var/lib/apt/lists/*

COPY --from=python /opt/venv /opt/venv
COPY backend/ /app/backend/
COPY --from=web /src/frontend/dist /app/frontend/dist
COPY LICENSE /app/LICENSE
COPY docker/entrypoint.sh /usr/local/bin/bublex-entrypoint
RUN chmod 0755 /usr/local/bin/bublex-entrypoint && mkdir -p /data /backups

ENV PATH="/opt/venv/bin:${PATH}" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_GIT_COMMIT="${APP_GIT_COMMIT}" \
    APP_GIT_BRANCH="${APP_GIT_BRANCH}" \
    BUBLEX_INSTALL=docker \
    BUBLEX_LOGIN=required \
    BUBLEX_ALLOWED_HOSTS="*" \
    BUBLEX_SERVE_FRONTEND=1 \
    BUBLEX_DATA_DIR=/data \
    BUBLEX_STATE_DIR=/data/config \
    BUBLEX_LOG_DIR=/data/logs \
    BACKUP_DIR=/backups \
    BUBLEX_MIGRATE_DIRS=0 \
    BUBLEX_SECRET_STORE=file \
    OLLAMA_BASE_URL=http://host.docker.internal:11434 \
    PUID=1000 \
    PGID=1000

WORKDIR /app/backend
VOLUME ["/data", "/backups"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD ["python", "-m", "app.container", "health"]
ENTRYPOINT ["bublex-entrypoint"]
