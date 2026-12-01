// Unified input state: keyboard + on-screen touch controls (written by the React HUD).
export interface InputState {
  moveX: number; // -1..1 (right +)
  moveY: number; // -1..1 (forward +)
  sprint: boolean;
  senseHeld: boolean;
  strikePressed: boolean; // consumed by engine
  lookDX: number; // accumulated pixels since last frame
  lookDY: number;
  pausePressed: boolean;
}

export function createInput(): InputState {
  return { moveX: 0, moveY: 0, sprint: false, senseHeld: false, strikePressed: false, lookDX: 0, lookDY: 0, pausePressed: false };
}

/** Keyboard handling (desktop testing + Android keyboards/gamepads mapped to keys) */
export function bindKeyboard(input: InputState, touchState: { moveX: number; moveY: number; sprint: boolean; sense: boolean }) {
  const keys = new Set<string>();
  const recompute = () => {
    const kx = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const ky = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const useKeys = kx !== 0 || ky !== 0;
    input.moveX = useKeys ? kx * (ky !== 0 ? 0.8 : 1) : touchState.moveX;
    input.moveY = useKeys ? ky * (kx !== 0 ? 0.8 : 1) : touchState.moveY;
    input.sprint = keys.has("ShiftLeft") || keys.has("ShiftRight") || touchState.sprint;
    input.senseHeld = keys.has("KeyQ") || touchState.sense;
  };
  const down = (e: KeyboardEvent) => {
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
    if (e.code === "Space" && !keys.has("Space")) input.strikePressed = true;
    if (e.code === "Escape" || e.code === "KeyP") input.pausePressed = true;
    keys.add(e.code);
    recompute();
  };
  const up = (e: KeyboardEvent) => { keys.delete(e.code); recompute(); };
  const blur = () => { keys.clear(); recompute(); };
  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  return { recompute, dispose: () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); } };
}
