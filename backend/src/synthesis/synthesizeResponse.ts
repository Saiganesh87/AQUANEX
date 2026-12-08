import type { QueryState } from "../types.ts";
import { timeframeLabel, type Timeframe } from "../orchestrator/intentParser.ts";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { translateFromEnglish } from "../services/translation.ts";
import { generateWithLlm } from "../llm/provider.ts";

const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3:8b";

export type SynthesisInput = Pick<
  QueryState,
  | "region"
  | "intents"
  | "language"
  | "marineData"
  | "weatherRisk"
  | "geofenceAlerts"
  | "routeOptimization"
  | "oceanographic"
  | "weather"
  | "rainfall"
  | "cyclone"
  | "fisheries"
  | "geospatial"
  | "safetyAssessment"
  | "routeAssessment"
  | "ragCitations"
  | "mlPrediction"
  | "missingPlanFields"
  | "personaMode"
> & {
  regionSource?: string;
  userQuery?: string;
  conversationContext?: string;
  timeframe?: Timeframe | null;
};

type FinalResponse = NonNullable<QueryState["finalResponse"]>;
type MapMarker = FinalResponse["mapMarkers"][number];

function verdictAdvice(verdict: "safe" | "caution" | "unsafe" | undefined): string {
  if (verdict === "safe") {
    return "Conditions appear suitable under configured criteria — continue monitoring IMD/harbour updates (safety is never guaranteed).";
  }
  if (verdict === "unsafe") {
    return "High risk / unsafe under configured criteria — remain ashore and await official improvement.";
  }
  return "Caution required — venture out only within vessel limits and monitor IMD updates closely.";
}

export function productivityNote(sst?: number, chl?: number): string | null {
  if (sst === undefined || chl === undefined) return null;
  const sstFav = sst >= 27 && sst <= 29.5;
  const chlFav = chl >= 0.5;
  if (sstFav && chlFav) {
    return `Productivity favourable: SST ${sst}°C with chlorophyll ${chl} mg/m³ supports plankton growth — good PFZ front indicator (chlorophyll alone does not guarantee catch).`;
  }
  const reasons: string[] = [];
  if (!sstFav) reasons.push(sst > 29.5 ? `SST ${sst}°C is warm, pushing thermal fronts offshore` : `SST ${sst}°C is cool for this sector`);
  if (!chlFav) reasons.push(`chlorophyll ${chl} mg/m³ is low, indicating weak plankton bloom`);
  return `Productivity subdued: ${reasons.join("; ")} — fish may be deeper or dispersed, prefer the nearest PFZ marker.`;
}

interface HistorySnap { sector: string; date: string; sstCelsius: number; chlorophyll: number; }
let historyCache: HistorySnap[] | null = null;
function loadHistory(): HistorySnap[] {
  if (historyCache) return historyCache;
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "..", "data", "productivity_history.json"), "utf-8");
    historyCache = (JSON.parse(raw) as { snapshots: HistorySnap[] }).snapshots;
  } catch {
    historyCache = [];
  }
  return historyCache;
}

export function productivityTrend(sectorSource: string, sst?: number, chl?: number): string | null {
  if (sst === undefined || chl === undefined) return null;
  const snaps = loadHistory().filter((s) => sectorSource.toLowerCase().includes(s.sector.toLowerCase()));
  if (snaps.length < 2) return null;
  const first = snaps[0];
  const dChl = +(chl - first.chlorophyll).toFixed(2);
  const dSst = +(sst - first.sstCelsius).toFixed(1);
  const dir = dChl < 0 ? "declined" : dChl > 0 ? "improved" : "steady";
  return `Productivity trend: chlorophyll ${dir} from ${first.chlorophyll} (${first.date}) to ${chl} now (${dChl >= 0 ? "+" : ""}${dChl}), SST ${first.sstCelsius}°C -> ${sst}°C (${dSst >= 0 ? "+" : ""}${dSst}).`;
}

