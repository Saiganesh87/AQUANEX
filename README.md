# AQUANEX — Agentic AI Marine Intelligence, Weather Forecasting, Fisheries Analytics & Maritime Safety Platform

**AQUANEX** (evolved from *Varuna*) is an evidence-grounded, multi-agent AI marine decision-support platform built for **fishermen, fishing vessel operators, marine researchers, coastal authorities, and fisheries departments**.

It unifies live oceanographic, meteorological, rainfall (strictly separating forecast vs. observed/reanalysis), cyclone, fisheries, and geospatial data with a **13-agent LangGraph architecture**, a **deterministic maritime safety engine**, **weather-aware A\* routing**, **marine RAG**, and an **independent Python ML service**.

---

## Frontend Showcase

### 1. Home Operational Dashboard
Live sea-state, wind/gusts, 24-hour forecast vs. 7-day observed rainfall, satellite SST/chlorophyll, official warning counts, IMBL proximity, and deterministic safety reasoning with persona & language switching.

![AQUANEX Home Operational Dashboard](docs/screenshots/home-dashboard.png)

### 2. AI Marine Assistant, Safety Panels & Operational Ocean Chart
SSE-streaming 13-agent conversational assistant with evidence provenance cards, ocean productivity indicators, boundary/avoidance checks, and an interactive Leaflet chart showing Potential Fishing Zones (PFZ), harbours, IMBL corridors, MPAs, and weather-aware A\* waypoints.

![AQUANEX AI Marine Assistant and Ocean Chart](docs/screenshots/ai-assistant.png)

---

## System Architecture

```mermaid
flowchart TB
  UI["React 19 + Vite + TypeScript Dashboard (14 Views · 3 Personas · 5 Languages · Voice)"] --> API["Hono API Gateway (Auth, Rate Limit, Prompt-Injection Filter, SSE)"]
  API --> LG["13-Agent LangGraph StateGraph (Selective Planner + Parallel Waves + MemorySaver)"]
  LG --> DATA["Real-World Providers (Open-Meteo Weather/Marine/ERA5, NOAA ERDDAP, GDACS, IMD, INCOIS)"]
  LG --> SAFETY["Deterministic Maritime Safety Engine (WMO / Douglas / Beaufort Vessel Rules)"]
  LG --> ROUTE["Weather-Aware A* Marine Router (IMBL/MPA Avoidance, Optional Fuel)"]
  LG --> RAG["Marine Knowledge Base RAG (pgvector + Hybrid Retrieval)"]
  LG --> LLM["Multi-Provider LLM Layer (Gemini API / OpenAI API / Local Ollama + Template Fallback)"]
  LG --> ML["Python FastAPI ML Service (scikit-learn + XGBoost · IsolationForest · PSI Drift)"]
  API --> DB["PostgreSQL + PostGIS + pgvector + Redis Cache + Background Ingestion Worker"]
```

---

## Core Capabilities

### 1. Real-World Data Integration & Strict Provenance
- **Oceanographic Data**: Open-Meteo Marine API (wave height, period, direction, swell, ocean currents, sea level, SST) + NOAA CoastWatch ERDDAP (`jplMURSST41` SST, `erdMH1chla8day` Chlorophyll-a) + credential-ready Copernicus Marine Service adapter (`COPERNICUS_MARINE_USER`, `COPERNICUS_MARINE_PASS`).
- **Weather Data**: Open-Meteo Forecast API (temperature, feels-like, pressure, humidity, 10m wind & gusts, cloud cover, visibility, CAPE/thunderstorm probability, 72h hourly & 7d daily) + IMD Coastal Bulletins.
- **Rainfall Intelligence (Observed vs. Forecast)**: Strictly separates NWP forecast rainfall (Open-Meteo Forecast) from historical observed/reanalysis precipitation (Copernicus ERA5 via Open-Meteo Archive) + NASA GPM/Earthdata adapter (`NASA_EARTHDATA_TOKEN`).
- **Cyclone & Extreme Weather**: Live GDACS Tropical Cyclone feed (filtered to Bay of Bengal / Arabian Sea) + official IMD warnings (`isOfficial: true`), strictly separated from non-official model advisories (`isOfficial: false`). Never fabricates official alerts.
- **Fisheries Intelligence**: Pan-India INCOIS Potential Fishing Zone (PFZ) sectors across 11 coastal hubs, East/West Coast MFRA statutory seasonal fishing ban checks (Apr 15–Jun 14 East; Jun 1–Jul 31 West), and explicit scientific caveats (*chlorophyll concentration alone does not guarantee fish availability*).
- **Geospatial & Maritime Data**: 25 Indian fishing harbours/ports, IMBL corridors, and MPA polygons — explicitly marked as approximate decision support, **never** legally authoritative navigation charts.

