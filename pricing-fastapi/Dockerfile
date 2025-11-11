FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

EXPOSE 8000

ENV SERVICE_NAME=pricing-fastapi \
    SERVICE_VERSION=1.0.0 \
    DEPLOYMENT_ENVIRONMENT=development

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
