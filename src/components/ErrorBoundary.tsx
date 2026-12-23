import { Component, type ErrorInfo, type ReactNode } from 'react';
import {
  APP_VERSION,
  META_ARCHIVE_STORAGE_KEY,
  WORKSPACE_PREFS_STORAGE_KEY,
} from '../core/appMeta.ts';

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || 'Unexpected error';
  }
  try {
    return String(error);
  } catch {
    return 'Unknown unprintable rendering error';
  }
}

export interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Top-level Neo-Brutalist fallback boundary preventing unhandled React render exceptions
 * from blanking the EvoSlab viewport.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: formatErrorMessage(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    void error;
    void info;
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleResetPrefsAndReload = (): void => {
    try {
      window.localStorage.removeItem(WORKSPACE_PREFS_STORAGE_KEY);
      window.localStorage.removeItem(META_ARCHIVE_STORAGE_KEY);
    } catch {
      // Ignore storage access errors in restricted contexts before reload
    }
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="w-screen h-screen drafting-grid bg-[#FFF6B3] text-black flex items-center justify-center p-6"
        role="alert"
        data-testid="error-boundary-fallback"
      >
        <div className="w-full max-w-lg bg-white border-4 border-black brutal-shadow-lg">
          <div className="bg-[#FFE600] border-b-4 border-black px-4 py-2.5 flex items-center justify-between gap-2">
            <h1 className="text-sm font-bold uppercase tracking-wider">
              EVOSLAB v{APP_VERSION} — RENDER RECOVERY
            </h1>
            <span className="border-2 border-black bg-[#FF2E93] text-black px-2 py-0.5 text-[10px] font-bold uppercase">
              ERROR
            </span>
          </div>
          <div className="p-4 space-y-3 text-xs">
            <p className="font-bold leading-relaxed">
              An unexpected UI rendering error occurred. Your saved browser slots and workspace
              preferences were not cleared.
            </p>
            <pre className="border-2 border-black bg-[#FFF6B3] p-2.5 text-[11px] font-bold whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
              {this.state.message || 'Unknown rendering error'}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="brutal-btn bg-pink-focus bg-[#FF2E93] text-black px-3 py-1.5 text-xs font-bold uppercase"
                >
                  RELOAD EVOSLAB
                </button>
                <button
                  type="button"
                  onClick={this.handleResetPrefsAndReload}
                  className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2.5 py-1.5 text-[11px] font-bold uppercase"
                >
                  RESET PREFS &amp; RELOAD
                </button>
              </div>
              <span className="text-[11px] font-bold">
                Support:{' '}
                <a
                  href="mailto:minh27ten@gmail.com"
                  className="text-[#B8005C] underline bg-dark-focus"
                >
                  minh27ten@gmail.com
                </a>
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
