import { useCallback, useEffect, useRef, useState } from "react";
import { GameEngine, HudState } from "./game/engine";
import { Hud } from "./ui/Hud";
import { TouchControls } from "./ui/TouchControls";

declare global {
  interface Window {
    __serpent?: GameEngine;
  }
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [progress, setProgress] = useState({ p: 0, label: "Starting" });
  const [hud, setHud] = useState<HudState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const engine = new GameEngine(canvas, {
      onProgress: (p, label) => setProgress({ p, label }),
      onHud: setHud,
      onError: setError,
    });
    engineRef.current = engine;
    window.__serpent = engine;
    engine.init().catch((e) => {
      console.error(e);
      setError(String(e?.message ?? e));
    });
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const start = useCallback(() => {
    const el = document.documentElement;
    if (window.matchMedia("(pointer: coarse)").matches) {
      el.requestFullscreen?.().catch(() => {});
      (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.("landscape").catch(() => {});
    }
    engineRef.current?.startGame();
  }, []);

  const phase = hud?.phase ?? "loading";
  const playing = phase === "playing" || phase === "paused";

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-[#0b130d]" style={{ touchAction: "none" }}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" data-testid="game-canvas" />
      {playing && hud && engineRef.current && (
        <>
          <Hud hud={hud} onPause={() => engineRef.current?.setPaused(hud.phase !== "paused")} />
          <TouchControls engine={engineRef.current} canvas={canvasRef.current} />
        </>
      )}
      {phase === "loading" && !error && <Loading p={progress.p} label={progress.label} />}
      {phase === "menu" && <Menu onStart={start} />}
      {phase === "paused" && hud && (
        <Overlay>
          <h2 className="title-font text-3xl text-amber-200">Paused</h2>
          <button className="btn-primary" onClick={() => engineRef.current?.setPaused(false)}>Resume</button>
        </Overlay>
      )}
      {phase === "dead" && hud && (
        <Overlay>
          <p className="text-xs uppercase tracking-[0.4em] text-red-300/80">The hunt is over</p>
          <h2 className="title-font text-4xl text-amber-100">Starved in the Undergrowth</h2>
          <div className="flex gap-6 text-center text-amber-100/90">
            <Stat label="Length" value={`${hud.length.toFixed(1)} m`} />
            <Stat label="Prey" value={String(hud.eaten)} />
            <Stat label="Score" value={String(hud.score)} />
          </div>
          <button className="btn-primary" onClick={() => engineRef.current?.restart()}>Slither Again</button>
        </Overlay>
      )}
      {error && (
        <Overlay>
          <h2 className="title-font text-2xl text-red-200">Could not start</h2>
          <p className="max-w-md text-center text-sm text-red-100/80">{error}</p>
          <button className="btn-primary" onClick={() => location.reload()}>Reload</button>
        </Overlay>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-2xl font-semibold">{value}</div>
      <div className="text-[10px] uppercase tracking-widest text-amber-200/60">{label}</div>
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-5 bg-black/55 backdrop-blur-[2px]">
      {children}
    </div>
  );
}

function Loading({ p, label }: { p: number; label: string }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-6 bg-gradient-to-b from-[#07100a] to-[#13241a]">
      <div className="text-center">
        <div className="title-font text-5xl tracking-[0.18em] text-transparent bg-clip-text bg-gradient-to-b from-amber-100 to-amber-500 md:text-7xl">SERPENT</div>
        <div className="title-font -mt-1 text-2xl tracking-[0.7em] text-emerald-200/80 md:text-4xl">REALMS</div>
      </div>
      <div className="h-1.5 w-64 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-300 transition-all duration-300" style={{ width: `${Math.round(p * 100)}%` }} />
      </div>
      <div className="text-xs uppercase tracking-[0.3em] text-emerald-100/60">{label}…</div>
    </div>
  );
}

function Menu({ onStart }: { onStart: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-t from-black/70 via-transparent to-black/50 p-6 md:p-12">
      <div className="text-center md:text-left">
        <div className="title-font text-5xl tracking-[0.16em] text-transparent bg-clip-text bg-gradient-to-b from-amber-100 to-amber-500 drop-shadow-[0_4px_18px_rgba(0,0,0,0.7)] md:text-7xl">SERPENT</div>
        <div className="title-font -mt-1 text-2xl tracking-[0.7em] text-emerald-200/90 md:text-4xl">REALMS</div>
        <p className="mt-3 max-w-md text-sm text-amber-50/80">Hunt through an ancient living forest. Grow from a young constrictor into the apex predator of the realm.</p>
      </div>
      <div className="flex flex-col items-center gap-4 md:items-start">
        <button className="btn-primary" onClick={onStart} data-testid="start-btn">Begin the Hunt</button>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-amber-50/70 md:text-sm">
          <span><b>WASD / Stick</b> slither</span>
          <span><b>Drag / Mouse</b> look</span>
          <span><b>Space / Strike</b> bite prey</span>
          <span><b>Shift / Sprint</b> burst of speed</span>
          <span><b>Q / Scent</b> track prey</span>
          <span><b>Esc</b> pause</span>
        </div>
      </div>
    </div>
  );
}
