import { StateGraph, Annotation, MemorySaver, END } from "@langchain/langgraph";
import type { AgentTraceEntry, DataProvenance, QueryState } from "../types.ts";
import {
  extractExplicitRegion,
  parseIntent,
  planAgentsForQuery,
  type AquanexAgentId,
  type Timeframe,
} from "./intentParser.ts";
import { getMarineData } from "../agents/marineData.ts";
import { getWeatherRisk } from "../agents/weatherRisk.ts";
import { checkGeofence, getGeospatialContext } from "../agents/geofenceAgent.ts";
import { getFisheriesIntelligence } from "../agents/fisheriesIntelligence.ts";
import { fetchOpenMeteoMarine, fetchOpenMeteoRainfall, fetchOpenMeteoWeather } from "../providers/openMeteoProvider.ts";
import { fetchNoaaCoastWatch } from "../providers/noaaErddapProvider.ts";
import { fetchCycloneAndOfficialWarnings, loadCachedImdBulletin } from "../providers/cycloneAndImdProvider.ts";
import { evaluateMaritimeSafety } from "../safety/safetyEngine.ts";
import { planWeatherAwareRoute } from "../routing/marineRouter.ts";
import { retrieveMarineKnowledge } from "../rag/knowledgeBase.ts";
import { runPredictiveAnalysis } from "../services/mlClient.ts";
import { extractFishingPlanFromQuery } from "../services/fishingDecision.ts";
import { synthesizeResponse, synthesizeResponseStream } from "../synthesis/synthesizeResponse.ts";
import { detectLanguage, translateToEnglish } from "../services/translation.ts";
import { buildFullContext, touchSession } from "../services/conversation.ts";

const GraphState = Annotation.Root({
  chatHistory: Annotation<QueryState["chatHistory"]>,
  userQuery: Annotation<string>,
  originalQuery: Annotation<string | undefined>,
  sessionId: Annotation<string | undefined>,
  personaMode: Annotation<QueryState["personaMode"]>,
  region: Annotation<QueryState["region"]>,
  timestamp: Annotation<string>,
  intents: Annotation<string[]>,
  plannedAgents: Annotation<string[] | undefined>,
  language: Annotation<string>,
  detectedLanguage: Annotation<string | undefined>,
  regionSource: Annotation<string | undefined>,
  timeframe: Annotation<Timeframe | null>,
  marineData: Annotation<QueryState["marineData"] | undefined>,
  weatherRisk: Annotation<QueryState["weatherRisk"] | undefined>,
  geofenceAlerts: Annotation<QueryState["geofenceAlerts"] | undefined>,
  routeOptimization: Annotation<QueryState["routeOptimization"] | undefined>,
  oceanographic: Annotation<QueryState["oceanographic"] | undefined>,
  weather: Annotation<QueryState["weather"] | undefined>,
  rainfall: Annotation<QueryState["rainfall"] | undefined>,
  cyclone: Annotation<QueryState["cyclone"] | undefined>,
  fisheries: Annotation<QueryState["fisheries"] | undefined>,
  geospatial: Annotation<QueryState["geospatial"] | undefined>,
  safetyAssessment: Annotation<QueryState["safetyAssessment"] | undefined>,
  routeAssessment: Annotation<QueryState["routeAssessment"] | undefined>,
  ragCitations: Annotation<QueryState["ragCitations"] | undefined>,
  mlPrediction: Annotation<QueryState["mlPrediction"] | undefined>,
  fishingPlan: Annotation<QueryState["fishingPlan"] | undefined>,
  missingPlanFields: Annotation<string[] | undefined>,
  confidenceScore: Annotation<number | undefined>,
  provenanceList: Annotation<DataProvenance[] | undefined>,
  executionTrace: Annotation<AgentTraceEntry[]>,
  finalResponse: Annotation<QueryState["finalResponse"] | undefined>,
});

type GraphStateType = typeof GraphState.State;

function makeTrace(
  agent: string,
  action: string,
  status: AgentTraceEntry["status"],
  durationMs?: number,
  confidence?: number,
  error?: string,
): AgentTraceEntry {
  return {
    agent,
    action,
    status,
    durationMs,
    confidence,
    timestamp: new Date().toISOString(),
    ...(error ? { error } : {}),
  };
}

