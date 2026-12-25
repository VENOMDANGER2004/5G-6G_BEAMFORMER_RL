FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

WORKDIR /app

# The API server and the trained agents. Training and figures need requirements.txt instead.
COPY pyproject.toml README.md beamformer_env.py inference.py ./
COPY beamformer ./beamformer
COPY server ./server
COPY models ./models
RUN pip install --no-cache-dir . \
    && useradd --create-home --uid 1000 app

USER app
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/health', timeout=3)"

CMD ["sh", "-c", "uvicorn server.app:app --host 0.0.0.0 --port ${PORT}"]
