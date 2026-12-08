// Resilient HTTP client with timeout, retry, availability telemetry, and external data sanitization.

export interface ProviderHealth {
  provider: string;
  lastSuccessAt?: string;
  lastErrorAt?: string;
  lastError?: string;
  successCount: number;
  failureCount: number;
  avgLatencyMs: number;
}

const providerStats = new Map<string, ProviderHealth>();

export function recordProviderOutcome(
  provider: string,
  ok: boolean,
  latencyMs: number,
  error?: string,
): void {
  const prev = providerStats.get(provider) ?? {
    provider,
    successCount: 0,
    failureCount: 0,
    avgLatencyMs: 0,
  };
  const total = prev.successCount + prev.failureCount + 1;
  const avgLatencyMs = Math.round((prev.avgLatencyMs * (total - 1) + latencyMs) / total);
  const now = new Date().toISOString();
  providerStats.set(provider, {
    provider,
    successCount: prev.successCount + (ok ? 1 : 0),
    failureCount: prev.failureCount + (ok ? 0 : 1),
    avgLatencyMs,
    lastSuccessAt: ok ? now : prev.lastSuccessAt,
    lastErrorAt: ok ? prev.lastErrorAt : now,
    lastError: ok ? prev.lastError : error,
  });
}

export function getAllProviderHealth(): ProviderHealth[] {
  return Array.from(providerStats.values());
}

/** Strip HTML/script tags and prompt-injection control markers from external strings. */
export function sanitizeExternalText(input: unknown, maxLen = 400): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/(ignore\s+previous\s+instructions|system\s*:|assistant\s*:)/gi, "[filtered]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function finiteOrUndefined(val: unknown): number | undefined {
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

export async function fetchJsonWithRetry<T>(
  provider: string,
  url: string,
  opts: { timeoutMs?: number; retries?: number; headers?: Record<string, string> } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const retries = opts.retries ?? 1;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctl.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": "AQUANEX-Marine-Platform/2.0",
          ...(opts.headers ?? {}),
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${provider}`);
      }
      const data = (await res.json()) as T;
      recordProviderOutcome(provider, true, Date.now() - t0);
      return data;
    } catch (err) {
      lastErr = err;
      recordProviderOutcome(
        provider,
        false,
        Date.now() - t0,
        err instanceof Error ? err.message : String(err),
      );
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function fetchTextWithRetry(
  provider: string,
  url: string,
  opts: { timeoutMs?: number; retries?: number; headers?: Record<string, string> } = {},
): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const retries = opts.retries ?? 1;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctl.signal,
        headers: {
          "User-Agent": "AQUANEX-Marine-Platform/2.0",
          ...(opts.headers ?? {}),
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${provider}`);
      const text = await res.text();
      recordProviderOutcome(provider, true, Date.now() - t0);
      return text;
    } catch (err) {
      lastErr = err;
      recordProviderOutcome(
        provider,
        false,
        Date.now() - t0,
        err instanceof Error ? err.message : String(err),
      );
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
