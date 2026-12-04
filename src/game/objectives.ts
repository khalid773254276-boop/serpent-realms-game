// Objectives: a short, always-active mission chain that gives the hunt direction without a quest
// log. Each objective is data-driven so the same engine drives every region.
import type { ObjectiveBadge } from "./state";

export interface ObjectiveDef {
  id: string;
  text: string;
  goal: number;
  /** counted by the objective tracker */
  kind: "eaten" | "score" | "length" | "rabbits" | "food" | "time";
}

export const OBJECTIVE_DEFS: ObjectiveDef[] = [
  { id: "first-blood", text: "Devour your first prey", goal: 1, kind: "eaten" },
  { id: "hunt-5", text: "Devour 5 creatures", goal: 5, kind: "eaten" },
  { id: "grow-32", text: "Grow to 3.2 m", goal: 32, kind: "length" },
  { id: "rabbit", text: "Catch a wild rabbit", goal: 1, kind: "rabbits" },
  { id: "score", text: "Reach 150 hunt points", goal: 150, kind: "score" },
  { id: "grow-4", text: "Grow to 4.0 m", goal: 40, kind: "length" },
  { id: "hunt-12", text: "Devour 12 creatures", goal: 12, kind: "eaten" },
  { id: "grow-5", text: "Become an apex predator at 5.0 m", goal: 50, kind: "length" },
];

export class Objectives {
  index = 0;
  private counter = 0;
  private rabbits = 0;
  private score = 0;
  private length = 0;
  private completed: string[] = [];
  /** name of the objective that completed this frame, cleared on read */
  justCompleted: string | null = null;

  reset() {
    this.index = 0;
    this.counter = 0;
    this.rabbits = 0;
    this.score = 0;
    this.length = 0;
    this.completed = [];
    this.justCompleted = null;
  }

  get currentDef(): ObjectiveDef {
    return OBJECTIVE_DEFS[Math.min(this.index, OBJECTIVE_DEFS.length - 1)];
  }

  completedCount() {
    return this.completed.length;
  }

  get allDone() {
    return this.index >= OBJECTIVE_DEFS.length;
  }

  onEat(kind: string, length: number, _timeAlive: number, _health: number, score?: number) {
    this.counter++;
    if (typeof score === "number") this.score = score;
    if (kind === "rabbit") this.rabbits++;
    this.length = length;
    this.check();
  }

  tick(score: number, length: number) {
    this.score = score;
    this.length = length;
    this.check();
  }

  update(_dt: number, sim: { length: number }, _eaten: number, _timeAlive: number) {
    this.tick(this.score, sim.length);
  }

  private value(def: ObjectiveDef) {
    switch (def.kind) {
      case "eaten":
        return this.counter;
      case "rabbits":
        return this.rabbits;
      case "score":
        return this.score;
      case "length":
        return Math.round(this.length * 10);
      case "time":
        return 0;
      default:
        return 0;
    }
  }

  private check() {
    while (!this.allDone) {
      const def = OBJECTIVE_DEFS[this.index];
      if (this.value(def) < def.goal) break;
      this.completed.push(def.id);
      this.justCompleted = def.text;
      this.index++;
    }
  }

  get current(): ObjectiveBadge {
    const def = this.currentDef;
    const v = Math.min(def.goal, this.value(def));
    return {
      id: def.id,
      text: this.allDone ? "All Emerald Forest trials complete" : def.text,
      progress: this.allDone ? def.goal : v,
      goal: def.goal,
      done: this.allDone,
    };
  }
}
