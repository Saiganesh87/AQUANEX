import type {
  CycloneAndDisasterData,
  DecisionRecommendation,
  DeterministicSafetyAssessment,
  GeospatialData,
  OceanographicData,
  RainfallData,
  SafetyThresholdCheck,
  VesselSpec,
  VesselType,
  WeatherData,
} from "../types.ts";

export interface VesselThresholdProfile {
  vesselType: VesselType;
  label: string;
  maxSafeWaveM: number;
  cautionWaveM: number;
  maxSafeWindKmh: number;
  cautionWindKmh: number;
  maxCurrentMs: number;
  defaultSpeedKnots: number;
  defaultFuelBurnLph?: number;
  basis: string;
}

/**
 * Documented, configurable sea-state operating thresholds per vessel class,
 * aligned with WMO Sea State / Douglas Scale & Beaufort Wind Force definitions.
 * These are decision-support criteria, not universal guarantees of safety.
 */
export const VESSEL_PROFILES: Record<VesselType, VesselThresholdProfile> = {
  non_motorized_catamaran: {
    vesselType: "non_motorized_catamaran",
    label: "Traditional Non-Motorized / Catamaran / Kattumaram",
    maxSafeWaveM: 1.25, // WMO Sea State 3 (Slight) upper bound
    cautionWaveM: 0.75,
    maxSafeWindKmh: 28, // Beaufort 4 upper bound (~15 knots)
    cautionWindKmh: 20,
    maxCurrentMs: 0.8,
    defaultSpeedKnots: 4.5,
    basis: "WMO Sea State 3 (0.5-1.25 m) & Beaufort Force 4 (20-28 km/h) nearshore artisanal limits",
  },
  motorized_frp_obm: {
    vesselType: "motorized_frp_obm",
    label: "Motorized FRP Boat (Outboard Motor)",
    maxSafeWaveM: 2.0, // WMO Sea State 4 (Moderate) lower-mid
    cautionWaveM: 1.25,
    maxSafeWindKmh: 38, // Beaufort 5 (~21 knots)
    cautionWindKmh: 28,
    maxCurrentMs: 1.2,
    defaultSpeedKnots: 9.0,
    defaultFuelBurnLph: 10,
    basis: "WMO Sea State 4 (1.25-2.5 m) & Beaufort Force 5 (29-38 km/h) small motorized craft limits",
  },
  mechanized_trawler: {
    vesselType: "mechanized_trawler",
    label: "Mechanized Fishing Trawler / Gillnetter",
    maxSafeWaveM: 2.5, // WMO Sea State 4 upper bound (Rough starts >2.5 m)
    cautionWaveM: 1.5,
    maxSafeWindKmh: 49, // Beaufort 6 (~27 knots)
    cautionWindKmh: 35,
    maxCurrentMs: 1.6,
    defaultSpeedKnots: 11.0,
    defaultFuelBurnLph: 22,
    basis: "IMD Fisherman Warning threshold (45-50 km/h squally winds) & WMO Sea State 4-5 boundary (2.5 m)",
  },
  deep_sea_liner: {
    vesselType: "deep_sea_liner",
    label: "Deep-Sea Longliner / Tuna Vessel (>20m)",
    maxSafeWaveM: 3.5, // WMO Sea State 5 (Rough) mid-range
    cautionWaveM: 2.2,
    maxSafeWindKmh: 61, // Beaufort 7 (~33 knots, Near Gale)
    cautionWindKmh: 45,
    maxCurrentMs: 2.0,
    defaultSpeedKnots: 12.5,
    defaultFuelBurnLph: 45,
    basis: "WMO Sea State 5 (2.5-4.0 m) & Beaufort Force 7 (50-61 km/h) offshore vessel criteria",
  },
};

export interface SafetyEngineInput {
  weather?: WeatherData;
  oceanographic?: OceanographicData;
  rainfall?: RainfallData;
  cyclone?: CycloneAndDisasterData;
  geospatial?: GeospatialData;
  vessel?: VesselSpec;
  forecastLeadHours?: number;
  seasonalBanActive?: boolean;
  fallbackWaveHeightM?: number;
  fallbackWindSpeedKmh?: number;
}