function buildTemplateText(input: SynthesisInput): string {
  const { region, marineData: marine, weatherRisk: weather } = input;
  const sentences: string[] = [];

  if (input.safetyAssessment) {
    const sa = input.safetyAssessment;
    const recLabel = sa.recommendation.replace(/_/g, " ").toUpperCase();
    sentences.push(
      `**Assessment: ${recLabel}** (risk index ${sa.riskScore}/100, data completeness ${sa.dataCompletenessPct}%, confidence ${sa.confidenceLevel}). ${sa.reasons[0] ?? ""}`,
    );
  } else if (weather) {
    sentences.push(
      `Sea conditions near ${region.name} are **${weather.verdict}**: waves **${weather.waveHeightM} m**, wind **${weather.windSpeedKmh} km/h**. ${verdictAdvice(weather.verdict)}`,
    );
  }

  if (marine && marine.pfzZones.length > 0) {
    const nearest = marine.pfzZones[0];
    let pfz = `The nearest Potential Fishing Zone is **${nearest.distanceKm} km** away on your map`;
    if (marine.sstCelsius !== undefined) pfz += `, with SST **${marine.sstCelsius}°C**`;
    if (marine.chlorophyll !== undefined) pfz += ` and chlorophyll **${marine.chlorophyll} mg/m³**`;
    pfz += ".";
    sentences.push(pfz);
  }

  if (input.rainfall) {
    sentences.push(
      `Rainfall: forecast next 24h **${input.rainfall.forecast.next24hTotalMm} mm** (${input.rainfall.forecast.maxProbabilityPct}% max probability); observed/ERA5 past 7 days **${input.rainfall.observed.past7dTotalMm ?? "unavailable"} mm**.`,
    );
  }

  if (input.cyclone) {
    if (input.cyclone.officialWarnings.length > 0) {
      sentences.push(`Official warnings: ${input.cyclone.officialWarnings.map((w) => w.title).join("; ")}.`);
    } else if (input.cyclone.modelDerivedAdvisories.length > 0) {
      sentences.push(`Model-derived advisories (non-official): ${input.cyclone.modelDerivedAdvisories.map((w) => w.title).join("; ")}.`);
    }
  }

  if (input.geofenceAlerts && input.geofenceAlerts.length > 0) {
    sentences.push(`Boundary notice: ${input.geofenceAlerts.map((a) => `${a.zoneName} (${a.alertLevel}): ${a.message}`).join(" ")}`);
  }

  if (input.routeAssessment) {
    sentences.push(`${input.routeAssessment.message} (${input.routeAssessment.disclaimer})`);
  } else if (input.routeOptimization) {
    sentences.push(input.routeOptimization.message);
  }

  if (input.mlPrediction?.sstAnomaly) {
    const a = input.mlPrediction.sstAnomaly;
    sentences.push(
      `Predictive ML baseline (${input.mlPrediction.modelVersion}): SST ${a.currentSstC}°C vs ${a.baselineMeanC}°C mean (z=${a.zScore}, ${a.severity}); chlorophyll trend ${input.mlPrediction.chlorophyllTrend?.direction ?? "stable"}.`,
    );
  }

  if (input.ragCitations && input.ragCitations.length > 0) {
    sentences.push(`Reference (${input.ragCitations[0].title}): ${input.ragCitations[0].excerpt.slice(0, 180)}...`);
  }

  if (input.missingPlanFields && input.missingPlanFields.length > 0) {
    sentences.push(`For a tailored vessel check and fuel estimate, share your ${input.missingPlanFields.join(" and ")}.`);
  }

  const prod = productivityNote(marine?.sstCelsius, marine?.chlorophyll);
  if (prod) sentences.push(prod);

  return `For ${region.name}: ${sentences.join(" ")}`.trim();
}

function buildMapMarkers(input: SynthesisInput): MapMarker[] {
  const markers: MapMarker[] = [];
  const { region, marineData: marine, weatherRisk: weather } = input;

  if (marine) {
    for (const zone of marine.pfzZones) {
      markers.push({
        lat: zone.lat,
        lon: zone.lon,
        label: `PFZ (${zone.distanceKm} km)`,
        type: "pfz",
      });
    }
  }

  if (weather && weather.verdict !== "safe") {
    markers.push({
      lat: region.lat,
      lon: region.lon,
      label: `Weather: ${weather.verdict}`,
      type: "hazard",
    });
  }

  if (input.cyclone) {
    for (const c of input.cyclone.activeCyclones) {
      markers.push({
        lat: c.lat,
        lon: c.lon,
        label: `Cyclone ${c.name} (${c.category})`,
        type: "cyclone",
      });
    }
  }

  if (input.geofenceAlerts) {
    for (const alert of input.geofenceAlerts) {
      if (alert.alertLevel === "info") continue;
      markers.push({
        lat: region.lat,
        lon: region.lon,
        label: `Geofence: ${alert.zoneName}`,
        type: "hazard",
      });
    }
  }

  const routeWps = input.routeAssessment?.waypoints ?? input.routeOptimization?.waypoints;
  if (routeWps) {
    for (let i = 0; i < routeWps.length; i++) {
      const wp = routeWps[i];
      markers.push({
        lat: wp.lat,
        lon: wp.lon,
        label: "label" in wp && typeof wp.label === "string" && wp.label ? wp.label : `Waypoint ${i + 1}`,
        type: "route",
      });
    }
  }

  return markers;
}

