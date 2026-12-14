FROM python:3.12-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG OPENCODE_VERSION=2.4.6
RUN curl -fsSL https://opencode.ai/v2/install | bash -s -- --version ${OPENCODE_VERSION}
ENV PATH="/root/.opencode/bin:${PATH}"
WORKDIR /app
COPY normalize.py ./
COPY sample_records.jsonl ./
COPY project_tests/ ./project_tests/
