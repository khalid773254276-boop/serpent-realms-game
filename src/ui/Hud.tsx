import { useEffect, useState } from "react";
import type { HudState } from "../game/engine";

function Bar({ value, from, to, label }: { value: number; from: string; to: string; label: string }) {
  return (
    <div className="w-40 md:w-56">
      <div className="mb-0.5 flex justify-between text-[10px] uppercase tracking-widest text-amber-50/70">
        <span>{label}</span>
        <span>{Math.round(value)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full border border-white/15 bg-black/45">
        <div className="h-full rounded-full transition-[width] duration-150" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: `linear-gradient(90deg, ${from}, ${to})` }} />
      </div>
    </div>
  );
}

export function Hud({ hud, onPause }: { hud: HudState; onPause: () => void }) {
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    if (!hud.message) return;
    setToast({ id: hud.messageId, text: hud.message });
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [hud.messageId, hud.message]);

  const starving = hud.hunger <= 0;
  return (
    <div className="pointer-events-none absolute inset-0 z-10" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="absolute left-3 top-3 flex flex-col gap-2 md:left-6 md:top-5">
        <Bar value={hud.health} from="#7f1d1d" to="#ef4444" label="Vitality" />
        <Bar value={hud.hunger} from="#92400e" to="#fbbf24" label={starving ? "STARVING" : "Hunger"} />
        <Bar value={hud.stamina} from="#065f46" to="#34d399" label="Stamina" />
      </div>
      <div className="absolute right-3 top-3 flex items-start gap-3 md:right-6 md:top-5">
        <div className="text-right text-amber-50">
          <div className="title-font text-2xl leading-none">{hud.length.toFixed(1)} m</div>
          <div className="text-[10px] uppercase tracking-widest text-amber-200/70">Length · {hud.eaten} prey · {hud.score} pts</div>
          {hud.inWater && <div className="mt-1 text-[10px] uppercase tracking-widest text-sky-300">Swimming</div>}
        </div>
        <button className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/40 text-amber-50 active:bg-black/60" onClick={onPause} aria-label="Pause">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="1" width="3.5" height="12" rx="1" /><rect x="8.5" y="1" width="3.5" height="12" rx="1" /></svg>
        </button>
      </div>
      {hud.sensing && hud.preyBearing !== null && (
        <div className="absolute left-1/2 top-16 -translate-x-1/2 text-center">
          <svg width="54" height="54" viewBox="-27 -27 54 54" style={{ transform: `rotate(${(hud.preyBearing * 180) / Math.PI}deg)`, filter: "drop-shadow(0 0 6px rgba(255,220,120,0.8))" }}>
            <circle r="24" fill="rgba(0,0,0,0.25)" stroke="rgba(255,220,120,0.5)" />
            <path d="M0 -19 L9 7 L0 2 L-9 7 Z" fill="#ffd36b" />
          </svg>
          <div className="text-[10px] uppercase tracking-widest text-amber-200">{hud.preyDist.toFixed(0)} m</div>
        </div>
      )}
      {toast && (
        <div key={toast.id} className="toast absolute left-1/2 top-[22%] -translate-x-1/2 rounded-full border border-amber-200/30 bg-black/45 px-5 py-1.5 text-sm tracking-wide text-amber-100">
          {toast.text}
        </div>
      )}
      {starving && <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 140px rgba(180,0,0,0.55)" }} />}
    </div>
  );
}
