import { REGIONS } from "../game/world";

export function RegionMap({ current }: { current: string }) {
  return (
    <div className="region-list">
      {REGIONS.map((r) => {
        const active = r.id === current;
        const playable = r.id === "emerald-forest";
        return (
          <div key={r.id} className={active ? "region-row active" : playable ? "region-row" : "region-row locked"} data-testid={`region-${r.id}`}>
            <div className="region-badge">Ch {r.chapter}</div>
            <div className="region-info">
              <b>{r.name}</b>
              <span>
                {r.ambient === "forest"
                  ? "Temperate woodland, prey-rich undergrowth"
                  : r.ambient === "mountain"
                    ? "High passes, thin air, rock-dwelling prey"
                    : r.ambient === "crystal"
                      ? "Refracting caves and mineral springs"
                      : r.ambient === "ruins"
                        ? "Collapsed cyclopean masonry"
                        : "Permanent dusk, predators everywhere"}
              </span>
            </div>
            <div className="region-state">{active ? "You are here" : playable ? "Open" : "Locked"}</div>
          </div>
        );
      })}
      <p className="region-note">
        Emerald Forest is fully playable. The remaining realms share the same generation architecture and
        are unlocked as their quests are completed.
      </p>
    </div>
  );
}
