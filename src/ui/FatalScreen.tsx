export function FatalScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="overlay-panel" data-testid="fatal-screen">
      <div className="panel-card">
        <p className="eyebrow danger">Boot failure</p>
        <h2 className="panel-title">The realm could not be woven</h2>
        <p className="panel-body">{message}</p>
        <p className="panel-body dim">
          This is usually caused by WebGL being unavailable or hardware acceleration being disabled in
          the browser. No progress has been lost.
        </p>
        <div className="panel-actions">
          <button className="btn-primary" onClick={onRetry}>
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}
