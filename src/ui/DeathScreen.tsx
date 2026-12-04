import type { HudState, SaveData } from "../game/state";

interface Props {
  hud: HudState;
  save: SaveData;
  onRestart: () => void;
  onMenu: () => void;
}

export function DeathScreen({ hud, save, onRestart, onMenu }: Props) {
  const newBest = hud.length >= save.bestLength && hud.length > 2.6;
  return (
    <div className="overlay-panel" data-testid="death-screen">
      <div className="panel-card">
        <p className="eyebrow danger">The hunt is over</p>
        <h2 className="panel-title">Starved in the Undergrowth</h2>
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
            <b>{Math.floor(hud.timeAlive / 60)}m {Math.floor(hud.timeAlive % 60)}s</b>
            <span>Survived</span>
          </div>
        </div>
        {newBest && <p className="record-line">New record — longest body yet</p>}
        <p className="save-line">
          All-time best: {save.bestLength.toFixed(1)} m · {save.bestScore} points · {save.totalEaten} prey
        </p>
        <div className="panel-actions">
          <button className="btn-primary" onClick={onRestart} data-testid="restart-btn">
            Slither Again
          </button>
          <button className="btn-ghost" onClick={onMenu} data-testid="menu-btn">
            Main menu
          </button>
        </div>
      </div>
    </div>
  );
}
