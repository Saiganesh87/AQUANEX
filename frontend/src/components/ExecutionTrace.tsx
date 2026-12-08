import type { TraceEntry } from "../api.ts";

interface ExecutionTraceProps {
  trace: TraceEntry[];
}

const AGENT_GLYPH: Record<string, string> = {
  intentPlannerAgent: "🧠",
  translationAgent: "🌐",
  marineIntelligenceAgent: "🌊",
  weatherIntelligenceAgent: "⛅",
  rainfallIntelligenceAgent: "🌧",
  cycloneMonitorAgent: "🌀",
  fisheriesIntelligenceAgent: "🐟",
  geospatialIntelligenceAgent: "🗺",
  maritimeSafetyAgent: "🛡",
  weatherRoutingAgent: "🧭",
  researchRagAgent: "📚",
  predictiveMlAgent: "📈",
  synthesisAgent: "✍",
};

export default function ExecutionTrace({ trace }: ExecutionTraceProps) {
  if (trace.length === 0) {
    return (
      <section className="trace-panel card pad-card" aria-label="Execution trace">
        <h3>13-Agent LangGraph Execution Trace</h3>
        <p className="trace-empty">
          Ask a question in the AI Marine Assistant to inspect selective agent planning, parallel waves, durations, and skipped vs executed nodes.
        </p>
      </section>
    );
  }
  const executedCount = trace.filter((t) => t.status !== "skipped").length;
  return (
    <section className="trace-panel card pad-card" aria-label="Execution trace">
      <div className="card-head" style={{ padding: 0, marginBottom: 12 }}>
        <h3>13-Agent LangGraph Trace</h3>
        <span className="pill">{executedCount} executed · {trace.length - executedCount} skipped</span>
      </div>
      <ol className="trace-timeline">
        {trace.map((t, i) => (
          <li
            key={i}
            className="anim-rise"
            style={{
              animationDelay: `${Math.min(i * 40, 320)}ms`,
              opacity: t.status === "skipped" ? 0.55 : 1,
            }}
          >
            <span className="trace-dot" aria-hidden="true">
              {AGENT_GLYPH[t.agent] ?? "⚙️"}
            </span>
            <div className="trace-body">
              <code>{t.agent}</code>
              <span className={`mini-pill ${t.status === "failed" ? "danger" : t.status === "retried" ? "warning" : "info"}`}>
                {t.status ?? "executed"}
              </span>
              <span className="trace-action">{t.action}</span>
              {typeof t.durationMs === "number" && (
                <span className="trace-time">{t.durationMs}ms</span>
              )}
              <span className="trace-time">
                {new Date(t.timestamp).toLocaleTimeString()}
              </span>
            </div>
            {t.error && <div className="muted small" style={{ color: "var(--danger)", marginLeft: 34 }}>{t.error}</div>}
          </li>
        ))}
      </ol>
    </section>
  );
}
