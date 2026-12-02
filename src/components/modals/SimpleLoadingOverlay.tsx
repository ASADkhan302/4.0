import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { TwinOrbit } from '../ui/twin-orbit';

export interface SimpleLoadingState {
  visible: boolean;
  message: string;
  progress: number | null;
}

type LoadingListener = (state: SimpleLoadingState) => void;

const ANTI_FLASH_DELAY_MS = 200;

interface PendingRun {
  id: number;
  label: string;
  progress: number | null;
  shown: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

let nextRunId = 1;
const activeRuns = new Map<number, PendingRun>();
const listeners = new Set<LoadingListener>();

let currentState: SimpleLoadingState = {
  visible: false,
  message: 'Loading… Please wait',
  progress: null,
};

function recomputeAndEmit(): void {
  // Show the most recently started run that has crossed the 200ms threshold
  let topShown: PendingRun | null = null;
  activeRuns.forEach((run) => {
    if (run.shown) {
      topShown = run;
    }
  });

  const next: SimpleLoadingState = topShown
    ? {
        visible: true,
        message: (topShown as PendingRun).label || 'Loading… Please wait',
        progress: (topShown as PendingRun).progress,
      }
    : {
        visible: false,
        message: 'Loading… Please wait',
        progress: null,
      };

  if (
    next.visible !== currentState.visible ||
    next.message !== currentState.message ||
    next.progress !== currentState.progress
  ) {
    currentState = next;
    listeners.forEach((fn) => {
      try {
        fn({ ...currentState });
      } catch {
        // ignore listener failure
      }
    });
  }
}

/**
 * 200ms Anti-Flash LoadingGate:
 * - Operations finishing in < 200ms NEVER render the overlay.
 * - Operations taking >= 200ms display the minimal 65% Frosted Crystal overlay
 *   and hide immediately once the promise settles.
 */
export const LoadingGate = {
  /**
   * Executes an async task behind a 200ms anti-flash guard.
   * Optionally receives `(progressPct, nextLabel?) => void` inside `asyncFn`.
   */
  async run<T>(
    label: string,
    asyncFn: (
      setProgress: (pct: number | null, nextLabel?: string) => void
    ) => Promise<T>,
    delayMs = ANTI_FLASH_DELAY_MS
  ): Promise<T> {
    const id = nextRunId++;
    const run: PendingRun = {
      id,
      label: label || 'Loading… Please wait',
      progress: null,
      shown: false,
      timer: null,
    };

    activeRuns.set(id, run);

    if (delayMs <= 0) {
      run.shown = true;
      recomputeAndEmit();
    } else {
      run.timer = setTimeout(() => {
        run.timer = null;
        if (activeRuns.has(id)) {
          run.shown = true;
          recomputeAndEmit();
        }
      }, delayMs);
    }

    const setProgress = (pct: number | null, nextLabel?: string) => {
      const target = activeRuns.get(id);
      if (!target) return;
      target.progress =
        typeof pct === 'number' && Number.isFinite(pct)
          ? Math.max(0, Math.min(100, Math.round(pct)))
          : null;
      if (typeof nextLabel === 'string' && nextLabel.trim()) {
        target.label = nextLabel.trim();
      }
      if (target.shown) {
        recomputeAndEmit();
      }
    };

    try {
      return await asyncFn(setProgress);
    } finally {
      const target = activeRuns.get(id);
      if (target) {
        if (target.timer) {
          clearTimeout(target.timer);
          target.timer = null;
        }
        activeRuns.delete(id);
        recomputeAndEmit();
      }
    }
  },

  /**
   * Manual token-based start with the same 200ms anti-flash guard.
   * Returns a finish() disposer function.
   */
  begin(label = 'Loading… Please wait', delayMs = ANTI_FLASH_DELAY_MS): {
    update: (pct: number | null, nextLabel?: string) => void;
    end: () => void;
  } {
    const id = nextRunId++;
    const run: PendingRun = {
      id,
      label,
      progress: null,
      shown: false,
      timer: null,
    };
    activeRuns.set(id, run);

    if (delayMs <= 0) {
      run.shown = true;
      recomputeAndEmit();
    } else {
      run.timer = setTimeout(() => {
        run.timer = null;
        if (activeRuns.has(id)) {
          run.shown = true;
          recomputeAndEmit();
        }
      }, delayMs);
    }

    return {
      update(pct: number | null, nextLabel?: string) {
        const target = activeRuns.get(id);
        if (!target) return;
        target.progress =
          typeof pct === 'number' && Number.isFinite(pct)
            ? Math.max(0, Math.min(100, Math.round(pct)))
            : null;
        if (typeof nextLabel === 'string' && nextLabel.trim()) {
          target.label = nextLabel.trim();
        }
        if (target.shown) {
          recomputeAndEmit();
        }
      },
      end() {
        const target = activeRuns.get(id);
        if (!target) return;
        if (target.timer) {
          clearTimeout(target.timer);
          target.timer = null;
        }
        activeRuns.delete(id);
        recomputeAndEmit();
      },
    };
  },

  hideAll(): void {
    activeRuns.forEach((run) => {
      if (run.timer) clearTimeout(run.timer);
    });
    activeRuns.clear();
    recomputeAndEmit();
  },

  getState(): SimpleLoadingState {
    return { ...currentState };
  },

  subscribe(listener: LoadingListener): () => void {
    listeners.add(listener);
    listener({ ...currentState });
    return () => {
      listeners.delete(listener);
    };
  },
};

export interface SimpleLoadingOverlayProps {
  /** Optional controlled mode. When omitted, subscribes automatically to LoadingGate. */
  isOpen?: boolean;
  message?: string;
  progress?: number | null;
}

export const SimpleLoadingOverlay: React.FC<SimpleLoadingOverlayProps> = ({
  isOpen,
  message,
  progress,
}) => {
  const [gateState, setGateState] = useState<SimpleLoadingState>(() =>
    LoadingGate.getState()
  );

  useEffect(() => {
    if (typeof isOpen === 'boolean') return;
    return LoadingGate.subscribe(setGateState);
  }, [isOpen]);

  const visible = typeof isOpen === 'boolean' ? isOpen : gateState.visible;
  const activeMessage =
    typeof message === 'string' && message.trim()
      ? message
      : gateState.message || 'Loading… Please wait';
  const activeProgress =
    typeof progress !== 'undefined' ? progress : gateState.progress;

  if (!visible || typeof document === 'undefined') {
    return null;
  }

  const hasProgress =
    typeof activeProgress === 'number' && Number.isFinite(activeProgress);
  const clampedPct = hasProgress
    ? Math.max(0, Math.min(100, Math.round(activeProgress)))
    : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center p-4 ulm-glass-backdrop"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="ulm-glass-modal-65 w-full max-w-[340px] rounded-[24px] p-6 text-center text-slate-900 dark:text-slate-100 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex flex-col items-center gap-3.5">
          <TwinOrbit size="md" aria-hidden="true" />

          <p className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
            {activeMessage}
          </p>

          {hasProgress && (
            <div className="w-full space-y-1.5 pt-0.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/12">
                <div
                  className="h-full rounded-full bg-[#4c1d95] dark:bg-[#FFD147] transition-[width] duration-200 ease-out"
                  style={{ width: `${Math.max(2, clampedPct)}%` }}
                />
              </div>
              <p className="font-mono text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                {clampedPct}%
              </p>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SimpleLoadingOverlay;
