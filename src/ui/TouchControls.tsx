import { useCallback, useEffect, useRef, useState } from "react";
import type { GameEngine } from "../game/engine";
import type { Settings } from "../game/state";

interface Props {
  engine: GameEngine;
  canvas: HTMLCanvasElement | null;
  settings: Settings;
  paused: boolean;
}

const R = 60; // joystick radius in CSS px

/**
 * Mobile-first control layer.
 *  · Left: floating thumb stick (analog, 8-way, works with a real touch or a mouse).
 *  · Right: drag anywhere to orbit the camera, two-finger pinch to zoom.
 *  · Strike / Sprint / Scent buttons bottom-right, pause and recenter within thumb reach.
 * All pointers are tracked independently so the stick and the camera can be used at the same time.
 */
export function TouchControls({ engine, canvas, settings, paused }: Props) {
  const [stick, setStick] = useState<{ ox: number; oy: number; x: number; y: number } | null>(null);
  const stickId = useRef<number | null>(null);
  const lookId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const pinchDist = useRef(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [coarse] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const apply = useCallback(() => engine.__refreshInput(), [engine]);

  // camera drag + pinch: bound to the canvas so UI buttons never steal the gesture
  useEffect(() => {
    if (!canvas) return;
    const onDown = (e: PointerEvent) => {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        pinchDist.current = Math.hypot(a.x - b.x, a.y - b.y);
        return;
      }
      // on touch, only the right 55% of the screen rotates the camera; the left belongs to the stick
      if (e.pointerType === "touch" && e.clientX < window.innerWidth * 0.45) return;
      if (lookId.current !== null) return;
      lookId.current = e.pointerId;
      lookLast.current = { x: e.clientX, y: e.clientY };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* pointercapture is best-effort */
      }
    };
    const onMove = (e: PointerEvent) => {
      if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist.current > 0) engine.rig?.zoom((d - pinchDist.current) * 0.004);
        pinchDist.current = d;
        return;
      }
      if (e.pointerId !== lookId.current) return;
      const dx = e.clientX - lookLast.current.x;
      const dy = e.clientY - lookLast.current.y;
      engine.input.lookDX += dx;
      engine.input.lookDY += dy;
      lookLast.current = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size < 2) pinchDist.current = 0;
      if (e.pointerId === lookId.current) lookId.current = null;
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("lostpointercapture", onUp);
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("lostpointercapture", onUp);
    };
  }, [canvas, engine]);

  // release everything if the game pauses or unmounts mid-press
  useEffect(() => {
    if (!paused) return;
    stickId.current = null;
    lookId.current = null;
    setStick(null);
    engine.touch.moveX = 0;
    engine.touch.moveY = 0;
    engine.touch.sprint = false;
    engine.touch.sense = false;
    apply();
  }, [paused, engine, apply]);

  const setVec = (x: number, y: number) => {
    engine.touch.moveX = x;
    engine.touch.moveY = y;
    apply();
  };

  const onStickDown = (e: React.PointerEvent) => {
    if (stickId.current !== null) return;
    e.stopPropagation();
    stickId.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setStick({ ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY });
  };
  const onStickMove = (e: React.PointerEvent) => {
    if (e.pointerId !== stickId.current || !stick) return;
    let dx = e.clientX - stick.ox;
    let dy = e.clientY - stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      dx = (dx / d) * R;
      dy = (dy / d) * R;
    }
    setStick({ ...stick, x: stick.ox + dx, y: stick.oy + dy });
    // dead zone so a resting thumb cannot creep the snake forward
    const nx = dx / R;
    const ny = -dy / R;
    const mag = Math.hypot(nx, ny);
    if (mag < 0.12) setVec(0, 0);
    else setVec(nx, ny);
  };
  const onStickUp = (e: React.PointerEvent) => {
    if (e.pointerId !== stickId.current) return;
    stickId.current = null;
    setStick(null);
    setVec(0, 0);
  };

  const hold = (key: "sprint" | "sense") => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      engine.touch[key] = true;
      if (key === "sense") engine.rig?.resetZoom();
      apply();
    },
    onPointerUp: () => {
      engine.touch[key] = false;
      apply();
    },
    onPointerCancel: () => {
      engine.touch[key] = false;
      apply();
    },
    onPointerLeave: () => {
      engine.touch[key] = false;
      apply();
    },
  });

  const strike = (e: React.PointerEvent) => {
    e.stopPropagation();
    engine.input.strikePressed = true;
    engine.ambience?.strike();
  };

  return (
    <div className={coarse ? "touch-layer coarse" : "touch-layer"} data-testid="touch-controls">
      <div
        className="stick-zone"
        style={{ touchAction: "none" }}
        onPointerDown={onStickDown}
        onPointerMove={onStickMove}
        onPointerUp={onStickUp}
        onPointerCancel={onStickUp}
        data-testid="stick-zone"
      />
      {!stick && coarse && (
        <div className="stick-rest" aria-hidden>
          <div className="stick-knob" />
        </div>
      )}
      {stick && (
        <>
          <div className="stick-base" style={{ left: stick.ox - R, top: stick.oy - R, width: R * 2, height: R * 2 }} />
          <div className="stick-active" style={{ left: stick.x - 26, top: stick.y - 26 }} />
        </>
      )}

      <div className="action-cluster">
        <div className="action-column">
          <button className="round-btn small" {...hold("sense")} data-testid="sense-btn" aria-label="Scent">
            <span className="glyph">◎</span>
            <span className="label">Scent</span>
          </button>
          <button className="round-btn small" {...hold("sprint")} data-testid="sprint-btn" aria-label="Sprint">
            <span className="glyph">»</span>
            <span className="label">Sprint</span>
          </button>
        </div>
        <button className="round-btn strike" onPointerDown={strike} data-testid="strike-btn" aria-label="Strike">
          <span className="glyph">⌁</span>
          <span className="label">Strike</span>
        </button>
      </div>

      <div className="utility-cluster">
        <button
          className="round-btn tiny"
          onPointerDown={(e) => {
            e.stopPropagation();
            engine.rig?.recenter(engine.sim, false);
          }}
          data-testid="recenter-btn"
          aria-label="Recenter camera"
        >
          <span className="glyph">⟳</span>
        </button>
        <button
          className="round-btn tiny"
          onPointerDown={(e) => {
            e.stopPropagation();
            engine.setPaused(true);
          }}
          data-testid="pause-btn-mobile"
          aria-label="Pause"
        >
          <span className="glyph">❚❚</span>
        </button>
      </div>
      {!settings.showFps && <div className="touch-hint">Drag right side to look · pinch to zoom</div>}
    </div>
  );
}
