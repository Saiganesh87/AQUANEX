import type { DataProvenance } from "../types.ts";
import { fetchJsonWithRetry, finiteOrUndefined } from "./httpClient.ts";

export interface NoaaSatelliteReading {
  sstCelsius?: number;
  chlorophyllMgM3?: number;
  sstTimestamp?: string;
  chlorophyllTimestamp?: string;
  provenance: DataProvenance[];
}

/**
 * Fetches near-real-time satellite SST (JPL MUR L4) and Chlorophyll-a (MODIS Aqua 8-day)
 * from NOAA CoastWatch ERDDAP. Returns null values cleanly on cloud masking or offline mode.
 */
export async function fetchNoaaCoastWatch(lat: number, lon: number): Promise<NoaaSatelliteReading> {
  const provenance: DataProvenance[] = [];
  let sstCelsius: number | undefined;
  let chlorophyllMgM3: number | undefined;
  let sstTimestamp: string | undefined;
  let chlorophyllTimestamp: string | undefined;

  const latFixed = lat.toFixed(2);
  const lonFixed = lon.toFixed(2);

  // 1. NOAA CoastWatch JPL MUR SST (0.01 deg resolution)
  const sstUrl = `https://coastwatch.pfeg.noaa.gov/erddap/griddap/jplMURSST41.json?analysed_sst[(last)][(${latFixed}):1:(${latFixed})][(${lonFixed}):1:(${lonFixed})]`;
  try {
    const res = await fetchJsonWithRetry<any>("noaa-erddap-sst", sstUrl, { timeoutMs: 6500, retries: 0 });
    const row = res?.table?.rows?.[0];
    if (Array.isArray(row) && row.length >= 4) {
      sstTimestamp = typeof row[0] === "string" ? row[0] : undefined;
      const val = finiteOrUndefined(row[3]);
      if (val !== undefined) {
        sstCelsius = +val.toFixed(2);
        provenance.push({
          provider: "NOAA CoastWatch ERDDAP",
          dataset: "JPL MUR L4 Multi-sensor SST (jplMURSST41)",
          sourceUrl: "https://coastwatch.pfeg.noaa.gov/erddap/",
          license: "U.S. Government Public Domain",
          dataKind: "observation",
          isOfficial: true,
          fetchedAt: new Date().toISOString(),
          validFrom: sstTimestamp,
          spatialResolution: "0.01° (~1 km)",
        });
      }
    }
  } catch {
    // ERDDAP unavailable or offline — do not fabricate.
  }

  // 2. NOAA CoastWatch MODIS Aqua Chlorophyll-a (8-day composite)
  const chlUrl = `https://coastwatch.pfeg.noaa.gov/erddap/griddap/erdMH1chla8day.json?chlorophyll[(last)][(${latFixed}):1:(${latFixed})][(${lonFixed}):1:(${lonFixed})]`;
  try {
    const res = await fetchJsonWithRetry<any>("noaa-erddap-chl", chlUrl, { timeoutMs: 6500, retries: 0 });
    const row = res?.table?.rows?.[0];
    if (Array.isArray(row) && row.length >= 4) {
      chlorophyllTimestamp = typeof row[0] === "string" ? row[0] : undefined;
      const val = finiteOrUndefined(row[3]);
      if (val !== undefined && val > 0) {
        chlorophyllMgM3 = +val.toFixed(3);
        provenance.push({
          provider: "NOAA CoastWatch ERDDAP",
          dataset: "MODIS Aqua Chlorophyll-a 8-Day Composite (erdMH1chla8day)",
          sourceUrl: "https://coastwatch.pfeg.noaa.gov/erddap/",
          license: "U.S. Government Public Domain",
          dataKind: "observation",
          isOfficial: true,
          fetchedAt: new Date().toISOString(),
          validFrom: chlorophyllTimestamp,
          spatialResolution: "4 km",
          notes: "Cloud-masked pixels return null; chlorophyll alone does not guarantee fish catch.",
        });
      }
    }
  } catch {
    // Cloud masked or offline.
  }

  return { sstCelsius, chlorophyllMgM3, sstTimestamp, chlorophyllTimestamp, provenance };
}
