import "dotenv/config";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { serve } from "@hono/node-server";
import { z } from "zod";
import { runQuery, runQueryStream } from "./orchestrator/graph.ts";
import { parseIntent } from "./orchestrator/intentParser.ts";
import { getWeatherRisk } from "./agents/weatherRisk.ts";
import { checkGeofence, getGeospatialContext, loadBoundaries, loadHarbours } from "./agents/geofenceAgent.ts";
import { getFisheriesIntelligence } from "./agents/fisheriesIntelligence.ts";
import { suggestQueries, currentHourIST, timeOfDay } from "./services/suggest.ts";
import { translateFromEnglish } from "./services/translation.ts";
import { evaluateFishingPlan } from "./services/fishingDecision.ts";
import { planWeatherAwareRoute } from "./routing/marineRouter.ts";
import { DATASET_CATALOG } from "./data/datasetCatalog.ts";
import { ensureKnowledgeBaseInitialized, getKnowledgeBaseStats, retrieveMarineKnowledge } from "./rag/knowledgeBase.ts";
import { runPredictiveAnalysis } from "./services/mlClient.ts";
import { fetchOpenMeteoMarine, fetchOpenMeteoRainfall, fetchOpenMeteoWeather, fetchHistoricalOceanClimate } from "./providers/openMeteoProvider.ts";
import { fetchNoaaCoastWatch } from "./providers/noaaErddapProvider.ts";
import { fetchCycloneAndOfficialWarnings, loadCachedImdBulletin } from "./providers/cycloneAndImdProvider.ts";
import { getCopernicusMarineStatus, getNasaEarthdataStatus } from "./providers/copernicusAndNasaAdapters.ts";
import { getAllProviderHealth } from "./providers/httpClient.ts";
import { getConfiguredProviders, getLlmMetrics, generateWithLlm } from "./llm/provider.ts";
import { cacheGet, cacheSet, getCacheStats } from "./db/cache.ts";
import { getInfraStatus, initInfrastructure } from "./db/client.ts";
import { getAlertHistory, getIngestionStats, recordAlertsWithDeduplication, startBackgroundIngestionWorker } from "./workers/ingestionWorker.ts";
import { authAndRoleMiddleware, detectPromptInjection, getRequestMetrics, observabilityAndSecurityHeaders, rateLimitMiddleware } from "./middleware/security.ts";
import type { PersonaMode } from "./types.ts";

const PORT = parseInt(process.env.PORT || "3000", 10);

function parseAllowedOrigins(rawOriginEnv?: string): string[] {
  const origins = new Set<string>(["http://localhost:5173", "http://127.0.0.1:5173"]);
  for (const part of (rawOriginEnv || "").split(",")) {
    const cleaned = part.trim().replace(/\/+$/, "");
    if (!cleaned) continue;
    if (/^https?:\/\//i.test(cleaned)) {
      origins.add(cleaned);
    } else {
      origins.add(`https://${cleaned}`);
      if (!cleaned.includes(".") && !cleaned.startsWith("localhost")) {
        origins.add(`https://${cleaned}.onrender.com`);
      }
    }
  }
  return [...origins];
}

const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.FRONTEND_ORIGIN);

const app = new Hono<{ Variables: { personaMode: PersonaMode } }>();

app.use(
  "*",
  cors({
    origin: ALLOWED_ORIGINS,
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "X-API-Key", "Authorization", "X-Aquanex-Role", "X-Request-Id"],
  }),
);
app.use("*", observabilityAndSecurityHeaders());
app.use("/api/*", rateLimitMiddleware(150, 60_000));
app.use("/api/*", authAndRoleMiddleware());

const RegionSchema = z.object({
  name: z.string().min(1).max(120),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});

const QueryBodySchema = z.object({
  userQuery: z.string().trim().min(1).max(2000),
  chatHistory: z.array(z.object({ role: z.string(), text: z.string() })).optional(),
  preferredLanguage: z.string().optional(),
  currentRegion: RegionSchema.optional(),
  sessionId: z.string().max(120).optional(),
  personaMode: z.enum(["fisherman", "researcher", "authority"]).optional(),
});

