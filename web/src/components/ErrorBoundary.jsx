import { Component } from 'react';

const RELOAD_KEY = 'clipheist:chunk-reload';

const isChunkError = (error) =>
  /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .* failed|error loading dynamically imported module/i.test(
    String(error?.message ?? '')
  );

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    if (!isChunkError(error)) return;
    try {
      if (sessionStorage.getItem(RELOAD_KEY) === location.pathname) return;
      sessionStorage.setItem(RELOAD_KEY, location.pathname);
    } catch {
      return;
    }
    window.location.reload();
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="crash" role="alert">
        <div className="crash-card">
          <h1>Something didn’t load.</h1>
          <p>ClipHeist was updated while this page was open, or your connection dropped. Reload to continue. Your clips are safe.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </div>
      </main>
    );
  }
}

export default ErrorBoundary;