function buildEvidence(input: SynthesisInput): string[] {
  const evidence: string[] = [];
  const { marineData: marine, weatherRisk: weather } = input;

  if (marine) {
    evidence.push(`INCOIS PFZ data (${marine.source}): ${marine.pfzZones.length} zone(s) found`);
    const parts: string[] = [];
    if (marine.sstCelsius !== undefined) parts.push(`SST ${marine.sstCelsius}°C`);
    if (marine.chlorophyll !== undefined) parts.push(`chlorophyll ${marine.chlorophyll} mg/m³`);
    if (parts.length > 0) evidence.push(parts.join(", "));
    const prod = productivityNote(marine.sstCelsius, marine.chlorophyll);
    if (prod) evidence.push(prod);
  }
  if (weather) {
    evidence.push(`IMD/Open-Meteo sea state: waves ${weather.waveHeightM} m, wind ${weather.windSpeedKmh} km/h`);
    if (weather.alerts.length > 0) evidence.push(`Active alerts: ${weather.alerts.join(", ")}`);
    else evidence.push("No active alerts");
    evidence.push(`Risk reasoning: ${weather.reasoning}`);
  }
  if (input.rainfall) {
    evidence.push(
      `Rainfall — Forecast 24h: ${input.rainfall.forecast.next24hTotalMm} mm (max prob ${input.rainfall.forecast.maxProbabilityPct}%); Observed/ERA5 7d: ${input.rainfall.observed.past7dTotalMm ?? "unavailable"} mm`,
    );
  }
  if (input.safetyAssessment) {
    evidence.push(
      `Deterministic Safety Engine: ${input.safetyAssessment.recommendation} (score ${input.safetyAssessment.riskScore}/100, completeness ${input.safetyAssessment.dataCompletenessPct}%)`,
    );
  }
  if (input.geofenceAlerts && input.geofenceAlerts.length > 0) {
    evidence.push(`Geofence Alerts: ${input.geofenceAlerts.map((a) => `[${a.alertLevel}] ${a.zoneName}: ${a.message}`).join("; ")}`);
  } else {
    evidence.push("Geofence: no boundary violations for this location");
  }
  if (input.routeAssessment) {
    evidence.push(`A* Route: ${input.routeAssessment.distanceKm} km, ~${input.routeAssessment.estTimeHours} h (${input.routeAssessment.algorithm}) — decision-support only`);
  } else if (input.routeOptimization) {
    evidence.push(`Route Optimization: ${input.routeOptimization.message}`);
  }
  if (input.ragCitations && input.ragCitations.length > 0) {
    evidence.push(`RAG Knowledge: ${input.ragCitations.map((c) => `${c.title} [${c.docType}, ${c.publishedAt}]`).join("; ")}`);
  }
  if (input.mlPrediction?.sstAnomaly) {
    evidence.push(
      `ML Baseline (${input.mlPrediction.backendSource}): SST z=${input.mlPrediction.sstAnomaly.zScore} (${input.mlPrediction.sstAnomaly.severity}), drift=${input.mlPrediction.driftStatus}`,
    );
  }
  return evidence;
}

