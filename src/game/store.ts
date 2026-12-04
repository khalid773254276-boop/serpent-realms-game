// Store factory kept separate from App so tests can create isolated stores.
import { GameStore, loadSave } from "./state";
export { GameStore };
import { REGIONS } from "./world";

export function createDefaultStore() {
  const save = loadSave();
  const region = REGIONS.find((r) => r.id === save.regionId) ?? REGIONS[0];
  return new GameStore(save, { id: region.id, name: region.name, chapter: region.chapter, locked: false });
}
