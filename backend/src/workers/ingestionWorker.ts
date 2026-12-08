import type { OfficialWarning, Region } from "../types.ts";
import { fetchCycloneAndOfficialWarnings } from "../providers/cycloneAndImdProvider.ts";
import { fetchOpenMeteoMarine, fetchOpenMeteoRainfall, fetchOpenMeteoWeather } from "../providers/openMeteoProvider.ts";
import { cacheSet } from "../db/cache.ts";

export interface StoredAlert extends OfficialWarning {
  regionLat: number;
  regionLon: number;
  firstSeenAt: string;
  lastSeenAt: string;
  expired: boolean;
}

const alertStore = new Map<string, StoredAlert>();
const MAX_ALERT_HISTORY = 200;

let workerTimer: NodeJS.Timeout | null = null;
let lastIngestionRunAt: string | null = null;
let ingestionRunCount = 0;

const MONITORED_COASTAL_HUBS: Region[] = [
  { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 },
  { name: "Chennai", lat: 13.0827, lon: 80.2707 },
  { name: "Kochi", lat: 9.9312, lon: 76.2673 },
  { name: "Paradip", lat: 20.2659, lon: 86.6408 },
  { name: "Veraval", lat: 20.9077, lon: 70.3679 },
];

export function recordAlertsWithDeduplication(warnings: OfficialWarning[], region: Region): OfficialWarning[] {
  const now = new Date();
  const nowIso = now.toISOString();
  const fresh: OfficialWarning[] = [];

  for (const w of warnings) {
    const dedupKey = `${w.id}::${region.name}`;
    const isExpired = w.validUntil ? Date.parse(w.validUntil) < now.getTime() : false;
    const existing = alertStore.get(dedupKey);
    if (!existing) {
      alertStore.set(dedupKey, {
        ...w,
        regionLat: region.lat,
        regionLon: region.lon,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        expired: isExpired,
      });
      if (!isExpired) fresh.push(w);
    } else {
      existing.lastSeenAt = nowIso;
      existing.expired = isExpired;
    }
  }

  // Expire stale warnings older than 12h if validUntil not set
  for (const [k, item] of alertStore.entries()) {
    if (item.validUntil && Date.parse(item.validUntil) < now.getTime()) {
      item.expired = true;
    } else if (!item.validUntil && now.getTime() - Date.parse(item.lastSeenAt) > 12 * 3600_000) {
      item.expired = true;
    }
    if (alertStore.size > MAX_ALERT_HISTORY) {
      alertStore.delete(k);
    }
  }

  return fresh;
}

export function getAlertHistory(includeExpired = true): StoredAlert[] {
  const items = Array.from(alertStore.values());
  const filtered = includeExpired ? items : items.filter((a) => !a.expired);
  return filtered.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
}

export async function runIngestionCycle(hubs: Region[] = MONITORED_COASTAL_HUBS.slice(0, 2)): Promise<void> {
  for (const hub of hubs) {
    try {
      const [wx, marine, rain] = await Promise.all([
        fetchOpenMeteoWeather(hub.lat, hub.lon),
        fetchOpenMeteoMarine(hub.lat, hub.lon),
        fetchOpenMeteoRainfall(hub.lat, hub.lon),
      ]);
      if (wx) await cacheSet(`wx:${hub.lat.toFixed(2)}:${hub.lon.toFixed(2)}`, wx, 600);
      if (marine) await cacheSet(`marine:${hub.lat.toFixed(2)}:${hub.lon.toFixed(2)}`, marine, 600);
      if (rain) await cacheSet(`rain:${hub.lat.toFixed(2)}:${hub.lon.toFixed(2)}`, rain, 600);

      const cycloneData = await fetchCycloneAndOfficialWarnings(hub, {
        windSpeedKmh: wx?.current.windSpeedKmh,
        windGustsKmh: wx?.current.windGustsKmh,
        waveHeightM: marine?.waveHeightM,
        next24hRainMm: rain?.forecast.next24hTotalMm,
        lightningRisk: wx?.current.lightningRisk,
      });
      recordAlertsWithDeduplication(
        [...cycloneData.officialWarnings, ...cycloneData.modelDerivedAdvisories],
        hub,
      );
    } catch {
      // Keep worker resilient
    }
  }
  lastIngestionRunAt = new Date().toISOString();
  ingestionRunCount++;
}

export function startBackgroundIngestionWorker(intervalMs = 5 * 60_000): void {
  if (workerTimer) return;
  // Delay initial background run slightly so startup stays instant
  setTimeout(() => {
    void runIngestionCycle();
  }, 1500);
  workerTimer = setInterval(() => {
    void runIngestionCycle();
  }, intervalMs);
  workerTimer.unref();
}

export function getIngestionStats(): {
  running: boolean;
  lastRunAt: string | null;
  runCount: number;
  activeAlertsCount: number;
  totalHistoryCount: number;
} {
  const all = Array.from(alertStore.values());
  return {
    running: workerTimer !== null,
    lastRunAt: lastIngestionRunAt,
    runCount: ingestionRunCount,
    activeAlertsCount: all.filter((a) => !a.expired).length,
    totalHistoryCount: all.length,
  };
}