const FishingPlanBodySchema = z.object({
  sessionId: z.string().optional(),
  origin: RegionSchema,
  destination: RegionSchema.optional(),
  departureDate: z.string().optional(),
  departureTime: z.string().optional(),
  expectedReturnTime: z.string().optional(),
  expectedDurationHours: z.number().positive().max(360).optional(),
  vessel: z
    .object({
      vesselType: z.enum(["non_motorized_catamaran", "motorized_frp_obm", "mechanized_trawler", "deep_sea_liner"]).optional(),
      lengthM: z.number().positive().max(200).optional(),
      cruiseSpeedKnots: z.number().positive().max(50).optional(),
      enginePowerHp: z.number().positive().max(10000).optional(),
      fuelCapacityLiters: z.number().positive().max(100000).optional(),
      availableFuelLiters: z.number().min(0).max(100000).optional(),
      fuelBurnLitersPerHour: z.number().positive().max(1000).optional(),
      maxSafeWaveM: z.number().positive().max(15).optional(),
      maxSafeWindKmh: z.number().positive().max(200).optional(),
      gearType: z.string().max(80).optional(),
    })
    .optional(),
});

function parseLatLonQuery(c: { req: { query: (k: string) => string | undefined } }): { name: string; lat: number; lon: number } | null {
  const name = (c.req.query("name") || c.req.query("place") || "Visakhapatnam").slice(0, 80);
  const lat = parseFloat(c.req.query("lat") || "17.6868");
  const lon = parseFloat(c.req.query("lon") || "83.2185");
  if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }
  return { name, lat, lon };
}

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "aquanex-backend",
    version: "2.0.0",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/system/health", (c) => {
  return c.json({
    status: "ok",
    service: "aquanex-backend",
    timestamp: new Date().toISOString(),
    infrastructure: getInfraStatus(),
    cache: getCacheStats(),
    ingestion: getIngestionStats(),
    knowledgeBase: getKnowledgeBaseStats(),
    llmProviders: getConfiguredProviders(),
    llmMetrics: getLlmMetrics(),
    dataProviders: getAllProviderHealth(),
    optionalAdapters: [getCopernicusMarineStatus(), getNasaEarthdataStatus()],
    requests: getRequestMetrics(),
  });
});

app.get("/api/intents", async (c) => {
  const q = c.req.query("q");
  if (!q) return c.json({ error: "Missing ?q=userQuery" }, 400);
  try {
    const parsed = await parseIntent(q);
    return c.json(parsed);
  } catch (err) {
    console.error("[server] /api/intents error:", err);
    return c.json({ error: "Failed to parse intent" }, 500);
  }
});

app.post("/api/query", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = QueryBodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: "Invalid request body", details: parsed.error.issues }, 400);
  }
  const body = parsed.data;
  if (detectPromptInjection(body.userQuery)) {
    return c.json({ error: "Query rejected by prompt-injection safety filter" }, 400);
  }
  try {
    const result = await runQuery(
      body.userQuery,
      body.chatHistory || [],
      body.preferredLanguage || "English",
      body.currentRegion,
      body.sessionId,
      body.personaMode || c.get("personaMode") || "fisherman",
    );
    return c.json(result);
  } catch (err) {
    console.error("[server] /api/query error:", err);
    return c.json({ error: "Internal server error" }, 500);
  }
});

app.post("/api/query/stream", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = QueryBodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: "Invalid request body", details: parsed.error.issues }, 400);
  }
  const body = parsed.data;
  if (detectPromptInjection(body.userQuery)) {
    return c.json({ error: "Query rejected by prompt-injection safety filter" }, 400);
  }

  return streamSSE(c, async (stream) => {
    let closed = false;
    (c.req.raw.signal as AbortSignal | undefined)?.addEventListener("abort", () => { closed = true; });
    const send = async (event: string, data: unknown) => {
      if (closed) return;
      try {
        await stream.writeSSE({ event, data: typeof data === "string" ? data : JSON.stringify(data) });
      } catch {
        closed = true;
      }
    };
    try {
      const result = await runQueryStream(
        body.userQuery,
        body.chatHistory || [],
        body.preferredLanguage || "English",
        body.currentRegion,
        {
          onMeta: (meta) => send("meta", meta),
          onAgent: (entry) => send("agent", entry),
          onDelta: (token) => send("delta", { token }),
          signal: c.req.raw.signal as AbortSignal | undefined,
        },
        body.sessionId,
        body.personaMode || c.get("personaMode") || "fisherman",
      );
      await send("done", result);
    } catch (err) {
      if (err instanceof Error && err.message === "cancelled") {
        await send("error", { error: "cancelled" });
      } else {
        console.error("[server] /api/query/stream error:", err);
        await send("error", { error: "Internal server error" });
      }
    }
  });
});

