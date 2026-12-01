import type { LoadingState } from "../game/state";

const TIPS = [
  "Drag the right side of the screen to look around.",
  "Strike when prey is within a body length of the snout.",
  "Sprint drains stamina fast — use it to close a gap, not to travel.",
  "Rabbits bolt the instant they sense you. Approach from downwind.",
  "Scent reveals the nearest creature through the undergrowth.",
  "Your body follows the path your head takes. Curve early.",
  "Trees remember you — the camera slides past trunks instead of through them.",
];

export function LoadingScreen({ loading, pendingStart }: { loading: LoadingState; pendingStart: boolean }) {
  const pct = Math.round(loading.progress * 100);
  const tip = TIPS[Math.floor(loading.progress * TIPS.length) % TIPS.length];
  return (
    <div className="screen loading-screen" data-testid="loading-screen">
      <div className="brand-block">
        <div className="brand-main">SERPENT</div>
        <div className="brand-sub">REALMS</div>
      </div>
      <div className="loading-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="loading-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="loading-label" data-testid="loading-label">
        {pendingStart ? "Preparing your hunt" : loading.label}
        <span className="dots" />
      </div>
      <div className="loading-tip">{tip}</div>
      <div className="loading-steps">
        {Array.from({ length: loading.steps }, (_, i) => (
          <span key={i} className={i < loading.step ? "step done" : i === loading.step ? "step active" : "step"} />
        ))}
      </div>
    </div>
  );
}
