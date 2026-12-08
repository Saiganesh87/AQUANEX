import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CycloneAndDisasterData, CycloneSystem, DataProvenance, OfficialWarning, Region } from "../types.ts";
import { fetchJsonWithRetry, fetchTextWithRetry, sanitizeExternalText } from "./httpClient.ts";

// North Indian Ocean + surrounding maritime basin bounding box
function inIndianOceanBasin(lat: number, lon: number): boolean {
  return lat >= -5 && lat <= 30 && lon >= 45 && lon <= 105;
}

function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface ImdBulletinRecord {
  region: Region;
  bulletin: {
    issuer: string;
    type: string;
    validFrom: string;
    validTo: string;
    issuedAt: string;
    wind: string;
    weather: string;
    seaCondition: string;
    portSignal: string;
    warning: string;
  };
  waveHeightM: number;
  windSpeedKmh: number;
  alerts: string[];
  fetchedAt: string;
  waveHeightMaxM?: number;
  tide?: {
    nextHighTide: string;
    highTideHeightM: number;
    nextLowTide: string;
    lowTideHeightM: number;
    derivation?: string;
  };
}

export function loadCachedImdBulletin(): ImdBulletinRecord | null {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "..", "data", "imd_weather.json"), "utf-8");
    return JSON.parse(raw) as ImdBulletinRecord;
  } catch {
    return null;
  }
}

/**
 * Fetches live official Tropical Cyclone alerts from GDACS (aggregating JTWC/RSMC/IMD)
 * and combines with official IMD coastal bulletin warnings.
 * Never fabricates official alerts; clearly distinguishes official warnings from model-derived advisories.
 */
