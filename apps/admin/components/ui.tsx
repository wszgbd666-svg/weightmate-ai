export function StatCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'ok' | 'warn' | 'bad';
}) {
  return (
    <div className="card">
      <div className="card-label">{label}</div>
      <div className="card-value" style={tone === 'bad' ? { color: 'var(--danger)' } : undefined}>
        {value}
      </div>
      {hint ? <div className="card-hint">{hint}</div> : null}
    </div>
  );
}

export function Badge({ tone, children }: { tone?: 'ok' | 'warn' | 'bad'; children: React.ReactNode }) {
  return (
    <span className="badge" data-tone={tone}>
      {children}
    </span>
  );
}

/** Tiny dependency-free sparkline so the console has no chart library. */
export function Sparkline({ values, width = 240, height = 48 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <div className="muted">数据不足</div>;
  const max = Math.max(...values, 1);
  const step = width / (values.length - 1);
  const points = values
    .map((v, i) => `${(i * step).toFixed(1)},${(height - (v / max) * height).toFixed(1)}`)
    .join(' ');
  return (
    <svg width={width} height={height} role="img" aria-label="trend">
      <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function BarSeries({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(...values, 1);
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 110 }}>
      {values.map((value, index) => (
        <div key={index} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <div
            title={`${labels[index] ?? ''}: ${value}`}
            style={{
              width: '100%',
              height: Math.max(2, (value / max) * 84),
              background: 'var(--accent)',
              borderRadius: 4,
              opacity: value === 0 ? 0.25 : 1,
            }}
          />
          <span style={{ fontSize: 9, color: 'var(--text-tertiary)' }}>{(labels[index] ?? '').slice(5)}</span>
        </div>
      ))}
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="muted" style={{ padding: '18px 0' }}>{text}</div>;
}
