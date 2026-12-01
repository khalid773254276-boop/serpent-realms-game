import type { GameSnapshot, QualityTier, Settings } from "../game/state";

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  diag: GameSnapshot["diag"] | null;
}

const QUALITY_OPTIONS: { id: QualityTier; label: string; hint: string }[] = [
  { id: "auto", label: "Auto", hint: "Picks a tier from device memory" },
  { id: "low", label: "Low", hint: "30 FPS floor on weak phones" },
  { id: "medium", label: "Medium", hint: "Balanced mobile detail" },
  { id: "high", label: "High", hint: "Full detail, costs battery" },
];

export function SettingsPanel({ settings, onChange, diag }: Props) {
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => onChange({ ...settings, [key]: value });

  return (
    <div className="settings-grid">
      <fieldset className="setting-group">
        <legend>Graphics</legend>
        <div className="segmented" role="radiogroup" aria-label="Graphics quality">
          {QUALITY_OPTIONS.map((o) => (
            <button
              key={o.id}
              role="radio"
              aria-checked={settings.quality === o.id}
              className={settings.quality === o.id ? "seg on" : "seg"}
              onClick={() => set("quality", o.id)}
              title={o.hint}
              data-testid={`quality-${o.id}`}
            >
              {o.label}
            </button>
          ))}
        </div>
        {diag && (
          <p className="diag-line" data-testid="diag-line">
            {diag.fps} FPS · {diag.drawCalls} calls · {(diag.triangles / 1000).toFixed(0)}k tris · DPR {diag.pixelRatio} ·{" "}
            {diag.quality}
            {diag.webgl ? ` · ${diag.webgl}` : ""}
          </p>
        )}
      </fieldset>

      <fieldset className="setting-group">
        <legend>Audio</legend>
        <label className="range-row">
          <span>Volume</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(settings.volume * 100)}
            onChange={(e) => set("volume", Number(e.target.value) / 100)}
            data-testid="volume-range"
          />
          <b>{Math.round(settings.volume * 100)}</b>
        </label>
        <label className="toggle-row">
          <span>Mute ambience</span>
          <input type="checkbox" checked={settings.mute} onChange={(e) => set("mute", e.target.checked)} data-testid="mute-toggle" />
        </label>
      </fieldset>

      <fieldset className="setting-group">
        <legend>Camera</legend>
        <div className="segmented">
          {(["steady", "orbit", "cinematic"] as const).map((m) => (
            <button
              key={m}
              className={settings.cameraMode === m ? "seg on" : "seg"}
              onClick={() => set("cameraMode", m)}
              data-testid={`camera-${m}`}
            >
              {m === "steady" ? "Steady" : m === "orbit" ? "Orbit" : "Cinematic"}
            </button>
          ))}
        </div>
        <label className="range-row">
          <span>Snake speed</span>
          <input
            type="range"
            min={50}
            max={250}
            step={5}
            value={Math.round(settings.speedMultiplier * 100)}
            onChange={(e) => set("speedMultiplier", Number(e.target.value) / 100)}
            data-testid="speed-multiplier-range"
          />
          <b>{settings.speedMultiplier.toFixed(2)}×</b>
        </label>
        <label className="range-row">
          <span>Sensitivity</span>
          <input
            type="range"
            min={30}
            max={250}
            value={Math.round(settings.sensitivity * 100)}
            onChange={(e) => set("sensitivity", Number(e.target.value) / 100)}
            data-testid="sensitivity-range"
          />
          <b>{settings.sensitivity.toFixed(1)}×</b>
        </label>
        <label className="toggle-row">
          <span>Invert look Y</span>
          <input type="checkbox" checked={settings.invertY} onChange={(e) => set("invertY", e.target.checked)} />
        </label>
      </fieldset>

      <fieldset className="setting-group">
        <legend>Interface</legend>
        <label className="toggle-row">
          <span>Show FPS</span>
          <input type="checkbox" checked={settings.showFps} onChange={(e) => set("showFps", e.target.checked)} data-testid="fps-toggle" />
        </label>
        <label className="toggle-row">
          <span>Invert stick</span>
          <input type="checkbox" checked={settings.invertStick} onChange={(e) => set("invertStick", e.target.checked)} />
        </label>
      </fieldset>
    </div>
  );
}
