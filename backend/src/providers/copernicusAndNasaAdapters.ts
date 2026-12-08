import type { DataProvenance } from "../types.ts";

export interface AdapterStatus {
  provider: string;
  configured: boolean;
  status: "ready" | "credentials_required";
  requiredEnvVars: string[];
  documentationUrl: string;
  capabilities: string[];
  provenance: DataProvenance;
}

export function getCopernicusMarineStatus(): AdapterStatus {
  const user = process.env.COPERNICUS_MARINE_USER;
  const pass = process.env.COPERNICUS_MARINE_PASS;
  const configured = Boolean(user && pass);
  return {
    provider: "Copernicus Marine Service (CMEMS)",
    configured,
    status: configured ? "ready" : "credentials_required",
    requiredEnvVars: ["COPERNICUS_MARINE_USER", "COPERNICUS_MARINE_PASS"],
    documentationUrl: "https://data.marine.copernicus.eu/",
    capabilities: [
      "Global Ocean 1/12° Salinity & Subsurface Temperature Profiles (GLOBAL_ANALYSISFORECAST_PHY_001_024)",
      "Global Biogeochemistry Chlorophyll-a & Primary Production (GLOBAL_ANALYSISFORECAST_BGC_001_028)",
    ],
    provenance: {
      provider: "Copernicus Marine Service",
      dataset: "CMEMS Global Ocean Physics & Biogeochemistry",
      sourceUrl: "https://data.marine.copernicus.eu/",
      license: "Copernicus Marine License",
      dataKind: "forecast",
      isOfficial: true,
      fetchedAt: new Date().toISOString(),
      notes: configured
        ? "Credentials present — ready for Copernicus Marine Toolbox / OPeNDAP subset queries."
        : "COPERNICUS_MARINE_USER / COPERNICUS_MARINE_PASS not set; salinity & subsurface profiles marked unavailable rather than fabricated.",
    },
  };
}

export function getNasaEarthdataStatus(): AdapterStatus {
  const token = process.env.NASA_EARTHDATA_TOKEN;
  const configured = Boolean(token);
  return {
    provider: "NASA Earthdata / GPM IMERG",
    configured,
    status: configured ? "ready" : "credentials_required",
    requiredEnvVars: ["NASA_EARTHDATA_TOKEN"],
    documentationUrl: "https://gpm.nasa.gov/",
    capabilities: [
      "GPM IMERG Half-Hourly 0.1° Satellite Precipitation (GPM_3IMERGHH)",
      "PACE / MODIS-Aqua Ocean Color Radiometry via CMR",
    ],
    provenance: {
      provider: "NASA GES DISC / Earthdata",
      dataset: "NASA GPM IMERG & Ocean Color",
      sourceUrl: "https://earthdata.nasa.gov/",
      license: "NASA Open Data",
      dataKind: "observation",
      isOfficial: true,
      fetchedAt: new Date().toISOString(),
      notes: configured
        ? "NASA_EARTHDATA_TOKEN configured — CMR/OPeNDAP queries enabled."
        : "NASA_EARTHDATA_TOKEN not set; rainfall relies on live Open-Meteo Forecast + Copernicus ERA5 Archive.",
    },
  };
}