export async function fetchCycloneAndOfficialWarnings(
  region: Region,
  modelMetrics?: { windSpeedKmh?: number; windGustsKmh?: number; waveHeightM?: number; next24hRainMm?: number; lightningRisk?: string },
): Promise<CycloneAndDisasterData> {
  const activeCyclones: CycloneSystem[] = [];
  const officialWarnings: OfficialWarning[] = [];
  const modelDerivedAdvisories: OfficialWarning[] = [];
  const provenance: DataProvenance[] = [];

  // 1. Live GDACS Tropical Cyclone feed (official multi-agency feed)
  const gdacsUrl = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&alertlevel=Green;Orange;Red";
  try {
    const res = await fetchJsonWithRetry<any>("gdacs-cyclone", gdacsUrl, { timeoutMs: 7000, retries: 0 });
    const features = Array.isArray(res?.features) ? res.features : [];
    for (const f of features) {
      const coords = f?.geometry?.coordinates;
      const props = f?.properties ?? {};
      const lon = Array.isArray(coords) ? Number(coords[0]) : Number.NaN;
      const lat = Array.isArray(coords) ? Number(coords[1]) : Number.NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inIndianOceanBasin(lat, lon)) continue;

      const name = sanitizeExternalText(props.name || props.eventname || "Unnamed Tropical System", 80);
      const alertLevel = sanitizeExternalText(props.alertlevel || "Green", 20);
      const maxWind = Number(props.severitydata?.severity ?? 0);
      const issuedAt = typeof props.fromdate === "string" ? props.fromdate : new Date().toISOString();
      const validUntil = typeof props.todate === "string" ? props.todate : undefined;

      const cyc: CycloneSystem = {
        id: String(props.eventid ?? `${lat}-${lon}`),
        name,
        basin: lon >= 77 ? "Bay of Bengal" : "Arabian Sea",
        category: sanitizeExternalText(props.severitydata?.severitytext || alertLevel, 60),
        lat,
        lon,
        maxWindKmh: Number.isFinite(maxWind) && maxWind > 0 ? maxWind : 0,
        issuedAt,
        validUntil,
        source: "GDACS / RSMC Tropical Cyclone Feed",
        isOfficial: true,
      };
      activeCyclones.push(cyc);

      const distKm = Math.round(haversineKm(region.lat, region.lon, lat, lon));
      if (distKm <= 1200) {
        officialWarnings.push({
          id: `GDACS-TC-${cyc.id}`,
          type: "cyclone",
          severity: alertLevel.toLowerCase() === "red" ? "critical" : alertLevel.toLowerCase() === "orange" ? "warning" : "watch",
          title: `Active Cyclone System: ${name} (~${distKm} km away)`,
          description: `${cyc.category} in ${cyc.basin} at (${lat.toFixed(2)}, ${lon.toFixed(2)}). Verify RSMC/IMD cyclone bulletin before sailing.`,
          issuer: "GDACS / RSMC Official Feed",
          isOfficial: true,
          issuedAt,
          validUntil,
          regionName: region.name,
        });
      }
    }
    provenance.push({
      provider: "GDACS",
      dataset: "Global Tropical Cyclone Event Feed",
      sourceUrl: "https://www.gdacs.org/",
      license: "Public Humanitarian Data",
      dataKind: "advisory",
      isOfficial: true,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    provenance.push({
      provider: "GDACS",
      dataset: "Global Tropical Cyclone Event Feed (unreachable)",
      sourceUrl: "https://www.gdacs.org/",
      dataKind: "cache_fallback",
      isOfficial: true,
      fetchedAt: new Date().toISOString(),
      notes: "Live GDACS feed unreachable — cannot confirm absence of newly formed systems outside cached IMD bulletin.",
    });
  }

  // 2. Optional live IMD RSS feed if configured, plus pre-fetched official IMD coastal bulletin
  const imdFeedUrl = process.env.IMD_BULLETIN_RSS_URL;
  if (imdFeedUrl) {
    try {
      const xml = await fetchTextWithRetry("imd-rss", imdFeedUrl, { timeoutMs: 6000, retries: 0 });
      const items = [...xml.matchAll(/<title>([\s\S]*?)<\/title>/gi)].slice(1, 6);
      for (const m of items) {
        const title = sanitizeExternalText(m[1], 140);
        if (/cyclone|depression|warning|squall|heavy rain/i.test(title)) {
          officialWarnings.push({
            id: `IMD-RSS-${officialWarnings.length + 1}`,
            type: /cyclone|depression/i.test(title) ? "cyclone" : /rain/i.test(title) ? "heavy_rain" : "severe_wind",
            severity: "warning",
            title,
            description: "Official IMD RSS bulletin item.",
            issuer: "India Meteorological Department (IMD)",
            isOfficial: true,
            issuedAt: new Date().toISOString(),
            regionName: region.name,
          });
        }
      }
    } catch {
      // Fall through to cached IMD bulletin
    }
  }

  const cachedImd = loadCachedImdBulletin();
  if (cachedImd) {
    const b = cachedImd.bulletin;
    const isWarningActive = b.warning && b.warning !== "NIL";
    if (isWarningActive) {
      officialWarnings.push({
        id: `IMD-BULLETIN-${b.issuedAt}`,
        type: /cyclon|depression/i.test(b.warning) ? "cyclone" : "severe_wind",
        severity: /cyclon|red/i.test(b.warning) ? "critical" : "warning",
        title: `Official IMD Bulletin Warning: ${sanitizeExternalText(b.warning, 120)}`,
        description: `Sea state: ${b.seaCondition}. Wind: ${b.wind}. Port signal: ${b.portSignal}.`,
        issuer: b.issuer,
        isOfficial: true,
        issuedAt: b.issuedAt,
        validUntil: b.validTo,
        regionName: cachedImd.region.name,
      });
    }
    provenance.push({
      provider: "IMD",
      dataset: `${b.issuer} ${b.type}`,
      sourceUrl: "https://mausam.imd.gov.in/",
      dataKind: "advisory",
      isOfficial: true,
      fetchedAt: cachedImd.fetchedAt,
      validFrom: b.validFrom,
      validTo: b.validTo,
      notes: isWarningActive ? "Active official warning" : "Cached bulletin indicates Warning NIL; verify latest IMD release.",
    });
  }

  // 3. Model-derived advisories (NEVER labeled as official IMD warnings)
  if (modelMetrics) {
    if ((modelMetrics.windGustsKmh ?? 0) >= 55 || (modelMetrics.windSpeedKmh ?? 0) >= 45) {
      modelDerivedAdvisories.push({
        id: "MODEL-WIND-ADVISORY",
        type: "severe_wind",
        severity: (modelMetrics.windSpeedKmh ?? 0) >= 62 ? "critical" : "warning",
        title: "Model-Derived Strong Wind Advisory",
        description: `Forecast wind ${modelMetrics.windSpeedKmh ?? "?"} km/h (gusts ${modelMetrics.windGustsKmh ?? "?"} km/h) exceeds small-craft caution thresholds.`,
        issuer: "AQUANEX NWP Model Monitor (Open-Meteo — Non-Official)",
        isOfficial: false,
        issuedAt: new Date().toISOString(),
        regionName: region.name,
      });
    }
    if ((modelMetrics.waveHeightM ?? 0) > 2.5) {
      modelDerivedAdvisories.push({
        id: "MODEL-WAVE-ADVISORY",
        type: "high_wave",
        severity: "warning",
        title: "Model-Derived High Wave Advisory",
        description: `Forecast significant wave height ${modelMetrics.waveHeightM} m exceeds 2.5 m rough-sea threshold.`,
        issuer: "AQUANEX Marine Model Monitor (Open-Meteo — Non-Official)",
        isOfficial: false,
        issuedAt: new Date().toISOString(),
        regionName: region.name,
      });
    }
    if ((modelMetrics.next24hRainMm ?? 0) >= 64.5) {
      modelDerivedAdvisories.push({
        id: "MODEL-RAIN-ADVISORY",
        type: "heavy_rain",
        severity: "warning",
        title: "Model-Derived Heavy Rainfall Advisory",
        description: `24h forecast precipitation ${modelMetrics.next24hRainMm} mm meets IMD heavy rainfall (>=64.5 mm) criterion.`,
        issuer: "AQUANEX Rainfall Monitor (Open-Meteo — Non-Official)",
        isOfficial: false,
        issuedAt: new Date().toISOString(),
        regionName: region.name,
      });
    }
    if (modelMetrics.lightningRisk === "high") {
      modelDerivedAdvisories.push({
        id: "MODEL-THUNDER-ADVISORY",
        type: "thunderstorm",
        severity: "warning",
        title: "Model-Derived Thunderstorm & Lightning Risk",
        description: "High convective instability / thunderstorm WMO code detected in forecast.",
        issuer: "AQUANEX Convective Monitor (Open-Meteo — Non-Official)",
        isOfficial: false,
        issuedAt: new Date().toISOString(),
        regionName: region.name,
      });
    }
  }

  const hasOfficialCycloneAlert =
    activeCyclones.length > 0 || officialWarnings.some((w) => w.type === "cyclone");

  return {
    activeCyclones,
    officialWarnings,
    modelDerivedAdvisories,
    hasOfficialCycloneAlert,
    provenance,
  };
}
