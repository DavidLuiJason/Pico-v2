import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Top-level crash recovery boundary so unexpected runtime errors never leave
 * users staring at a blank screen.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('PICO crash boundary caught error:', error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="flex min-h-screen items-center justify-center bg-pico-canvas px-6 py-12 text-pico-ink">
        <div className="w-full max-w-md rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
          <h1 className="text-xl font-semibold">PICO ran into a problem</h1>
          <p className="text-sm leading-relaxed text-pico-muted">
            Your saved conversations and notes are still stored locally. You can try reloading PICO.
          </p>
          <p className="rounded-xl bg-pico-canvas px-3.5 py-2.5 font-mono text-xs text-pico-muted break-words">
            {this.state.message}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] rounded-xl bg-pico-accent px-5 text-sm font-medium text-white hover:bg-pico-accent-hover"
            >
              Reload PICO
            </button>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="min-h-[44px] rounded-xl border border-pico-border px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }
}
