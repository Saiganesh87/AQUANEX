// backend/src/types.ts — AQUANEX unified domain & multi-agent state contract.
// Preserves backward compatibility with legacy Varuna fields while adding
// full evidence-grounded oceanographic, weather, rainfall, cyclone, fisheries,
// geospatial, deterministic safety, routing, RAG, ML, and provenance contracts.

export type PersonaMode = "fisherman" | "researcher" | "authority";

export interface Region {
  name: string;
  lat: number;
  lon: number;
}

export interface DataProvenance {
  provider: string;
  dataset: string;
  sourceUrl?: string;
  license?: string;
  dataKind: "observation" | "forecast" | "advisory" | "reanalysis" | "model_derived" | "cache_fallback";
  isOfficial: boolean;
  fetchedAt: string;
  validFrom?: string;
  validTo?: string;
  spatialResolution?: string;
  notes?: string;
}

export interface OceanographicData {
  sstCelsius?: number;
  chlorophyllMgM3?: number;
  waveHeightM?: number;
  waveDirectionDeg?: number;
  wavePeriodS?: number;
  swellHeightM?: number;
  currentVelocityMs?: number;
  currentDirectionDeg?: number;
  seaLevelM?: number;
  salinityPsu?: number;
  tide?: {
    nextHighTide: string;
    highTideHeightM: number;
    nextLowTide: string;
    lowTideHeightM: number;
    station?: string;
    derivation?: string;
  };
  productivityIndicator: {
    status: "favourable" | "moderate" | "subdued" | "unknown";
    summary: string;
    scientificCaveat: string;
  };
  hourlyMarine?: {
    time: string[];
    waveHeightM: number[];
    wavePeriodS: number[];
    waveDirectionDeg: number[];
    currentVelocityMs: number[];
    sstCelsius: number[];
  };
  provenance: DataProvenance[];
}

