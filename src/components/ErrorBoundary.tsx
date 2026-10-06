import { Component, type ReactNode } from 'react';
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <div className="empty" role="alert">
          <h1>Something went wrong</h1>
          <p>Reload the workspace to recover. Unsaved changes may be lost.</p>
          <button onClick={() => window.location.reload()}>Reload workspace</button>
        </div>
      );
    return this.props.children;
  }
}
