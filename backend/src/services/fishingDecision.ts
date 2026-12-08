import type {
  CycloneAndDisasterData,
  DataProvenance,
  DeterministicSafetyAssessment,
  FisheriesIntelligenceData,
  FishingPlan,
  GeospatialData,
  OceanographicData,
  RainfallData,
  RouteAssessment,
  VesselType,
  WeatherData,
} from "../types.ts";
import { fetchOpenMeteoMarine, fetchOpenMeteoRainfall, fetchOpenMeteoWeather } from "../providers/openMeteoProvider.ts";
import { fetchNoaaCoastWatch } from "../providers/noaaErddapProvider.ts";
import { fetchCycloneAndOfficialWarnings, loadCachedImdBulletin } from "../providers/cycloneAndImdProvider.ts";
import { getFisheriesIntelligence } from "../agents/fisheriesIntelligence.ts";
import { getGeospatialContext } from "../agents/geofenceAgent.ts";
import { evaluateMaritimeSafety } from "../safety/safetyEngine.ts";
import { planWeatherAwareRoute } from "../routing/marineRouter.ts";
import { persistFishingPlan } from "../db/client.ts";

export interface FullFishingDecisionReport {
  plan: FishingPlan;
  assessments: {
    weatherAssessment: string;
    marineConditionAssessment: string;
    rainfallAssessment: string;
    windAndWaveAssessment: string;
    officialWarningAssessment: string;
    geographicalRestrictionAssessment: string;
    vesselCompatibilityAssessment: string;
    routeAssessmentSummary: string;
    fuelEstimationAssessment: string;
    dataCompletenessAndConfidence: string;
  };
  safety: DeterministicSafetyAssessment;
  route?: RouteAssessment;
  weather?: WeatherData;
  oceanographic?: OceanographicData;
  rainfall?: RainfallData;
  cyclone?: CycloneAndDisasterData;
  fisheries: FisheriesIntelligenceData;
  geospatial: GeospatialData;
  provenance: DataProvenance[];
  evaluatedAt: string;
}

export function extractFishingPlanFromQuery(query: string, defaultOrigin: { name: string; lat: number; lon: number }): {
  plan: Partial<FishingPlan>;
  missingFields: string[];
} {
  const lower = query.toLowerCase();
  let vesselType: VesselType | undefined;
  if (/catamaran|non.?motorized|row.?boat|country.?craft|teppa|kattumaram/i.test(lower)) {
    vesselType = "non_motorized_catamaran";
  } else if (/frp|outboard|obm|fiberglass|small.?boat/i.test(lower)) {
    vesselType = "motorized_frp_obm";
  } else if (/trawler|mechanized|gillnet|purse.?seine|sona/i.test(lower)) {
    vesselType = "mechanized_trawler";
  } else if (/deep.?sea|longliner|tuna|ship/i.test(lower)) {
    vesselType = "deep_sea_liner";
  }

  const durMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)/);
  const lenMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:m|meter|metre|ft|feet)\s*(?:boat|vessel|trawler)?/);
  const fuelMatch = lower.match(/(\d+)\s*(?:l|liter|litre|liters|litres)\s*(?:fuel|diesel|petrol)?/);
  const speedMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:knots?|kn|kt)/);

  const missingFields: string[] = [];
  if (!vesselType && !lenMatch) missingFields.push("vesselType (e.g. motorized FRP, trawler, catamaran)");
  if (!durMatch && !/today|tomorrow|morning|evening|tonight|night/i.test(lower)) {
    missingFields.push("departureDate/time or expected duration");
  }

  const lengthM = lenMatch
    ? /ft|feet/i.test(lenMatch[0])
      ? +(parseFloat(lenMatch[1]) * 0.3048).toFixed(1)
      : parseFloat(lenMatch[1])
    : undefined;

  return {
    plan: {
      origin: defaultOrigin,
      expectedDurationHours: durMatch ? parseFloat(durMatch[1]) : undefined,
      vessel: {
        vesselType,
        lengthM,
        availableFuelLiters: fuelMatch ? parseFloat(fuelMatch[1]) : undefined,
        cruiseSpeedKnots: speedMatch ? parseFloat(speedMatch[1]) : undefined,
      },
    },
    missingFields,
  };
}

