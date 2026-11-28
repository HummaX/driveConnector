# Non-root OCI-compliant container for driveConnector backend
FROM python:3.11-slim

# Install system dependencies: FFmpeg, curl, ca-certificates, tini, rclone
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    tini \
    rclone \
    && rm -rf /var/lib/apt/lists/*

# Create non-root application user
RUN groupadd -g 10001 appuser && \
    useradd -u 10001 -g appuser -d /app -s /sbin/nologin appuser

WORKDIR /app

# Install dependencies
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy source as backend package so `backend.*` imports resolve cleanly
COPY . ./backend/

# Permissions
RUN mkdir -p /app/storage/videos /app/storage/metadata /app/storage/config /app/storage/temp && \
    chown -R appuser:appuser /app

ENV PYTHONPATH=/app
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:8000/api/health || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