app.get("/api/opening", async (c) => {
  const loc = parseLatLonQuery(c);
  if (!loc) return c.json({ error: "Invalid lat/lon query params" }, 400);
  const language = c.req.query("language") || "English";
  const suggestionsOnly = c.req.query("suggestionsOnly") === "1";

  try {
    const weather = await getWeatherRisk(loc);
    const hour = currentHourIST();
    const tod = timeOfDay(hour);
    const suggestions = suggestQueries(loc.name, weather.verdict, weather.alerts, hour);
    if (suggestionsOnly) return c.json({ suggestions, place: loc.name, language });

    const alertBit = weather.alerts.length > 0 ? ` Alerts: ${weather.alerts.join(", ")}.` : "";
    const fallback =
      `Good ${tod}! I'm AQUANEX, your evidence-grounded marine intelligence assistant for ${loc.name}. ` +
      `Current sea state is ${weather.verdict} (waves ${weather.waveHeightM} m, wind ${weather.windSpeedKmh} km/h). Ask about fishing plans, weather, rainfall, alerts, or safe routes.`;

    let greeting = fallback;
    const llmGreeting = await generateWithLlm(
      `Write a concise 1-2 sentence greeting from AQUANEX, an evidence-grounded marine intelligence platform. Facts: time=${tod}, place=${loc.name}, sea=${weather.verdict} (waves ${weather.waveHeightM} m, wind ${weather.windSpeedKmh} km/h).${alertBit} Plain text, no markdown, no emojis.`,
      { system: "Write warm concise greetings in English.", temperature: 0.4, maxTokens: 120, timeoutMs: 8000 },
    );
    if (llmGreeting?.text) greeting = llmGreeting.text;

    const text = await translateFromEnglish(greeting, language);
    return c.json({ greeting: text, suggestions, place: loc.name, language });
  } catch (err) {
    console.error("[server] /api/opening error:", err);
    return c.json({ error: "Failed to build opening" }, 500);
  }
});

app.get("/api/check_alerts", async (c) => {
  const loc = parseLatLonQuery(c);
  if (!loc) return c.json({ error: "Invalid lat/lon query params" }, 400);
  try {
    const [weatherRisk, geofenceAlerts, cyclone] = await Promise.all([
      getWeatherRisk(loc),
      checkGeofence(loc),
      fetchCycloneAndOfficialWarnings(loc),
    ]);
    recordAlertsWithDeduplication([...cyclone.officialWarnings, ...cyclone.modelDerivedAdvisories], loc);

    const alerts: string[] = [];
    for (const w of cyclone.officialWarnings) {
      alerts.push(`[OFFICIAL - ${w.issuer}] ${w.title}`);
    }
    if (weatherRisk.verdict === "unsafe" || weatherRisk.alerts.length > 0) {
      alerts.push(`Sea-State Alert: ${weatherRisk.alerts.join(", ") || "rough seas"} — Verdict: ${weatherRisk.verdict}.`);
    }
    for (const geo of geofenceAlerts || []) {
      if (geo.alertLevel === "danger" || geo.alertLevel === "warning") {
        alerts.push(`Geofence ${geo.alertLevel}: ${geo.message}`);
      }
    }
    return c.json({
      alerts,
      officialWarnings: cyclone.officialWarnings,
      modelDerivedAdvisories: cyclone.modelDerivedAdvisories,
      activeCyclones: cyclone.activeCyclones,
    });
  } catch (err) {
    console.error("[server] /api/check_alerts error:", err);
    return c.json({ error: "Failed to check alerts" }, 500);
  }
});

app.get("/api/alerts/history", (c) => {
  const includeExpired = c.req.query("includeExpired") !== "false";
  return c.json({
    alerts: getAlertHistory(includeExpired),
    ingestion: getIngestionStats(),
  });
});

app.get("/api/dashboard/summary", async (c) => {
  const loc = parseLatLonQuery(c);
  if (!loc) return c.json({ error: "Invalid lat/lon query params" }, 400);

  const cacheKey = `dash:${loc.lat.toFixed(2)}:${loc.lon.toFixed(2)}`;
  try {
    const cached = await cacheGet<Record<string, unknown>>(cacheKey);
    if (cached) return c.json({ ...cached, region: loc });

    const [report, historical] = await Promise.all([
      evaluateFishingPlan({ origin: loc }),
      fetchHistoricalOceanClimate(loc.lat, loc.lon, 30),
    ]);
    const payload = {
      region: loc,
      evaluatedAt: report.evaluatedAt,
      weather: report.weather,
      oceanographic: report.oceanographic,
      rainfall: report.rainfall,
      cyclone: report.cyclone,
      fisheries: report.fisheries,
      geospatial: report.geospatial,
      safety: report.safety,
      route: report.route,
      historical,
      provenance: report.provenance,
    };
    await cacheSet(cacheKey, payload, 180);
    return c.json(payload);
  } catch (err) {
    console.error("[server] /api/dashboard/summary error:", err);
    return c.json({ error: "Failed to compile marine dashboard summary" }, 500);
  }
});