export function evaluateMaritimeSafety(input: SafetyEngineInput): DeterministicSafetyAssessment {
  const nowIso = new Date().toISOString();
  const checks: SafetyThresholdCheck[] = [];
  const reasons: string[] = [];
  const precautionaryRecommendations: string[] = [];
  const uncertaintyNotes: string[] = [];

  const profile: VesselThresholdProfile =
    input.vessel?.vesselType && VESSEL_PROFILES[input.vessel.vesselType]
      ? VESSEL_PROFILES[input.vessel.vesselType]
      : VESSEL_PROFILES.motorized_frp_obm;

  const maxWaveLimit = input.vessel?.maxSafeWaveM ?? profile.maxSafeWaveM;
  const cautionWaveLimit = Math.min(profile.cautionWaveM, maxWaveLimit * 0.7);
  const maxWindLimit = input.vessel?.maxSafeWindKmh ?? profile.maxSafeWindKmh;
  const cautionWindLimit = Math.min(profile.cautionWindKmh, maxWindLimit * 0.75);

  const waveHeightM = input.oceanographic?.waveHeightM ?? input.fallbackWaveHeightM;
  const wavePeriodS = input.oceanographic?.wavePeriodS;
  const currentVelocityMs = input.oceanographic?.currentVelocityMs;
  const windSpeedKmh = input.weather?.current.windSpeedKmh ?? input.fallbackWindSpeedKmh;
  const windGustsKmh = input.weather?.current.windGustsKmh;
  const next24hRainMm = input.rainfall?.forecast.next24hTotalMm;
  const lightningRisk = input.weather?.current.lightningRisk;

  let riskScore = 10;
  let availableCoreSignals = 0;
  const totalCoreSignals = 5; // wave, wind, rain, cyclone/warnings, geofence

  // 1. Official cyclone & disaster warnings
  const officialWarnings = input.cyclone?.officialWarnings ?? [];
  const hasCyclone = Boolean(input.cyclone?.hasOfficialCycloneAlert);
  if (input.cyclone) {
    availableCoreSignals++;
    if (hasCyclone || officialWarnings.some((w) => w.severity === "critical")) {
      riskScore = Math.max(riskScore, 95);
      const titles = officialWarnings.map((w) => w.title).join("; ") || "Active Cyclone System in basin";
      checks.push({
        parameter: "Official Cyclone / Severe Warnings",
        measuredValue: titles,
        thresholdApplied: "Zero-tolerance for active cyclone / critical official warning",
        status: "fail",
        source: "IMD / GDACS Official Feed",
        timestamp: nowIso,
      });
      reasons.push(`Critical official warning active: ${titles}.`);
    } else if (officialWarnings.length > 0) {
      riskScore = Math.max(riskScore, 65);
      checks.push({
        parameter: "Official Coastal Bulletins",
        measuredValue: officialWarnings.map((w) => w.title).join("; "),
        thresholdApplied: "Active official coastal watch/warning",
        status: "caution",
        source: "IMD / GDACS Official Feed",
        timestamp: nowIso,
      });
      reasons.push(`Official coastal advisory active: ${officialWarnings[0].title}.`);
    } else {
      checks.push({
        parameter: "Official Cyclone / Coastal Warnings",
        measuredValue: "No active official warning in feed",
        thresholdApplied: "Official IMD/GDACS clearance (never sole basis for departure)",
        status: "pass",
        source: "IMD / GDACS Official Feed",
        timestamp: nowIso,
      });
    }
  } else {
    checks.push({
      parameter: "Official Cyclone / Coastal Warnings",
      measuredValue: "Unavailable",
      thresholdApplied: "Official warning verification required",
      status: "missing",
      source: "N/A",
      timestamp: nowIso,
    });
    uncertaintyNotes.push("Official cyclone/warning feed could not be checked — verify IMD bulletin directly.");
  }

  // 2. Significant wave height & wave period steepness
  if (typeof waveHeightM === "number") {
    availableCoreSignals++;
    const status =
      waveHeightM > maxWaveLimit ? "fail" : waveHeightM >= cautionWaveLimit ? "caution" : "pass";
    if (status === "fail") {
      riskScore = Math.max(riskScore, 80);
      reasons.push(`Wave height ${waveHeightM.toFixed(1)} m exceeds ${profile.label} limit (${maxWaveLimit} m).`);
    } else if (status === "caution") {
      riskScore = Math.max(riskScore, 48);
      reasons.push(`Wave height ${waveHeightM.toFixed(1)} m is in the caution band (>= ${cautionWaveLimit.toFixed(2)} m).`);
    }
    checks.push({
      parameter: "Significant Wave Height",
      measuredValue: `${waveHeightM.toFixed(2)} m${wavePeriodS ? ` (period ${wavePeriodS.toFixed(1)} s)` : ""}`,
      thresholdApplied: `Safe < ${cautionWaveLimit.toFixed(2)} m · Caution ${cautionWaveLimit.toFixed(2)}–${maxWaveLimit} m · High Risk > ${maxWaveLimit} m (${profile.basis})`,
      status,
      source: input.oceanographic?.provenance[0]?.provider ?? "Marine Forecast / IMD Cache",
      timestamp: nowIso,
    });

    // Short steep waves (waveHeight / period > 0.25 approx) increase capsize risk
    if (typeof wavePeriodS === "number" && wavePeriodS > 0 && waveHeightM / wavePeriodS > 0.28) {
      riskScore = Math.min(100, riskScore + 10);
      reasons.push(`Steep short-period swell (${waveHeightM.toFixed(1)} m at ${wavePeriodS.toFixed(1)} s) increases breaking-wave risk.`);
    }
  } else {
    checks.push({
      parameter: "Significant Wave Height",
      measuredValue: "Unavailable",
      thresholdApplied: `Max ${maxWaveLimit} m`,
      status: "missing",
      source: "N/A",
      timestamp: nowIso,
    });
    uncertaintyNotes.push("Wave height observation/forecast unavailable for these coordinates.");
  }

  // 3. Wind speed & gusts
  if (typeof windSpeedKmh === "number") {
    availableCoreSignals++;
    const effectiveWind = Math.max(windSpeedKmh, (windGustsKmh ?? windSpeedKmh) * 0.88);
    const status =
      effectiveWind > maxWindLimit ? "fail" : effectiveWind >= cautionWindLimit ? "caution" : "pass";
    if (status === "fail") {
      riskScore = Math.max(riskScore, 78);
      reasons.push(
        `Wind ${windSpeedKmh.toFixed(0)} km/h${windGustsKmh ? ` (gusts ${windGustsKmh.toFixed(0)} km/h)` : ""} exceeds limit (${maxWindLimit} km/h).`,
      );
    } else if (status === "caution") {
      riskScore = Math.max(riskScore, 45);
      reasons.push(`Moderate-fresh wind ${windSpeedKmh.toFixed(0)} km/h requires vigilance.`);
    }
    checks.push({
      parameter: "10m Wind & Gusts",
      measuredValue: `${windSpeedKmh.toFixed(1)} km/h${windGustsKmh ? ` (gusts ${windGustsKmh.toFixed(1)} km/h)` : ""}`,
      thresholdApplied: `Safe < ${cautionWindLimit.toFixed(0)} km/h · High Risk > ${maxWindLimit} km/h`,
      status,
      source: input.weather?.provenance[0]?.provider ?? "Weather Forecast / IMD Cache",
      timestamp: nowIso,
    });
  } else {
    checks.push({
      parameter: "10m Wind & Gusts",
      measuredValue: "Unavailable",
      thresholdApplied: `Max ${maxWindLimit} km/h`,
      status: "missing",
      source: "N/A",
      timestamp: nowIso,
    });
    uncertaintyNotes.push("Surface wind data unavailable.");
  }

  // 4. Rainfall & Thunderstorm / Lightning
  if (typeof next24hRainMm === "number") {
    availableCoreSignals++;
    const heavy = next24hRainMm >= 64.5 || Boolean(input.rainfall?.forecast.heavyRainWarning);
    const moderateRain = next24hRainMm >= 15.6;
    const rainStatus = heavy ? "fail" : moderateRain || lightningRisk === "high" ? "caution" : "pass";
    if (heavy) {
      riskScore = Math.max(riskScore, 72);
      reasons.push(`Forecast 24h rainfall ${next24hRainMm.toFixed(1)} mm meets IMD heavy rainfall (>=64.5 mm) criterion, reducing visibility.`);
    } else if (lightningRisk === "high") {
      riskScore = Math.max(riskScore, 68);
      reasons.push("High convective thunderstorm/lightning probability — squalls can abruptly exceed forecast wind.");
    }
    checks.push({
      parameter: "24h Forecast Rainfall & Convection",
      measuredValue: `${next24hRainMm.toFixed(1)} mm (lightning risk: ${lightningRisk ?? "unknown"})`,
      thresholdApplied: "IMD Heavy Rain >= 64.5 mm/24h · Moderate >= 15.6 mm/24h",
      status: rainStatus,
      source: input.rainfall?.provenance[0]?.provider ?? "Open-Meteo Forecast",
      timestamp: nowIso,
    });
  } else {
    checks.push({
      parameter: "24h Forecast Rainfall",
      measuredValue: "Unavailable",
      thresholdApplied: "IMD Heavy Rain >= 64.5 mm/24h",
      status: "missing",
      source: "N/A",
      timestamp: nowIso,
    });
    uncertaintyNotes.push("Precipitation forecast unavailable.");
  }

  // 5. Ocean currents
  if (typeof currentVelocityMs === "number") {
    const status = currentVelocityMs > profile.maxCurrentMs ? "caution" : "pass";
    if (status === "caution") {
      riskScore = Math.max(riskScore, 42);
      reasons.push(`Strong ocean current (${currentVelocityMs.toFixed(2)} m/s) increases drift and fuel burn.`);
    }
    checks.push({
      parameter: "Surface Ocean Current",
      measuredValue: `${currentVelocityMs.toFixed(2)} m/s`,
      thresholdApplied: `Caution > ${profile.maxCurrentMs} m/s for ${profile.vesselType}`,
      status,
      source: "Open-Meteo Marine",
      timestamp: nowIso,
    });
  }

  // 6. Geospatial restrictions & seasonal fishing ban
  if (input.geospatial) {
    availableCoreSignals++;
    const dangerZones = input.geospatial.restrictedZones.filter((z) => z.alertLevel === "danger");
    const warnZones = input.geospatial.restrictedZones.filter((z) => z.alertLevel === "warning");
    if (dangerZones.length > 0) {
      riskScore = Math.max(riskScore, 88);
      reasons.push(`Geographic hazard: ${dangerZones.map((z) => z.message).join(" ")}`);
      checks.push({
        parameter: "Maritime Boundaries & Restricted Zones",
        measuredValue: dangerZones.map((z) => z.name).join(", "),
        thresholdApplied: "Strict avoidance of IMBL crossing & core no-take MPAs",
        status: "fail",
        source: "AQUANEX Geospatial Registry (approximate)",
        timestamp: nowIso,
      });
    } else if (warnZones.length > 0 || input.seasonalBanActive) {
      riskScore = Math.max(riskScore, 52);
      if (input.seasonalBanActive) {
        reasons.push("Statutory seasonal fishing ban is currently in effect for mechanized vessels on this coast.");
      }
      checks.push({
        parameter: "Maritime Boundaries & Seasonal Ban",
        measuredValue: [
          ...warnZones.map((z) => z.name),
          ...(input.seasonalBanActive ? ["Seasonal Fishing Ban Active"] : []),
        ].join("; "),
        thresholdApplied: "MFRA statutory ban & MPA buffer compliance",
        status: "caution",
        source: "Indian MFRA / Geospatial Registry",
        timestamp: nowIso,
      });
    } else {
      checks.push({
        parameter: "Maritime Boundaries & Restricted Zones",
        measuredValue: "Clear of tracked IMBL/MPA danger buffers",
        thresholdApplied: "Approximate IMBL & MPA polygon proximity check",
        status: "pass",
        source: "AQUANEX Geospatial Registry (approximate)",
        timestamp: nowIso,
      });
    }
  }

  // 7. Model-derived advisories (never treated as official, but raise caution)
  const modelAdvs = input.cyclone?.modelDerivedAdvisories ?? [];
  if (modelAdvs.length > 0) {
    riskScore = Math.max(riskScore, 55);
    precautionaryRecommendations.push(
      `Model monitors flagged ${modelAdvs.map((a) => a.title).join(", ")} — cross-check with local harbour master.`,
    );
  }

  // Forecast lead time uncertainty
  if ((input.forecastLeadHours ?? 0) > 48) {
    uncertaintyNotes.push(`Forecast lead time (${input.forecastLeadHours}h) carries higher meteorological uncertainty.`);
  }

  const dataCompletenessPct = Math.round((availableCoreSignals / totalCoreSignals) * 100);
  const confidenceLevel: "high" | "moderate" | "low" =
    dataCompletenessPct >= 80 && uncertaintyNotes.length <= 1
      ? "high"
      : dataCompletenessPct >= 50
        ? "moderate"
        : "low";

  // Final deterministic recommendation (never guarantees safety!)
  let recommendation: DecisionRecommendation;
  if (availableCoreSignals < 2 || (typeof waveHeightM !== "number" && typeof windSpeedKmh !== "number")) {
    recommendation = "insufficient_information";
  } else if (hasCyclone || officialWarnings.some((w) => w.severity === "critical") || riskScore >= 85) {
    recommendation = "critical_warning";
  } else if (riskScore >= 70 || checks.some((c) => c.status === "fail")) {
    recommendation = "high_risk";
  } else if (riskScore >= 40 || checks.some((c) => c.status === "caution") || confidenceLevel === "low") {
    recommendation = "caution_required";
  } else {
    recommendation = "conditions_suitable_under_criteria";
  }

  const legacyVerdict: "safe" | "caution" | "unsafe" =
    recommendation === "critical_warning" || recommendation === "high_risk" || recommendation === "insufficient_information"
      ? "unsafe"
      : recommendation === "caution_required"
        ? "caution"
        : "safe";

  // Vessel compatibility assessment
  const hasExplicitVesselSpecs = Boolean(
    input.vessel &&
      (input.vessel.vesselType || input.vessel.lengthM || input.vessel.maxSafeWaveM || input.vessel.maxSafeWindKmh),
  );
  const vesselCompatibility = hasExplicitVesselSpecs
    ? {
        evaluated: true,
        compatible: recommendation === "conditions_suitable_under_criteria" || recommendation === "caution_required",
        notes:
          recommendation === "high_risk" || recommendation === "critical_warning"
            ? `Conditions exceed configured operating limits for ${profile.label} (max wave ${maxWaveLimit} m, max wind ${maxWindLimit} km/h).`
            : `Within configured criteria for ${profile.label} (max wave ${maxWaveLimit} m, max wind ${maxWindLimit} km/h).`,
      }
    : {
        evaluated: false,
        notes: `No vessel specifications provided — evaluated against conservative default small-craft criteria (${profile.label}: max wave ${maxWaveLimit} m, max wind ${maxWindLimit} km/h). Provide your vessel type/length for tailored limits.`,
      };

  // Standard precautionary recommendations
  if (recommendation === "critical_warning" || recommendation === "high_risk") {
    precautionaryRecommendations.push("Do not depart until official IMD/coastal bulletins confirm sea-state abatement.");
    precautionaryRecommendations.push("If already at sea, proceed immediately to the nearest sheltered fishing harbour.");
  } else if (recommendation === "insufficient_information") {
    precautionaryRecommendations.push("Essential marine/weather observations are missing — do not depart without verifying local IMD/port signals.");
  } else {
    precautionaryRecommendations.push("Absence of an active warning does not guarantee safety; monitor VHF Ch 16 / IMD updates continuously.");
    precautionaryRecommendations.push("Carry lifejackets, beacon/VHF, drinking water, and a 25% reserve fuel margin.");
  }

  if (reasons.length === 0) {
    reasons.push(
      `Measured/forecast parameters fall within configured ${profile.label} criteria (waves ${waveHeightM?.toFixed(1) ?? "?"} m, wind ${windSpeedKmh?.toFixed(0) ?? "?"} km/h).`,
    );
  }

  return {
    recommendation,
    legacyVerdict,
    riskScore,
    dataCompletenessPct,
    confidenceLevel,
    checks,
    reasons,
    precautionaryRecommendations,
    uncertaintyNotes,
    vesselCompatibility,
    disclaimer:
      "Deterministic decision-support assessment based on configured thresholds and available data. It does NOT guarantee maritime safety or replace official Coast Guard / IMD / Port Master clearance.",
  };
}
