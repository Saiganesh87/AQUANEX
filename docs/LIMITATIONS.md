# AQUANEX Engineering Limitations & Safety Disclaimers

1. **Not a Navigation or Legal Charting System**: All IMBL corridors, MPA polygons, harbour locations, shelf depth estimates, and A* routes are approximate decision-support overlays. Never use AQUANEX in place of certified ECDIS / Indian Naval Hydrographic Office (NHO) charts.
2. **Never Guarantees Maritime Safety**: The Deterministic Safety Engine evaluates configured vessel-class thresholds (aligned with WMO Douglas Sea Scale & Beaufort Wind Force) and available data. Absence of an active warning never implies guaranteed safety at sea.
3. **Chlorophyll-a Caveat**: High chlorophyll concentration indicates phytoplankton productivity and potential forage-fish fronts, NOT guaranteed fish catch. Catchability depends on dissolved oxygen, thermocline depth, currents, tide, and gear.
4. **NWP Grid Resolution**: Open-Meteo weather and marine forecasts (~8–25 km grids) do not resolve localized harbour-bar breaking waves, nearshore bathymetric shoaling, or micro-scale convective squalls.
5. **Credential-Gated Sources**: Salinity/subsurface profiles (Copernicus Marine) and NASA GPM IMERG require user-supplied credentials (`COPERNICUS_MARINE_*`, `NASA_EARTHDATA_TOKEN`). When unconfigured, AQUANEX marks those fields unavailable rather than fabricating data.
6. **Cache Staleness**: Pre-fetched INCOIS PFZ and IMD coastal bulletins carry explicit `fetchedAt` and `validUpto` timestamps; stale/expired advisories are flagged prominently in responses and `/api/system/health`.
7. **ML Baseline Honesty**: Predictive ML models report evaluation metrics (MAE, RMSE, R², PSI drift) computed on time-ordered chronological splits without data leakage; no predictive accuracy is claimed without evaluation on the target historical series.
