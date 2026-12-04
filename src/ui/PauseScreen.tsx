import { useState } from "react";
import type { GameSnapshot, GameStore, HudState, Settings } from "../game/state";
import { SettingsPanel } from "./SettingsPanel";

interface Props {
  hud: HudState;
  settings: Settings;
  diag: GameSnapshot["diag"];
  store: GameStore;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
  onSettings: (s: Settings) => void;
}

export function PauseScreen({ hud, settings, diag, store, onResume, onRestart, onMenu, onSettings }: Props) {
  const [tab, setTab] = useState<"main" | "settings">("main");
  return (
    <div className="overlay-panel" data-testid="pause-screen">
      <div className="panel-card">
        {tab === "main" ? (
          <>
            <p className="eyebrow">Hunt suspended</p>
            <h2 className="panel-title">Paused</h2>
            <div className="pause-stats">
              <div>
                <b>{hud.length.toFixed(1)} m</b>
                <span>{hud.growth.title}</span>
              </div>
              <div>
                <b>{hud.eaten}</b>
                <span>Prey devoured</span>
              </div>
              <div>
                <b>{hud.score}</b>
                <span>Hunt score</span>
              </div>
              <div>
                <b>{formatTime(hud.timeAlive)}</b>
                <span>Time survived</span>
              </div>
            </div>
            <div className="objective-card">
              <p className="eyebrow">Current objective</p>
              <p className="objective-text">{hud.objective.text}</p>
              <div className="bar-track">
                <div className="bar-fill amber" style={{ width: `${(hud.objective.progress / Math.max(1, hud.objective.goal)) * 100}%` }} />
              </div>
            </div>
            <div className="panel-actions">
              <button className="btn-primary" onClick={onResume} data-testid="resume-btn">
                Resume
              </button>
              <button className="btn-ghost" onClick={() => setTab("settings")} data-testid="pause-settings-btn">
                Settings
              </button>
              <button className="btn-ghost" onClick={onRestart} data-testid="restart-btn">
                Restart
              </button>
              <button
                className="btn-ghost danger"
                onClick={() => {
                  store.setSettings(settings);
                  onMenu();
                }}
                data-testid="menu-btn"
              >
                Main menu
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="eyebrow">Settings</p>
            <h2 className="panel-title">Tune the hunt</h2>
            <SettingsPanel settings={settings} onChange={onSettings} diag={diag} />
            <div className="panel-actions">
              <button className="btn-ghost" onClick={() => setTab("main")}>
                Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function formatTime(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}
