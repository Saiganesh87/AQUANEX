import type { QueryState } from "../types.ts";
import { planWeatherAwareRoute } from "../routing/marineRouter.ts";

export async function optimizeRoute(
  region: QueryState["region"],
  marineData: QueryState["marineData"] | undefined,
  weatherRisk: QueryState["weatherRisk"] | undefined,
): Promise<QueryState["routeOptimization"] | undefined> {
  if (!marineData || marineData.pfzZones.length === 0) {
    return undefined;
  }

  console.log(`[routeAgent] Calculating A* weather-aware route from ${region.name} to nearest PFZ...`);
  const pfz = marineData.pfzZones[0];
  const assessment = planWeatherAwareRoute({
    start: { lat: region.lat, lon: region.lon, label: region.name },
    end: { lat: pfz.lat, lon: pfz.lon, label: "Nearest PFZ" },
    waveHeightM: weatherRisk?.waveHeightM,
    windSpeedKmh: weatherRisk?.windSpeedKmh,
    vessel: { vesselType: "motorized_frp_obm" },
  });

  return {
    waypoints: assessment.waypoints.map((w) => ({ lat: w.lat, lon: w.lon })),
    distanceKm: assessment.distanceKm,
    estTimeHours: assessment.estTimeHours,
    message: `${assessment.message} (${assessment.disclaimer})`,
  };
}
