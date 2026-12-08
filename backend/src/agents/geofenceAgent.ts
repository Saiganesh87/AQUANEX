import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DataProvenance, GeospatialData, HarbourInfo, QueryState } from "../types.ts";

type Alert = NonNullable<QueryState["geofenceAlerts"]>[number];
export interface LatLon { lat: number; lon: number; }

export function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function distToSegmentKm(p: LatLon, a: LatLon, b: LatLon): number {
  const kx = 111.32 * Math.cos(((p.lat + a.lat) / 2) * (Math.PI / 180));
  const ky = 110.57;
  const px = p.lon * kx, py = p.lat * ky;
  const ax = a.lon * kx, ay = a.lat * ky;
  const bx = b.lon * kx, by = b.lat * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.sqrt((px - cx) ** 2 + (py - cy) ** 2);
}

export function pointInPolygon(p: LatLon, poly: LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lon, yi = poly[i].lat;
    const xj = poly[j].lon, yj = poly[j].lat;
    const intersect = yi > p.lat !== yj > p.lat &&
      p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface BoundariesFile {
  version?: string;
  source?: string;
  imblSegments: { id: string; name: string; points: LatLon[]; dangerWithinKm: number }[];
  protectedAreas: { id: string; name: string; alertLevel: "warning" | "danger" | "info"; polygon: LatLon[]; message: string }[];
}

interface HarboursFile {
  source: string;
  harbours: HarbourInfo[];
}

let cachedBoundaries: BoundariesFile | null = null;
export function loadBoundaries(): BoundariesFile {
  if (cachedBoundaries) return cachedBoundaries;
  const dir = dirname(fileURLToPath(import.meta.url));
  const raw = readFileSync(join(dir, "..", "data", "maritime_boundaries.json"), "utf-8");
  cachedBoundaries = JSON.parse(raw) as BoundariesFile;
  return cachedBoundaries;
}

let cachedHarbours: HarbourInfo[] | null = null;
export function loadHarbours(): HarbourInfo[] {
  if (cachedHarbours) return cachedHarbours;
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "..", "data", "harbours.json"), "utf-8");
    cachedHarbours = (JSON.parse(raw) as HarboursFile).harbours;
  } catch {
    cachedHarbours = [];
  }
  return cachedHarbours;
}

export function getNearestHarbours(lat: number, lon: number, limit = 4): HarbourInfo[] {
  return loadHarbours()
    .map((h) => ({
      ...h,
      distanceKm: +(haversineKm(lat, lon, h.lat, h.lon)).toFixed(1),
    }))
    .sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999))
    .slice(0, limit);
}

/** Checks if a coordinate falls inside a high-risk IMBL buffer or strict no-take MPA. */
export function isRestrictedCoordinate(lat: number, lon: number): { restricted: boolean; reason?: string } {
  const bounds = loadBoundaries();
  const p = { lat, lon };
  for (const seg of bounds.imblSegments) {
    for (let i = 0; i < seg.points.length - 1; i++) {
      const d = distToSegmentKm(p, seg.points[i], seg.points[i + 1]);
      if (d <= seg.dangerWithinKm * 0.6) {
        return { restricted: true, reason: `IMBL buffer (${seg.name})` };
      }
    }
  }
  for (const mpa of bounds.protectedAreas) {
    if (mpa.alertLevel === "danger" && pointInPolygon(p, mpa.polygon)) {
      return { restricted: true, reason: mpa.name };
    }
  }
  return { restricted: false };
}

export async function getGeospatialContext(region: QueryState["region"]): Promise<GeospatialData> {
  const bounds = loadBoundaries();
  const p: LatLon = { lat: region.lat, lon: region.lon };
  const restrictedZones: GeospatialData["restrictedZones"] = [];
  let minImblKm = Infinity;

  for (const seg of bounds.imblSegments) {
    let minD = Infinity;
    for (let i = 0; i < seg.points.length - 1; i++) {
      minD = Math.min(minD, distToSegmentKm(p, seg.points[i], seg.points[i + 1]));
    }
    minImblKm = Math.min(minImblKm, minD);
    if (minD <= seg.dangerWithinKm) {
      restrictedZones.push({
        id: seg.id,
        name: seg.name,
        type: "IMBL",
        alertLevel: "danger",
        distanceKm: +minD.toFixed(1),
        inside: true,
        message: `You are ~${minD.toFixed(1)} km from the ${seg.name} (${seg.id}). Do not cross — legal and safety risk.`,
      });
    } else if (minD <= seg.dangerWithinKm * 2) {
      restrictedZones.push({
        id: seg.id,
        name: seg.name,
        type: "IMBL",
        alertLevel: "warning",
        distanceKm: +minD.toFixed(1),
        inside: false,
        message: `You are ~${minD.toFixed(1)} km from the ${seg.name}. Stay on the Indian side and monitor your heading.`,
      });
    }
  }

  for (const mpa of bounds.protectedAreas) {
    if (pointInPolygon(p, mpa.polygon)) {
      restrictedZones.push({
        id: mpa.id,
        name: mpa.name,
        type: "MPA",
        alertLevel: mpa.alertLevel,
        inside: true,
        message: mpa.message,
      });
    }
  }

  const nearestHarbours = getNearestHarbours(region.lat, region.lon, 4);
  const nearestHarbourDist = nearestHarbours[0]?.distanceKm ?? 5;
  // Rough Indian continental shelf depth indicator (not bathymetric survey!)
  const approxBathymetryM = Math.round(Math.min(2500, Math.max(8, nearestHarbourDist * 2.2)));

  const provenance: DataProvenance[] = [
    {
      provider: "AQUANEX Geospatial Registry",
      dataset: "Representative Indian IMBL, MPA & Fishing Harbour Directory",
      dataKind: "advisory",
      isOfficial: false,
      fetchedAt: new Date().toISOString(),
      notes: "Approximate decision-support boundaries; NOT legally authoritative navigation charts.",
    },
  ];

  return {
    nearestHarbours,
    imblProximityKm: Number.isFinite(minImblKm) ? +minImblKm.toFixed(1) : undefined,
    approxBathymetryM,
    restrictedZones,
    chartDisclaimer:
      "Approximate geographical data for decision support only — never use as legally authoritative navigation charts (ECDIS/NHO).",
    provenance,
  };
}

export async function checkGeofence(region: QueryState["region"]): Promise<QueryState["geofenceAlerts"]> {
  console.log(`[geofenceAgent] Checking boundaries for ${region.name} (${region.lat}, ${region.lon})...`);
  const alerts: Alert[] = [];
  try {
    const geo = await getGeospatialContext(region);
    for (const z of geo.restrictedZones) {
      alerts.push({
        zoneName: z.name,
        alertLevel: z.alertLevel,
        message: z.message,
      });
    }
  } catch (err) {
    console.error("[geofenceAgent] boundaries check failed:", err);
  }
  return alerts;
}