function buildSynthesisPrompt(input: SynthesisInput): { system: string; prompt: string } {
  const facts: string[] = [
    ...(input.timeframe ? [`Timeframe: ${timeframeLabel(input.timeframe)}`] : []),
    `Region: ${input.region.name}`,
    `Persona mode: ${input.personaMode ?? "fisherman"}`,
  ];

  if (input.safetyAssessment) {
    facts.push(`Deterministic Safety Recommendation (AUTHORITATIVE — DO NOT OVERRIDE): ${input.safetyAssessment.recommendation} (risk ${input.safetyAssessment.riskScore}/100, completeness ${input.safetyAssessment.dataCompletenessPct}%, confidence ${input.safetyAssessment.confidenceLevel})`);
    facts.push(`Safety reasons: ${input.safetyAssessment.reasons.join(" | ")}`);
  } else if (input.weatherRisk) {
    facts.push(`Safety verdict: ${input.weatherRisk.verdict}, waves ${input.weatherRisk.waveHeightM} m, wind ${input.weatherRisk.windSpeedKmh} km/h`);
  }

  if (input.marineData && input.marineData.pfzZones.length > 0) {
    facts.push(`Nearest PFZ distance: ${input.marineData.pfzZones[0].distanceKm} km`);
    if (input.marineData.sstCelsius !== undefined) facts.push(`SST: ${input.marineData.sstCelsius}°C`);
    if (input.marineData.chlorophyll !== undefined) facts.push(`Chlorophyll: ${input.marineData.chlorophyll} mg/m³ (note: chlorophyll alone does not guarantee fish availability)`);
  }
  if (input.rainfall) {
    facts.push(`Forecast rainfall 24h: ${input.rainfall.forecast.next24hTotalMm} mm (${input.rainfall.forecast.maxProbabilityPct}% prob)`);
    facts.push(`Observed/ERA5 rainfall 7d: ${input.rainfall.observed.past7dTotalMm ?? "unavailable"} mm`);
  }
  if (input.cyclone) {
    facts.push(
      input.cyclone.officialWarnings.length > 0
        ? `Official warnings: ${input.cyclone.officialWarnings.map((w) => w.title).join("; ")}`
        : "Official warnings: none active in feed (not a guarantee of safety)",
    );
  }
  if (input.geofenceAlerts && input.geofenceAlerts.length > 0) {
    facts.push(`Boundary alerts: ${input.geofenceAlerts.map((a) => `${a.zoneName}: ${a.message}`).join("; ")}`);
  }
  if (input.routeAssessment) {
    facts.push(`Route suggestion (decision-support, NOT certified navigation): ${input.routeAssessment.message}`);
  }
  if (input.ragCitations && input.ragCitations.length > 0) {
    facts.push(`Knowledge citations: ${input.ragCitations.map((c) => `${c.title} (${c.docType}): ${c.excerpt.slice(0, 180)}`).join(" | ")}`);
  }
  if (input.mlPrediction?.sstAnomaly) {
    facts.push(`ML anomaly/trend: SST z=${input.mlPrediction.sstAnomaly.zScore} (${input.mlPrediction.sstAnomaly.severity}), Chl trend=${input.mlPrediction.chlorophyllTrend?.direction}`);
  }
  if (input.missingPlanFields && input.missingPlanFields.length > 0) {
    facts.push(`Ask gently for missing trip details: ${input.missingPlanFields.join(", ")}`);
  }

  const system =
    "You are AQUANEX, an evidence-grounded Agentic AI Marine Intelligence assistant for fishermen, researchers, and coastal authorities. " +
    "Explain the deterministic safety and environmental facts clearly in plain Markdown (**bold** numbers/verdict, short '- ' bullets). " +
    "STRICT RULES: Never invent measurements, never override the deterministic safety recommendation, never guarantee fishing is safe, " +
    "never equate chlorophyll with guaranteed fish catch, never present approximate routes as certified navigation, and clearly separate forecast vs observed rainfall.";

  const prompt =
    `CONVERSATION CONTEXT:\n${(input.conversationContext ?? "").trim() || "(first turn)"}\n\n` +
    `USER QUESTION: "${input.userQuery ?? ""}"\n\n` +
    `GROUND-TRUTH FACTS:\n${facts.map((f) => `- ${f}`).join("\n")}\n\n` +
    `Write a clear, concise 120-200 word answer in ENGLISH directly answering the question, citing exact numbers from GROUND-TRUTH FACTS.`;

  return { system, prompt };
}

