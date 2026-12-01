# Playwright's image ships Chromium + all system libraries; tag matches requirements.txt.
FROM mcr.microsoft.com/playwright/python:v1.63.0-noble
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY slotwatch ./slotwatch
ENV PYTHONUNBUFFERED=1 TZ=UTC
EXPOSE 8787
HEALTHCHECK --interval=5m --timeout=10s CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8787/health').status==200 else 1)" || exit 1
CMD ["python", "-m", "slotwatch", "-c", "/app/config.yaml", "--env", "/app/.env", "run"]
