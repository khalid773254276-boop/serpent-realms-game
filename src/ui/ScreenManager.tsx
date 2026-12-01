import type { MutableRefObject } from "react";
import type { GameEngine } from "../game/engine";
import type { GameSnapshot, GameStore, Settings } from "../game/state";
import { LoadingScreen } from "./LoadingScreen";
import { MenuScreen } from "./MenuScreen";
import { PauseScreen } from "./PauseScreen";
import { DeathScreen } from "./DeathScreen";
import { FatalScreen } from "./FatalScreen";

interface Props {
  snap: GameSnapshot;
  engineRef: MutableRefObject<GameEngine | null>;
  store: GameStore;
  onStart: () => void;
}

export function ScreenManager({ snap, engineRef, store, onStart }: Props) {
  // dev-only model preview: no engine, no UI chrome
  if (typeof location !== "undefined" && /[?&]preview=1/.test(location.search)) return null;
  const engine = engineRef.current;
  const applySettings = (settings: Settings) => {
    store.setSettings(settings);
    engine?.applySettings(settings);
  };

  if (snap.error && (snap.phase === "boot" || snap.phase === "menu")) {
    return <FatalScreen message={snap.error} onRetry={() => location.reload()} />;
  }
  if (snap.phase === "boot" || (snap.phase === "menu" && !snap.ready)) {
    if (snap.phase === "menu" && snap.ready) return null;
    return <LoadingScreen loading={snap.loading} pendingStart={snap.pendingStart} />;
  }
  if (snap.phase === "menu") {
    return (
      <MenuScreen
        onStart={onStart}
        store={store}
        save={snap.save}
        region={snap.region}
        settings={snap.settings}
        engine={engine}
      />
    );
  }
  if (snap.phase === "paused" && snap.hud) {
    return (
      <PauseScreen
        hud={snap.hud}
        onResume={() => engine?.setPaused(false)}
        onRestart={() => engine?.restart()}
        onMenu={() => engine?.returnToMenu()}
        onSettings={applySettings}
        settings={snap.settings}
        diag={snap.diag}
        store={store}
      />
    );
  }
  if (snap.phase === "dead" && snap.hud) {
    return (
      <DeathScreen
        hud={snap.hud}
        save={snap.save}
        onRestart={() => engine?.restart()}
        onMenu={() => engine?.returnToMenu()}
      />
    );
  }
  return null;
}

