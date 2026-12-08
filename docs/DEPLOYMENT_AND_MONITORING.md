# AQUANEX Deployment, Monitoring, Backup & Recovery

## 1. Local Development

```bash
# Backend (http://localhost:3000)
cd backend && npm install && npm run dev

# Frontend (http://localhost:5173)
cd frontend && npm install && npm run dev

# Optional Python ML Service (http://localhost:8001)
cd ml-service && pip install -r requirements.txt && uvicorn app.main:app --port 8001
```

## 2. Production Docker Compose Stack

Copy `.env.example` to `.env`, configure secrets (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `POSTGRES_PASSWORD`, `AQUANEX_API_KEY`), and run:

```bash
docker compose up -d --build
```

Services started:
- `postgres` (`postgis/postgis:16-3.4`) — automatically executes `db/migrations/001_init.sql` and `db/migrations/002_rag_and_ml.sql` on first boot.
- `redis` (`redis:7-alpine`) — distributed response and telemetry cache.
- `ml-service` (`ml-service/Dockerfile`) — FastAPI + scikit-learn + XGBoost predictive service.
- `backend` (`backend/Dockerfile`) — Hono API + 13-agent LangGraph + background ingestion worker.
- `frontend` (`frontend/Dockerfile`) — Nginx-served React + Vite production bundle.

## 3. Monitoring & Health Checks

- `GET /health` — liveness probe (`aquanex-backend`).
- `GET /api/system/health` — full observability snapshot (PostgreSQL/Redis status, cache hit rate, background ingestion run count, RAG index counts, LLM provider configuration & average latency, external provider success/failure counts, HTTP request latency).
- `GET http://localhost:8001/health` and `/models/registry` — Python ML service health and model metadata.
- Structured JSON logs are emitted to stdout with `X-Request-Id`, `method`, `path`, `status`, and `durationMs`.

## 4. Backup & Recovery Procedures

### PostgreSQL Backup
```bash
docker exec aquanex-postgres pg_dump -U aquanex -Fc aquanex > aquanex_backup_$(date +%F).dump
```

### PostgreSQL Restore
```bash
docker exec -i aquanex-postgres pg_restore -U aquanex -d aquanex --clean --if-exists < aquanex_backup_YYYY-MM-DD.dump
```

### Redis & Local Caches
Redis is used as a disposable TTL cache; on restart, the backend background worker (`ingestionWorker.ts`) automatically repopulates live weather, marine, rainfall, and alert state. Local static caches (`backend/src/data/*.json`) should be refreshed via `npx tsx src/agents/refreshCaches.ts` whenever IMD/INCOIS bulletins change.
