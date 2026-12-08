-- AQUANEX Migration 001: Core Oceanographic, Meteorological, Fisheries, Geospatial & Operational Schemas
-- Requires PostgreSQL 15+ with PostGIS and pgvector extensions.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS data_provenance (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider TEXT NOT NULL,
  dataset TEXT NOT NULL,
  source_url TEXT,
  license TEXT,
  data_kind TEXT NOT NULL CHECK (data_kind IN ('observation', 'forecast', 'advisory', 'reanalysis', 'model_derived', 'cache_fallback')),
  is_official BOOLEAN NOT NULL DEFAULT FALSE,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_from TIMESTAMPTZ,
  valid_to TIMESTAMPTZ,
  spatial_resolution TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS weather_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  region_name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  recorded_for TIMESTAMPTZ NOT NULL,
  is_forecast BOOLEAN NOT NULL DEFAULT TRUE,
  temperature_c DOUBLE PRECISION,
  feels_like_c DOUBLE PRECISION,
  pressure_hpa DOUBLE PRECISION,
  humidity_pct DOUBLE PRECISION,
  wind_speed_kmh DOUBLE PRECISION,
  wind_direction_deg DOUBLE PRECISION,
  wind_gusts_kmh DOUBLE PRECISION,
  cloud_cover_pct DOUBLE PRECISION,
  visibility_km DOUBLE PRECISION,
  weather_code INTEGER,
  cape_jkg DOUBLE PRECISION,
  provenance_id UUID REFERENCES data_provenance(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_weather_loc_time ON weather_records (lat, lon, recorded_for DESC);

CREATE TABLE IF NOT EXISTS rainfall_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  region_name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  recorded_for TIMESTAMPTZ NOT NULL,
  record_kind TEXT NOT NULL CHECK (record_kind IN ('observed', 'reanalysis', 'forecast')),
  precipitation_mm DOUBLE PRECISION NOT NULL,
  rain_mm DOUBLE PRECISION,
  probability_pct DOUBLE PRECISION,
  heavy_rain_warning BOOLEAN NOT NULL DEFAULT FALSE,
  provenance_id UUID REFERENCES data_provenance(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rainfall_kind_time ON rainfall_records (record_kind, recorded_for DESC);

CREATE TABLE IF NOT EXISTS marine_observations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  region_name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  sst_celsius DOUBLE PRECISION,
  chlorophyll_mg_m3 DOUBLE PRECISION,
  salinity_psu DOUBLE PRECISION,
  sea_level_m DOUBLE PRECISION,
  provenance_id UUID REFERENCES data_provenance(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS marine_forecasts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  region_name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  forecast_for TIMESTAMPTZ NOT NULL,
  wave_height_m DOUBLE PRECISION,
  wave_direction_deg DOUBLE PRECISION,
  wave_period_s DOUBLE PRECISION,
  swell_height_m DOUBLE PRECISION,
  current_velocity_ms DOUBLE PRECISION,
  current_direction_deg DOUBLE PRECISION,
  sst_celsius DOUBLE PRECISION,
  provenance_id UUID REFERENCES data_provenance(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pfz_advisories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sector TEXT NOT NULL,
  landing_centre TEXT NOT NULL,
  advisory_date DATE NOT NULL,
  valid_upto DATE NOT NULL,
  zones JSONB NOT NULL,
  sst_celsius DOUBLE PRECISION,
  chlorophyll_mg_m3 DOUBLE PRECISION,
  provenance_id UUID REFERENCES data_provenance(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fisheries_metadata (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  coast TEXT NOT NULL,
  state_name TEXT,
  ban_start_mmdd TEXT NOT NULL,
  ban_end_mmdd TEXT NOT NULL,
  applies_to TEXT NOT NULL,
  statute_source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warnings (
  id TEXT PRIMARY KEY,
  warning_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  issuer TEXT NOT NULL,
  is_official BOOLEAN NOT NULL DEFAULT FALSE,
  region_name TEXT,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_warnings_expires ON warnings (expires_at);

CREATE TABLE IF NOT EXISTS geospatial_zones (
  id TEXT PRIMARY KEY,
  zone_name TEXT NOT NULL,
  zone_type TEXT NOT NULL CHECK (zone_type IN ('IMBL', 'MPA', 'NAVAL_RESTRICTED', 'HARBOUR', 'LANDING_CENTRE')),
  alert_level TEXT NOT NULL DEFAULT 'info',
  geom GEOMETRY(Geometry, 4326) NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  is_approximate BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS idx_geospatial_geom ON geospatial_zones USING GIST (geom);

CREATE TABLE IF NOT EXISTS vessel_specs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vessel_name TEXT,
  vessel_type TEXT NOT NULL,
  length_m DOUBLE PRECISION,
  cruise_speed_knots DOUBLE PRECISION,
  engine_power_hp DOUBLE PRECISION,
  fuel_capacity_liters DOUBLE PRECISION,
  fuel_burn_lph DOUBLE PRECISION,
  max_safe_wave_m DOUBLE PRECISION,
  max_safe_wind_kmh DOUBLE PRECISION,
  gear_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fishing_plans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id TEXT,
  origin_name TEXT NOT NULL,
  origin_lat DOUBLE PRECISION NOT NULL,
  origin_lon DOUBLE PRECISION NOT NULL,
  destination_name TEXT,
  destination_lat DOUBLE PRECISION,
  destination_lon DOUBLE PRECISION,
  departure_at TIMESTAMPTZ,
  expected_return_at TIMESTAMPTZ,
  vessel_id UUID REFERENCES vessel_specs(id) ON DELETE SET NULL,
  recommendation TEXT NOT NULL,
  risk_score INTEGER NOT NULL,
  confidence_level TEXT NOT NULL,
  assessment JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS historical_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sector TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  observed_date DATE NOT NULL,
  sst_celsius DOUBLE PRECISION,
  chlorophyll_mg_m3 DOUBLE PRECISION,
  wind_max_kmh DOUBLE PRECISION,
  wave_max_m DOUBLE PRECISION,
  precip_mm DOUBLE PRECISION,
  source TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hist_sector_date ON historical_records (sector, observed_date DESC);

CREATE TABLE IF NOT EXISTS conversations (
  session_id TEXT PRIMARY KEY,
  persona_mode TEXT NOT NULL DEFAULT 'fisherman',
  language TEXT NOT NULL DEFAULT 'English',
  region JSONB,
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
