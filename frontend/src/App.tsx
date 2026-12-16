import { useRef, useState, useEffect } from "react";
import ChatPanel, { type ChatMessage } from "./components/ChatPanel.tsx";
import MapView from "./components/MapView.tsx";
import ExecutionTrace from "./components/ExecutionTrace.tsx";
import SafetyPanels from "./components/SafetyPanels.tsx";
import {
  HomeDashboardView,
  FishingDecisionView,
  WeatherDashboardView,
  RainfallDashboardView,
  MarineIntelligenceView,
} from "./components/OperationalViews.tsx";
import {
  PfzExplorerView,
  CycloneAlertsView,
  RoutePlannerView,
  ResearchAnalyticsView,
  DataSourcesView,
  SystemHealthView,
} from "./components/DomainViews.tsx";
import {
  API_BASE,
  fetchDashboardSummary,
  queryStream,
  type MapMarker,
  type PersonaMode,
  type QueryState,
  type Region,
  type TraceEntry,
} from "./api.ts";
import { PAGE_TITLES, PERSONA_LABELS, type LanguageCode, type PageId } from "./i18n/labels.ts";
import "./App.css";

const DEFAULT_REGION: Region = { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 };

const FALLBACK_GREETING: ChatMessage = {
  role: "assistant",
  text: "Namaste! I am AQUANEX, your evidence-grounded marine intelligence platform for the Visakhapatnam coast. Ask me about fishing plans, sea safety, weather, rainfall, alerts, or safe routes.",
};

const FALLBACK_CHIPS = [
  "Is it safe to fish near Visakhapatnam tomorrow morning with a motorized FRP boat?",
  "Where is the nearest Potential Fishing Zone today?",
  "Show forecast vs observed rainfall and any cyclone alerts near my coast.",
];

const NAV_ITEMS: { id: PageId; icon: string }[] = [
  { id: "home", icon: "🏠" },
  { id: "assistant", icon: "🤖" },
  { id: "decision", icon: "⚖️" },
  { id: "map", icon: "🗺️" },
  { id: "weather", icon: "⛅" },
  { id: "rainfall", icon: "🌧️" },
  { id: "marine", icon: "🌊" },
  { id: "pfz", icon: "🐟" },
  { id: "alerts", icon: "🌀" },
  { id: "routes", icon: "🧭" },
  { id: "research", icon: "🔬" },
  { id: "datasets", icon: "📚" },
  { id: "trace", icon: "⚙️" },
  { id: "health", icon: "🩺" },
];

function getSessionId(): string {
  try {
    let id = localStorage.getItem("aquanex-session");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("aquanex-session", id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2);
  }
}

