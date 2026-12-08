# AQUANEX — Agentic AI Marine Intelligence, Weather Forecasting, Fisheries Analytics & Maritime Safety Platform

AQUANEX (evolved from **Varuna**) is an evidence-grounded, multi-agent AI marine decision-support platform designed for fishermen, fishing vessel operators, marine researchers, coastal authorities, and fisheries departments.

## Key Capabilities

- **Unified Real-World Data Infrastructure**:
  - **Oceanography**: Open-Meteo Marine API (wave height, period, direction, swell, ocean currents, sea level, SST) + NOAA CoastWatch ERDDAP satellite SST (`jplMURSST41`) & Chlorophyll-a (`erdMH1chla8day`) + Copernicus Marine Service adapter (`COPERNICUS_MARINE_*`).
  - **Weather**: Open-Meteo Forecast API (temperature, feels-like, pressure, humidity, wind, gusts, cloud cover, visibility, CAPE/thunderstorm risk, 72h hourly & 7d daily) + IMD Coastal Bulletins.
  - **Rainfall (Forecast vs Observed)**: Strictly separates Open-Meteo NWP forecast precipitation from Copernicus ERA5 historical/reanalysis precipitation + NASA GPM/Earthdata adapter (`NASA_EARTHDATA_TOKEN`).
  - **Cyclone & Alerts**: Live GDACS Tropical Cyclone feed (filtered to Bay of Bengal / Arabian Sea) + official IMD warnings, strictly separated from non-official model-derived advisories.
  - **Fisheries Intelligence**: Pan-India INCOIS Potential Fishing Zone (PFZ) sectors (11 coastal hubs), Indian Coast East/West statutory seasonal fishing ban checks (MFRA), and productivity caveats.
  - **Geospatial**: 25 Indian fishing harbours/ports directory, IMBL corridors, and MPA polygons (with explicit non-certified chart disclaimers).
- **13-Agent LangGraph StateGraph (`backend/src/orchestrator/graph.ts`)**:
  - Selective planning layer (`planAgentsForQuery`) invokes only the agents required for the query.
  - Parallel intelligence wave + analytical decision wave with retries, timeouts, `MemorySaver` checkpointing, live SSE streaming, and full execution traces.
- **Multi-Provider LLM Abstraction + RAG (`backend/src/llm/`, `backend/src/rag/`)**:
  - Supports **Gemini API**, **OpenAI API**, and local **Ollama** (`qwen3:8b`) with structured Zod validation, prompt-injection filtering, and deterministic template fallback.
  - Marine Knowledge Base (pgvector-ready + local hybrid vector/keyword index) prioritizing official advisories over research documents.
- **Deterministic Maritime Safety Engine & Fishing Decision Support (`backend/src/safety/`, `backend/src/services/fishingDecision.ts`)**:
  - Documented WMO Douglas Sea Scale & Beaufort Wind thresholds across 4 vessel classes (`non_motorized_catamaran`, `motorized_frp_obm`, `mechanized_trawler`, `deep_sea_liner`), returning a 5-tier recommendation, risk score, completeness %, and 10-point trip assessment.
- **Weather-Aware A* Marine Routing (`backend/src/routing/marineRouter.ts`)**:
  - Grid A* pathfinder avoiding IMBL/MPA core zones while factoring wave penalties and ocean current alignment; estimates fuel **only** when vessel/engine specs exist.
- **Independent Python Predictive ML Subsystem (`ml-service/`)**:
  - FastAPI service using `scikit-learn` (`IsolationForest`, `Ridge`) and `xgboost` with strict chronological train/test validation, MAE/RMSE/R² metrics, and PSI drift detection (with TypeScript statistical baseline fallback when offline).
- **14-Page Multilingual React Dashboard (`frontend/`)**:
  - Persona modes (**Fisherman**, **Researcher**, **Authority**), 5 languages (**English**, **Telugu**, **Hindi**, **Tamil**, **Bengali**), voice input/TTS, Leaflet ocean map, and observability views.

## Project Structure

```text
├── backend/                  # Hono API, 13-agent LangGraph, providers, safety engine, A* router, RAG
├── frontend/                 # React 19 + Vite + TypeScript 14-page dashboard + PWA
├── ml-service/               # Python FastAPI + scikit-learn + XGBoost predictive ML service
├── db/migrations/            # PostgreSQL + PostGIS + pgvector schemas (001_init.sql, 002_rag_and_ml.sql)
├── docs/                     # DATA_SOURCES.md, LIMITATIONS.md, DEPLOYMENT_AND_MONITORING.md
├── docker-compose.yml        # Postgres/PostGIS, Redis, ML service, Backend, Frontend
└── .github/workflows/ci.yml  # CI checks for backend, frontend, and ml-service
```

## Quick Start

```bash
# 1. Backend (http://localhost:3000)
cd backend
npm install
npm run typecheck
npm run test:all
npm run dev

# 2. Frontend (http://localhost:5173)
cd frontend
npm install
npm run build
npm run dev
```

See [DATA_SOURCES.md](file:///c:/Users/saiga/OneDrive/Desktop/Varuna-main/docs/DATA_SOURCES.md), [LIMITATIONS.md](file:///c:/Users/saiga/OneDrive/Desktop/Varuna-main/docs/LIMITATIONS.md), and [DEPLOYMENT_AND_MONITORING.md](file:///c:/Users/saiga/OneDrive/Desktop/Varuna-main/docs/DEPLOYMENT_AND_MONITORING.md) for full details.
