# Non-root OCI-compliant multi-stage image for driveConnector (React SPA + FastAPI backend)

# ---- Stage 1: build the Vite + React + TypeScript frontend ----
FROM node:20-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: Python runtime ----
FROM python:3.11-slim

# Install system dependencies: FFmpeg, curl, ca-certificates, tini
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    tini \
    && rm -rf /var/lib/apt/lists/*

# Create non-root application user
RUN groupadd -g 10001 appuser && \
    useradd -u 10001 -g appuser -d /app -s /sbin/nologin appuser

WORKDIR /app

# Install dependencies
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy source as backend package so `backend.*` imports resolve cleanly
COPY backend/ ./backend/

# Compiled SPA served by FastAPI at /
COPY --from=frontend-builder /frontend/dist ./frontend_dist/

# Permissions
RUN mkdir -p /app/storage/videos /app/storage/metadata /app/storage/config /app/storage/temp && \
    chown -R appuser:appuser /app

ENV PYTHONPATH=/app
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -f http://localhost:8000/api/health/ready || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
