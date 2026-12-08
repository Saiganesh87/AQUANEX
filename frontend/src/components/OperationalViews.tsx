import { useState } from "react";
import { evaluateFishingPlanApi, type PersonaMode, type Region } from "../api.ts";
import { SeriesChart } from "./SvgCharts.tsx";
import type { PageId } from "../i18n/labels.ts";

function RecommendationBadge({ rec }: { rec?: string }) {
  if (!rec) return <span className="pill">Checking…</span>;
  const tone =
    rec === "conditions_suitable_under_criteria"
      ? "verdict-safe"
      : rec === "caution_required"
        ? "verdict-caution"
        : "verdict-unsafe";
  return <span className={`verdict-pill ${tone}`}>{rec.replace(/_/g, " ").toUpperCase()}</span>;
}

export function HomeDashboardView({
  region,
  summary,
  loading,
  persona,
  onNavigate,
  onRefresh,
}: {
  region: Region;
  summary: any;
  loading: boolean;
  persona: PersonaMode;
  onNavigate: (page: PageId) => void;
  onRefresh: () => void;
}) {
  const safety = summary?.safety;
  const wx = summary?.weather?.current;
  const ocean = summary?.oceanographic;
  const rain = summary?.rainfall;
  const cyc = summary?.cyclone;
  const geo = summary?.geospatial;
  const fish = summary?.fisheries;

  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>AQUANEX Operational Overview — {region.name}</h2>
          <p className="muted small">
            Mode: <strong>{persona.toUpperCase()}</strong> · Coordinates {region.lat.toFixed(4)}, {region.lon.toFixed(4)}
            {summary?.evaluatedAt ? ` · Updated ${new Date(summary.evaluatedAt).toLocaleTimeString()}` : ""}
          </p>
        </div>
        <div className="banner-actions">
          <button type="button" className="btn-secondary" onClick={onRefresh} disabled={loading}>
            {loading ? "Refreshing…" : "↻ Refresh Live Data"}
          </button>
          <button type="button" className="btn-primary" onClick={() => onNavigate("decision")}>
            Evaluate Fishing Plan →
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="card kpi-card">
          <span className="kpi-label">Deterministic Safety</span>
          <div style={{ marginTop: 6 }}><RecommendationBadge rec={safety?.recommendation} /></div>
          <p className="muted small" style={{ marginTop: 6 }}>
            Risk Index: <strong>{safety?.riskScore ?? "—"}/100</strong> · Completeness: {safety?.dataCompletenessPct ?? "—"}%
          </p>
        </div>
        <div className="card kpi-card">
          <span className="kpi-label">Sea State & Waves</span>
          <div className="kpi-val">{ocean?.waveHeightM ?? "—"} m</div>
          <p className="muted small">
            Period {ocean?.wavePeriodS ?? "—"} s · Current {ocean?.currentVelocityMs ?? "—"} m/s
          </p>
        </div>
        <div className="card kpi-card">
          <span className="kpi-label">Wind & Gusts</span>
          <div className="kpi-val">{wx?.windSpeedKmh ?? "—"} km/h</div>
          <p className="muted small">
            Gusts {wx?.windGustsKmh ?? "—"} km/h · {wx?.conditionLabel ?? "—"}
          </p>
        </div>
        <div className="card kpi-card">
          <span className="kpi-label">24h Forecast Rain</span>
          <div className="kpi-val">{rain?.forecast?.next24hTotalMm ?? "—"} mm</div>
          <p className="muted small">
            Max Prob {rain?.forecast?.maxProbabilityPct ?? "—"}% · Observed 7d: {rain?.observed?.past7dTotalMm ?? "—"} mm
          </p>
        </div>
        <div className="card kpi-card">
          <span className="kpi-label">SST & Chlorophyll</span>
          <div className="kpi-val">{ocean?.sstCelsius ?? "—"}°C</div>
          <p className="muted small">
            Chl-a: {ocean?.chlorophyllMgM3 ?? "—"} mg/m³ · Nearest PFZ: {fish?.pfzZones?.[0]?.distanceKm ?? "—"} km
          </p>
        </div>
        <div className="card kpi-card">
          <span className="kpi-label">Official Warnings</span>
          <div className="kpi-val">{cyc?.officialWarnings?.length ?? 0}</div>
          <p className="muted small">
            Cyclones: {cyc?.activeCyclones?.length ?? 0} · IMBL: {geo?.imblProximityKm ?? "—"} km
          </p>
        </div>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <div className="card-head" style={{ padding: 0 }}>
            <h3>Safety Engine Reasoning & Caveats</h3>
            <span className="pill">Confidence: {safety?.confidenceLevel ?? "—"}</span>
          </div>
          <ul className="clean-list" style={{ marginTop: 10 }}>
            {(safety?.reasons ?? ["Loading deterministic evaluation…"]).map((r: string, i: number) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          {safety?.precautionaryRecommendations?.length > 0 && (
            <div className="info-callout" style={{ marginTop: 10 }}>
              <strong>Precautions:</strong> {safety.precautionaryRecommendations[0]}
            </div>
          )}
          <p className="muted small" style={{ marginTop: 8 }}>{safety?.disclaimer}</p>
        </div>

        <div className="card pad-card">
          <div className="card-head" style={{ padding: 0 }}>
            <h3>Quick Navigation</h3>
            <span className="pill">{fish?.sector ?? "Coastal Sector"}</span>
          </div>
          <div className="quick-nav-grid" style={{ marginTop: 10 }}>
            <button type="button" className="quick-tile" onClick={() => onNavigate("assistant")}>🤖 AI Marine Assistant</button>
            <button type="button" className="quick-tile" onClick={() => onNavigate("map")}>🗺 Ocean Map</button>
            <button type="button" className="quick-tile" onClick={() => onNavigate("rainfall")}>🌧 Rainfall (Obs vs Fcst)</button>
            <button type="button" className="quick-tile" onClick={() => onNavigate("pfz")}>🐟 PFZ Explorer</button>
            <button type="button" className="quick-tile" onClick={() => onNavigate("routes")}>🧭 A* Route Planner</button>
            <button type="button" className="quick-tile" onClick={() => onNavigate("research")}>🔬 ML & RAG Research</button>
          </div>
          {fish?.seasonalBan?.isActive && (
            <div className="warn-callout" style={{ marginTop: 10 }}>
              ⚠️ Seasonal Fishing Ban Active ({fish.seasonalBan.coast}: {fish.seasonalBan.banWindow})
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function FishingDecisionView({ region }: { region: Region }) {
  const [destLat, setDestLat] = useState("");
  const [destLon, setDestLon] = useState("");
  const [vesselType, setVesselType] = useState("motorized_frp_obm");
  const [lengthM, setLengthM] = useState("");
  const [speedKnots, setSpeedKnots] = useState("");
  const [engineHp, setEngineHp] = useState("");
  const [fuelAvail, setFuelAvail] = useState("");
  const [durationH, setDurationH] = useState("8");
  const [gearType, setGearType] = useState("");
  const [departureDate, setDepartureDate] = useState(new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submitPlan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const payload: Record<string, unknown> = {
        origin: region,
        departureDate,
        expectedDurationHours: durationH ? Number(durationH) : undefined,
        vessel: {
          vesselType,
          lengthM: lengthM ? Number(lengthM) : undefined,
          cruiseSpeedKnots: speedKnots ? Number(speedKnots) : undefined,
          enginePowerHp: engineHp ? Number(engineHp) : undefined,
          availableFuelLiters: fuelAvail ? Number(fuelAvail) : undefined,
          gearType: gearType || undefined,
        },
      };
      if (destLat && destLon) {
        payload.destination = {
          name: "Intended Fishing Area",
          lat: Number(destLat),
          lon: Number(destLon),
        };
      }
      const res = await evaluateFishingPlanApi(payload);
      setReport(res);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Evaluation failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Fishing Decision Support System</h2>
          <p className="muted small">Evidence-grounded 10-point trip assessment powered by the Deterministic Safety Engine. Leave optional vessel fields blank if unknown.</p>
        </div>
      </div>

      <form className="card pad-card form-grid" onSubmit={submitPlan}>
        <div>
          <label>Starting Origin</label>
          <input value={`${region.name} (${region.lat.toFixed(3)}, ${region.lon.toFixed(3)})`} disabled />
        </div>
        <div>
          <label>Destination Lat (optional — defaults to nearest PFZ)</label>
          <input value={destLat} onChange={(e) => setDestLat(e.target.value)} placeholder="e.g. 17.62" />
        </div>
        <div>
          <label>Destination Lon (optional)</label>
          <input value={destLon} onChange={(e) => setDestLon(e.target.value)} placeholder="e.g. 83.38" />
        </div>
        <div>
          <label>Departure Date</label>
          <input type="date" value={departureDate} onChange={(e) => setDepartureDate(e.target.value)} />
        </div>
        <div>
          <label>Vessel Class</label>
          <select value={vesselType} onChange={(e) => setVesselType(e.target.value)}>
            <option value="non_motorized_catamaran">Non-Motorized Catamaran / Country Craft</option>
            <option value="motorized_frp_obm">Motorized FRP Boat (OBM)</option>
            <option value="mechanized_trawler">Mechanized Trawler / Gillnetter</option>
            <option value="deep_sea_liner">Deep-Sea Longliner (&gt;20m)</option>
          </select>
        </div>
        <div>
          <label>Vessel Length (m, optional)</label>
          <input type="number" step="0.5" value={lengthM} onChange={(e) => setLengthM(e.target.value)} placeholder="e.g. 9.5" />
        </div>
        <div>
          <label>Cruise Speed (knots, optional)</label>
          <input type="number" step="0.5" value={speedKnots} onChange={(e) => setSpeedKnots(e.target.value)} placeholder="e.g. 10" />
        </div>
        <div>
          <label>Engine Power (HP, optional)</label>
          <input type="number" value={engineHp} onChange={(e) => setEngineHp(e.target.value)} placeholder="e.g. 40" />
        </div>
        <div>
          <label>Available Fuel (L, optional)</label>
          <input type="number" value={fuelAvail} onChange={(e) => setFuelAvail(e.target.value)} placeholder="e.g. 120" />
        </div>
        <div>
          <label>Expected Duration (hours)</label>
          <input type="number" step="1" value={durationH} onChange={(e) => setDurationH(e.target.value)} />
        </div>
        <div>
          <label>Gear Type (optional)</label>
          <input value={gearType} onChange={(e) => setGearType(e.target.value)} placeholder="e.g. gillnet, hook & line" />
        </div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Evaluating…" : "Run 10-Point Assessment"}
          </button>
        </div>
      </form>

      {err && <div className="warn-callout">{err}</div>}

      {report && (
        <div className="page-stack">
          <div className="card pad-card">
            <div className="card-head" style={{ padding: 0 }}>
              <h3>Final Deterministic Recommendation</h3>
              <RecommendationBadge rec={report.safety.recommendation} />
            </div>
            <p className="small" style={{ marginTop: 8 }}>{report.assessments.dataCompletenessAndConfidence}</p>
            <p className="muted small" style={{ marginTop: 4 }}>{report.safety.disclaimer}</p>
          </div>

          <div className="two-col">
            <div className="card pad-card">
              <h3>10-Point Plan Assessment</h3>
              <dl className="assess-list">
                <dt>1. Weather</dt><dd>{report.assessments.weatherAssessment}</dd>
                <dt>2. Marine Conditions</dt><dd>{report.assessments.marineConditionAssessment}</dd>
                <dt>3. Rainfall</dt><dd>{report.assessments.rainfallAssessment}</dd>
                <dt>4. Wind & Waves</dt><dd>{report.assessments.windAndWaveAssessment}</dd>
                <dt>5. Official Warnings</dt><dd>{report.assessments.officialWarningAssessment}</dd>
                <dt>6. Geographic Restrictions</dt><dd>{report.assessments.geographicalRestrictionAssessment}</dd>
                <dt>7. Vessel Compatibility</dt><dd>{report.assessments.vesselCompatibilityAssessment}</dd>
                <dt>8. Route Assessment</dt><dd>{report.assessments.routeAssessmentSummary}</dd>
                <dt>9. Fuel Estimation</dt><dd>{report.assessments.fuelEstimationAssessment}</dd>
                <dt>10. Confidence & Uncertainty</dt><dd>{report.assessments.dataCompletenessAndConfidence}</dd>
              </dl>
            </div>
            <div className="card pad-card">
              <h3>Applied Threshold Checks</h3>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Parameter</th><th>Measured</th><th>Threshold</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {report.safety.checks.map((c: any, i: number) => (
                      <tr key={i}>
                        <td>{c.parameter}</td>
                        <td>{c.measuredValue}</td>
                        <td className="small muted">{c.thresholdApplied}</td>
                        <td><span className={`mini-pill ${c.status === "fail" ? "danger" : c.status === "caution" ? "warning" : "info"}`}>{c.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function WeatherDashboardView({ summary }: { summary: any }) {
  const wx = summary?.weather;
  if (!wx) return <div className="card pad-card">Loading live meteorological data…</div>;
  const c = wx.current;
  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Weather Dashboard — {summary.region.name}</h2>
          <p className="muted small">Live Open-Meteo Forecast + IMD Coastal Bulletin integration</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="card kpi-card"><span className="kpi-label">Temperature</span><div className="kpi-val">{c.temperatureC ?? "—"}°C</div><p className="muted small">Feels like {c.feelsLikeC ?? "—"}°C</p></div>
        <div className="card kpi-card"><span className="kpi-label">Wind / Gusts</span><div className="kpi-val">{c.windSpeedKmh} km/h</div><p className="muted small">Gusts {c.windGustsKmh ?? "—"} km/h · Dir {c.windDirectionDeg ?? "—"}°</p></div>
        <div className="card kpi-card"><span className="kpi-label">Pressure & Humidity</span><div className="kpi-val">{c.pressureHpa ?? "—"} hPa</div><p className="muted small">Humidity {c.humidityPct ?? "—"}%</p></div>
        <div className="card kpi-card"><span className="kpi-label">Cloud & Visibility</span><div className="kpi-val">{c.visibilityKm ?? "—"} km</div><p className="muted small">Cloud cover {c.cloudCoverPct ?? "—"}%</p></div>
        <div className="card kpi-card"><span className="kpi-label">Thunderstorm / Lightning</span><div className="kpi-val">{c.thunderstormProbPct ?? 0}%</div><p className="muted small">Risk: {c.lightningRisk} · CAPE {c.capeJkg ?? 0} J/kg</p></div>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <SeriesChart title="Hourly Wind Speed (72h)" values={wx.hourly.windSpeedKmh ?? []} labels={wx.hourly.time} color="#0b5fa5" unit="km/h" />
        </div>
        <div className="card pad-card">
          <SeriesChart title="Hourly Temperature (72h)" values={wx.hourly.temperatureC ?? []} labels={wx.hourly.time} color="#d97706" unit="°C" />
        </div>
      </div>

      {wx.imdBulletin && (
        <div className="card pad-card">
          <h3>Official IMD Bulletin Context ({wx.imdBulletin.issuer})</h3>
          <p className="small" style={{ marginTop: 6 }}>
            <strong>Sea State:</strong> {wx.imdBulletin.seaCondition} · <strong>Wind:</strong> {wx.imdBulletin.wind} · <strong>Port Signal:</strong> {wx.imdBulletin.portSignal} · <strong>Warning:</strong> {wx.imdBulletin.warning}
          </p>
          <p className="muted small" style={{ marginTop: 4 }}>Issued: {wx.imdBulletin.issuedAt} · Valid: {wx.imdBulletin.validFrom} → {wx.imdBulletin.validTo}</p>
        </div>
      )}
    </div>
  );
}

export function RainfallDashboardView({ summary }: { summary: any }) {
  const rain = summary?.rainfall;
  if (!rain) return <div className="card pad-card">Loading rainfall forecast & ERA5 observed archive…</div>;
  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Rainfall & Precipitation Intelligence — {summary.region.name}</h2>
          <p className="muted small">Strictly separates NWP Forecast Rainfall from Observed/Reanalysis (ERA5) Historical Rainfall</p>
        </div>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <div className="card-head" style={{ padding: 0 }}>
            <h3>FORECAST Rainfall (Open-Meteo NWP)</h3>
            <span className="pill">Forecast</span>
          </div>
          <div className="kpi-grid" style={{ marginTop: 10 }}>
            <div className="kpi-card"><span className="kpi-label">Current Precip</span><div className="kpi-val">{rain.forecast.currentMmHr} mm/h</div></div>
            <div className="kpi-card"><span className="kpi-label">Next 24h Total</span><div className="kpi-val">{rain.forecast.next24hTotalMm} mm</div></div>
            <div className="kpi-card"><span className="kpi-label">Next 72h Total</span><div className="kpi-val">{rain.forecast.next72hTotalMm} mm</div></div>
            <div className="kpi-card"><span className="kpi-label">Max Rain Prob</span><div className="kpi-val">{rain.forecast.maxProbabilityPct}%</div></div>
          </div>
          {rain.forecast.heavyRainWarning && (
            <div className="warn-callout" style={{ marginTop: 10 }}>
              ⚠️ Forecast meets IMD Heavy Rainfall threshold (&gt;= 64.5 mm / 24h).
            </div>
          )}
          <div style={{ marginTop: 12 }}>
            <SeriesChart title="Hourly Forecast Precipitation (72h)" values={rain.forecast.hourly.precipitationMm ?? []} labels={rain.forecast.hourly.time} color="#0284c7" unit="mm" kind="bar" />
          </div>
        </div>

        <div className="card pad-card">
          <div className="card-head" style={{ padding: 0 }}>
            <h3>OBSERVED / REANALYSIS Rainfall (Copernicus ERA5)</h3>
            <span className="pill">{rain.observed.status === "available" ? "Observed/ERA5" : "Unavailable"}</span>
          </div>
          <div className="kpi-grid" style={{ marginTop: 10 }}>
            <div className="kpi-card"><span className="kpi-label">Past 7 Days</span><div className="kpi-val">{rain.observed.past7dTotalMm ?? "—"} mm</div></div>
            <div className="kpi-card"><span className="kpi-label">Past 30 Days</span><div className="kpi-val">{rain.observed.past30dTotalMm ?? "—"} mm</div></div>
            <div className="kpi-card"><span className="kpi-label">Extreme Days (&gt;=64.5mm)</span><div className="kpi-val">{rain.observed.extremeEventsDetected}</div></div>
          </div>
          <p className="muted small" style={{ marginTop: 8 }}><strong>Monsoon Context:</strong> {rain.observed.monsoonContext}</p>
          <div style={{ marginTop: 12 }}>
            <SeriesChart title="Historical Daily Rainfall (ERA5 ~30d)" values={rain.observed.daily.precipitationSumMm ?? []} labels={rain.observed.daily.date} color="#0e7c7b" unit="mm" kind="bar" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function MarineIntelligenceView({ summary }: { summary: any }) {
  const ocean = summary?.oceanographic;
  if (!ocean) return <div className="card pad-card">Loading oceanographic telemetry…</div>;
  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Oceanographic & Marine Intelligence — {summary.region.name}</h2>
          <p className="muted small">Open-Meteo Marine + NOAA CoastWatch ERDDAP Satellite SST/Chl + Tide context</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="card kpi-card"><span className="kpi-label">Sea Surface Temp (SST)</span><div className="kpi-val">{ocean.sstCelsius ?? "—"}°C</div></div>
        <div className="card kpi-card"><span className="kpi-label">Chlorophyll-a</span><div className="kpi-val">{ocean.chlorophyllMgM3 ?? "Unavailable"}</div><p className="muted small">mg/m³ (satellite/sector)</p></div>
        <div className="card kpi-card"><span className="kpi-label">Significant Wave</span><div className="kpi-val">{ocean.waveHeightM ?? "—"} m</div><p className="muted small">Swell {ocean.swellHeightM ?? "—"} m · Dir {ocean.waveDirectionDeg ?? "—"}°</p></div>
        <div className="card kpi-card"><span className="kpi-label">Wave Period</span><div className="kpi-val">{ocean.wavePeriodS ?? "—"} s</div></div>
        <div className="card kpi-card"><span className="kpi-label">Ocean Current</span><div className="kpi-val">{ocean.currentVelocityMs ?? "—"} m/s</div><p className="muted small">Dir {ocean.currentDirectionDeg ?? "—"}°</p></div>
        <div className="card kpi-card"><span className="kpi-label">Sea Level (MSL)</span><div className="kpi-val">{ocean.seaLevelM ?? "—"} m</div></div>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <SeriesChart title="Hourly Wave Height Forecast (72h)" values={ocean.hourlyMarine?.waveHeightM ?? []} labels={ocean.hourlyMarine?.time} color="#0b5fa5" unit="m" />
        </div>
        <div className="card pad-card">
          <SeriesChart title="Hourly Ocean Current Velocity (72h)" values={ocean.hourlyMarine?.currentVelocityMs ?? []} labels={ocean.hourlyMarine?.time} color="#0e7c7b" unit="m/s" />
        </div>
      </div>

      <div className="card pad-card">
        <h3>Productivity & Tide Notes</h3>
        <p className="small" style={{ marginTop: 6 }}>{ocean.productivityIndicator?.summary}</p>
        <p className="muted small" style={{ marginTop: 4 }}>{ocean.productivityIndicator?.scientificCaveat}</p>
        {ocean.tide && (
          <p className="small" style={{ marginTop: 6 }}>
            <strong>Tide reference:</strong> High tide {ocean.tide.nextHighTide.slice(11, 16)} IST (~{ocean.tide.highTideHeightM} m) · Low tide {ocean.tide.nextLowTide.slice(11, 16)} IST (~{ocean.tide.lowTideHeightM} m)
          </p>
        )}
      </div>
    </div>
  );
}
