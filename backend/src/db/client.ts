import { Pool } from "pg";
import { Redis } from "ioredis";

let pgPool: Pool | null = null;
let pgStatus: "unconfigured" | "connected" | "unavailable" = "unconfigured";

let redisClient: Redis | null = null;
let redisStatus: "unconfigured" | "connected" | "unavailable" = "unconfigured";

export async function initInfrastructure(): Promise<void> {
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    try {
      pgPool = new Pool({ connectionString: dbUrl, max: 10, connectionTimeoutMillis: 3000 });
      await pgPool.query("SELECT 1");
      pgStatus = "connected";
    } catch (err) {
      pgStatus = "unavailable";
      console.warn("[db] PostgreSQL unavailable, using in-memory/file fallback:", err instanceof Error ? err.message : err);
      pgPool = null;
    }
  }

  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    try {
      redisClient = new Redis(redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 2500,
        lazyConnect: true,
      });
      await redisClient.connect();
      await redisClient.ping();
      redisStatus = "connected";
    } catch (err) {
      redisStatus = "unavailable";
      console.warn("[redis] Redis unavailable, using local TTL cache:", err instanceof Error ? err.message : err);
      try {
        redisClient?.disconnect();
      } catch {
        // ignore
      }
      redisClient = null;
    }
  }
}

export function getPgPool(): Pool | null {
  return pgPool;
}

export function getRedisClient(): Redis | null {
  return redisClient;
}

export function getInfraStatus(): {
  postgres: typeof pgStatus;
  redis: typeof redisStatus;
} {
  return { postgres: pgStatus, redis: redisStatus };
}

export async function persistFishingPlan(plan: Record<string, unknown>): Promise<void> {
  if (!pgPool) return;
  try {
    await pgPool.query(
      `INSERT INTO fishing_plans (session_id, origin_name, origin_lat, origin_lon, destination_name, destination_lat, destination_lon, recommendation, risk_score, confidence_level, assessment)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        plan.sessionId ?? null,
        plan.originName,
        plan.originLat,
        plan.originLon,
        plan.destinationName ?? null,
        plan.destinationLat ?? null,
        plan.destinationLon ?? null,
        plan.recommendation,
        plan.riskScore,
        plan.confidenceLevel,
        JSON.stringify(plan.assessment ?? {}),
      ],
    );
  } catch {
    // Non-fatal persistence
  }
}
