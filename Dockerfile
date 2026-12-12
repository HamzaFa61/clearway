# Single-container image for hosts that run one service (Render, Fly.io, Railway…):
# the React build is served by Django/WhiteNoise next to the API.
FROM oven/bun:1.2 AS web
WORKDIR /web
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend/ ./
RUN bun run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    POETRY_VERSION=2.2.1 \
    POETRY_VIRTUALENVS_CREATE=false \
    FRONTEND_DIST=/app/frontend_dist
WORKDIR /app/backend
RUN pip install "poetry==${POETRY_VERSION}"
COPY backend/pyproject.toml backend/poetry.lock ./
RUN poetry install --only main --no-root --no-interaction --no-ansi
COPY backend/ ./
RUN mkdir -p staticfiles
COPY --from=web /web/dist /app/frontend_dist
RUN useradd --create-home --uid 10001 app && chown -R app /app
USER app
EXPOSE 8000
CMD ["sh", "-c", "gunicorn config.wsgi --bind 0.0.0.0:${PORT:-8000} --workers 1 --threads 8 --timeout 90 --access-logfile -"]
