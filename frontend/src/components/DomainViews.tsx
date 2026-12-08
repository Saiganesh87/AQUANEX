import { useEffect, useState } from "react";
import {
  fetchAlertHistoryApi,
  fetchDatasetsApi,
  fetchMlPredictionApi,
  fetchPfzSectors,
  fetchSystemHealthApi,
  planRouteApi,
  searchRagApi,
  type Region,
} from "../api.ts";
import { SeriesChart } from "./SvgCharts.tsx";

export function PfzExplorerView({ region }: { region: Region }) {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    fetchPfzSectors(region).then(setData).catch(() => {});
  }, [region.lat, region.lon, region.name]);

  if (!data) return <div className="card pad-card">Loading Indian PFZ sectors…</div>;
  const active = data.activeSectorSummary;
  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>PFZ Explorer & Fisheries Intelligence</h2>
          <p className="muted small">Nearest INCOIS Sector: <strong>{active?.sector}</strong> · {active?.scientificNote}</p>
        </div>
      </div>

      {active?.seasonalBan && (
        <div className={active.seasonalBan.isActive ? "warn-callout" : "info-callout"}>
          <strong>Seasonal Fishing Ban ({active.seasonalBan.coast}):</strong> {active.seasonalBan.banWindow} —{" "}
          {active.seasonalBan.isActive ? "ACTIVE NOW" : "Not currently in ban period"}. {active.seasonalBan.appliesTo}
        </div>
      )}

      <div className="card pad-card">
        <h3>Nearest PFZ Coordinates ({active?.landingCentre?.name})</h3>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="data-table">
            <thead>
              <tr><th>Zone ID</th><th>Lat</th><th>Lon</th><th>Distance</th><th>Depth</th><th>Bearing</th></tr>
            </thead>
            <tbody>
              {(active?.pfzZones ?? []).map((z: any, i: number) => (
                <tr key={i}>
                  <td><code>{z.id ?? `PFZ-${i + 1}`}</code></td>
                  <td>{z.lat}</td>
                  <td>{z.lon}</td>
                  <td><strong>{z.distanceKm} km</strong></td>
                  <td>{z.depthM ?? "—"} m</td>
                  <td>{z.bearingFromShore ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card pad-card">
        <h3>Pan-India Coastal Sectors ({data.sectors?.length ?? 0})</h3>
        <div className="sector-grid" style={{ marginTop: 10 }}>
          {(data.sectors ?? []).map((s: any) => (
            <div key={s.sector} className="sector-tile">
              <strong>{s.sector}</strong>
              <p className="muted small">{s.landingCentre?.name} · {s.zones?.length ?? 0} zones</p>
              <p className="small">SST {s.sstCelsius}°C · Chl {s.chlorophyll} mg/m³</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CycloneAlertsView({ summary }: { summary: any }) {
  const [history, setHistory] = useState<any[]>([]);
  const [pushEnabled, setPushEnabled] = useState(false);

  useEffect(() => {
    fetchAlertHistoryApi().then((r) => setHistory(r.alerts ?? [])).catch(() => {});
  }, []);

  const cyc = summary?.cyclone;
  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Cyclone & Alert Center</h2>
          <p className="muted small">Official IMD/GDACS bulletins are strictly separated from non-official model advisories. Never generates fake official alerts.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => setPushEnabled((p) => !p)}>
          {pushEnabled ? "🔔 Browser Alerts Enabled" : "🔕 Enable Alert Notifications"}
        </button>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <h3>Official Warnings & Active Cyclones</h3>
          {(cyc?.officialWarnings?.length ?? 0) === 0 && (cyc?.activeCyclones?.length ?? 0) === 0 ? (
            <p className="alert-line ok" style={{ marginTop: 10 }}>✓ No active official cyclone/disaster warnings in feed (continue checking IMD coastal bulletins).</p>
          ) : (
            <ul className="clean-list" style={{ marginTop: 10 }}>
              {(cyc?.officialWarnings ?? []).map((w: any) => (
                <li key={w.id}><strong>[{w.severity.toUpperCase()} · OFFICIAL] {w.title}</strong> — {w.description} <span className="muted small">({w.issuer})</span></li>
              ))}
            </ul>
          )}
        </div>

        <div className="card pad-card">
          <h3>Model-Derived Advisories (Non-Official)</h3>
          {(cyc?.modelDerivedAdvisories?.length ?? 0) === 0 ? (
            <p className="muted small" style={{ marginTop: 10 }}>No model-derived threshold exceedances right now.</p>
          ) : (
            <ul className="clean-list" style={{ marginTop: 10 }}>
              {(cyc?.modelDerivedAdvisories ?? []).map((w: any) => (
                <li key={w.id}><strong>[{w.severity.toUpperCase()} · MODEL] {w.title}</strong> — {w.description}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card pad-card">
        <h3>Deduplicated Alert History ({history.length})</h3>
        {history.length === 0 ? (
          <p className="muted small" style={{ marginTop: 8 }}>No alerts recorded yet in this session.</p>
        ) : (
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="data-table">
              <thead><tr><th>Title</th><th>Type</th><th>Official?</th><th>Last Seen</th><th>Status</th></tr></thead>
              <tbody>
                {history.map((a, i) => (
                  <tr key={i}>
                    <td>{a.title}</td>
                    <td>{a.type}</td>
                    <td>{a.isOfficial ? "Official" : "Model"}</td>
                    <td className="small">{new Date(a.lastSeenAt).toLocaleString()}</td>
                    <td>{a.expired ? "Expired" : "Active"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function RoutePlannerView({ region, onApplyMarkers }: { region: Region; onApplyMarkers: (markers: any[]) => void }) {
  const [destName, setDestName] = useState("Nearest Offshore PFZ");
  const [destLat, setDestLat] = useState(String((region.lat - 0.07).toFixed(4)));
  const [destLon, setDestLon] = useState(String((region.lon + 0.16).toFixed(4)));
  const [speedKnots, setSpeedKnots] = useState("10");
  const [fuelLph, setFuelLph] = useState("");
  const [route, setRoute] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  async function runPlan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await planRouteApi({
        start: region,
        end: { name: destName, lat: Number(destLat), lon: Number(destLon) },
        vessel: {
          cruiseSpeedKnots: speedKnots ? Number(speedKnots) : undefined,
          fuelBurnLitersPerHour: fuelLph ? Number(fuelLph) : undefined,
        },
      });
      setRoute(res);
      if (Array.isArray(res.waypoints)) {
        onApplyMarkers(res.waypoints.map((w: any, idx: number) => ({
          lat: w.lat,
          lon: w.lon,
          label: w.label || `WP-${idx + 1}`,
          type: "route",
        })));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Intelligent Weather-Aware Route Planner (A*)</h2>
          <p className="muted small">Evaluates waves, currents, and IMBL/MPA restricted areas. Decision-support only — NOT certified navigation.</p>
        </div>
      </div>

      <form className="card pad-card form-grid" onSubmit={runPlan}>
        <div><label>Origin</label><input value={`${region.name} (${region.lat.toFixed(3)}, ${region.lon.toFixed(3)})`} disabled /></div>
        <div><label>Destination Name</label><input value={destName} onChange={(e) => setDestName(e.target.value)} /></div>
        <div><label>Dest Latitude</label><input value={destLat} onChange={(e) => setDestLat(e.target.value)} /></div>
        <div><label>Dest Longitude</label><input value={destLon} onChange={(e) => setDestLon(e.target.value)} /></div>
        <div><label>Vessel Speed (knots)</label><input type="number" step="0.5" value={speedKnots} onChange={(e) => setSpeedKnots(e.target.value)} /></div>
        <div><label>Fuel Burn (L/hr, optional)</label><input type="number" value={fuelLph} onChange={(e) => setFuelLph(e.target.value)} placeholder="Leave blank if unknown" /></div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Computing A*…" : "Plan Weather-Aware Route"}</button>
        </div>
      </form>

      {route && (
        <div className="card pad-card">
          <div className="card-head" style={{ padding: 0 }}>
            <h3>Route Summary ({route.algorithm})</h3>
            <span className="pill">{route.distanceKm} km · ~{route.estTimeHours} h</span>
          </div>
          <p className="small" style={{ marginTop: 8 }}>{route.message}</p>
          <div className="warn-callout" style={{ marginTop: 8 }}>{route.disclaimer}</div>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="data-table">
              <thead><tr><th>Waypoint</th><th>Lat</th><th>Lon</th><th>Segment Risk</th></tr></thead>
              <tbody>
                {(route.waypoints ?? []).map((w: any, i: number) => (
                  <tr key={i}><td>{w.label ?? `WP-${i + 1}`}</td><td>{w.lat}</td><td>{w.lon}</td><td>{w.segmentRisk ?? "normal"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function ResearchAnalyticsView({ region, summary }: { region: Region; summary: any }) {
  const [ml, setMl] = useState<any>(null);
  const [ragQuery, setRagQuery] = useState("INCOIS PFZ chlorophyll limitations and seasonal ban");
  const [ragHits, setRagHits] = useState<any[]>([]);

  useEffect(() => {
    fetchMlPredictionApi(region).then((r) => setMl(r.prediction)).catch(() => {});
    searchRagApi(ragQuery).then((r) => setRagHits(r.citations ?? [])).catch(() => {});
  }, [region.lat, region.lon, region.name]);

  async function runRag(e: React.FormEvent) {
    e.preventDefault();
    const r = await searchRagApi(ragQuery);
    setRagHits(r.citations ?? []);
  }

  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Research, ML Predictive Intelligence & Marine RAG</h2>
          <p className="muted small">Time-series ERA5 climate baselines, anomaly detection, drift status, and authoritative marine knowledge retrieval</p>
        </div>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <h3>Predictive ML Summary</h3>
          {ml ? (
            <div style={{ marginTop: 8 }}>
              <p className="small"><strong>Model:</strong> {ml.modelVersion} ({ml.backendSource})</p>
              <p className="small"><strong>Training Dataset:</strong> {ml.trainingDataset}</p>
              <p className="small"><strong>SST Anomaly:</strong> {ml.sstAnomaly?.currentSstC}°C vs {ml.sstAnomaly?.baselineMeanC}°C (z={ml.sstAnomaly?.zScore}, {ml.sstAnomaly?.severity})</p>
              <p className="small"><strong>Chlorophyll 3d Trend:</strong> {ml.chlorophyllTrend?.direction} (forecast: {ml.chlorophyllTrend?.forecastNext3Days?.join(", ")} mg/m³)</p>
              <p className="small"><strong>Drift Status:</strong> {ml.driftStatus}</p>
              <p className="muted small" style={{ marginTop: 6 }}>{ml.sstAnomaly?.uncertaintyNote}</p>
            </div>
          ) : (
            <p className="muted small">Loading ML analysis…</p>
          )}
        </div>

        <div className="card pad-card">
          <SeriesChart
            title="Historical ERA5 Temperature Proxy (30d)"
            values={summary?.historical?.sstC ?? []}
            labels={summary?.historical?.dates}
            color="#7c3aed"
            unit="°C"
          />
        </div>
      </div>

      <div className="card pad-card">
        <h3>Marine Knowledge Base (RAG)</h3>
        <form className="map-search" style={{ marginTop: 8, maxWidth: 640 }} onSubmit={runRag}>
          <input value={ragQuery} onChange={(e) => setRagQuery(e.target.value)} placeholder="Search marine advisories, IMD signals, MFRA bans…" />
          <button type="submit">Search KB</button>
        </form>
        <div className="page-stack" style={{ marginTop: 12 }}>
          {ragHits.map((c) => (
            <div key={c.docId} className="rag-card">
              <div className="kv">
                <strong>{c.title}</strong>
                <span className="pill">{c.docType} · {c.publishedAt} · score {c.score}</span>
              </div>
              <p className="small" style={{ marginTop: 4 }}>{c.excerpt}</p>
              <p className="muted small" style={{ marginTop: 4 }}>Source: {c.source} (v{c.version})</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function DataSourcesView({ summary }: { summary: any }) {
  const [catalog, setCatalog] = useState<any[]>([]);
  useEffect(() => {
    fetchDatasetsApi().then((r) => setCatalog(r.datasets ?? [])).catch(() => {});
  }, []);

  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>Data Sources, Provenance & Operational Suitability</h2>
          <p className="muted small">Verified publisher, license, coverage, update frequency, and operational vs research classification</p>
        </div>
      </div>

      {summary?.provenance?.length > 0 && (
        <div className="card pad-card">
          <h3>Active Response Provenance ({summary.provenance.length} sources)</h3>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="data-table">
              <thead><tr><th>Provider</th><th>Dataset</th><th>Kind</th><th>Official</th><th>Fetched At</th></tr></thead>
              <tbody>
                {summary.provenance.map((p: any, i: number) => (
                  <tr key={i}>
                    <td><strong>{p.provider}</strong></td>
                    <td>{p.dataset}</td>
                    <td><code>{p.dataKind}</code></td>
                    <td>{p.isOfficial ? "Yes" : "Model/Non-Official"}</td>
                    <td className="small">{new Date(p.fetchedAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card pad-card">
        <h3>Verified Dataset Registry ({catalog.length})</h3>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="data-table">
            <thead><tr><th>Dataset</th><th>Publisher</th><th>License</th><th>Coverage</th><th>Frequency</th><th>Suitability</th></tr></thead>
            <tbody>
              {catalog.map((d) => (
                <tr key={d.id}>
                  <td><strong>{d.name}</strong><div className="muted small">{d.dataQualityNotes}</div></td>
                  <td>{d.publisher}</td>
                  <td className="small">{d.license}</td>
                  <td className="small">{d.geographicCoverage}</td>
                  <td className="small">{d.updateFrequency}</td>
                  <td><span className="pill">{d.operationalSuitability}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SystemHealthView() {
  const [health, setHealth] = useState<any>(null);
  const load = () => { fetchSystemHealthApi().then(setHealth).catch(() => {}); };
  useEffect(() => { load(); }, []);

  if (!health) return <div className="card pad-card">Checking system health…</div>;
  return (
    <div className="page-stack">
      <div className="page-banner">
        <div>
          <h2>System Health & Observability</h2>
          <p className="muted small">Live infrastructure, LLM latency, cache performance, background worker, and provider availability</p>
        </div>
        <button type="button" className="btn-secondary" onClick={load}>↻ Refresh</button>
      </div>

      <div className="kpi-grid">
        <div className="card kpi-card"><span className="kpi-label">PostgreSQL / PostGIS</span><div className="kpi-val">{health.infrastructure?.postgres}</div></div>
        <div className="card kpi-card"><span className="kpi-label">Redis Cache</span><div className="kpi-val">{health.infrastructure?.redis}</div><p className="muted small">Hit rate {health.cache?.hitRatePct ?? 0}%</p></div>
        <div className="card kpi-card"><span className="kpi-label">Ingestion Worker</span><div className="kpi-val">{health.ingestion?.running ? "Running" : "Stopped"}</div><p className="muted small">{health.ingestion?.runCount ?? 0} cycles</p></div>
        <div className="card kpi-card"><span className="kpi-label">RAG Knowledge Base</span><div className="kpi-val">{health.knowledgeBase?.documents ?? 0} docs</div><p className="muted small">{health.knowledgeBase?.chunks ?? 0} indexed chunks</p></div>
        <div className="card kpi-card"><span className="kpi-label">HTTP Requests</span><div className="kpi-val">{health.requests?.totalRequests ?? 0}</div><p className="muted small">Avg {health.requests?.avgDurationMs ?? 0} ms</p></div>
      </div>

      <div className="two-col">
        <div className="card pad-card">
          <h3>LLM Providers</h3>
          <ul className="clean-list" style={{ marginTop: 8 }}>
            {(health.llmProviders ?? []).map((p: any) => (
              <li key={p.provider}><strong>{p.provider}</strong> ({p.model}) — {p.configured ? "Configured" : "Not configured"}</li>
            ))}
          </ul>
        </div>
        <div className="card pad-card">
          <h3>Credential-Optional External Adapters</h3>
          <ul className="clean-list" style={{ marginTop: 8 }}>
            {(health.optionalAdapters ?? []).map((a: any) => (
              <li key={a.provider}><strong>{a.provider}</strong> — <code>{a.status}</code> (env: {a.requiredEnvVars.join(", ")})</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
