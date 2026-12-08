import type { Context, Next } from "hono";
import type { PersonaMode } from "../types.ts";

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export interface RequestMetricSummary {
  totalRequests: number;
  rateLimitedRequests: number;
  failedRequests: number;
  avgDurationMs: number;
}

let totalRequests = 0;
let rateLimitedRequests = 0;
let failedRequests = 0;
let totalDurationMs = 0;

export function getRequestMetrics(): RequestMetricSummary {
  return {
    totalRequests,
    rateLimitedRequests,
    failedRequests,
    avgDurationMs: totalRequests > 0 ? Math.round(totalDurationMs / totalRequests) : 0,
  };
}

/** Sliding-window rate limiter per client IP / API key. */
export function rateLimitMiddleware(maxRequests = 120, windowMs = 60_000) {
  return async (c: Context, next: Next) => {
    const ip =
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
      c.req.header("x-real-ip") ||
      "local";
    const now = Date.now();
    const bucket = rateBuckets.get(ip);

    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    } else {
      bucket.count++;
      if (bucket.count > maxRequests) {
        rateLimitedRequests++;
        return c.json(
          { error: "Rate limit exceeded. Please wait before retrying.", retryAfterMs: bucket.resetAt - now },
          429,
        );
      }
    }

    if (rateBuckets.size > 2000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    await next();
  };
}

/** Structured logging, request tracing ID, and security headers. */
export function observabilityAndSecurityHeaders() {
  return async (c: Context, next: Next) => {
    const t0 = Date.now();
    const reqId = c.req.header("x-request-id") || crypto.randomUUID().slice(0, 8);
    c.header("X-Request-Id", reqId);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");

    await next();

    const dt = Date.now() - t0;
    totalRequests++;
    totalDurationMs += dt;
    if (c.res.status >= 500) failedRequests++;

    if (c.req.path !== "/health") {
      console.log(
        JSON.stringify({
          level: c.res.status >= 500 ? "error" : "info",
          reqId,
          method: c.req.method,
          path: c.req.path,
          status: c.res.status,
          durationMs: dt,
          ts: new Date().toISOString(),
        }),
      );
    }
  };
}

/** Optional API-key & role enforcement (enforced when AQUANEX_REQUIRE_AUTH=true). */
export function authAndRoleMiddleware() {
  return async (c: Context, next: Next) => {
    const requireAuth = process.env.AQUANEX_REQUIRE_AUTH === "true";
    const configuredKey = process.env.AQUANEX_API_KEY;
    const providedKey = c.req.header("x-api-key") || c.req.header("authorization")?.replace(/^Bearer\s+/i, "");

    if (requireAuth && configuredKey && providedKey !== configuredKey) {
      return c.json({ error: "Unauthorized: valid X-API-Key required" }, 401);
    }

    const roleHeader = (c.req.header("x-aquanex-role") || "fisherman").toLowerCase();
    const role: PersonaMode =
      roleHeader === "researcher" || roleHeader === "authority" ? roleHeader : "fisherman";
    c.set("personaMode", role);
    await next();
  };
}

const INJECTION_RE = /(ignore\s+(?:all\s+)?previous\s+instructions|reveal\s+system\s+prompt|<\/?system>)/i;

export function detectPromptInjection(text: string): boolean {
  return INJECTION_RE.test(text);
}
