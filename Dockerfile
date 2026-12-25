# Non-root OCI-compliant multi-stage image for Lumio (React SPA + FastAPI backend)

# ---- Stage 1: build the Vite + React + TypeScript frontend ----
FROM node:20-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: Python 3.12 runtime (required by google-colab-cli >= 3.12) ----
FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    aria2 \
    curl \
    ca-certificates \
    tini \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 10001 appuser && \
    useradd -u 10001 -g appuser -d /app -s /sbin/nologin appuser

WORKDIR /app

COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Install google-colab-cli + keyrings.alt inside an isolated venv (never mixed into main requirements)
RUN python3 -m venv /opt/colab-cli-venv && \
    /opt/colab-cli-venv/bin/pip install --no-cache-dir --upgrade pip google-colab-cli keyrings.alt && \
    ln -sf /opt/colab-cli-venv/bin/colab /usr/local/bin/colab && \
    colab version

COPY backend/ ./backend/
COPY --from=frontend-builder /frontend/dist ./frontend_dist/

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
