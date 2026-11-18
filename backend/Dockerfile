# CPU image for the API and the worker. No CUDA: the Standard Enhancement
# engine only needs FFmpeg. A GPU worker image will extend this later
# (see docs/GPU_INTEGRATION.md).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt requirements-s3.txt ./
RUN pip install -r requirements-s3.txt

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app

# Run as an unprivileged user; /data holds private media and scratch files.
RUN useradd --create-home --uid 10001 forge \
    && mkdir -p /data/storage /data/work \
    && chown -R forge:forge /data
USER forge

EXPOSE 8000
CMD ["uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
