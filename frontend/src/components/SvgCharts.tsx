export function SeriesChart({
  title,
  values,
  labels,
  color = "#0b5fa5",
  unit = "",
  kind = "line",
}: {
  title: string;
  values: number[];
  labels?: string[];
  color?: string;
  unit?: string;
  kind?: "line" | "bar";
}) {
  if (!values || values.length === 0) {
    return (
      <div className="chart-box">
        <div className="kv"><span>{title}</span><strong className="muted">No series</strong></div>
      </div>
    );
  }

  const w = 340;
  const h = 110;
  const pad = 12;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  return (
    <div className="chart-box">
      <div className="kv">
        <span>{title}</span>
        <strong>
          {min.toFixed(1)}–{max.toFixed(1)} {unit}
        </strong>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="chart-svg" role="img" aria-label={title}>
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="var(--border)" strokeWidth="1" />
        {kind === "bar" ? (
          values.slice(0, 30).map((v, i, arr) => {
            const bw = Math.max(3, (w - 2 * pad) / arr.length - 2);
            const barH = Math.max(2, ((v - Math.min(0, min)) / (max - Math.min(0, min) || 1)) * (h - 2 * pad));
            const x = pad + (i * (w - 2 * pad)) / arr.length;
            const y = h - pad - barH;
            return <rect key={i} x={x} y={y} width={bw} height={barH} rx="2" fill={color} opacity="0.85" />;
          })
        ) : (
          <polyline
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={values
              .map((v, i) => {
                const x = pad + (i * (w - 2 * pad)) / Math.max(1, values.length - 1);
                const y = h - pad - ((v - min) / span) * (h - 2 * pad);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(" ")}
          />
        )}
      </svg>
      {labels && labels.length >= 2 && (
        <div className="chart-axis">
          <span>{labels[0].slice(0, 10)}</span>
          <span>{labels[labels.length - 1].slice(0, 10)}</span>
        </div>
      )}
    </div>
  );
}
