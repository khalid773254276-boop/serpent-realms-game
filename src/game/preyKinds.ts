// Prey species data. Kept free of three.js / DOM so it can be unit tested in Node.

export type PreyKind = "mouse" | "frog" | "rabbit" | "quail" | "lizard";

export interface KindDef {
  hitR: number;
  grow: number;
  food: number;
  points: number;
  speed: number;
  flee: number;
  notice: number;
  hop: boolean;
  count: number;
  /** prefers water (frogs), open ground (rabbits, quail) or leaf litter (mice, lizards) */
  habitat?: "water" | "open" | "cover";
  flies?: boolean;
}

export const PREY_KINDS: Record<PreyKind, KindDef> = {
  mouse: { hitR: 0.16, grow: 0.12, food: 22, points: 10, speed: 2.6, flee: 2.9, notice: 6, hop: false, count: 36, habitat: "cover" },
  frog: { hitR: 0.14, grow: 0.1, food: 18, points: 15, speed: 1.9, flee: 2.2, notice: 3.2, hop: true, count: 20, habitat: "water" },
  rabbit: { hitR: 0.26, grow: 0.3, food: 48, points: 35, speed: 3.4, flee: 3.8, notice: 10, hop: true, count: 13, habitat: "open" },
  quail: { hitR: 0.22, grow: 0.22, food: 34, points: 25, speed: 2.9, flee: 3.2, notice: 8, hop: false, count: 12, habitat: "open", flies: true },
  lizard: { hitR: 0.14, grow: 0.09, food: 16, points: 12, speed: 2.2, flee: 2.5, notice: 4.5, hop: false, count: 15, habitat: "cover" },
};

export function preyValueTable() {
  return (Object.keys(PREY_KINDS) as PreyKind[]).map((k) => ({ kind: k, ...PREY_KINDS[k] }));
}
