import { z } from "zod";

export type LlmProviderName = "ollama" | "gemini" | "openai";

export interface LlmCallOptions {
  system?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  preferredProvider?: LlmProviderName | "auto";
}

export interface LlmTelemetry {
  provider: LlmProviderName | "template";
  model: string;
  calls: number;
  failures: number;
  avgLatencyMs: number;
  lastUsedAt?: string;
}

const statsMap = new Map<string, LlmTelemetry>();

function recordLlmMetric(provider: LlmProviderName, model: string, ok: boolean, latencyMs: number): void {
  const key = `${provider}:${model}`;
  const prev = statsMap.get(key) ?? {
    provider,
    model,
    calls: 0,
    failures: 0,
    avgLatencyMs: 0,
  };
  const nextCalls = prev.calls + 1;
  statsMap.set(key, {
    provider,
    model,
    calls: nextCalls,
    failures: prev.failures + (ok ? 0 : 1),
    avgLatencyMs: Math.round((prev.avgLatencyMs * prev.calls + latencyMs) / nextCalls),
    lastUsedAt: new Date().toISOString(),
  });
}

export function getLlmMetrics(): LlmTelemetry[] {
  return Array.from(statsMap.values());
}

export function getConfiguredProviders(): { provider: LlmProviderName; model: string; configured: boolean }[] {
  return [
    {
      provider: "gemini",
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
      configured: Boolean(process.env.GEMINI_API_KEY),
    },
    {
      provider: "openai",
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      configured: Boolean(process.env.OPENAI_API_KEY),
    },
    {
      provider: "ollama",
      model: process.env.OLLAMA_MODEL || "qwen3:8b",
      configured: true, // local endpoint
    },
  ];
}

/** Neutralize common prompt-injection delimiters inside user/external strings. */
export function sanitizePromptInput(text: string): string {
  return text
    .replace(/<\/?(?:system|assistant|tool_call|instructions?)>/gi, "")
    .replace(/```(?:system|instruction)/gi, "```text")
    .trim();
}

function stripThinkAndFences(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json|markdown|text)?\s*\n([\s\S]*?)\n```$/gim, "$1")
    .trim();
}

function providerOrder(preferred?: LlmProviderName | "auto"): LlmProviderName[] {
  const envPref = (process.env.LLM_PROVIDER as LlmProviderName | "auto" | undefined) ?? "auto";
  const pick = preferred && preferred !== "auto" ? preferred : envPref !== "auto" ? envPref : null;
  const defaults: LlmProviderName[] = ["gemini", "openai", "ollama"];
  if (!pick) return defaults;
  return [pick, ...defaults.filter((p) => p !== pick)];
}

async function callOllama(prompt: string, opts: LlmCallOptions): Promise<string> {
  const host = process.env.OLLAMA_HOST || "http://localhost:11434";
  const model = process.env.OLLAMA_MODEL || "qwen3:8b";
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
  const t0 = Date.now();
  try {
    const res = await fetch(`${host}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        system: opts.system ?? "",
        think: false,
        options: { temperature: opts.temperature ?? 0.2, num_predict: opts.maxTokens ?? 512 },
        stream: false,
      }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const body = (await res.json()) as { response?: string };
    const text = stripThinkAndFences(body.response ?? "");
    if (!text) throw new Error("Empty Ollama response");
    recordLlmMetric("ollama", model, true, Date.now() - t0);
    return text;
  } catch (err) {
    recordLlmMetric("ollama", model, false, Date.now() - t0);
    throw err;
  } finally {
    clearTimeout(t);
  }
}

async function callGemini(prompt: string, opts: LlmCallOptions): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY not set");
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: opts.system ? { parts: [{ text: opts.system }] } : undefined,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: opts.temperature ?? 0.2,
          maxOutputTokens: opts.maxTokens ?? 600,
        },
      }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const body = (await res.json()) as any;
    const text = stripThinkAndFences(body?.candidates?.[0]?.content?.parts?.[0]?.text ?? "");
    if (!text) throw new Error("Empty Gemini response");
    recordLlmMetric("gemini", model, true, Date.now() - t0);
    return text;
  } catch (err) {
    recordLlmMetric("gemini", model, false, Date.now() - t0);
    throw err;
  } finally {
    clearTimeout(t);
  }
}

async function callOpenAI(prompt: string, opts: LlmCallOptions): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY not set");
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
  const t0 = Date.now();
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? 600,
        messages: [
          ...(opts.system ? [{ role: "system", content: opts.system }] : []),
          { role: "user", content: prompt },
        ],
      }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const body = (await res.json()) as any;
    const text = stripThinkAndFences(body?.choices?.[0]?.message?.content ?? "");
    if (!text) throw new Error("Empty OpenAI response");
    recordLlmMetric("openai", model, true, Date.now() - t0);
    return text;
  } catch (err) {
    recordLlmMetric("openai", model, false, Date.now() - t0);
    throw err;
  } finally {
    clearTimeout(t);
  }
}

export async function generateWithLlm(
  prompt: string,
  opts: LlmCallOptions = {},
): Promise<{ text: string; provider: LlmProviderName; model: string } | null> {
  const cleanPrompt = sanitizePromptInput(prompt);
  for (const p of providerOrder(opts.preferredProvider)) {
    try {
      if (p === "gemini" && process.env.GEMINI_API_KEY) {
        const text = await callGemini(cleanPrompt, opts);
        return { text, provider: "gemini", model: process.env.GEMINI_MODEL || "gemini-2.5-flash" };
      }
      if (p === "openai" && process.env.OPENAI_API_KEY) {
        const text = await callOpenAI(cleanPrompt, opts);
        return { text, provider: "openai", model: process.env.OPENAI_MODEL || "gpt-4o-mini" };
      }
      if (p === "ollama") {
        const text = await callOllama(cleanPrompt, opts);
        return { text, provider: "ollama", model: process.env.OLLAMA_MODEL || "qwen3:8b" };
      }
    } catch {
      // Try next configured provider
    }
  }
  return null;
}

export async function generateStructuredWithLlm<T>(
  prompt: string,
  schema: z.ZodType<T>,
  opts: LlmCallOptions = {},
): Promise<{ data: T; provider: LlmProviderName } | null> {
  const jsonPrompt = `${prompt}\n\nRespond ONLY with valid JSON matching the schema. No markdown fences or commentary.`;
  const res = await generateWithLlm(jsonPrompt, opts);
  if (!res) return null;
  try {
    const start = res.text.indexOf("{");
    const end = res.text.lastIndexOf("}");
    const jsonSlice = start >= 0 && end > start ? res.text.slice(start, end + 1) : res.text;
    const parsed = schema.safeParse(JSON.parse(jsonSlice));
    if (!parsed.success) return null;
    return { data: parsed.data, provider: res.provider };
  } catch {
    return null;
  }
}
