# Non-root OCI-compliant multi-stage image for driveConnector (React SPA + FastAPI backend)

# ---- Stage 1: build the Vite + React + TypeScript frontend ----
FROM node:20-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: Python 3.12 runtime (required by google-colab-cli >= 3.12) ----
FROM python:3.12-slim

# Install system dependencies: FFmpeg, aria2, curl, ca-certificates, tini
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    aria2 \
    curl \
    ca-certificates \
    tini \
    && rm -rf /var/lib/apt/lists/*

# Create non-root application user
RUN groupadd -g 10001 appuser && \
    useradd -u 10001 -g appuser -d /app -s /sbin/nologin appuser

WORKDIR /app

# Install Lumio main Python dependencies
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Install google-colab-cli + keyrings.alt inside an isolated venv (never mixed into main requirements)
RUN python3 -m venv /opt/colab-cli-venv && \
    /opt/colab-cli-venv/bin/pip install --no-cache-dir --upgrade pip google-colab-cli keyrings.alt && \
    ln -sf /opt/colab-cli-venv/bin/colab /usr/local/bin/colab && \
    colab version

# Copy source as backend package so `backend.*` imports resolve cleanly
COPY backend/ ./backend/

# Compiled SPA served by FastAPI at /
COPY --from=frontend-builder /frontend/dist ./frontend_dist/

# Permissions (persistent storage, isolated subtitle folders, and strict 0700 Colab profiles dir)
RUN mkdir -p /app/storage/videos /app/storage/metadata /app/storage/config /app/storage/temp \
    /app/storage/subtitles/drive /app/storage/subtitles/vault /app/storage/subtitles/local \
    /data/colab_profiles && \
    chown -R appuser:appuser /app /data/colab_profiles && \
    chmod 700 /data/colab_profiles

ENV PYTHONPATH=/app
ENV COLAB_PROFILES_DIR=/data/colab_profiles
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -f http://localhost:8000/api/health/ready || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
