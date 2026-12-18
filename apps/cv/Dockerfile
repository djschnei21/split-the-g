# syntax=docker/dockerfile:1
# linux/amd64 only. Do not build ARM64 for the external VPS path.

FROM ghcr.io/astral-sh/uv:0.14.0 AS uv

FROM python:3.12-slim-bookworm AS build

COPY --from=uv /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1
ENV UV_LINK_MODE=copy
ENV UV_PYTHON_DOWNLOADS=never
ENV UV_PROJECT_ENVIRONMENT=/app/.venv

WORKDIR /app

COPY apps/cv/pyproject.toml apps/cv/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY apps/cv/app ./app

FROM python:3.12-slim-bookworm AS runtime

RUN groupadd --system --gid 10001 splitg \
  && useradd --system --uid 10001 --gid splitg --home-dir /app --shell /usr/sbin/nologin splitg \
  && mkdir -p /app /models \
  && chown splitg:splitg /app

WORKDIR /app

COPY --from=build --chown=splitg:splitg /app/.venv /app/.venv
COPY --from=build --chown=splitg:splitg /app/app /app/app

ENV PATH="/app/.venv/bin:${PATH}"
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV TMPDIR=/nonexistent
ENV MODEL_DIR=/models
ENV CV_BACKEND=onnx
ENV NODE_ENV=production
ENV OMP_NUM_THREADS=1
ENV OPENBLAS_NUM_THREADS=1
ENV MKL_NUM_THREADS=1
ENV NUMEXPR_NUM_THREADS=1
ENV ORT_NUM_THREADS=1

USER splitg
EXPOSE 8001

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health', timeout=4)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--no-access-log"]
