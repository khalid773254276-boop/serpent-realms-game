import { Component, type ErrorInfo, type ReactNode } from "react";
import type { GameStore } from "../game/state";

interface Props {
  store: GameStore;
  children: ReactNode;
}
interface State {
  error: Error | null;
}

/** Catches UI render errors so a broken panel can never take the whole game down. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[serpent] UI error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="overlay-panel">
          <div className="panel-card">
            <p className="eyebrow danger">Interface fault</p>
            <h2 className="panel-title">The veil flickers</h2>
            <p className="panel-body">{this.state.error.message}</p>
            <div className="panel-actions">
              <button className="btn-primary" onClick={() => this.setState({ error: null })}>
                Try again
              </button>
              <button className="btn-ghost" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
