import { useEffect, useRef, useState } from "react";
import type { GameEngine } from "../game/engine";

/** Floating virtual joystick (left), drag-to-look (anywhere on the right), Strike/Sprint/Scent buttons. */
export function TouchControls({ engine, canvas }: { engine: GameEngine; canvas: HTMLCanvasElement | null }) {
  const [stick, setStick] = useState<{ ox: number; oy: number; x: number; y: number } | null>(null);
  const stickId = useRef<number | null>(null);
  const lookId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const [coarse] = useState(() => window.matchMedia("(pointer: coarse)").matches);

  const R = 56;
  const apply = () => engine.__refreshInput();

  // Look: pointer drag on the canvas (mouse drag on desktop; right-hand touch)
  useEffect(() => {
    if (!canvas) return;
    const down = (e: PointerEvent) => {
      if (e.pointerType === "touch" && e.clientX < window.innerWidth * 0.42) return;
      if (lookId.current !== null) return;
      lookId.current = e.pointerId;
      lookLast.current = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== lookId.current) return;
      engine.input.lookDX += e.clientX - lookLast.current.x;
      engine.input.lookDY += e.clientY - lookLast.current.y;
      lookLast.current = { x: e.clientX, y: e.clientY };
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId === lookId.current) lookId.current = null;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
    };
  }, [canvas, engine]);

  const setVec = (x: number, y: number) => {
    engine.touch.moveX = x;
    engine.touch.moveY = y;
    apply();
  };

  const onStickDown = (e: React.PointerEvent) => {
    if (stickId.current !== null) return;
    stickId.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setStick({ ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY });
  };
  const onStickMove = (e: React.PointerEvent) => {
    if (e.pointerId !== stickId.current || !stick) return;
    let dx = e.clientX - stick.ox;
    let dy = e.clientY - stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
    setStick({ ...stick, x: stick.ox + dx, y: stick.oy + dy });
    setVec(dx / R, -dy / R);
  };
  const onStickUp = (e: React.PointerEvent) => {
    if (e.pointerId !== stickId.current) return;
    stickId.current = null;
    setStick(null);
    setVec(0, 0);
  };

  const hold = (key: "sprint" | "sense") => ({
    onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); engine.touch[key] = true; apply(); },
    onPointerUp: () => { engine.touch[key] = false; apply(); },
    onPointerCancel: () => { engine.touch[key] = false; apply(); },
  });

  const btn = "pointer-events-auto flex items-center justify-center rounded-full border border-white/25 bg-black/40 text-amber-50 backdrop-blur-sm active:scale-95 active:bg-amber-900/60";

  return (
    <div className="absolute inset-0 z-10" style={{ pointerEvents: "none" }}>
      {/* joystick zone */}
      <div
        className="pointer-events-auto absolute bottom-0 left-0 h-[70%] w-[42%]"
        style={{ touchAction: "none" }}
        onPointerDown={onStickDown}
        onPointerMove={onStickMove}
        onPointerUp={onStickUp}
        onPointerCancel={onStickUp}
        data-testid="stick-zone"
      />
      {!stick && coarse && (
        <div className="pointer-events-none absolute bottom-10 left-10 h-28 w-28 rounded-full border border-white/20 bg-white/5">
          <div className="absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/30 bg-white/10" />
        </div>
      )}
      {stick && (
        <>
          <div className="pointer-events-none absolute rounded-full border border-white/30 bg-white/10" style={{ left: stick.ox - R, top: stick.oy - R, width: R * 2, height: R * 2 }} />
          <div className="pointer-events-none absolute rounded-full border border-amber-200/60 bg-amber-200/30" style={{ left: stick.x - 24, top: stick.y - 24, width: 48, height: 48 }} />
        </>
      )}
      {/* action buttons */}
      <div className="absolute bottom-6 right-5 flex items-end gap-3 md:bottom-8 md:right-8" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="flex flex-col gap-3">
          <button className={`${btn} h-14 w-14 text-[10px] uppercase tracking-wider`} {...hold("sense")} data-testid="sense-btn">Scent</button>
          <button className={`${btn} h-14 w-14 text-[10px] uppercase tracking-wider`} {...hold("sprint")} data-testid="sprint-btn">Sprint</button>
        </div>
        <button
          className={`${btn} h-24 w-24 border-amber-300/60 bg-gradient-to-br from-red-900/70 to-amber-900/60 text-sm font-semibold uppercase tracking-widest`}
          onPointerDown={(e) => { e.stopPropagation(); engine.input.strikePressed = true; }}
          data-testid="strike-btn"
        >
          Strike
        </button>
      </div>
    </div>
  );
}
