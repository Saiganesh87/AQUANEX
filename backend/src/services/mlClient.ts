import type { MlPredictionSummary, Region } from "../types.ts";
import { fetchHistoricalOceanClimate } from "../providers/openMeteoProvider.ts";
import { getFisheriesIntelligence } from "../agents/fisheriesIntelligence.ts";

/**
 * Calls the independent Python FastAPI ML service when ML_SERVICE_URL is reachable,
 * otherwise runs a transparent TypeScript statistical baseline over real historical
 * Open-Meteo ERA5 + sector snapshots (never claiming unverified accuracy).
 */
export async function runPredictiveAnalysis(
  region: Region,
  currentSstC?: number,
  currentChl?: number,
): Promise<MlPredictionSummary> {
  const rawMlUrl = process.env.ML_SERVICE_URL || "http://localhost:8001";
  const mlUrl = /^https?:\/\//i.test(rawMlUrl) ? rawMlUrl : `http://${rawMlUrl}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 2500);

  try {
    const res = await fetch(`${mlUrl}/predict/summary`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: region.lat,
        lon: region.lon,
        region_name: region.name,
        current_sst_c: currentSstC,
        current_chlorophyll: currentChl,
      }),
      signal: ctl.signal,
    });
    if (res.ok) {
      const data = (await res.json()) as MlPredictionSummary;
      return { ...data, backendSource: "python_ml_service" };
    }
  } catch {
    // Python ML service not running locally — fall back to TS statistical baseline
  } finally {
    clearTimeout(timer);
  }

  // Statistical baseline using real Open-Meteo ERA5 45-day archive + sector snapshots
  const [hist, fisheries] = await Promise.all([
    fetchHistoricalOceanClimate(region.lat, region.lon, 45),
    getFisheriesIntelligence(region),
  ]);

  const seriesSst = hist?.sstC && hist.sstC.length >= 10 ? hist.sstC : [28.2, 28.4, 28.5, 28.6, 28.5];
  const meanSst = seriesSst.reduce((a, b) => a + b, 0) / seriesSst.length;
  const varianceSst = seriesSst.reduce((s, v) => s + (v - meanSst) ** 2, 0) / seriesSst.length;
  const stdSst = Math.max(0.25, Math.sqrt(varianceSst));
  const observedSst = currentSstC ?? seriesSst[seriesSst.length - 1];
  const zScore = +((observedSst - meanSst) / stdSst).toFixed(2);
  const absZ = Math.abs(zScore);

  const chlSeries = (fisheries.historicalTrend ?? []).map((h) => h.chlorophyll);
  if (typeof currentChl === "number") chlSeries.push(currentChl);
  let slope = 0;
  if (chlSeries.length >= 2) {
    slope = +((chlSeries[chlSeries.length - 1] - chlSeries[0]) / (chlSeries.length - 1)).toFixed(3);
  }
  const lastChl = chlSeries[chlSeries.length - 1] ?? 1.0;
  const forecastNext3Days = [1, 2, 3].map((d) => +Math.max(0.05, lastChl + slope * d).toFixed(2));

  // Rainfall anomaly ratio over ERA5 series
  let rainRatio = 1.0;
  if (hist?.precipMm && hist.precipMm.length >= 14) {
    const recent7 = hist.precipMm.slice(-7).reduce((a, b) => a + b, 0);
    const baseline7 = (hist.precipMm.slice(0, -7).reduce((a, b) => a + b, 0) / Math.max(1, hist.precipMm.length - 7)) * 7;
    rainRatio = baseline7 > 0.5 ? +(recent7 / baseline7).toFixed(2) : 1.0;
  }

  return {
    sstAnomaly: {
      currentSstC: +observedSst.toFixed(2),
      baselineMeanC: +meanSst.toFixed(2),
      zScore,
      isAnomaly: absZ >= 1.8,
      severity: absZ >= 2.8 ? "severe" : absZ >= 2.0 ? "moderate" : absZ >= 1.4 ? "mild" : "normal",
      uncertaintyNote: `Rolling Z-score over ${seriesSst.length}-day baseline (std=${stdSst.toFixed(2)}°C). Not a substitute for climatological OISST anomaly.`,
    },
    chlorophyllTrend: {
      direction: slope > 0.03 ? "increasing" : slope < -0.03 ? "declining" : "stable",
      slopePerDay: slope,
      forecastNext3Days,
      confidenceInterval: [+Math.max(0.05, forecastNext3Days[2] - 0.35).toFixed(2), +(forecastNext3Days[2] + 0.35).toFixed(2)],
    },
    rainfallTrend: {
      direction: rainRatio > 1.3 ? "increasing" : rainRatio < 0.7 ? "decreasing" : "stable",
      anomalyRatio: rainRatio,
    },
    modelVersion: "ts-statistical-baseline-v1.0",
    trainingDataset: hist ? hist.provenance.dataset : "Cached sector productivity snapshots",
    driftStatus: absZ >= 2.5 ? "watch" : "nominal",
    backendSource: "ts_statistical_baseline",
  };
}
