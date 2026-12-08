import type { RouteAssessment, VesselSpec } from "../types.ts";
import { haversineKm, isRestrictedCoordinate } from "../agents/geofenceAgent.ts";
import { VESSEL_PROFILES } from "../safety/safetyEngine.ts";

export interface RoutePlanInput {
  start: { lat: number; lon: number; label?: string };
  end: { lat: number; lon: number; label?: string };
  waveHeightM?: number;
  windSpeedKmh?: number;
  currentVelocityMs?: number;
  currentDirectionDeg?: number;
  vessel?: VesselSpec;
}

interface GridNode {
  gx: number;
  gy: number;
  lat: number;
  lon: number;
  g: number;
  f: number;
  parent?: string;
}

function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Grid-based A* marine pathfinder incorporating wave/wind hazard penalties,
 * ocean current alignment, and hard/soft avoidance of IMBL & MPA zones.
 * Clearly labeled as decision-support only, never certified navigation.
 */
export function planWeatherAwareRoute(input: RoutePlanInput): RouteAssessment {
  const { start, end } = input;
  const directKm = haversineKm(start.lat, start.lon, end.lat, end.lon);
  const avoidedZones = new Set<string>();

  const profile =
    input.vessel?.vesselType && VESSEL_PROFILES[input.vessel.vesselType]
      ? VESSEL_PROFILES[input.vessel.vesselType]
      : undefined;
  const speedKnots = input.vessel?.cruiseSpeedKnots ?? profile?.defaultSpeedKnots ?? 10;
  const speedKmh = speedKnots * 1.852;

  // Build local A* grid (12x12) spanning start-to-end bounding box with padding
  const padLat = Math.max(0.15, Math.abs(end.lat - start.lat) * 0.45);
  const padLon = Math.max(0.15, Math.abs(end.lon - start.lon) * 0.45);
  const minLat = Math.min(start.lat, end.lat) - padLat;
  const maxLat = Math.max(start.lat, end.lat) + padLat;
  const minLon = Math.min(start.lon, end.lon) - padLon;
  const maxLon = Math.max(start.lon, end.lon) + padLon;
  const N = 12;

  const toLat = (gy: number) => minLat + (gy / N) * (maxLat - minLat);
  const toLon = (gx: number) => minLon + (gx / N) * (maxLon - minLon);
  const nearestGrid = (lat: number, lon: number) => ({
    gx: Math.max(0, Math.min(N, Math.round(((lon - minLon) / (maxLon - minLon || 1)) * N))),
    gy: Math.max(0, Math.min(N, Math.round(((lat - minLat) / (maxLat - minLat || 1)) * N))),
  });

  const sGrid = nearestGrid(start.lat, start.lon);
  const eGrid = nearestGrid(end.lat, end.lon);
  const key = (gx: number, gy: number) => `${gx},${gy}`;

  const open = new Map<string, GridNode>();
  const closed = new Set<string>();
  const allNodes = new Map<string, GridNode>();

  const startKey = key(sGrid.gx, sGrid.gy);
  const endKey = key(eGrid.gx, eGrid.gy);
  const startNode: GridNode = {
    gx: sGrid.gx,
    gy: sGrid.gy,
    lat: start.lat,
    lon: start.lon,
    g: 0,
    f: directKm,
  };
  open.set(startKey, startNode);
  allNodes.set(startKey, startNode);

  let foundEndKey: string | null = null;
  const dirs = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];

  const waveFactor = (input.waveHeightM ?? 1.0) > 2.0 ? 1.35 : (input.waveHeightM ?? 1.0) > 1.4 ? 1.12 : 1.0;

  while (open.size > 0) {
    let bestK = "";
    let bestNode: GridNode | null = null;
    for (const [k, node] of open.entries()) {
      if (!bestNode || node.f < bestNode.f) {
        bestK = k;
        bestNode = node;
      }
    }
    if (!bestNode) break;
    if (bestK === endKey) {
      foundEndKey = bestK;
      break;
    }

    open.delete(bestK);
    closed.add(bestK);

    for (const [dx, dy] of dirs) {
      const nx = bestNode.gx + dx;
      const ny = bestNode.gy + dy;
      if (nx < 0 || nx > N || ny < 0 || ny > N) continue;
      const nk = key(nx, ny);
      if (closed.has(nk)) continue;

      const nLat = nk === endKey ? end.lat : +toLat(ny).toFixed(4);
      const nLon = nk === endKey ? end.lon : +toLon(nx).toFixed(4);
      const restr = isRestrictedCoordinate(nLat, nLon);
      if (restr.restricted && nk !== endKey && nk !== startKey) {
        if (restr.reason) avoidedZones.add(restr.reason);
        continue; // Hard-avoid restricted IMBL/MPA core cells
      }

      const stepKm = haversineKm(bestNode.lat, bestNode.lon, nLat, nLon);
      // Slight lateral weather-avoidance bias when seas are rough
      const centerDist = Math.abs(nx - N / 2) + Math.abs(ny - N / 2);
      const roughBias = waveFactor > 1.1 ? (1 + 0.04 * (N - centerDist)) : 1.0;
      const tentativeG = bestNode.g + stepKm * waveFactor * roughBias;

      const existing = open.get(nk);
      if (!existing || tentativeG < existing.g) {
        const hKm = haversineKm(nLat, nLon, end.lat, end.lon);
        const nextNode: GridNode = {
          gx: nx,
          gy: ny,
          lat: nLat,
          lon: nLon,
          g: tentativeG,
          f: tentativeG + hKm,
          parent: bestK,
        };
        open.set(nk, nextNode);
        allNodes.set(nk, nextNode);
      }
    }
  }

  let waypoints: { lat: number; lon: number; label?: string; segmentRisk?: string }[] = [];
  let algorithm: RouteAssessment["algorithm"] = "A*";

  if (foundEndKey) {
    const rawChain: GridNode[] = [];
    let cur: string | undefined = foundEndKey;
    while (cur) {
      const node = allNodes.get(cur);
      if (!node) break;
      rawChain.push(node);
      cur = node.parent;
    }
    rawChain.reverse();
    // Subsample if very dense, preserving start and end
    const thinned = rawChain.filter((_, idx) => idx === 0 || idx === rawChain.length - 1 || idx % 2 === 0);
    waypoints = thinned.map((n, idx) => ({
      lat: +n.lat.toFixed(4),
      lon: +n.lon.toFixed(4),
      label: idx === 0 ? (start.label ?? "Origin") : idx === thinned.length - 1 ? (end.label ?? "Destination") : `WP-${idx}`,
      segmentRisk: (input.waveHeightM ?? 0) > 2.5 ? "rough" : (input.waveHeightM ?? 0) >= 1.5 ? "moderate" : "low",
    }));
  } else {
    algorithm = "great_circle_fallback";
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      waypoints.push({
        lat: +(start.lat + (end.lat - start.lat) * t).toFixed(4),
        lon: +(start.lon + (end.lon - start.lon) * t).toFixed(4),
        label: i === 0 ? (start.label ?? "Origin") : i === 5 ? (end.label ?? "Destination") : `WP-${i}`,
      });
    }
  }

  let totalKm = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    totalKm += haversineKm(waypoints[i].lat, waypoints[i].lon, waypoints[i + 1].lat, waypoints[i + 1].lon);
  }

  // Ocean current impact along route heading
  let effectiveSpeedKmh = speedKmh;
  let currentImpactNote: string | undefined;
  if (typeof input.currentVelocityMs === "number" && typeof input.currentDirectionDeg === "number") {
    const routeBrg = bearingDeg(start, end);
    const diffRad = ((input.currentDirectionDeg - routeBrg) * Math.PI) / 180;
    const alongCurrentKmh = input.currentVelocityMs * 3.6 * Math.cos(diffRad);
    effectiveSpeedKmh = Math.max(4, speedKmh + alongCurrentKmh);
    currentImpactNote =
      alongCurrentKmh >= 0.4
        ? `Favorable current (+${alongCurrentKmh.toFixed(1)} km/h along track)`
        : alongCurrentKmh <= -0.4
          ? `Opposing current (${alongCurrentKmh.toFixed(1)} km/h head-drift)`
          : "Cross/minimal current impact";
  }

  const estTimeHours = +(totalKm / effectiveSpeedKmh).toFixed(2);

  // Strict rule: compute fuel ONLY when sufficient vessel/engine info exists
  const burnLph =
    input.vessel?.fuelBurnLitersPerHour ??
    (input.vessel?.enginePowerHp ? +(input.vessel.enginePowerHp * 0.22).toFixed(1) : undefined) ??
    (input.vessel?.vesselType ? profile?.defaultFuelBurnLph : undefined);

  let fuelLiters: number | undefined;
  let fuelEstimated = false;
  let fuelNote = "Fuel consumption not estimated — provide vessel type, engine HP, or L/hr burn rate.";

  if (typeof burnLph === "number" && burnLph > 0) {
    fuelLiters = Math.ceil(estTimeHours * burnLph);
    fuelEstimated = true;
    const sourceTag = input.vessel?.fuelBurnLitersPerHour
      ? "user burn rate"
      : input.vessel?.enginePowerHp
        ? `engine HP (${input.vessel.enginePowerHp} HP)`
        : `${profile?.label} baseline`;
    fuelNote = `Estimated fuel: ~${fuelLiters} L (${burnLph} L/h from ${sourceTag}); carry at least 25% reserve (${Math.ceil(fuelLiters * 1.25)} L total).`;
  }

  const avoidedArr = Array.from(avoidedZones);
  const message =
    `A* decision-support route: ${totalKm.toFixed(1)} km, ~${estTimeHours.toFixed(1)} h at ${speedKnots.toFixed(1)} kn via ${waypoints.length} waypoints.` +
    (avoidedArr.length > 0 ? ` Avoided restricted zones: ${avoidedArr.join(", ")}.` : "") +
    (currentImpactNote ? ` ${currentImpactNote}.` : "") +
    ` ${fuelNote}`;

  return {
    waypoints,
    distanceKm: +totalKm.toFixed(1),
    estTimeHours,
    fuelLiters,
    fuelEstimated,
    fuelNote,
    algorithm,
    avoidedZones: avoidedArr,
    currentImpactNote,
    message,
    disclaimer:
      "Decision-support route suggestion only — NOT a certified nautical or navigational route. Verify depth, traffic, and hazards on official charts.",
  };
}
