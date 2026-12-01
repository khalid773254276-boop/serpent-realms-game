import { useState } from "react";
import type { GameEngine } from "../game/engine";
import type { GameStore, RegionBadge, SaveData, Settings } from "../game/state";
import { SettingsPanel } from "./SettingsPanel";
import { RegionMap } from "./RegionMap";

interface Props {
  onStart: () => void;
  store: GameStore;
  save: SaveData;
  region: RegionBadge;
  settings: Settings;
  engine: GameEngine | null;
}

export function MenuScreen({ onStart, store, save, region, settings, engine }: Props) {
  const [panel, setPanel] = useState<"none" | "settings" | "regions">("none");
  const hasProgress = save.bestLength > 0 || save.hunts > 0;

  if (panel === "settings") {
    return (
      <div className="overlay-panel">
        <div className="panel-card wide">
          <p className="eyebrow">Settings</p>
          <h2 className="panel-title">Tune the hunt</h2>
          <SettingsPanel settings={settings} onChange={(s) => {
            store.setSettings(s);
            engine?.applySettings(s);
          }} diag={null} />
          <div className="panel-actions">
            <button className="btn-ghost" onClick={() => setPanel("none")} data-testid="settings-close">
              Back
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (panel === "regions") {
    return (
      <div className="overlay-panel">
        <div className="panel-card wide">
          <p className="eyebrow">World roadmap</p>
          <h2 className="panel-title">The Five Realms</h2>
          <RegionMap current={region.id} />
          <div className="panel-actions">
            <button className="btn-ghost" onClick={() => setPanel("none")} data-testid="regions-close">
              Back
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen menu-screen" data-testid="menu-screen">
      <header className="menu-head">
        <div className="brand-block small">
          <div className="brand-main">SERPENT</div>
          <div className="brand-sub">REALMS</div>
        </div>
        <div className="region-chip">
          <span className="region-chapter">Chapter {region.chapter}</span>
          <span className="region-name">{region.name}</span>
        </div>
      </header>

      <p className="menu-blurb">
        Hunt through an ancient living forest. Grow from a young constrictor into the apex predator of
        the realm.
      </p>

      <div className="menu-actions">
        <button className="btn-primary" onClick={onStart} data-testid="start-btn">
          Begin the Hunt
        </button>
        <div className="menu-secondary">
          <button className="btn-ghost" onClick={() => setPanel("settings")} data-testid="settings-btn">
            Settings
          </button>
          <button className="btn-ghost" onClick={() => setPanel("regions")} data-testid="regions-btn">
            Realms
          </button>
        </div>
        {hasProgress && (
          <div className="menu-stats" data-testid="menu-stats">
            <div>
              <b>{save.bestLength.toFixed(1)} m</b>
              <span>Longest body</span>
            </div>
            <div>
              <b>{save.bestScore}</b>
              <span>Best score</span>
            </div>
            <div>
              <b>{save.totalEaten}</b>
              <span>Total prey</span>
            </div>
            <div>
              <b>{save.hunts}</b>
              <span>Hunts</span>
            </div>
          </div>
        )}
      </div>

      <footer className="menu-controls">
        <div>
          <b>WASD / Stick</b> slither
        </div>
        <div>
          <b>Drag / Mouse</b> look
        </div>
        <div>
          <b>Space / Strike</b> bite prey
        </div>
        <div>
          <b>Shift / Sprint</b> burst of speed
        </div>
        <div>
          <b>Q / Scent</b> track prey
        </div>
        <div>
          <b>Esc / P</b> pause
        </div>
      </footer>
    </div>
  );
}