### 2. 13-Agent LangGraph Multi-Agent Orchestrator
Located in [`backend/src/orchestrator/graph.ts`](backend/src/orchestrator/graph.ts) and [`backend/src/orchestrator/intentParser.ts`](backend/src/orchestrator/intentParser.ts):
- Selective planning layer (`planAgentsForQuery`) invokes only the agents needed for the query (e.g., weather queries skip routing/ML; greetings short-circuit).
- Parallel intelligence & analytical waves with per-agent timeouts, retries, error isolation, `MemorySaver` checkpointing, and live SSE streaming:
  1. `intentPlannerAgent` · 2. `translationAgent` · 3. `marineIntelligenceAgent` · 4. `weatherIntelligenceAgent` · 5. `rainfallIntelligenceAgent` · 6. `cycloneMonitorAgent` · 7. `fisheriesIntelligenceAgent` · 8. `geospatialIntelligenceAgent` · 9. `maritimeSafetyAgent` · 10. `weatherRoutingAgent` · 11. `researchRagAgent` · 12. `predictiveMlAgent` · 13. `synthesisAgent`

### 3. Deterministic Safety Engine & Fishing Decision Support
- **Independent Safety Engine** ([`backend/src/safety/safetyEngine.ts`](backend/src/safety/safetyEngine.ts)): Evaluates wind, gusts, wave height, wave period steepness, rainfall, lightning risk, active cyclones, currents, vessel-class limits (`non_motorized_catamaran`, `motorized_frp_obm`, `mechanized_trawler`, `deep_sea_liner`), seasonal bans, and boundary alerts. Outputs a 5-tier recommendation (`conditions_suitable_under_criteria`, `caution_required`, `high_risk`, `critical_warning`, `insufficient_information`), risk score, and data completeness percentage. LLMs explain results and **never** override deterministic rules.
- **10-Point Fishing Decision Support** ([`backend/src/services/fishingDecision.ts`](backend/src/services/fishingDecision.ts)): Evaluates weather, marine conditions, rainfall, wind & waves, official warnings, geographical restrictions, vessel compatibility, A\* route, fuel consumption (calculated **only** when vessel/engine specs exist), and confidence/uncertainty.

### 4. Weather-Aware A\* Marine Routing
- [`backend/src/routing/marineRouter.ts`](backend/src/routing/marineRouter.ts): 2D grid A\* pathfinder incorporating wave/wind hazard penalties, ocean current drift alignment, and IMBL/MPA core-zone avoidance. Always labeled as a decision-support suggestion, not a certified nautical route.

### 5. Independent Python Predictive ML Subsystem
- [`ml-service/`](ml-service/): FastAPI + `scikit-learn` + `XGBoost` service performing `IsolationForest` + rolling Z-score SST anomaly detection, causal lag-feature forecasting with strict 80/20 chronological train/test splits (no data leakage), MAE/RMSE/R² metrics, and Population Stability Index (PSI) drift monitoring, backed by an in-process TypeScript statistical baseline fallback ([`backend/src/services/mlClient.ts`](backend/src/services/mlClient.ts)).

### 6. 14-Page Multilingual Frontend
- **14 Views**: Home Dashboard · AI Marine Assistant · Fishing Decision Support · Interactive Ocean Map · Weather Dashboard · Rainfall Dashboard · Marine Intelligence · PFZ Explorer · Cyclone & Alert Center · Intelligent Route Planner · Research & Analytics · Data Sources & Evidence · Agent Execution Trace · System Health.
- **3 Persona Modes**: Fisherman · Researcher · Authority.
- **5 Languages + Voice**: English, Telugu (`తెలుగు`), Hindi (`हिंदी`), Tamil (`தமிழ்`), Bengali (`বাংলা`) with Web Speech API voice input & TTS.

