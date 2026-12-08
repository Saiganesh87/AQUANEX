import type { DataProvenance, OceanographicData, RainfallData, WeatherData } from "../types.ts";
import { fetchJsonWithRetry, finiteOrUndefined } from "./httpClient.ts";

function wmoConditionLabel(code?: number): string {
  if (code === undefined) return "Unknown";
  if (code === 0) return "Clear sky";
  if (code === 1 || code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Fog / low visibility";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 65) return "Rain";
  if (code === 66 || code === 67) return "Freezing rain";
  if (code >= 80 && code <= 82) return "Rain showers";
  if (code === 95) return "Thunderstorm";
  if (code === 96 || code === 99) return "Severe thunderstorm with hail";
  return `WMO code ${code}`;
}

function estimateThunderstormProbability(code?: number, cape?: number): { probPct: number; risk: "none" | "low" | "moderate" | "high" } {
  if (code === 95 || code === 96 || code === 99) {
    return { probPct: 85, risk: "high" };
  }
  if (typeof cape === "number") {
    if (cape >= 2000) return { probPct: 70, risk: "high" };
    if (cape >= 1000) return { probPct: 45, risk: "moderate" };
    if (cape >= 400) return { probPct: 20, risk: "low" };
  }
  return { probPct: 5, risk: "none" };
}

export async function fetchOpenMeteoWeather(lat: number, lon: number): Promise<WeatherData | null> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,surface_pressure,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,cape` +
    `&hourly=temperature_2m,wind_speed_10m,wind_gusts_10m,relative_humidity_2m,surface_pressure,cloud_cover,weather_code` +
    `&daily=temperature_2m_max,temperature_2m_min,wind_speed_10m_max,wind_gusts_10m_max,weather_code` +
    `&timezone=Asia%2FKolkata&forecast_days=7`;

  try {
    const body = await fetchJsonWithRetry<any>("open-meteo-forecast", url, { timeoutMs: 8000, retries: 1 });
    const c = body.current ?? {};
    const h = body.hourly ?? {};
    const d = body.daily ?? {};
    const weatherCode = finiteOrUndefined(c.weather_code);
    const capeJkg = finiteOrUndefined(c.cape);
    const storm = estimateThunderstormProbability(weatherCode, capeJkg);
    const visibilityM = finiteOrUndefined(c.visibility);

    const provenance: DataProvenance = {
      provider: "Open-Meteo",
      dataset: "Weather Forecast API (ECMWF/GFS/ICON blend)",
      sourceUrl: "https://open-meteo.com/",
      license: "CC BY 4.0",
      dataKind: "forecast",
      isOfficial: false,
      fetchedAt: new Date().toISOString(),
      spatialResolution: "~9-25 km grid",
      notes: "NWP model output; verify official coastal warnings with IMD.",
    };

    return {
      current: {
        temperatureC: finiteOrUndefined(c.temperature_2m),
        feelsLikeC: finiteOrUndefined(c.apparent_temperature),
        pressureHpa: finiteOrUndefined(c.surface_pressure),
        humidityPct: finiteOrUndefined(c.relative_humidity_2m),
        windSpeedKmh: finiteOrUndefined(c.wind_speed_10m) ?? 0,
        windDirectionDeg: finiteOrUndefined(c.wind_direction_10m),
        windGustsKmh: finiteOrUndefined(c.wind_gusts_10m),
        cloudCoverPct: finiteOrUndefined(c.cloud_cover),
        visibilityKm: visibilityM !== undefined ? +(visibilityM / 1000).toFixed(1) : undefined,
        weatherCode,
        conditionLabel: wmoConditionLabel(weatherCode),
        thunderstormProbPct: storm.probPct,
        capeJkg,
        lightningRisk: storm.risk,
      },
      hourly: {
        time: Array.isArray(h.time) ? h.time.slice(0, 72) : [],
        temperatureC: Array.isArray(h.temperature_2m) ? h.temperature_2m.slice(0, 72) : [],
        windSpeedKmh: Array.isArray(h.wind_speed_10m) ? h.wind_speed_10m.slice(0, 72) : [],
        windGustsKmh: Array.isArray(h.wind_gusts_10m) ? h.wind_gusts_10m.slice(0, 72) : [],
        humidityPct: Array.isArray(h.relative_humidity_2m) ? h.relative_humidity_2m.slice(0, 72) : [],
        pressureHpa: Array.isArray(h.surface_pressure) ? h.surface_pressure.slice(0, 72) : [],
        cloudCoverPct: Array.isArray(h.cloud_cover) ? h.cloud_cover.slice(0, 72) : [],
        weatherCode: Array.isArray(h.weather_code) ? h.weather_code.slice(0, 72) : [],
      },
      daily: {
        date: Array.isArray(d.time) ? d.time : [],
        tempMaxC: Array.isArray(d.temperature_2m_max) ? d.temperature_2m_max : [],
        tempMinC: Array.isArray(d.temperature_2m_min) ? d.temperature_2m_min : [],
        windMaxKmh: Array.isArray(d.wind_speed_10m_max) ? d.wind_speed_10m_max : [],
        windGustsMaxKmh: Array.isArray(d.wind_gusts_10m_max) ? d.wind_gusts_10m_max : [],
        weatherCode: Array.isArray(d.weather_code) ? d.weather_code : [],
      },
      provenance: [provenance],
    };
  } catch {
    return null;
  }
}

export async function fetchOpenMeteoMarine(lat: number, lon: number): Promise<Partial<OceanographicData> | null> {
  const url =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
    `&current=wave_height,wave_direction,wave_period,swell_wave_height,ocean_current_velocity,ocean_current_direction,sea_level_height_msl,sea_surface_temperature` +
    `&hourly=wave_height,wave_period,wave_direction,ocean_current_velocity,sea_surface_temperature` +
    `&timezone=Asia%2FKolkata&forecast_days=7`;

  try {
    const body = await fetchJsonWithRetry<any>("open-meteo-marine", url, { timeoutMs: 8000, retries: 1 });
    const c = body.current ?? {};
    const h = body.hourly ?? {};

    const provenance: DataProvenance = {
      provider: "Open-Meteo Marine",
      dataset: "Marine Wave & Ocean Current Forecast API (ECMWF WAM/MFWAM)",
      sourceUrl: "https://marine-api.open-meteo.com/",
      license: "CC BY 4.0",
      dataKind: "forecast",
      isOfficial: false,
      fetchedAt: new Date().toISOString(),
      spatialResolution: "~8-25 km coastal grid",
      notes: "Grid model; local shoaling and harbour entrance currents may differ.",
    };

    return {
      waveHeightM: finiteOrUndefined(c.wave_height),
      waveDirectionDeg: finiteOrUndefined(c.wave_direction),
      wavePeriodS: finiteOrUndefined(c.wave_period),
      swellHeightM: finiteOrUndefined(c.swell_wave_height),
      currentVelocityMs: finiteOrUndefined(c.ocean_current_velocity),
      currentDirectionDeg: finiteOrUndefined(c.ocean_current_direction),
      seaLevelM: finiteOrUndefined(c.sea_level_height_msl),
      sstCelsius: finiteOrUndefined(c.sea_surface_temperature),
      hourlyMarine: {
        time: Array.isArray(h.time) ? h.time.slice(0, 72) : [],
        waveHeightM: Array.isArray(h.wave_height) ? h.wave_height.slice(0, 72) : [],
        wavePeriodS: Array.isArray(h.wave_period) ? h.wave_period.slice(0, 72) : [],
        waveDirectionDeg: Array.isArray(h.wave_direction) ? h.wave_direction.slice(0, 72) : [],
        currentVelocityMs: Array.isArray(h.ocean_current_velocity) ? h.ocean_current_velocity.slice(0, 72) : [],
        sstCelsius: Array.isArray(h.sea_surface_temperature) ? h.sea_surface_temperature.slice(0, 72) : [],
      },
      provenance: [provenance],
    };
  } catch {
    return null;
  }
}

export async function fetchOpenMeteoRainfall(lat: number, lon: number): Promise<RainfallData | null> {
  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=precipitation,rain` +
    `&hourly=precipitation,rain,precipitation_probability` +
    `&daily=precipitation_sum,precipitation_probability_max` +
    `&timezone=Asia%2FKolkata&forecast_days=7`;

  const end = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  const start = new Date(Date.now() - 36 * 86_400_000).toISOString().slice(0, 10);
  const archiveUrl =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
    `&start_date=${start}&end_date=${end}&daily=precipitation_sum&timezone=Asia%2FKolkata`;

  const provenance: DataProvenance[] = [];
  let forecastRes: any = null;
  let archiveRes: any = null;

  try {
    forecastRes = await fetchJsonWithRetry<any>("open-meteo-forecast-rain", forecastUrl, { timeoutMs: 8000, retries: 1 });
    provenance.push({
      provider: "Open-Meteo",
      dataset: "Hourly & Daily Precipitation Forecast",
      sourceUrl: "https://open-meteo.com/",
      license: "CC BY 4.0",
      dataKind: "forecast",
      isOfficial: false,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    forecastRes = null;
  }

  try {
    archiveRes = await fetchJsonWithRetry<any>("open-meteo-era5-rain", archiveUrl, { timeoutMs: 8000, retries: 0 });
    provenance.push({
      provider: "Copernicus ERA5 (via Open-Meteo Archive)",
      dataset: "Observed/Reanalysis Historical Precipitation",
      sourceUrl: "https://archive-api.open-meteo.com/",
      license: "Copernicus / CC BY 4.0",
      dataKind: "reanalysis",
      isOfficial: false,
      fetchedAt: new Date().toISOString(),
      validFrom: start,
      validTo: end,
      notes: "Reanalysis (~5-day lag); strictly separated from forecast precipitation.",
    });
  } catch {
    archiveRes = null;
  }

  if (!forecastRes && !archiveRes) return null;

  const h = forecastRes?.hourly ?? {};
  const d = forecastRes?.daily ?? {};
  const precHourly: number[] = Array.isArray(h.precipitation) ? h.precipitation.slice(0, 72) : [];
  const rainHourly: number[] = Array.isArray(h.rain) ? h.rain.slice(0, 72) : [];
  const probHourly: number[] = Array.isArray(h.precipitation_probability) ? h.precipitation_probability.slice(0, 72) : [];
  const next24hTotalMm = +precHourly.slice(0, 24).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0).toFixed(1);
  const next72hTotalMm = +precHourly.slice(0, 72).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0).toFixed(1);
  const maxProbabilityPct = probHourly.length > 0 ? Math.max(...probHourly.map((v) => (Number.isFinite(v) ? v : 0))) : 0;
  const dailySums: number[] = Array.isArray(d.precipitation_sum) ? d.precipitation_sum : [];
  // IMD heavy rainfall threshold: >= 64.5 mm in 24h
  const heavyRainWarning = next24hTotalMm >= 64.5 || dailySums.some((v) => Number.isFinite(v) && v >= 64.5);

  const obsDates: string[] = Array.isArray(archiveRes?.daily?.time) ? archiveRes.daily.time : [];
  const obsSums: number[] = Array.isArray(archiveRes?.daily?.precipitation_sum)
    ? archiveRes.daily.precipitation_sum.map((v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0))
    : [];
  const past7dTotalMm = obsSums.length > 0 ? +obsSums.slice(-7).reduce((a, b) => a + b, 0).toFixed(1) : undefined;
  const past30dTotalMm = obsSums.length > 0 ? +obsSums.reduce((a, b) => a + b, 0).toFixed(1) : undefined;
  const extremeEventsDetected = obsSums.filter((v) => v >= 64.5).length;
  const month = new Date().getUTCMonth() + 1;
  const monsoonContext =
    month >= 6 && month <= 9
      ? "Southwest Monsoon (SWM) season — active squalls and coastal convection common"
      : month >= 10 && month <= 12
        ? "Northeast Monsoon (NEM) & Bay of Bengal cyclonic season"
        : "Pre-monsoon / winter transition period";

  return {
    forecast: {
      currentMmHr: finiteOrUndefined(forecastRes?.current?.precipitation) ?? 0,
      next24hTotalMm,
      next72hTotalMm,
      maxProbabilityPct,
      heavyRainWarning,
      hourly: {
        time: Array.isArray(h.time) ? h.time.slice(0, 72) : [],
        precipitationMm: precHourly,
        rainMm: rainHourly,
        probabilityPct: probHourly,
      },
      daily: {
        date: Array.isArray(d.time) ? d.time : [],
        precipitationSumMm: dailySums,
        probabilityMaxPct: Array.isArray(d.precipitation_probability_max) ? d.precipitation_probability_max : [],
      },
    },
    observed: {
      past7dTotalMm,
      past30dTotalMm,
      monsoonContext,
      extremeEventsDetected,
      daily: {
        date: obsDates,
        precipitationSumMm: obsSums,
      },
      status: obsSums.length > 0 ? "available" : "unavailable",
    },
    provenance,
  };
}

