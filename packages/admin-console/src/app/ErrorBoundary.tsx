// One page failing to draw must not blank the console: the shell and nav stay, and the page says what broke.
import { Component, type ReactNode } from "react";

export class PageBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" role="alert">
        <h2>This page could not be shown</h2>
        <p>The console hit an error drawing it, but other pages still work. Reload to try again, and send a bug report with this text:</p>
        <pre>{this.state.error.message}</pre>
      </div>
    );
  }
}
