import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { GameEngine } from "./game/engine";
import { GameStore, createDefaultStore } from "./game/store";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { ScreenManager } from "./ui/ScreenManager";
import { Hud } from "./ui/Hud";
import { TouchControls } from "./ui/TouchControls";
import { startPreview } from "./game/preview";

declare global {
  interface Window {
    __serpent?: GameEngine;
    __serpentStore?: GameStore;
    __serpentInstances?: number;
  }
}

/**
 * Shell responsibilities:
 *  - own the store (one per page load)
 *  - mount the canvas and start the engine exactly once per real mount
 *  - bridge engine lifecycle to React state through useSyncExternalStore
 *
 * Boot sequence: boot → loading → menu → playing ⇄ paused → dead
 */
export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const store = useMemo(() => createDefaultStore(), []);
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  // dev-only model preview (?preview=1) keeps the forest out of the way while tuning the snake
  useEffect(() => {
    if (!/[?&]preview=1/.test(location.search)) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cleanup: (() => void) | null = null;
    startPreview(canvas).then((p) => {
      cleanup = () => {
        p.renderer.dispose();
      };
    });
    return () => cleanup?.();
  }, []);

  useEffect(() => {
    if (/[?&]preview=1/.test(location.search)) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    window.__serpentInstances = (window.__serpentInstances ?? 0) + 1;
    const engine = new GameEngine(canvas, { store });
    engineRef.current = engine;
    window.__serpent = engine;
    window.__serpentStore = store;
    // fire and forget: init() funnels every failure into the store, it never rejects unhandled
    void engine.init();
    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
      if (window.__serpent === engine) window.__serpent = undefined;
    };
  }, [store]);

  const start = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    // fullscreen + orientation lock are best-effort: desktop and iOS ignore them
    const el = document.documentElement;
    if (window.matchMedia("(pointer: coarse)").matches) {
      el.requestFullscreen?.().catch(() => {});
      const so = screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined;
      so?.lock?.("landscape").catch(() => {});
    }
    engine.ambience?.unlock();
    engine.startGame();
  }, []);

  return (
    <div className="app-root" style={{ touchAction: "none" }}>
      <canvas ref={canvasRef} className="game-canvas" data-testid="game-canvas" />
      <ErrorBoundary store={store}>
        {(snap.phase === "playing" || snap.phase === "paused") && snap.hud && engineRef.current && (
          <>
            <Hud hud={snap.hud} settings={snap.settings} onPause={() => engineRef.current?.togglePause()} />
            <TouchControls engine={engineRef.current} canvas={canvasRef.current} settings={snap.settings} paused={snap.phase === "paused"} />
          </>
        )}
        <ScreenManager snap={snap} engineRef={engineRef} store={store} onStart={start} />
      </ErrorBoundary>
    </div>
  );
}