export async function fetchHistoricalOceanClimate(lat: number, lon: number, days = 45): Promise<{
  dates: string[];
  sstC: number[];
  windMaxKmh: number[];
  precipMm: number[];
  provenance: DataProvenance;
} | null> {
  const end = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  const start = new Date(Date.now() - (days + 6) * 86_400_000).toISOString().slice(0, 10);
  const url =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
    `&start_date=${start}&end_date=${end}&daily=temperature_2m_mean,wind_speed_10m_max,precipitation_sum&timezone=Asia%2FKolkata`;
  try {
    const body = await fetchJsonWithRetry<any>("open-meteo-historical", url, { timeoutMs: 8000, retries: 0 });
    const d = body.daily ?? {};
    return {
      dates: Array.isArray(d.time) ? d.time : [],
      sstC: Array.isArray(d.temperature_2m_mean) ? d.temperature_2m_mean.map((v: unknown) => (typeof v === "number" ? v : 28)) : [],
      windMaxKmh: Array.isArray(d.wind_speed_10m_max) ? d.wind_speed_10m_max.map((v: unknown) => (typeof v === "number" ? v : 15)) : [],
      precipMm: Array.isArray(d.precipitation_sum) ? d.precipitation_sum.map((v: unknown) => (typeof v === "number" ? v : 0)) : [],
      provenance: {
        provider: "Copernicus ERA5 (Open-Meteo Archive)",
        dataset: `ERA5 Daily Historical Series (${start} to ${end})`,
        sourceUrl: "https://archive-api.open-meteo.com/",
        license: "Copernicus / CC BY 4.0",
        dataKind: "reanalysis",
        isOfficial: false,
        fetchedAt: new Date().toISOString(),
        validFrom: start,
        validTo: end,
      },
    };
  } catch {
    return null;
  }
}