/** Resilient agent execution with per-agent timeout, 1 retry, and error isolation. */
async function executeWithResilience<T>(
  agentName: AquanexAgentId,
  action: string,
  fn: () => Promise<T>,
  timeoutMs = 12_000,
): Promise<{ result?: T; trace: AgentTraceEntry }> {
  const t0 = Date.now();
  let lastErr: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${agentName} timed out (${timeoutMs}ms)`)), timeoutMs)),
      ]);
      return {
        result,
        trace: makeTrace(
          agentName,
          action,
          attempt > 0 ? "retried" : "executed",
          Date.now() - t0,
          0.9,
        ),
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  return {
    trace: makeTrace(agentName, `${action} (failed)`, "failed", Date.now() - t0, 0.2, lastErr),
  };
}

// ---- Node 1: Translation + Intent & Planning Agent ----
async function intentAndTranslationNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const t0 = Date.now();
  const inputLanguage = await detectLanguage(state.userQuery);
  let translatedQuery = state.userQuery;
  let originalQuery: string | undefined;

  if (inputLanguage !== "English") {
    originalQuery = state.userQuery;
    translatedQuery = await translateToEnglish(state.userQuery, inputLanguage);
  }

  const { region, intents, source, timeframe } = await parseIntent(
    translatedQuery,
    state.chatHistory || [],
    state.region,
  );

  let finalRegion = region;
  let finalSource = source;
  if ((source === "fallback" || source === "llm") && originalQuery) {
    const nativeHit = extractExplicitRegion(originalQuery);
    if (nativeHit && nativeHit.name !== region.name) {
      finalRegion = nativeHit;
      finalSource = "keyword";
    }
  }

  const planned = planAgentsForQuery(intents);
  const extractedPlan = intents.includes("fishing_decision")
    ? extractFishingPlanFromQuery(translatedQuery, finalRegion)
    : null;

  const traces: AgentTraceEntry[] = [
    makeTrace("translationAgent", inputLanguage === "English" ? "detect_english" : `translate_${inputLanguage}_to_en`, "executed", Date.now() - t0, 0.95),
    makeTrace("intentPlannerAgent", `plan(${planned.length} agents: ${intents.join(",")})`, "executed", Date.now() - t0, 0.92),
  ];

  return {
    userQuery: translatedQuery,
    originalQuery,
    detectedLanguage: inputLanguage,
    region: finalRegion,
    regionSource: finalSource,
    intents,
    plannedAgents: planned,
    timeframe,
    fishingPlan: extractedPlan?.plan,
    missingPlanFields: extractedPlan?.missingFields,
    executionTrace: [...state.executionTrace, ...traces],
  };
}

// ---- Node 2: Parallel Data-Gathering Wave (Marine, Weather, Rainfall, Cyclone, Fisheries, Geospatial, RAG) ----
async function parallelIntelligenceWaveNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const planned = new Set(state.plannedAgents ?? []);
  const traces: AgentTraceEntry[] = [];
  const patch: Partial<GraphStateType> = {};
  const provenance: DataProvenance[] = [];

  const tasks: Promise<void>[] = [];

  // Marine Intelligence Agent
  if (planned.has("marineIntelligenceAgent")) {
    tasks.push(
      executeWithResilience("marineIntelligenceAgent", "fetch_oceanographic_and_pfz", async () => {
        const [legacyMarine, liveMarine, noaa] = await Promise.all([
          getMarineData(state.region),
          fetchOpenMeteoMarine(state.region.lat, state.region.lon),
          fetchNoaaCoastWatch(state.region.lat, state.region.lon),
        ]);
        const cachedImd = loadCachedImdBulletin();
        const sst = noaa.sstCelsius ?? liveMarine?.sstCelsius ?? legacyMarine.sstCelsius;
        const chl = noaa.chlorophyllMgM3 ?? legacyMarine.chlorophyll;
        patch.marineData = { ...legacyMarine, sstCelsius: sst, chlorophyll: chl };
        patch.oceanographic = {
          sstCelsius: sst,
          chlorophyllMgM3: chl,
          waveHeightM: liveMarine?.waveHeightM ?? cachedImd?.waveHeightM,
          waveDirectionDeg: liveMarine?.waveDirectionDeg,
          wavePeriodS: liveMarine?.wavePeriodS,
          swellHeightM: liveMarine?.swellHeightM,
          currentVelocityMs: liveMarine?.currentVelocityMs,
          currentDirectionDeg: liveMarine?.currentDirectionDeg,
          seaLevelM: liveMarine?.seaLevelM,
          tide: cachedImd?.tide,
          hourlyMarine: liveMarine?.hourlyMarine,
          productivityIndicator: {
            status: sst !== undefined && chl !== undefined && sst >= 27 && sst <= 29.5 && chl >= 0.5 ? "favourable" : "moderate",
            summary: `SST ${sst ?? "?"}°C, Chlorophyll ${chl ?? "?"} mg/m³`,
            scientificCaveat: "Chlorophyll-a alone does not guarantee fish catch.",
          },
          provenance: [...(liveMarine?.provenance ?? []), ...noaa.provenance],
        };
        provenance.push(...(liveMarine?.provenance ?? []), ...noaa.provenance);
      }).then((res) => { traces.push(res.trace); }),
    );
  } else {
    traces.push(makeTrace("marineIntelligenceAgent", "skipped_by_planner", "skipped"));
  }

  // Weather Intelligence Agent
  if (planned.has("weatherIntelligenceAgent")) {
    tasks.push(
      executeWithResilience("weatherIntelligenceAgent", "fetch_weather_and_risk", async () => {
        const [wxRisk, wxBundle] = await Promise.all([
          getWeatherRisk(state.region, state.timeframe ?? undefined),
          fetchOpenMeteoWeather(state.region.lat, state.region.lon),
        ]);
        patch.weatherRisk = wxRisk;
        if (wxBundle) {
          patch.weather = wxBundle;
          provenance.push(...wxBundle.provenance);
        }
      }).then((res) => { traces.push(res.trace); }),
    );
  } else {
    traces.push(makeTrace("weatherIntelligenceAgent", "skipped_by_planner", "skipped"));
  }

  // Rainfall Intelligence Agent
  if (planned.has("rainfallIntelligenceAgent")) {
    tasks.push(
      executeWithResilience("rainfallIntelligenceAgent", "fetch_rainfall_forecast_vs_observed", async () => {
        const rain = await fetchOpenMeteoRainfall(state.region.lat, state.region.lon);
        if (rain) {
          patch.rainfall = rain;
          provenance.push(...rain.provenance);
        }
      }).then((res) => { traces.push(res.trace); }),
    );
  } else {
    traces.push(makeTrace("rainfallIntelligenceAgent", "skipped_by_planner", "skipped"));
  }

  // Fisheries Intelligence Agent
  if (planned.has("fisheriesIntelligenceAgent")) {
    tasks.push(
      executeWithResilience("fisheriesIntelligenceAgent", "evaluate_pfz_and_seasonal_ban", async () => {
        const fish = await getFisheriesIntelligence(state.region);
        patch.fisheries = fish;
        provenance.push(...fish.provenance);
      }).then((res) => { traces.push(res.trace); }),
    );
  } else {
    traces.push(makeTrace("fisheriesIntelligenceAgent", "skipped_by_planner", "skipped"));
  }

  // Geospatial Intelligence Agent
  if (planned.has("geospatialIntelligenceAgent")) {
    tasks.push(
      executeWithResilience("geospatialIntelligenceAgent", "check_imbl_mpa_and_harbours", async () => {
        const [alerts, geo] = await Promise.all([
          checkGeofence(state.region),
          getGeospatialContext(state.region),
        ]);
        patch.geofenceAlerts = alerts;
        patch.geospatial = geo;
        provenance.push(...geo.provenance);
      }).then((res) => { traces.push(res.trace); }),
    );
  } else {
    traces.push(makeTrace("geospatialIntelligenceAgent", "skipped_by_planner", "skipped"));
  }

  // Research & RAG Agent
  if (planned.has("researchRagAgent")) {
    tasks.push(
      executeWithResilience("researchRagAgent", "retrieve_marine_knowledge", async () => {
        const citations = await retrieveMarineKnowledge(state.userQuery, { topK: 3 });
        patch.ragCitations = citations;
      }).then((res) => { traces.push(res.trace); }),
    );
  } else {
    traces.push(makeTrace("researchRagAgent", "skipped_by_planner", "skipped"));
  }

  await Promise.allSettled(tasks);

  // Cyclone Monitor runs right after Weather/Rain so it can separate official vs model advisories
  if (planned.has("cycloneMonitorAgent")) {
    const cycRes = await executeWithResilience("cycloneMonitorAgent", "monitor_official_cyclone_feeds", async () => {
      const cyc = await fetchCycloneAndOfficialWarnings(state.region, {
        windSpeedKmh: patch.weather?.current.windSpeedKmh ?? patch.weatherRisk?.windSpeedKmh,
        windGustsKmh: patch.weather?.current.windGustsKmh,
        waveHeightM: patch.oceanographic?.waveHeightM ?? patch.weatherRisk?.waveHeightM,
        next24hRainMm: patch.rainfall?.forecast.next24hTotalMm,
        lightningRisk: patch.weather?.current.lightningRisk,
      });
      patch.cyclone = cyc;
      provenance.push(...cyc.provenance);
    });
    traces.push(cycRes.trace);
  } else {
    traces.push(makeTrace("cycloneMonitorAgent", "skipped_by_planner", "skipped"));
  }

  patch.provenanceList = provenance;
  patch.executionTrace = [...state.executionTrace, ...traces];
  return patch;
}

// ---- Node 3: Analytical Wave (Deterministic Safety Engine, A* Routing, Predictive ML) ----
async function analyticalDecisionWaveNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const planned = new Set(state.plannedAgents ?? []);
  const traces: AgentTraceEntry[] = [];
  const patch: Partial<GraphStateType> = {};

  // Maritime Safety Agent (Deterministic Safety Engine)
  if (planned.has("maritimeSafetyAgent")) {
    const res = await executeWithResilience("maritimeSafetyAgent", "deterministic_safety_evaluation", async () => {
      const sa = evaluateMaritimeSafety({
        weather: state.weather,
        oceanographic: state.oceanographic,
        rainfall: state.rainfall,
        cyclone: state.cyclone,
        geospatial: state.geospatial,
        vessel: state.fishingPlan?.vessel,
        seasonalBanActive: state.fisheries?.seasonalBan.isActive,
        fallbackWaveHeightM: state.weatherRisk?.waveHeightM,
        fallbackWindSpeedKmh: state.weatherRisk?.windSpeedKmh,
      });
      patch.safetyAssessment = sa;
      patch.confidenceScore = sa.dataCompletenessPct;
      if (state.weatherRisk) {
        patch.weatherRisk = { ...state.weatherRisk, verdict: sa.legacyVerdict };
      }
    });
    traces.push(res.trace);
  } else {
    traces.push(makeTrace("maritimeSafetyAgent", "skipped_by_planner", "skipped"));
  }

  // Weather-Aware Routing Agent (A* Pathfinder)
  if (planned.has("weatherRoutingAgent") && state.marineData && state.marineData.pfzZones.length > 0) {
    const res = await executeWithResilience("weatherRoutingAgent", "astar_weather_aware_route", async () => {
      const pfz = state.marineData!.pfzZones[0];
      const route = planWeatherAwareRoute({
        start: { lat: state.region.lat, lon: state.region.lon, label: state.region.name },
        end: { lat: pfz.lat, lon: pfz.lon, label: "Nearest PFZ" },
        waveHeightM: state.oceanographic?.waveHeightM ?? state.weatherRisk?.waveHeightM,
        windSpeedKmh: state.weather?.current.windSpeedKmh ?? state.weatherRisk?.windSpeedKmh,
        currentVelocityMs: state.oceanographic?.currentVelocityMs,
        currentDirectionDeg: state.oceanographic?.currentDirectionDeg,
        vessel: state.fishingPlan?.vessel,
      });
      patch.routeAssessment = route;
      patch.routeOptimization = {
        waypoints: route.waypoints.map((w) => ({ lat: w.lat, lon: w.lon })),
        distanceKm: route.distanceKm,
        estTimeHours: route.estTimeHours,
        message: `${route.message} (${route.disclaimer})`,
      };
    });
    traces.push(res.trace);
  } else {
    traces.push(makeTrace("weatherRoutingAgent", "skipped_by_planner", "skipped"));
  }

  // Predictive ML Agent
  if (planned.has("predictiveMlAgent")) {
    const res = await executeWithResilience("predictiveMlAgent", "run_sst_chl_anomaly_models", async () => {
      const ml = await runPredictiveAnalysis(
        state.region,
        state.oceanographic?.sstCelsius ?? state.marineData?.sstCelsius,
        state.oceanographic?.chlorophyllMgM3 ?? state.marineData?.chlorophyll,
      );
      patch.mlPrediction = ml;
    });
    traces.push(res.trace);
  } else {
    traces.push(makeTrace("predictiveMlAgent", "skipped_by_planner", "skipped"));
  }

  patch.executionTrace = [...state.executionTrace, ...traces];
  return patch;
}

// ---- Node 4: Synthesis Agent ----
async function synthesizeResponseNode(state: GraphStateType): Promise<Partial<GraphStateType>> {
  const t0 = Date.now();
  const finalResponse = await synthesizeResponse({
    region: state.region,
    intents: state.intents,
    language: state.language,
    personaMode: state.personaMode,
    marineData: state.marineData,
    weatherRisk: state.weatherRisk,
    geofenceAlerts: state.geofenceAlerts,
    routeOptimization: state.routeOptimization,
    oceanographic: state.oceanographic,
    weather: state.weather,
    rainfall: state.rainfall,
    cyclone: state.cyclone,
    fisheries: state.fisheries,
    geospatial: state.geospatial,
    safetyAssessment: state.safetyAssessment,
    routeAssessment: state.routeAssessment,
    ragCitations: state.ragCitations,
    mlPrediction: state.mlPrediction,
    missingPlanFields: state.missingPlanFields,
    regionSource: state.regionSource,
    userQuery: state.userQuery,
    conversationContext: buildFullContext(state.chatHistory ?? [], state.sessionId),
    timeframe: state.timeframe,
  });

  return {
    finalResponse,
    executionTrace: [
      ...state.executionTrace,
      makeTrace("synthesisAgent", "synthesize_grounded_response", "executed", Date.now() - t0, 0.92),
    ],
  };
}

function routeAfterIntent(state: GraphStateType): string {
  const onlyConv =
    state.intents.length === 1 &&
    (state.intents[0] === "greeting" || state.intents[0] === "smalltalk");
  return onlyConv ? "synthesizeResponse" : "parallelIntelligenceWave";
}

const checkpointer = new MemorySaver();

const workflow = new StateGraph(GraphState)
  .addNode("intentAndTranslation", intentAndTranslationNode)
  .addNode("parallelIntelligenceWave", parallelIntelligenceWaveNode)
  .addNode("analyticalDecisionWave", analyticalDecisionWaveNode)
  .addNode("synthesizeResponse", synthesizeResponseNode)
  .addEdge("__start__", "intentAndTranslation")
  .addConditionalEdges("intentAndTranslation", routeAfterIntent, {
    synthesizeResponse: "synthesizeResponse",
    parallelIntelligenceWave: "parallelIntelligenceWave",
  })
  .addEdge("parallelIntelligenceWave", "analyticalDecisionWave")
  .addEdge("analyticalDecisionWave", "synthesizeResponse")
  .addEdge("synthesizeResponse", END);

export const graph = workflow.compile({ checkpointer });

export async function runQuery(
  userQuery: string,
  chatHistory: { role: string; text: string }[] = [],
  preferredLanguage: string = "English",
  currentRegion?: QueryState["region"],
  sessionId?: string,
  personaMode: QueryState["personaMode"] = "fisherman",
): Promise<QueryState> {
  const result = (await graph.invoke(
    {
      chatHistory,
      userQuery,
      originalQuery: undefined,
      sessionId,
      personaMode,
      region: currentRegion || { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 },
      timestamp: new Date().toISOString(),
      intents: [],
      language: preferredLanguage,
      regionSource: undefined,
      timeframe: null,
      executionTrace: [],
    },
    { configurable: { thread_id: sessionId || `ephemeral-${Date.now()}` } },
  )) as QueryState;

  touchSession(sessionId, {
    region: result.region,
    intents: result.intents,
    answer: result.finalResponse?.text,
  });
  return result;
}

export interface QueryStreamMeta {
  intents: string[];
  plannedAgents?: string[];
  region: QueryState["region"];
  regionSource?: string;
  language: string;
  detectedLanguage?: string;
}

export interface QueryStreamEvents {
  onMeta?: (meta: QueryStreamMeta) => void | Promise<void>;
  onAgent?: (entry: AgentTraceEntry) => void | Promise<void>;
  onDelta?: (token: string) => void | Promise<void>;
  signal?: AbortSignal;
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("cancelled");
}

export async function runQueryStream(
  userQuery: string,
  chatHistory: { role: string; text: string }[] = [],
  preferredLanguage: string = "English",
  currentRegion?: QueryState["region"],
  events: QueryStreamEvents = {},
  sessionId?: string,
  personaMode: QueryState["personaMode"] = "fisherman",
): Promise<QueryState> {
  throwIfCancelled(events.signal);
  let state: GraphStateType = {
    chatHistory,
    userQuery,
    originalQuery: undefined,
    sessionId,
    personaMode,
    region: currentRegion || { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 },
    timestamp: new Date().toISOString(),
    intents: [],
    plannedAgents: [],
    language: preferredLanguage,
    detectedLanguage: undefined,
    regionSource: undefined,
    timeframe: null,
    marineData: undefined,
    weatherRisk: undefined,
    geofenceAlerts: undefined,
    routeOptimization: undefined,
    oceanographic: undefined,
    weather: undefined,
    rainfall: undefined,
    cyclone: undefined,
    fisheries: undefined,
    geospatial: undefined,
    safetyAssessment: undefined,
    routeAssessment: undefined,
    ragCitations: undefined,
    mlPrediction: undefined,
    fishingPlan: undefined,
    missingPlanFields: undefined,
    confidenceScore: undefined,
    provenanceList: undefined,
    executionTrace: [],
    finalResponse: undefined,
  };

  const emitNewTraces = async (prevLen: number, nextTrace: AgentTraceEntry[]) => {
    for (let i = prevLen; i < nextTrace.length; i++) {
      if (events.onAgent) await events.onAgent(nextTrace[i]);
    }
  };

  let prevLen = state.executionTrace.length;
  let partial = await intentAndTranslationNode(state);
  state = { ...state, ...partial };
  await emitNewTraces(prevLen, state.executionTrace);

  if (events.onMeta) {
    await events.onMeta({
      intents: state.intents,
      plannedAgents: state.plannedAgents,
      region: state.region,
      regionSource: state.regionSource,
      language: state.language,
      detectedLanguage: state.detectedLanguage,
    });
  }

  if (routeAfterIntent(state) === "parallelIntelligenceWave") {
    throwIfCancelled(events.signal);
    prevLen = state.executionTrace.length;
    partial = await parallelIntelligenceWaveNode(state);
    state = { ...state, ...partial };
    await emitNewTraces(prevLen, state.executionTrace);

    throwIfCancelled(events.signal);
    prevLen = state.executionTrace.length;
    partial = await analyticalDecisionWaveNode(state);
    state = { ...state, ...partial };
    await emitNewTraces(prevLen, state.executionTrace);
  }

  throwIfCancelled(events.signal);
  const tSynth = Date.now();
  const finalResponse = await synthesizeResponseStream(
    {
      region: state.region,
      intents: state.intents,
      language: state.language,
      personaMode: state.personaMode,
      marineData: state.marineData,
      weatherRisk: state.weatherRisk,
      geofenceAlerts: state.geofenceAlerts,
      routeOptimization: state.routeOptimization,
      oceanographic: state.oceanographic,
      weather: state.weather,
      rainfall: state.rainfall,
      cyclone: state.cyclone,
      fisheries: state.fisheries,
      geospatial: state.geospatial,
      safetyAssessment: state.safetyAssessment,
      routeAssessment: state.routeAssessment,
      ragCitations: state.ragCitations,
      mlPrediction: state.mlPrediction,
      missingPlanFields: state.missingPlanFields,
      regionSource: state.regionSource,
      userQuery: state.userQuery,
      conversationContext: buildFullContext(state.chatHistory ?? [], state.sessionId),
      timeframe: state.timeframe,
    },
    async (token) => {
      if (events.onDelta) await events.onDelta(token);
    },
    { signal: events.signal },
  );

  const synthTrace = makeTrace("synthesisAgent", "synthesize_grounded_response", "executed", Date.now() - tSynth, 0.92);
  state = {
    ...state,
    finalResponse,
    executionTrace: [...state.executionTrace, synthTrace],
  };
  if (events.onAgent) await events.onAgent(synthTrace);

  touchSession(state.sessionId, {
    region: state.region,
    intents: state.intents,
    answer: finalResponse.text,
  });
  return state as QueryState;
}
