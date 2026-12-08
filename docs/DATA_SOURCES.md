# AQUANEX Data Sources & Verification Registry

AQUANEX separates live operational sources, cached official advisories, credential-gated adapters, and historical research/ML baselines.

## Verified Operational & Research Sources

| Source | Category | Operational Suitability | License | Update Frequency | Notes |
|---|---|---|---|---|---|
| Open-Meteo Weather Forecast API | Weather & Forecast Rainfall | Live Operational (NWP) | CC BY 4.0 | Hourly–6h | Current, 72h hourly, 7d daily; NWP model output, not gauge observation |
| Open-Meteo Marine API | Oceanography | Live Operational (NWP) | CC BY 4.0 | 6-hourly | Wave height, period, direction, swell, currents, sea level, SST |
| Copernicus ERA5 (via Open-Meteo Archive) | Observed / Historical Rainfall & Climate | Historical / Reanalysis | Copernicus / CC BY 4.0 | Daily (~5d lag) | Strictly separated from forecast rainfall |
| NOAA CoastWatch ERDDAP (`jplMURSST41`, `erdMH1chla8day`) | Satellite SST & Chlorophyll-a | Live Operational (1–2d lag) | U.S. Govt Public Domain | Daily / 8-day | Cloud-masked pixels return null (never zero-filled or fabricated) |
| GDACS Tropical Cyclone Feed | Cyclone & Disaster | Live Operational | Public Humanitarian | 6-hourly | Official multi-agency cyclone feed filtered to North Indian Ocean |
| INCOIS PFZ Advisories | Fisheries & PFZ | Cached Official Advisory | Govt of India Public | Daily (non-ban) | 11 Indian coastal sectors; staleness/expiry explicitly tracked |
| IMD Coastal Bulletins & Warnings | Weather & Warnings | Cached + Optional Live RSS | Govt of India Public | 12–24h | Authoritative source for Indian coastal waters |
| Copernicus Marine Service (CMEMS) | Salinity & 3D Ocean Profiles | Credential-Gated Adapter | Copernicus License | Daily | Requires `COPERNICUS_MARINE_USER` & `COPERNICUS_MARINE_PASS` |
| NASA GPM IMERG / Earthdata | Satellite Precipitation | Credential-Gated Adapter | NASA Open Data | Half-hourly | Requires `NASA_EARTHDATA_TOKEN` |
| Indian MFRAs, IMBL & MPAs | Geospatial & Statutory Bans | Approximate Decision-Support | Govt Public Statutes | Annual / Statutory | East Coast ban Apr 15–Jun 14; West Coast Jun 1–Jul 31 |
| Historical Ocean/Cyclone Research Datasets (IBTrACS/Kaggle/UCI/AWS) | ML Training & Backtesting | Historical Research Only | Public / CC BY 4.0 | Batch | Never served as live operational advisories |

## Verification Rules Enforced in Code

1. Every external payload is sanitized via `sanitizeExternalText` and validated for finite numeric bounds.
2. Official warnings (`isOfficial: true`) come strictly from IMD/GDACS feeds; model-derived threshold exceedances are labeled `isOfficial: false`.
3. Forecast rainfall and observed/reanalysis rainfall are stored and displayed in separate fields and UI panels.