export interface WeatherData {
  current: {
    temperatureC?: number;
    feelsLikeC?: number;
    pressureHpa?: number;
    humidityPct?: number;
    windSpeedKmh: number;
    windDirectionDeg?: number;
    windGustsKmh?: number;
    cloudCoverPct?: number;
    visibilityKm?: number;
    weatherCode?: number;
    conditionLabel: string;
    thunderstormProbPct?: number;
    capeJkg?: number;
    lightningRisk: "none" | "low" | "moderate" | "high";
  };
  hourly: {
    time: string[];
    temperatureC: number[];
    windSpeedKmh: number[];
    windGustsKmh: number[];
    humidityPct: number[];
    pressureHpa: number[];
    cloudCoverPct: number[];
    weatherCode: number[];
  };
  daily: {
    date: string[];
    tempMaxC: number[];
    tempMinC: number[];
    windMaxKmh: number[];
    windGustsMaxKmh: number[];
    weatherCode: number[];
  };
  imdBulletin?: {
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
  provenance: DataProvenance[];
}

export interface RainfallData {
  /** Strictly separated forecast vs observed/historical rainfall */
  forecast: {
    currentMmHr: number;
    next24hTotalMm: number;
    next72hTotalMm: number;
    maxProbabilityPct: number;
    heavyRainWarning: boolean;
    hourly: {
      time: string[];
      precipitationMm: number[];
      rainMm: number[];
      probabilityPct: number[];
    };
    daily: {
      date: string[];
      precipitationSumMm: number[];
      probabilityMaxPct: number[];
    };
  };
  observed: {
    past7dTotalMm?: number;
    past30dTotalMm?: number;
    monsoonContext: string;
    extremeEventsDetected: number;
    daily: {
      date: string[];
      precipitationSumMm: number[];
    };
    status: "available" | "unavailable";
  };
  provenance: DataProvenance[];
}

export interface CycloneSystem {
  id: string;
  name: string;
  basin: string;
  category: string;
  lat: number;
  lon: number;
  maxWindKmh: number;
  centralPressureHpa?: number;
  movement?: string;
  expectedRainfall?: string;
  stormSurgeNote?: string;
  issuedAt: string;
  validUntil?: string;
  source: string;
  isOfficial: boolean;
}

export interface OfficialWarning {
  id: string;
  type: "cyclone" | "heavy_rain" | "severe_wind" | "thunderstorm" | "high_wave" | "port_signal" | "tsunami";
  severity: "advisory" | "watch" | "warning" | "critical";
  title: string;
  description: string;
  issuer: string;
  isOfficial: boolean;
  issuedAt: string;
  validUntil?: string;
  regionName?: string;
}

export interface CycloneAndDisasterData {
  activeCyclones: CycloneSystem[];
  officialWarnings: OfficialWarning[];
  modelDerivedAdvisories: OfficialWarning[];
  hasOfficialCycloneAlert: boolean;
  provenance: DataProvenance[];
}

export interface FisheriesIntelligenceData {
  sector: string;
  landingCentre: Region;
  advisoryDate: string;
  validUpto: string;
  pfzZones: {
    id?: string;
    lat: number;
    lon: number;
    distanceKm: number;
    depthM?: number;
    bearingFromShore?: string;
  }[];
  seasonalBan: {
    isActive: boolean;
    coast: "East Coast" | "West Coast" | "Island Territories";
    banWindow: string;
    appliesTo: string;
    source: string;
  };
  historicalTrend?: {
    date: string;
    sstCelsius: number;
    chlorophyll: number;
  }[];
  advisories: string[];
  scientificNote: string;
  provenance: DataProvenance[];
}

export interface HarbourInfo {
  id: string;
  name: string;
  state: string;
  coast: "East Coast" | "West Coast" | "Islands";
  lat: number;
  lon: number;
  type: "major_port" | "fishing_harbour" | "landing_centre";
  distanceKm?: number;
}

export interface GeospatialData {
  nearestHarbours: HarbourInfo[];
  imblProximityKm?: number;
  approxBathymetryM?: number;
  restrictedZones: {
    id: string;
    name: string;
    type: "IMBL" | "MPA" | "NAVAL_RESTRICTED" | "SEASONAL_BAN";
    alertLevel: "info" | "warning" | "danger";
    distanceKm?: number;
    inside: boolean;
    message: string;
  }[];
  chartDisclaimer: string;
  provenance: DataProvenance[];
}

export type VesselType =
  | "non_motorized_catamaran"
  | "motorized_frp_obm"
  | "mechanized_trawler"
  | "deep_sea_liner";

export interface VesselSpec {
  vesselType?: VesselType;
  lengthM?: number;
  cruiseSpeedKnots?: number;
  enginePowerHp?: number;
  fuelCapacityLiters?: number;
  availableFuelLiters?: number;
  fuelBurnLitersPerHour?: number;
  maxSafeWaveM?: number;
  maxSafeWindKmh?: number;
  gearType?: string;
}

export interface FishingPlan {
  origin: Region;
  destination?: Region;
  departureDate?: string;
  departureTime?: string;
  expectedReturnTime?: string;
  expectedDurationHours?: number;
  vessel?: VesselSpec;
}

export type DecisionRecommendation =
  | "conditions_suitable_under_criteria"
  | "caution_required"
  | "high_risk"
  | "critical_warning"
  | "insufficient_information";

export interface SafetyThresholdCheck {
  parameter: string;
  measuredValue: string;
  thresholdApplied: string;
  status: "pass" | "caution" | "fail" | "missing";
  source: string;
  timestamp: string;
}

export interface DeterministicSafetyAssessment {
  recommendation: DecisionRecommendation;
  legacyVerdict: "safe" | "caution" | "unsafe";
  riskScore: number; // 0-100 deterministic index
  dataCompletenessPct: number;
  confidenceLevel: "high" | "moderate" | "low";
  checks: SafetyThresholdCheck[];
  reasons: string[];
  precautionaryRecommendations: string[];
  uncertaintyNotes: string[];
  vesselCompatibility: {
    evaluated: boolean;
    compatible?: boolean;
    notes: string;
  };
  disclaimer: string;
}

export interface RouteAssessment {
  waypoints: { lat: number; lon: number; label?: string; segmentRisk?: string }[];
  distanceKm: number;
  estTimeHours: number;
  fuelLiters?: number;
  fuelEstimated: boolean;
  fuelNote: string;
  algorithm: "A*" | "Dijkstra" | "great_circle_fallback";
  avoidedZones: string[];
  currentImpactNote?: string;
  message: string;
  disclaimer: string;
}

export interface RagCitation {
  docId: string;
  title: string;
  docType: "official_advisory" | "bulletin" | "regulation" | "scientific_paper";
  publishedAt: string;
  version: string;
  source: string;
  score: number;
  excerpt: string;
}

export interface MlPredictionSummary {
  sstAnomaly?: {
    currentSstC: number;
    baselineMeanC: number;
    zScore: number;
    isAnomaly: boolean;
    severity: "normal" | "mild" | "moderate" | "severe";
    uncertaintyNote: string;
  };
  chlorophyllTrend?: {
    direction: "increasing" | "stable" | "declining";
    slopePerDay: number;
    forecastNext3Days: number[];
    confidenceInterval: [number, number];
  };
  rainfallTrend?: {
    direction: "increasing" | "stable" | "decreasing";
    anomalyRatio: number;
  };
  modelVersion: string;
  trainingDataset: string;
  evaluationMetrics?: Record<string, number>;
  driftStatus?: "nominal" | "watch" | "drift_detected";
  backendSource: "python_ml_service" | "ts_statistical_baseline";
}

export interface AgentTraceEntry {
  agent: string;
  action: string;
  status: "executed" | "skipped" | "retried" | "failed";
  durationMs?: number;
  confidence?: number;
  timestamp: string;
  error?: string;
}

export interface QueryState {
  chatHistory?: { role: string; text: string }[];
  userQuery: string;
  originalQuery?: string;
  sessionId?: string;
  personaMode?: PersonaMode;
  region: Region;
  timestamp: string;
  intents: string[];
  plannedAgents?: string[];
  language: string;

