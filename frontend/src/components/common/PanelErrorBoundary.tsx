import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface PanelErrorBoundaryProps {
  children: ReactNode;
  /** Name of the panel, shown in the fallback: "The <panel> hit a problem". */
  panel: string;
  /** Changing this (for example the selected settings section) clears a shown error. */
  resetKey?: string;
  /** Extra class names for the fallback box, so it fits the space of the panel it replaces. */
  className?: string;
}

interface PanelErrorBoundaryState {
  error: Error | null;
}

/**
 * Small error boundary for one panel (editor, insights rail, list, settings section, search).
 * A render error stays inside that panel; the rest of the app keeps working and the user can
 * reload just this panel. The app-level AppErrorBoundary remains the last line of defence.
 */
export default class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  state: PanelErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): PanelErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Unhandled UI error in ${this.props.panel}:`, error, info.componentStack);
  }

  componentDidUpdate(prev: PanelErrorBoundaryProps) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  private reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        data-testid="panel-error"
        className={`flex flex-col items-center justify-center gap-3 p-6 text-center rounded-lg border border-error bg-error-light text-error-dark ${this.props.className ?? ''}`}
      >
        <AlertTriangle className="w-6 h-6" />
        <div>
          <p className="text-sm font-semibold">The {this.props.panel} hit a problem</p>
          <p className="mt-1 text-xs break-words max-w-sm">{error.message}</p>
          <p className="mt-1 text-xs text-apple-gray-600">The rest of the app still works. Unsaved edits in this panel may be lost.</p>
        </div>
        <button
          type="button"
          onClick={this.reset}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border border-apple-gray-200 bg-surface text-apple-gray-800 hover:bg-apple-gray-50 transition-colors"
        >
          <RotateCcw className="w-4 h-4" /> Reload this panel
        </button>
      </div>
    );
  }
}
