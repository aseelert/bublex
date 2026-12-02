import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Copy, Home, RefreshCw, RotateCcw } from 'lucide-react';
import ErrorDisplay from './ErrorDisplay';
import { buildErrorReport } from '../../utils/errorHandler';

interface AppErrorBoundaryProps {
  children: ReactNode;
  /** Changing this (for example the route path) clears a shown error so navigating away recovers. */
  resetKey?: string;
  /** Short name of the area, shown in the title: "Something went wrong in <area>". */
  area?: string;
}

interface AppErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
  copied: boolean;
}

/**
 * Catches render errors below it and shows a recoverable screen instead of a blank page:
 * try again, reload, go to the start page, and copy the technical details for a bug report.
 * It deliberately does not use the router, so the same component also works above it.
 */
export default class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null, componentStack: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error:', error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? null });
  }

  componentDidUpdate(prev: AppErrorBoundaryProps) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null, componentStack: null, copied: false });
    }
  }

  private reset = () => this.setState({ error: null, componentStack: null, copied: false });

  private copyDetails = async () => {
    const report = buildErrorReport(this.state.error, {
      componentStack: this.state.componentStack,
      route: typeof window !== 'undefined' ? window.location.pathname + window.location.search : undefined,
      version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined,
      commit: typeof __APP_GIT_COMMIT__ !== 'undefined' ? __APP_GIT_COMMIT__ : undefined,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
    });
    try {
      await navigator.clipboard.writeText(report);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2000);
    } catch (err) {
      console.error('Failed to copy error details:', err);
    }
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const button =
      'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border border-apple-gray-200 bg-surface text-apple-gray-800 hover:bg-apple-gray-50 transition-colors';

    return (
      <div role="alert" className="min-h-screen flex items-center justify-center bg-apple-gray-50 p-6">
        <div className="w-full max-w-xl space-y-4">
          <ErrorDisplay
            error={error}
            context={this.props.area ? `in ${this.props.area}` : undefined}
          />
          <p className="text-sm text-apple-gray-600">
            This is a display problem: saved notes are not affected, but unsaved edits on this screen may be lost. Try again, reload the page, or go back to the start page.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={this.reset} className={button}>
              <RotateCcw className="w-4 h-4" /> Try again
            </button>
            <button onClick={() => window.location.reload()} className={button}>
              <RefreshCw className="w-4 h-4" /> Reload
            </button>
            <button onClick={() => window.location.assign('/')} className={button}>
              <Home className="w-4 h-4" /> Start page
            </button>
            <button onClick={this.copyDetails} className={button}>
              <Copy className="w-4 h-4" /> {this.state.copied ? 'Copied' : 'Copy details'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