async function streamOllama(
  system: string,
  prompt: string,
  onToken: (token: string) => void | Promise<void>,
  opts?: { signal?: AbortSignal },
): Promise<string> {
  const res = await fetch(`${OLLAMA_HOST}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      prompt,
      system,
      options: { temperature: 0.25, num_predict: 1024 },
      think: false,
      stream: true,
    }),
    signal: opts?.signal,
  });
  if (!res.ok || !res.body) throw new Error(`Ollama returned ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let full = "";
  const feed = async (line: string) => {
    const t = line.trim();
    if (!t) return;
    let obj: { response?: string; error?: string };
    try {
      obj = JSON.parse(t);
    } catch {
      return;
    }
    if (obj.error) throw new Error(obj.error);
    if (obj.response) {
      full += obj.response;
      await onToken(obj.response);
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) await feed(line);
  }
  if (buf.trim()) await feed(buf);
  reader.releaseLock();
  return full.trim();
}

function isAbort(err: unknown): boolean {
  return (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && /abort/i.test(err.message));
}

function buildGreeting(input: SynthesisInput): string {
  const spot = input.region?.name ?? "your coast";
  return (
    `Hello! I'm AQUANEX, your evidence-grounded marine intelligence platform. ` +
    `Your active location is ${spot} — ask me about sea safety, Potential Fishing Zones, rainfall, cyclone alerts, routes, or ocean analytics.`
  );
}

function smalltalkFallback(): string {
  return (
    "You're welcome! I'm AQUANEX — I combine real-world oceanography, weather, rainfall, cyclone bulletins, " +
    "deterministic safety rules, and weather-aware routing. Tell me your coastal location or fishing plan anytime."
  );
}

export async function synthesizeResponseStream(
  state: SynthesisInput,
  onToken: (token: string) => void | Promise<void>,
  opts?: { signal?: AbortSignal },
): Promise<FinalResponse> {
  if (state.intents.length === 1 && state.intents[0] === "greeting") {
    const text = await translateFromEnglish(buildGreeting(state), state.language);
    await onToken(text);
    return { text, mapMarkers: [], evidence: ["Conversational greeting — no marine data fetched"] };
  }
  if (state.intents.length === 1 && state.intents[0] === "smalltalk") {
    const text = await translateFromEnglish(smalltalkFallback(), state.language);
    await onToken(text);
    return { text, mapMarkers: [], evidence: ["Smalltalk — conversational response"] };
  }

  const mapMarkers = buildMapMarkers(state);
  const evidenceBase = buildEvidence(state);
  const fallback = buildTemplateText(state);
  const { system, prompt } = buildSynthesisPrompt(state);

  // If Gemini or OpenAI is configured, use generateWithLlm; otherwise try streaming Ollama
  if (process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY) {
    const llmRes = await generateWithLlm(prompt, { system, temperature: 0.25, maxTokens: 900 });
    if (llmRes?.text) {
      const translatedText = await translateFromEnglish(llmRes.text, state.language);
      await onToken(translatedText);
      return {
        text: translatedText,
        mapMarkers,
        evidence: [...evidenceBase, `synthesis: llm (${llmRes.provider}/${llmRes.model}) — evidence-grounded`],
      };
    }
  }

  let streamed = "";
  try {
    const text = await streamOllama(system, prompt, async (tok) => {
      streamed += tok;
      await onToken(tok);
    }, { signal: opts?.signal });
    if (!text) throw new Error("Empty Ollama response");
    const translatedText = await translateFromEnglish(text, state.language);
    return {
      text: translatedText,
      mapMarkers,
      evidence: [...evidenceBase, `synthesis: llm-stream (${OLLAMA_MODEL}) — verbatim-grounded`],
    };
  } catch (err) {
    if (isAbort(err)) {
      if (streamed.trim()) {
        const translatedText = await translateFromEnglish(streamed.trim(), state.language);
        return {
          text: translatedText,
          mapMarkers,
          evidence: [...evidenceBase, `synthesis: llm-stream (${OLLAMA_MODEL}) — partial`],
        };
      }
      throw new Error("cancelled");
    }
    const translatedText = await translateFromEnglish(fallback, state.language);
    await onToken(translatedText);
    return {
      text: translatedText,
      mapMarkers,
      evidence: [...evidenceBase, `synthesis: template (${OLLAMA_MODEL}) — template fallback`],
    };
  }
}

export async function synthesizeResponse(state: SynthesisInput): Promise<FinalResponse> {
  console.log(`[synthesizeResponse] called for ${state.region.name} intents=${state.intents.join(",")}`);

  if (state.intents.length === 1 && state.intents[0] === "greeting") {
    const text = await translateFromEnglish(buildGreeting(state), state.language);
    return { text, mapMarkers: [], evidence: ["Conversational greeting — no marine data fetched"] };
  }
  if (state.intents.length === 1 && state.intents[0] === "smalltalk") {
    const text = await translateFromEnglish(smalltalkFallback(), state.language);
    return { text, mapMarkers: [], evidence: ["Smalltalk — conversational response"] };
  }

  const mapMarkers = buildMapMarkers(state);
  const evidenceBase = buildEvidence(state);
  const fallback = buildTemplateText(state);
  const { system, prompt } = buildSynthesisPrompt(state);

  const llmRes = await generateWithLlm(prompt, { system, temperature: 0.25, maxTokens: 900, timeoutMs: 12000 });
  const text = llmRes?.text || fallback;
  const via = llmRes ? "llm" : "template";
  const modelLabel = llmRes ? `${llmRes.provider}/${llmRes.model}` : OLLAMA_MODEL;

  const translatedText = await translateFromEnglish(text, state.language);
  const evidence = [
    ...evidenceBase,
    `synthesis: ${via} (${modelLabel}) — ${via === "llm" ? "verbatim-grounded" : "template fallback"}`,
  ];
  return { text: translatedText, mapMarkers, evidence };
}