export async function evaluateFishingPlan(plan: FishingPlan, sessionId?: string): Promise<FullFishingDecisionReport> {
  const target = plan.destination ?? plan.origin;
  const departureDate = plan.departureDate ? new Date(plan.departureDate) : new Date();
  const leadHours = Math.max(0, Math.round((departureDate.getTime() - Date.now()) / 3600_000));

  const [wxLive, marineLive, rainLive, noaa, fisheries, geospatial] = await Promise.all([
    fetchOpenMeteoWeather(target.lat, target.lon),
    fetchOpenMeteoMarine(target.lat, target.lon),
    fetchOpenMeteoRainfall(target.lat, target.lon),
    fetchNoaaCoastWatch(target.lat, target.lon),
    getFisheriesIntelligence(target, departureDate),
    getGeospatialContext(target),
  ]);

  const cachedImd = loadCachedImdBulletin();
  const weather: WeatherData | undefined = wxLive
    ? { ...wxLive, imdBulletin: cachedImd?.bulletin }
    : undefined;

  const waveHeightM = marineLive?.waveHeightM ?? cachedImd?.waveHeightM;
  const windSpeedKmh = wxLive?.current.windSpeedKmh ?? cachedImd?.windSpeedKmh;

  const sst = noaa.sstCelsius ?? marineLive?.sstCelsius ?? fisheries.historicalTrend?.at(-1)?.sstCelsius;
  const chl = noaa.chlorophyllMgM3 ?? (fisheries.historicalTrend?.at(-1)?.chlorophyll);

  const oceanographic: OceanographicData = {
    sstCelsius: sst,
    chlorophyllMgM3: chl,
    waveHeightM,
    waveDirectionDeg: marineLive?.waveDirectionDeg,
    wavePeriodS: marineLive?.wavePeriodS,
    swellHeightM: marineLive?.swellHeightM,
    currentVelocityMs: marineLive?.currentVelocityMs,
    currentDirectionDeg: marineLive?.currentDirectionDeg,
    seaLevelM: marineLive?.seaLevelM,
    tide: cachedImd?.tide,
    hourlyMarine: marineLive?.hourlyMarine,
    productivityIndicator: {
      status:
        sst !== undefined && chl !== undefined
          ? sst >= 26.5 && sst <= 29.8 && chl >= 0.5
            ? "favourable"
            : "moderate"
          : "unknown",
      summary:
        sst !== undefined
          ? `SST ${sst}°C${chl !== undefined ? `, Chlorophyll ${chl} mg/m³` : " (chlorophyll unavailable)"}`
          : "Satellite oceanography partially unavailable",
      scientificCaveat: fisheries.scientificNote,
    },
    provenance: [
      ...(marineLive?.provenance ?? []),
      ...noaa.provenance,
    ],
  };

  const cyclone = await fetchCycloneAndOfficialWarnings(target, {
    windSpeedKmh,
    windGustsKmh: wxLive?.current.windGustsKmh,
    waveHeightM,
    next24hRainMm: rainLive?.forecast.next24hTotalMm,
    lightningRisk: wxLive?.current.lightningRisk,
  });

  const safety = evaluateMaritimeSafety({
    weather,
    oceanographic,
    rainfall: rainLive ?? undefined,
    cyclone,
    geospatial,
    vessel: plan.vessel,
    forecastLeadHours: leadHours,
    seasonalBanActive: fisheries.seasonalBan.isActive,
    fallbackWaveHeightM: cachedImd?.waveHeightM,
    fallbackWindSpeedKmh: cachedImd?.windSpeedKmh,
  });

  const routeTarget =
    plan.destination ??
    (fisheries.pfzZones[0]
      ? { lat: fisheries.pfzZones[0].lat, lon: fisheries.pfzZones[0].lon, label: `Nearest PFZ (${fisheries.pfzZones[0].id ?? "PFZ"})` }
      : undefined);

  const route = routeTarget
    ? planWeatherAwareRoute({
        start: { lat: plan.origin.lat, lon: plan.origin.lon, label: plan.origin.name },
        end: { lat: routeTarget.lat, lon: routeTarget.lon, label: "name" in routeTarget ? routeTarget.name : routeTarget.label },
        waveHeightM,
        windSpeedKmh,
        currentVelocityMs: oceanographic.currentVelocityMs,
        currentDirectionDeg: oceanographic.currentDirectionDeg,
        vessel: plan.vessel,
      })
    : undefined;

  const provenance: DataProvenance[] = [
    ...(weather?.provenance ?? []),
    ...oceanographic.provenance,
    ...(rainLive?.provenance ?? []),
    ...cyclone.provenance,
    ...fisheries.provenance,
    ...geospatial.provenance,
  ];

  const assessments = {
    weatherAssessment: weather
      ? `${weather.current.conditionLabel}, temp ${weather.current.temperatureC ?? "?"}°C (feels ${weather.current.feelsLikeC ?? "?"}°C), pressure ${weather.current.pressureHpa ?? "?"} hPa, visibility ${weather.current.visibilityKm ?? "?"} km, thunderstorm risk: ${weather.current.lightningRisk}.`
      : `Live weather forecast unavailable; relying on cached IMD bulletin (${cachedImd?.bulletin.seaCondition ?? "unavailable"}).`,
    marineConditionAssessment: `Waves ${waveHeightM ?? "?"} m${oceanographic.wavePeriodS ? ` (${oceanographic.wavePeriodS}s)` : ""}, current ${oceanographic.currentVelocityMs ?? "?"} m/s, SST ${oceanographic.sstCelsius ?? "?"}°C${oceanographic.tide ? `, next high tide ${oceanographic.tide.nextHighTide.slice(11, 16)} IST` : ""}.`,
    rainfallAssessment: rainLive
      ? `Forecast rainfall: ${rainLive.forecast.next24hTotalMm} mm (24h, max prob ${rainLive.forecast.maxProbabilityPct}%). Observed/reanalysis past 7d: ${rainLive.observed.past7dTotalMm ?? "unavailable"} mm.`
      : "Rainfall forecast and observed reanalysis unavailable.",
    windAndWaveAssessment: `10m wind ${windSpeedKmh ?? "?"} km/h${weather?.current.windGustsKmh ? ` (gusts ${weather.current.windGustsKmh} km/h)` : ""}, wave height ${waveHeightM ?? "?"} m.`,
    officialWarningAssessment:
      cyclone.officialWarnings.length > 0
        ? `${cyclone.officialWarnings.length} official warning(s): ${cyclone.officialWarnings.map((w) => w.title).join("; ")}`
        : "No active official cyclone/IMD warning found in accessible feeds (not a guarantee of safety).",
    geographicalRestrictionAssessment:
      geospatial.restrictedZones.length > 0
        ? geospatial.restrictedZones.map((z) => `${z.name} (${z.alertLevel}): ${z.message}`).join(" ")
        : `Clear of tracked IMBL/MPA danger zones (nearest IMBL ~${geospatial.imblProximityKm ?? "?"} km; nearest harbour ${geospatial.nearestHarbours[0]?.name ?? "?"}).`,
    vesselCompatibilityAssessment: safety.vesselCompatibility.notes,
    routeAssessmentSummary: route ? route.message : "No destination or PFZ coordinates available for routing.",
    fuelEstimationAssessment: route ? route.fuelNote : "Fuel not estimated without route and vessel specs.",
    dataCompletenessAndConfidence: `Data completeness: ${safety.dataCompletenessPct}% · Confidence: ${safety.confidenceLevel.toUpperCase()}.${safety.uncertaintyNotes.length > 0 ? " " + safety.uncertaintyNotes.join(" ") : ""}`,
  };

  void persistFishingPlan({
    sessionId,
    originName: plan.origin.name,
    originLat: plan.origin.lat,
    originLon: plan.origin.lon,
    destinationName: plan.destination?.name,
    destinationLat: plan.destination?.lat,
    destinationLon: plan.destination?.lon,
    recommendation: safety.recommendation,
    riskScore: safety.riskScore,
    confidenceLevel: safety.confidenceLevel,
    assessment: assessments,
  });

  return {
    plan,
    assessments,
    safety,
    route,
    weather,
    oceanographic,
    rainfall: rainLive ?? undefined,
    cyclone,
    fisheries,
    geospatial,
    provenance,
    evaluatedAt: new Date().toISOString(),
  };
}
