export type PersonaMode = "fisherman" | "researcher" | "authority";

export interface Region {
  name: string;
  lat: number;
  lon: number;
}

export interface MapMarker {
  lat: number;
  lon: number;
  label: string;
  type: string;
}

export interface TraceEntry {
  agent: string;
  action: string;
  status?: "executed" | "skipped" | "retried" | "failed";
  durationMs?: number;
  confidence?: number;
  timestamp: string;
  error?: string;
}

export interface DataProvenance {
  provider: string;
  dataset: string;
  sourceUrl?: string;
  license?: string;
  dataKind: string;
  isOfficial: boolean;
  fetchedAt: string;
  validFrom?: string;
  validTo?: string;
  spatialResolution?: string;
  notes?: string;
}

export interface SafetyAssessment {
  recommendation: string;
  legacyVerdict: "safe" | "caution" | "unsafe";
  riskScore: number;
  dataCompletenessPct: number;
  confidenceLevel: "high" | "moderate" | "low";
  checks: {
    parameter: string;
    measuredValue: string;
    thresholdApplied: string;
    status: "pass" | "caution" | "fail" | "missing";
    source: string;
    timestamp: string;
  }[];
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

export interface QueryState {
  chatHistory?: { role: string; text: string }[];
  userQuery: string;
  region: Region;
  timestamp: string;
  intents: string[];
  plannedAgents?: string[];
  language: string;
  personaMode?: PersonaMode;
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
  safetyAssessment?: SafetyAssessment;
  executionTrace: TraceEntry[];
  finalResponse?: {
    text: string;
    mapMarkers: MapMarker[];
    evidence: string[];
  };
}

const rawApiBase = import.meta.env.VITE_API_BASE;
const trimmedApiBase = typeof rawApiBase === "string" ? rawApiBase.trim().replace(/\/+$/, "") : undefined;
export const API_BASE =
  trimmedApiBase === undefined
    ? "http://localhost:3000"
    : trimmedApiBase === ""
      ? ""
      : /^https?:\/\//i.test(trimmedApiBase)
        ? trimmedApiBase
        : !trimmedApiBase.includes(".") && !trimmedApiBase.startsWith("localhost")
          ? `https://${trimmedApiBase}.onrender.com`
          : `https://${trimmedApiBase}`;

export interface StreamMeta {
  intents: string[];
  plannedAgents?: string[];
  region: Region;
  regionSource?: string;
  language: string;
  detectedLanguage?: string;
}

export interface StreamCallbacks {
  onMeta?: (meta: StreamMeta) => void;
  onAgent?: (entry: TraceEntry) => void;
  onDelta?: (token: string) => void;
}

function parseSSEBlock(block: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

export async function queryStream(
  userQuery: string,
  chatHistory: { role: string; text: string }[] = [],
  preferredLanguage: string = "English",
  currentRegion?: Region,
  cbs: StreamCallbacks = {},
  outerSignal?: AbortSignal,
  sessionId?: string,
  personaMode: PersonaMode = "fisherman",
): Promise<QueryState> {
  const QUERY_TIMEOUT_MS = 180_000;
  if (outerSignal?.aborted) throw new Error("cancelled");
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener("abort", onOuterAbort);
  const timer = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}/api/query/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "X-Aquanex-Role": personaMode,
      },
      body: JSON.stringify({ userQuery, chatHistory, preferredLanguage, currentRegion, sessionId, personaMode }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const body = (!res.ok ? await res.json().catch(() => null) : null) as { error?: string } | null;
      throw new Error(body?.error || `Backend returned ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const handleBlock = (block: string): QueryState | null => {
      const parsed = parseSSEBlock(block);
      if (!parsed) return null;
      const { event, data } = parsed;
      if (event === "meta") cbs.onMeta?.(JSON.parse(data) as StreamMeta);
      else if (event === "agent") cbs.onAgent?.(JSON.parse(data) as TraceEntry);
      else if (event === "delta") cbs.onDelta?.((JSON.parse(data) as { token: string }).token ?? "");
      else if (event === "error") {
        const msg = (JSON.parse(data) as { error?: string }).error || "stream error";
        throw new Error(msg);
      } else if (event === "done") return JSON.parse(data) as QueryState;
      return null;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const blocks = buf.split("\n\n");
      buf = blocks.pop() ?? "";
      for (const block of blocks) {
        const final = handleBlock(block);
        if (final) {
          try { reader.cancel(); } catch { /* ignore */ }
          return final;
        }
      }
    }
    if (buf.trim()) {
      const final = handleBlock(buf);
      if (final) return final;
    }
    throw new Error("Stream ended without a result — please retry.");
  } catch (err) {
    if (controller.signal.aborted) {
      if (outerSignal?.aborted) throw new Error("cancelled");
      throw new Error("Query timed out — please retry.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null) as { error?: string } | null;
    throw new Error(err?.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const fetchDashboardSummary = (region: Region) =>
  getJson<any>(`/api/dashboard/summary?name=${encodeURIComponent(region.name)}&lat=${region.lat}&lon=${region.lon}`);

export const evaluateFishingPlanApi = (plan: Record<string, unknown>) =>
  postJson<any>("/api/decision/evaluate", plan);

export const planRouteApi = (payload: { start: Region; end: Region; vessel?: Record<string, unknown> }) =>
  postJson<any>("/api/route/plan", payload);

export const fetchPfzSectors = (region: Region) =>
  getJson<any>(`/api/pfz/sectors?name=${encodeURIComponent(region.name)}&lat=${region.lat}&lon=${region.lon}`);

export const fetchAlertHistoryApi = () =>
  getJson<any>("/api/alerts/history");

export const fetchDatasetsApi = () =>
  getJson<any>("/api/datasets");

export const searchRagApi = (q: string) =>
  getJson<any>(`/api/rag/search?q=${encodeURIComponent(q)}`);

export const fetchMlPredictionApi = (region: Region) =>
  getJson<any>(`/api/ml/predict?name=${encodeURIComponent(region.name)}&lat=${region.lat}&lon=${region.lon}`);

export const fetchSystemHealthApi = () =>
  getJson<any>("/api/system/health");
