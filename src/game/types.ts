// Shared structural types that must stay free of three.js imports so they can be used by
// React components, tests and pure simulation modules alike.

export interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

export interface Vec2Like {
  x: number;
  y: number;
}

export type Disposable = { dispose(): void };