  // Legacy fields preserved for full backward compatibility
  marineData?: {
    pfzZones: { lat: number; lon: number; distanceKm: number }[];
    sstCelsius?: number;
    chlorophyll?: number;
    source: string;
    fetchedAt: string;
  };

  weatherRisk?: {
    waveHeightM: number;
    windSpeedKmh: number;
    alerts: string[];
    verdict: "safe" | "caution" | "unsafe";
    reasoning: string;
  };

  geofenceAlerts?: {
    zoneName: string;
    alertLevel: "warning" | "danger" | "info";
    message: string;
  }[];

  routeOptimization?: {
    waypoints: { lat: number; lon: number }[];
    distanceKm: number;
    estTimeHours: number;
    message: string;
  };

  // Rich AQUANEX domain state
  oceanographic?: OceanographicData;
  weather?: WeatherData;
  rainfall?: RainfallData;
  cyclone?: CycloneAndDisasterData;
  fisheries?: FisheriesIntelligenceData;
  geospatial?: GeospatialData;
  safetyAssessment?: DeterministicSafetyAssessment;
  routeAssessment?: RouteAssessment;
  ragCitations?: RagCitation[];
  mlPrediction?: MlPredictionSummary;
  fishingPlan?: Partial<FishingPlan>;
  missingPlanFields?: string[];
  confidenceScore?: number;
  provenanceList?: DataProvenance[];

  executionTrace: AgentTraceEntry[];

  finalResponse?: {
    text: string;
    mapMarkers: { lat: number; lon: number; label: string; type: string }[];
    evidence: string[];
  };
}
