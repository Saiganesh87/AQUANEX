import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DataProvenance, FisheriesIntelligenceData, Region } from "../types.ts";
import { haversineKm } from "./geofenceAgent.ts";
import { expiryNote, stalenessNote } from "./cacheUtils.ts";

interface SectorZone {
  id: string;
  lat: number;
  lon: number;
  depthM: number;
  bearingFromShore: string;
}

interface SectorCache {
  sector: string;
  landingCentre: Region;
  advisoryDate: string;
  validUpto: string;
  zones: SectorZone[];
  sstCelsius: number;
  chlorophyll: number;
  source: string;
  fetchedAt: string;
}

interface HistorySnap {
  sector: string;
  date: string;
  sstCelsius: number;
  chlorophyll: number;
}

export function evaluateSeasonalBan(lat: number, lon: number, atDate = new Date()): FisheriesIntelligenceData["seasonalBan"] {
  // Approximate coast classification for Indian peninsular coastline
  const isIsland = (lon > 90 && lat < 15) || (lon < 74 && lat < 12.5);
  const coast: "East Coast" | "West Coast" | "Island Territories" = isIsland
    ? "Island Territories"
    : lon >= 77.55
      ? "East Coast"
      : "West Coast";

  const m = atDate.getUTCMonth() + 1;
  const d = atDate.getUTCDate();
  const mmdd = m * 100 + d;

  if (coast === "East Coast") {
    const isActive = mmdd >= 415 && mmdd <= 614;
    return {
      isActive,
      coast,
      banWindow: "April 15 – June 14 (61 days)",
      appliesTo: "Mechanized fishing vessels & motorized craft (>10 HP / OBM rules vary by state MFRA); traditional non-motorized craft generally exempt.",
      source: "Department of Fisheries, Govt. of India / East Coast State MFRAs",
    };
  }
  if (coast === "West Coast") {
    const isActive = mmdd >= 601 && mmdd <= 731;
    return {
      isActive,
      coast,
      banWindow: "June 1 – July 31 (61 days)",
      appliesTo: "Mechanized fishing vessels along West Coast states (Kerala, Karnataka, Goa, Maharashtra, Gujarat) during SW monsoon spawning season.",
      source: "Department of Fisheries, Govt. of India / West Coast State MFRAs",
    };
  }
  return {
    isActive: mmdd >= 415 && mmdd <= 531,
    coast: "Island Territories",
    banWindow: "April 15 – May 31 (varies by UT Fisheries Notification)",
    appliesTo: "Mechanized vessels under Andaman & Nicobar / Lakshadweep Marine Fishing Regulations.",
    source: "UT Fisheries Department Regulations",
  };
}

function loadAllSectors(): SectorCache[] {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "..", "data", "incois_pfz_sectors.json"), "utf-8");
    const parsed = JSON.parse(raw) as { sectors?: SectorCache[] };
    return Array.isArray(parsed.sectors) ? parsed.sectors : [];
  } catch {
    return [];
  }
}

function loadHistory(): HistorySnap[] {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "..", "data", "productivity_history.json"), "utf-8");
    const parsed = JSON.parse(raw) as { snapshots?: HistorySnap[] };
    return Array.isArray(parsed.snapshots) ? parsed.snapshots : [];
  } catch {
    return [];
  }
}

export async function getFisheriesIntelligence(region: Region, atDate = new Date()): Promise<FisheriesIntelligenceData> {
  const sectors = loadAllSectors();
  const best = sectors.reduce<{ sector: SectorCache; dist: number } | null>((acc, s) => {
    const d = haversineKm(region.lat, region.lon, s.landingCentre.lat, s.landingCentre.lon);
    if (!acc || d < acc.dist) return { sector: s, dist: d };
    return acc;
  }, null);

  const chosen: SectorCache = best?.sector ?? {
    sector: "NORTH ANDHRA PRADESH",
    landingCentre: { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 },
    advisoryDate: "2026-09-07",
    validUpto: "2026-09-08",
    zones: [{ id: "PFZ-NAP-01", lat: 17.62, lon: 83.38, depthM: 45, bearingFromShore: "SE of Visakhapatnam" }],
    sstCelsius: 28.6,
    chlorophyll: 1.1,
    source: "INCOIS PFZ embedded fallback",
    fetchedAt: new Date().toISOString(),
  };

  const pfzZones = chosen.zones
    .map((z) => ({
      id: z.id,
      lat: z.lat,
      lon: z.lon,
      distanceKm: +(haversineKm(region.lat, region.lon, z.lat, z.lon)).toFixed(1),
      depthM: z.depthM,
      bearingFromShore: z.bearingFromShore,
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm);

  const seasonalBan = evaluateSeasonalBan(region.lat, region.lon, atDate);
  const history = loadHistory().filter((h) => h.sector.toLowerCase() === chosen.sector.toLowerCase());
  const stale = stalenessNote(chosen.fetchedAt);
  const expired = expiryNote(chosen.validUpto);

  const advisories: string[] = [];
  if (seasonalBan.isActive) {
    advisories.push(`Seasonal fishing ban active (${seasonalBan.coast}: ${seasonalBan.banWindow}).`);
  }
  if ((best?.dist ?? 0) > 300) {
    advisories.push(`Selected coordinates are ~${Math.round(best?.dist ?? 0)} km from the nearest cached INCOIS sector (${chosen.sector}).`);
  }
  if (expired) advisories.push(`Cached PFZ ${expired} — cross-check INCOIS WebGIS for today's cloud-free advisory.`);
  if (stale) advisories.push(`PFZ cache status: ${stale}.`);

  const provenance: DataProvenance[] = [
    {
      provider: "INCOIS (Cached Sector Advisory)",
      dataset: `PFZ Advisory — ${chosen.sector}`,
      sourceUrl: "https://incois.gov.in/MarineFisheries/PfzAdvisory",
      license: "Government of India Public Advisory",
      dataKind: "advisory",
      isOfficial: true,
      fetchedAt: chosen.fetchedAt,
      validFrom: chosen.advisoryDate,
      validTo: chosen.validUpto,
      notes: advisories.join(" ") || "Representative sector advisory coordinates.",
    },
  ];

  return {
    sector: chosen.sector,
    landingCentre: chosen.landingCentre,
    advisoryDate: chosen.advisoryDate,
    validUpto: chosen.validUpto,
    pfzZones,
    seasonalBan,
    historicalTrend: history.map((h) => ({
      date: h.date,
      sstCelsius: h.sstCelsius,
      chlorophyll: h.chlorophyll,
    })),
    advisories,
    scientificNote:
      "Elevated chlorophyll-a indicates phytoplankton bloom and potential forage-fish aggregation at thermal/ocean-colour fronts, but chlorophyll concentration alone does NOT guarantee fish availability (dissolved oxygen, thermocline depth, gear selectivity, and currents also govern catch).",
    provenance,
  };
}