app.post("/api/decision/evaluate", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = FishingPlanBodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: "Invalid fishing plan input", details: parsed.error.issues }, 400);
  }
  try {
    const report = await evaluateFishingPlan(parsed.data, parsed.data.sessionId);
    return c.json(report);
  } catch (err) {
    console.error("[server] /api/decision/evaluate error:", err);
    return c.json({ error: "Failed to evaluate fishing plan" }, 500);
  }
});

app.post("/api/route/plan", async (c) => {
  const RouteBodySchema = z.object({
    start: RegionSchema,
    end: RegionSchema,
    vessel: FishingPlanBodySchema.shape.vessel,
  });
  const raw = await c.req.json().catch(() => null);
  const parsed = RouteBodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: "Invalid route request", details: parsed.error.issues }, 400);
  }
  try {
    const [wx, marine] = await Promise.all([
      fetchOpenMeteoWeather(parsed.data.start.lat, parsed.data.start.lon),
      fetchOpenMeteoMarine(parsed.data.start.lat, parsed.data.start.lon),
    ]);
    const route = planWeatherAwareRoute({
      start: { lat: parsed.data.start.lat, lon: parsed.data.start.lon, label: parsed.data.start.name },
      end: { lat: parsed.data.end.lat, lon: parsed.data.end.lon, label: parsed.data.end.name },
      waveHeightM: marine?.waveHeightM,
      windSpeedKmh: wx?.current.windSpeedKmh,
      currentVelocityMs: marine?.currentVelocityMs,
      currentDirectionDeg: marine?.currentDirectionDeg,
      vessel: parsed.data.vessel,
    });
    return c.json(route);
  } catch (err) {
    console.error("[server] /api/route/plan error:", err);
    return c.json({ error: "Failed to compute route" }, 500);
  }
});

app.get("/api/pfz/sectors", async (c) => {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "data", "incois_pfz_sectors.json"), "utf-8");
    const parsed = JSON.parse(raw) as { sectors?: unknown[] };
    const loc = parseLatLonQuery(c) ?? { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 };
    const active = await getFisheriesIntelligence(loc);
    return c.json({
      sectors: parsed.sectors ?? [],
      activeSectorSummary: active,
    });
  } catch (err) {
    return c.json({ error: "Failed to load PFZ sectors" }, 500);
  }
});

app.get("/api/geospatial/context", async (c) => {
  const loc = parseLatLonQuery(c);
  if (!loc) return c.json({ error: "Invalid lat/lon query params" }, 400);
  const [context, boundaries, harbours] = await Promise.all([
    getGeospatialContext(loc),
    Promise.resolve(loadBoundaries()),
    Promise.resolve(loadHarbours()),
  ]);
  return c.json({ context, boundaries, harbours });
});

app.get("/api/datasets", (c) => {
  return c.json({
    datasets: DATASET_CATALOG,
    optionalAdapters: [getCopernicusMarineStatus(), getNasaEarthdataStatus()],
  });
});

app.get("/api/rag/search", async (c) => {
  const q = (c.req.query("q") || "INCOIS PFZ seasonal ban").slice(0, 300);
  const topK = Math.min(8, Math.max(1, parseInt(c.req.query("topK") || "4", 10) || 4));
  const citations = await retrieveMarineKnowledge(q, { topK });
  return c.json({ query: q, citations, stats: getKnowledgeBaseStats() });
});

app.get("/api/ml/predict", async (c) => {
  const loc = parseLatLonQuery(c);
  if (!loc) return c.json({ error: "Invalid lat/lon query params" }, 400);
  const [noaa, marine] = await Promise.all([
    fetchNoaaCoastWatch(loc.lat, loc.lon),
    fetchOpenMeteoMarine(loc.lat, loc.lon),
  ]);
  const summary = await runPredictiveAnalysis(
    loc,
    noaa.sstCelsius ?? marine?.sstCelsius,
    noaa.chlorophyllMgM3,
  );
  return c.json({ region: loc, prediction: summary });
});

async function bootstrap(): Promise<void> {
  await Promise.all([initInfrastructure(), ensureKnowledgeBaseInitialized()]);
  if (process.env.DISABLE_BACKGROUND_WORKER !== "true") {
    startBackgroundIngestionWorker();
  }
  console.log(`[aquanex] Starting backend on port ${PORT}...`);
  serve({ fetch: app.fetch, port: PORT }, (info) => {
    console.log(`[aquanex] Backend running at http://localhost:${info.port}`);
  });
}

const isEntrypoint = Boolean(process.argv[1]) && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (isEntrypoint && process.env.NODE_ENV !== "test") {
  void bootstrap();
}

export { app };
