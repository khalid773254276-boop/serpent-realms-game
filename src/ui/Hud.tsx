import { useEffect, useRef, useState } from "react";
import type { HudState, Settings } from "../game/state";

function Bar({ value, from, to, label, warn }: { value: number; from: string; to: string; label: string; warn?: boolean }) {
  return (
    <div className={warn ? "stat-bar warn" : "stat-bar"}>
      <div className="stat-bar-head">
        <span>{label}</span>
        <span>{Math.round(value)}</span>
      </div>
      <div className="bar-track thin">
        <div
          className="bar-fill"
          style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: `linear-gradient(90deg, ${from}, ${to})` }}
        />
      </div>
    </div>
  );
}

export function Hud({ hud, settings, onPause }: { hud: HudState; settings: Settings; onPause: () => void }) {
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const lastMessage = useRef(0);
  useEffect(() => {
    if (!hud.message || hud.messageId === lastMessage.current) return;
    lastMessage.current = hud.messageId;
    setToast({ id: hud.messageId, text: hud.message });
    const t = setTimeout(() => setToast(null), 1900);
    return () => clearTimeout(t);
  }, [hud.messageId, hud.message]);

  const starving = hud.hunger <= 0;
  const objectivePct = Math.min(100, (hud.objective.progress / Math.max(1, hud.objective.goal)) * 100);

  return (
    <div className="hud" data-testid="hud">
      {/* top-left: vitals */}
      <div className="hud-vitals">
        <Bar value={hud.health} from="#7f1d1d" to="#ef4444" label="Vitality" warn={hud.health < 30} />
        <Bar value={hud.hunger} from="#92400e" to="#fbbf24" label={starving ? "Starving" : "Hunger"} warn={starving} />
        <Bar value={hud.stamina} from="#065f46" to="#34d399" label="Stamina" />
      </div>

      {/* top-centre: objective compass + current goal */}
      <div className="hud-objective">
        <div className="compass" aria-hidden>
          <div className="compass-needle" style={{ transform: `rotate(${(hud.compass * 180) / Math.PI}deg)` }} />
        </div>
        <div className="objective-line">
          <span className="objective-dot" data-done={hud.objective.done || undefined} />
          {hud.objective.text}
        </div>
        <div className="bar-track hairline">
          <div className="bar-fill amber" style={{ width: `${objectivePct}%` }} />
        </div>
      </div>

      {/* top-right: growth + pause */}
      <div className="hud-right">
        <div className="growth-block">
          <div className="growth-length">{hud.length.toFixed(1)} m</div>
          <div className="growth-title">{hud.growth.title}</div>
          <div className="bar-track hairline">
            <div className="bar-fill emerald" style={{ width: `${hud.growth.progress * 100}%` }} />
          </div>
          <div className="growth-meta">
            {hud.eaten} prey · {hud.score} pts
          </div>
          {hud.inWater && <div className="water-tag">Swimming</div>}
        </div>
        <button className="icon-btn" onClick={onPause} aria-label="Pause" data-testid="pause-btn">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden>
            <rect x="2" y="1" width="3.5" height="12" rx="1" />
            <rect x="8.5" y="1" width="3.5" height="12" rx="1" />
          </svg>
        </button>
      </div>

      {settings.showFps && (
        <div className="hud-fps" data-testid="hud-fps">
          {Math.round(hud.fps)} FPS
        </div>
      )}

      {hud.sensing && hud.preyBearing !== null && (
        <div className="scent-compass" data-testid="scent-compass">
          <svg width="58" height="58" viewBox="-29 -29 58 58" style={{ transform: `rotate(${(hud.preyBearing * 180) / Math.PI}deg)` }}>
            <circle r="25" fill="rgba(0,0,0,0.28)" stroke="rgba(255,220,120,0.5)" />
            <path d="M0 -20 L9 7 L0 2 L-9 7 Z" fill="#ffd36b" />
          </svg>
          <div className="scent-dist">{hud.preyDist.toFixed(0)} m</div>
        </div>
      )}

      {toast && (
        <div key={toast.id} className="toast" data-testid="toast">
          {toast.text}
        </div>
      )}

      {starving && <div className="vignette danger-vignette" />}
      {hud.health < 25 && !starving && <div className="vignette danger-vignette soft" />}
    </div>
  );
}
