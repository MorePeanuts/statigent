FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 socat && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv
WORKDIR /opt/statigent
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project && uv cache clean
ENV VIRTUAL_ENV=/opt/statigent/.venv \
    MPLCONFIGDIR=/tmp/matplotlib \
    PATH="/opt/statigent/.venv/bin:${PATH}"
WORKDIR /workspace
COPY run-command.py /opt/statigent/run-command.py