---

## Repository Structure

```text
├── backend/                     # Hono API, 13-agent LangGraph, providers, safety engine, A* router, RAG
│   ├── src/agents/              # Marine, weather, geofence, fisheries, routing, cache utilities & preflight
│   ├── src/data/                # PFZ sectors, IMD bulletin, boundaries, harbours, dataset catalog, RAG docs
│   ├── src/db/                  # PostgreSQL + Redis clients with graceful local memory fallback
│   ├── src/llm/                 # Multi-provider LLM abstraction (Gemini, OpenAI, Ollama)
│   ├── src/middleware/          # Rate limiting, optional API key auth, prompt-injection & security headers
│   ├── src/orchestrator/        # LangGraph StateGraph + selective planner + intent parser
│   ├── src/providers/           # Open-Meteo, NOAA ERDDAP, GDACS/IMD, Copernicus & NASA adapters
│   ├── src/rag/                 # Chunking, embeddings, pgvector & hybrid retrieval
│   ├── src/routing/             # Weather-aware A* marine router
│   ├── src/safety/              # Deterministic maritime safety engine
│   ├── src/services/            # Fishing decision support, ML bridge, geocoding, translation, conversation
│   ├── src/tests/               # AQUANEX automated test suite (node:test)
│   └── src/workers/             # Background data ingestion & alert deduplication/expiry worker
├── frontend/                    # React 19 + Vite + TypeScript 14-page PWA dashboard
├── ml-service/                  # Python FastAPI + scikit-learn + XGBoost predictive service + pytest
├── db/                          # Postgres + PostGIS + pgvector Dockerfile & SQL migrations
├── docs/                        # Screenshots, DATA_SOURCES.md, LIMITATIONS.md, DEPLOYMENT_AND_MONITORING.md
├── docker-compose.yml           # Full stack (Postgres/PostGIS/pgvector, Redis, ML, Backend, Frontend)
├── render.yaml                  # Render Cloud Blueprint deployment
└── .github/workflows/ci.yml     # CI pipeline for backend, frontend, and ml-service
```

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+** and **npm**
- Optional: **Gemini API key**, **OpenAI API key**, or local **Ollama** (`qwen3:8b`) — the platform operates with deterministic template synthesis even when no LLM is running.
- Optional: **Docker** (for PostgreSQL + PostGIS + pgvector, Redis, and the Python ML service).

### 1. Start the Backend (`http://localhost:3000`)
```bash
cd backend
npm install
npm run dev
```

### 2. Start the Frontend (`http://localhost:5173`)
```bash
cd frontend
npm install
npm run dev
```

### 3. Run Verification Checks & Tests
```bash
# Backend typecheck, agent/synthesis/platform tests, and readiness preflight
cd backend
npm run typecheck
npm run test:all
npm run preflight

# Frontend lint and production build
cd ../frontend
npm run lint
npm run build
```

---

## Deployment

### Option A: Docker Compose (Full Stack)
Copy [`.env.example`](.env.example) to `.env`, set any API keys or database passwords, and run:
```bash
docker-compose up -d --build
```
This launches PostgreSQL 16 (with PostGIS + `pgvector` and automatic migrations from `db/migrations/`), Redis 7, the Python FastAPI ML service (`8001`), the Node.js backend (`3000`), and the Nginx-served React frontend (`5173` with SSE reverse proxying).

### Option B: Cloud Deployment (GitHub + Render Blueprint)
The repository includes [`render.yaml`](render.yaml) to deploy `aquanex-backend`, `aquanex-ml`, `aquanex-frontend`, and `aquanex-redis` directly from GitHub via Render **New + → Blueprint**.

---

## Documentation & Honest Scope

- [Data Sources & Provenance Registry](docs/DATA_SOURCES.md)
- [Engineering Limitations & Disclaimers](docs/LIMITATIONS.md)
- [Deployment, Monitoring, Backup & Recovery](docs/DEPLOYMENT_AND_MONITORING.md)

> [!IMPORTANT]
> AQUANEX is an evidence-grounded decision-support platform. It does **not** guarantee safety at sea, replace official IMD/INCOIS/Coast Guard warnings, or provide legally certified navigational charts or routes.