function App() {
  const [activePage, setActivePage] = useState<PageId>("home");
  const [navOpen, setNavOpen] = useState(false);
  const [personaMode, setPersonaMode] = useState<PersonaMode>("fisherman");
  const [preferredLanguage, setPreferredLanguage] = useState<LanguageCode>("English");

  const [messages, setMessages] = useState<ChatMessage[]>([FALLBACK_GREETING]);
  const [chips, setChips] = useState<string[]>(FALLBACK_CHIPS);
  const [sessionId] = useState(getSessionId);
  const [latest, setLatest] = useState<QueryState | null>(null);
  const [summary, setSummary] = useState<any>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [extraMarkers, setExtraMarkers] = useState<MapMarker[]>([]);

  const [loading, setLoading] = useState(false);
  const [loadingSince, setLoadingSince] = useState<number | null>(null);
  const [currentRegion, setCurrentRegion] = useState(DEFAULT_REGION);
  const [userLocation, setUserLocation] = useState<Region | null>(null);
  const [alertBanner, setAlertBanner] = useState<string | null>(null);
  const [backendUp, setBackendUp] = useState<boolean | null>(null);
  const [liveTrace, setLiveTrace] = useState<TraceEntry[]>([]);

  const seenAlerts = useRef<Set<string>>(new Set());
  const inFlight = useRef<AbortController | null>(null);
  const lastQueryRef = useRef<string | null>(null);

  const loadSummary = (reg: Region) => {
    setSummaryLoading(true);
    fetchDashboardSummary(reg)
      .then((data) => {
        setSummary(data);
        setBackendUp(true);
      })
      .catch(() => { /* keep previous summary if offline */ })
      .finally(() => setSummaryLoading(false));
  };

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/health`)
      .then((r) => { if (!cancelled) setBackendUp(r.ok); })
      .catch(() => { if (!cancelled) setBackendUp(false); });

    fetch(
      `${API_BASE}/api/opening?place=${encodeURIComponent(currentRegion.name)}&lat=${currentRegion.lat}&lon=${currentRegion.lon}&language=${encodeURIComponent(preferredLanguage)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { greeting?: string; suggestions?: string[] } | null) => {
        if (cancelled || !data) return;
        if (data.greeting) setMessages([{ role: "assistant", text: data.greeting, ts: Date.now() }]);
        if (Array.isArray(data.suggestions) && data.suggestions.length > 0) setChips(data.suggestions.slice(0, 3));
      })
      .catch(() => {});

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadSummary(currentRegion);
  }, [currentRegion.lat, currentRegion.lon, currentRegion.name]);

  // Auto-retry health check while backend is offline (handles free-tier cold starts)
  useEffect(() => {
    if (backendUp !== false) return;
    let cancelled = false;
    const retryTimer = setInterval(() => {
      fetch(`${API_BASE}/health`)
        .then((r) => {
          if (cancelled || !r.ok) return;
          setBackendUp(true);
          loadSummary(currentRegion);
        })
        .catch(() => {});
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(retryTimer);
    };
  }, [backendUp, currentRegion]);

  // Proactive Alerts Polling
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/api/check_alerts?lat=${currentRegion.lat}&lon=${currentRegion.lon}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.alerts && data.alerts.length > 0) {
          const fresh = (data.alerts as string[]).filter((a) => !seenAlerts.current.has(a));
          if (fresh.length === 0) return;
          fresh.forEach((a) => seenAlerts.current.add(a));
          if (seenAlerts.current.size > 50) {
            seenAlerts.current = new Set([...seenAlerts.current].slice(-50));
          }
          setAlertBanner("🚨 PROACTIVE ALERT: " + fresh.join(" "));
        }
      } catch {
        // silent poll failure
      }
    }, 45_000);
    return () => clearInterval(interval);
  }, [currentRegion]);

  function refreshChips(region: Region) {
    fetch(`${API_BASE}/api/opening?place=${encodeURIComponent(region.name)}&lat=${region.lat}&lon=${region.lon}&suggestionsOnly=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { suggestions?: string[] } | null) => {
        if (Array.isArray(data?.suggestions) && data.suggestions.length > 0) setChips(data.suggestions.slice(0, 3));
      })
      .catch(() => {});
  }

  async function handleSend(userQuery: string, opts?: { echo?: boolean }) {
    const q = userQuery.trim();
    if (!q) return;
    lastQueryRef.current = q;
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    if (opts?.echo ?? true) setMessages((m) => [...m, { role: "user", text: q, ts: Date.now() }]);
    setMessages((m) => [...m, { role: "assistant", text: "", streaming: true, ts: Date.now() }]);
    setLiveTrace([]);
    setLoading(true);
    setLoadingSince(Date.now());

    const finalizeLast = (patch: Partial<ChatMessage>) =>
      setMessages((m) => {
        const next = [...m];
        next[next.length - 1] = { ...next[next.length - 1], ...patch, streaming: false } as ChatMessage;
        return next;
      });

    try {
      const chatHistory = messages
        .filter((m) => m.role !== "error" && !m.streaming)
        .map((m) => ({ role: m.role, text: m.text }));

      const result = await queryStream(
        q,
        chatHistory,
        preferredLanguage,
        currentRegion,
        {
          onMeta: (meta) => {
            if (!controller.signal.aborted && meta.region) setCurrentRegion(() => meta.region);
          },
          onAgent: (entry) => {
            if (!controller.signal.aborted) setLiveTrace((prev) => [...prev, entry]);
          },
          onDelta: (token) => {
            if (controller.signal.aborted || !token) return;
            setMessages((m) => {
              const next = [...m];
              const last = next[next.length - 1];
              next[next.length - 1] = { ...last, text: last.text + token };
              return next;
            });
          },
        },
        controller.signal,
        sessionId,
        personaMode,
      );
      if (controller.signal.aborted) return;
      setLatest(result);
      if (result.region) {
        setCurrentRegion(() => result.region);
        refreshChips(result.region);
      }
      const viaTag = result.finalResponse?.evidence?.find((e) => e.startsWith("synthesis:")) ?? undefined;
      finalizeLast({
        text: result.finalResponse?.text ?? "No response text returned.",
        evidence: result.finalResponse?.evidence,
        intents: result.intents,
        language: result.language,
        synthesisVia: viaTag,
      });
    } catch (err) {
      if (err instanceof Error && err.message === "cancelled") {
        finalizeLast({});
        return;
      }
      setMessages((m) => {
        const next = [...m];
        const last = next[next.length - 1];
        next[next.length - 1] = last.text
          ? { ...last, streaming: false }
          : {
              role: "error",
              text: `Could not reach backend (${err instanceof Error ? err.message : "unknown error"}).`,
              ts: Date.now(),
            };
        return next;
      });
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
        setLoadingSince(null);
      }
    }
  }

  function handleStop() {
    inFlight.current?.abort();
  }

  function handleRegenerate() {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        void handleSend(messages[i].text, { echo: false });
        return;
      }
    }
  }

  const combinedMarkers: MapMarker[] = [
    ...(latest?.finalResponse?.mapMarkers ?? []),
    ...extraMarkers,
    ...(summary?.geospatial?.nearestHarbours ?? []).map((h: any) => ({
      lat: h.lat,
      lon: h.lon,
      label: `Harbour: ${h.name} (${h.distanceKm} km)`,
      type: "harbour",
    })),
  ];

  const titles = PAGE_TITLES[preferredLanguage] ?? PAGE_TITLES.English;
  const personaLabels = PERSONA_LABELS[preferredLanguage] ?? PERSONA_LABELS.English;

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setNavOpen((o) => !o)}
            aria-label="Toggle navigation"
          >
            ☰
          </button>
          <div className="brand-mark">◈</div>
          <div>
            <h1>AQUANEX <span className="brand-sub">MARINE AI</span></h1>
            <p>Agentic Oceanographic, Weather, Fisheries &amp; Safety Platform</p>
          </div>
        </div>

        <button
          className="header-location-pill"
          onClick={() => setActivePage("map")}
          title="Open Interactive Ocean Map"
        >
          📍 {currentRegion.name}
        </button>

        <div className="header-meta">
          <div className="persona-switch" role="group" aria-label="Persona mode">
            {(["fisherman", "researcher", "authority"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`persona-btn ${personaMode === m ? "active" : ""}`}
                onClick={() => setPersonaMode(m)}
              >
                {personaLabels[m]}
              </button>
            ))}
          </div>

          <select
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value as LanguageCode)}
            className="language-select"
            aria-label="Select language"
          >
            <option value="English">English</option>
            <option value="Telugu">తెలుగు</option>
            <option value="Hindi">हिंदी</option>
            <option value="Tamil">தமிழ்</option>
            <option value="Bengali">বাংলা</option>
          </select>

          <span
            className={`status-dot ${backendUp === false ? "down" : backendUp ? "up" : "unknown"}`}
            title={backendUp === false ? "Backend offline" : backendUp ? "Backend live" : "Checking…"}
          />
        </div>
      </header>

      {backendUp === false && (
        <div className="offline-banner" role="alert">
          {import.meta.env.PROD ? (
            API_BASE === "http://localhost:3000" ? (
              <span>
                ⚠️ Backend URL is not configured (<code>VITE_API_BASE</code> is unset). Set <code>VITE_API_BASE</code> to your deployed backend URL and rebuild.
              </span>
            ) : (
              <span>
                ⚠️ Backend is unreachable at <code>{API_BASE || window.location.origin}</code>. If hosted on a free tier, it may be waking up — retrying automatically…
              </span>
            )
          ) : (
            <span>⚠️ Backend is offline. Start it via <code>cd backend && npm run dev</code>.</span>
          )}
        </div>
      )}

      {alertBanner && (
        <div className="alert-banner" role="alert">
          <span>{alertBanner}</span>
          <button type="button" onClick={() => setAlertBanner(null)} aria-label="Dismiss alert">✕</button>
        </div>
      )}

      <div className="aquanex-shell">
        <nav className={`aquanex-sidebar ${navOpen ? "open" : ""}`} aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${activePage === item.id ? "active" : ""}`}
              onClick={() => {
                setActivePage(item.id);
                setNavOpen(false);
              }}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span>{titles[item.id]}</span>
            </button>
          ))}
        </nav>

        <main className="aquanex-content">
          {activePage === "home" && (
            <HomeDashboardView
              region={currentRegion}
              summary={summary}
              loading={summaryLoading}
              persona={personaMode}
              onNavigate={setActivePage}
              onRefresh={() => loadSummary(currentRegion)}
            />
          )}

          {activePage === "assistant" && (
            <div className="assistant-grid">
              <ChatPanel
                messages={messages}
                loading={loading}
                loadingSince={loadingSince}
                onSend={handleSend}
                onStop={handleStop}
                onRegenerate={handleRegenerate}
                chips={chips}
                preferredLanguage={preferredLanguage}
                liveTrace={liveTrace}
                lastQuery={lastQueryRef.current}
              />
              <div className="page-stack">
                <SafetyPanels latest={latest} />
                <MapView
                  region={currentRegion}
                  markers={combinedMarkers}
                  userLocation={userLocation}
                  onRegionChange={setCurrentRegion}
                  onUserLocation={setUserLocation}
                />
              </div>
            </div>
          )}

          {activePage === "decision" && <FishingDecisionView region={currentRegion} />}

          {activePage === "map" && (
            <MapView
              region={currentRegion}
              markers={combinedMarkers}
              userLocation={userLocation}
              onRegionChange={setCurrentRegion}
              onUserLocation={setUserLocation}
            />
          )}

          {activePage === "weather" && <WeatherDashboardView summary={summary} />}
          {activePage === "rainfall" && <RainfallDashboardView summary={summary} />}
          {activePage === "marine" && <MarineIntelligenceView summary={summary} />}
          {activePage === "pfz" && <PfzExplorerView region={currentRegion} />}
          {activePage === "alerts" && <CycloneAlertsView summary={summary} />}
          {activePage === "routes" && (
            <RoutePlannerView
              region={currentRegion}
              onApplyMarkers={(m) => {
                setExtraMarkers(m);
                setActivePage("map");
              }}
            />
          )}
          {activePage === "research" && <ResearchAnalyticsView region={currentRegion} summary={summary} />}
          {activePage === "datasets" && <DataSourcesView summary={summary} />}
          {activePage === "trace" && <ExecutionTrace trace={loading ? liveTrace : (latest?.executionTrace ?? [])} />}
          {activePage === "health" && <SystemHealthView />}
        </main>
      </div>

      <footer className="app-footer">
        <span>AQUANEX · Evidence-grounded Real-World Data + 13-Agent LangGraph + Deterministic Safety Engine</span>
        <span className="roadmap">Approximate geographical/route data for decision support only — verify official IMD/INCOIS/NHO charts</span>
      </footer>
    </div>
  );
}

export default App;
