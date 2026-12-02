import React, { useEffect, useState } from 'react';
import { GradientOperationOverlay } from '../components/ui/GradientOperationOverlay';

export interface HeavyTaskState {
  active: boolean;
  title: string;
  subtitle?: string;
  filename?: string;
  variant?: 'default' | 'danger';
  progress: number;
  processed: number;
  total: number;
  startedAt: number;
}

const DEFAULT_TASK_STATE: HeavyTaskState = {
  active: false,
  title: 'Importing Library Catalog Batch',
  subtitle: 'Indexing barcodes & SQLite records...',
  filename: undefined,
  variant: 'default',
  progress: 0,
  processed: 0,
  total: 0,
  startedAt: Date.now(),
};

let currentTaskState: HeavyTaskState = { ...DEFAULT_TASK_STATE };

/**
 * Paint-first animation frame + 50ms yield so the animated gradient loading overlay
 * is guaranteed to paint and animate smoothly before heavy CPU/ZIP/IDB work starts.
 */
export function yieldToPaintFirst(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        setTimeout(resolve, 50);
      });
    } else {
      setTimeout(resolve, 50);
    }
  });
}

export function yieldToBrowserFrame(delayMs = 0): Promise<void> {
  return new Promise((resolve) => {
    if (delayMs === 0) {
      setTimeout(resolve, 0);
      return;
    }
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        setTimeout(resolve, delayMs);
      });
    } else {
      setTimeout(resolve, Math.max(4, delayMs));
    }
  });
}

function broadcastTaskState(state: HeavyTaskState): void {
  if (typeof window === 'undefined') return;
  const detail = { ...state };
  window.dispatchEvent(new CustomEvent('ulm-heavy-task', { detail }));
  window.dispatchEvent(new CustomEvent('ulm-loading-gate', { detail }));
}

export async function startHeavyTask(
  titleOrOptions:
    | string
    | {
        title: string;
        subtitle?: string;
        total?: number;
        filename?: string;
        variant?: 'default' | 'danger';
      },
  subtitle?: string,
  total?: number
): Promise<void> {
  const opts =
    typeof titleOrOptions === 'string'
      ? { title: titleOrOptions, subtitle, total }
      : titleOrOptions;

  currentTaskState = {
    active: true,
    title: opts.title || 'Importing Library Catalog Batch',
    subtitle: opts.subtitle || 'Indexing barcodes & SQLite records...',
    filename: opts.filename,
    variant: opts.variant || 'default',
    progress: 0,
    processed: 0,
    total: opts.total || 0,
    startedAt: Date.now(),
  };
  broadcastTaskState(currentTaskState);
  await yieldToPaintFirst();
}

export function updateHeavyTaskProgress(
  processedOrPartial: number | Partial<HeavyTaskState>,
  total?: number,
  subtitle?: string
): void {
  if (typeof processedOrPartial === 'number') {
    const safeTotal = total ?? currentTaskState.total ?? 100;
    const pct =
      safeTotal > 0
        ? Math.min(100, Math.round((processedOrPartial / safeTotal) * 100))
        : 0;
    currentTaskState = {
      ...currentTaskState,
      active: true,
      processed: processedOrPartial,
      total: safeTotal,
      progress: pct,
      subtitle: subtitle ?? currentTaskState.subtitle,
    };
  } else {
    currentTaskState = {
      ...currentTaskState,
      ...processedOrPartial,
      active:
        processedOrPartial.active !== undefined ? processedOrPartial.active : true,
    };
  }
  broadcastTaskState(currentTaskState);
}

export function finishHeavyTask(): void {
  currentTaskState = {
    ...currentTaskState,
    active: false,
    progress: 100,
  };
  broadcastTaskState(currentTaskState);
}

export const showLoadingGate = startHeavyTask;
export const updateLoadingGate = updateHeavyTaskProgress;
export const hideLoadingGate = finishHeavyTask;

export async function runHeavyLibraryTask<T>(
  titleOrOptions:
    | string
    | {
        title: string;
        subtitle?: string;
        total?: number;
        filename?: string;
        variant?: 'default' | 'danger';
      },
  subtitleOrWorkFn: string | ((update: typeof updateHeavyTaskProgress) => Promise<T>),
  maybeWorkFn?: (update: typeof updateHeavyTaskProgress) => Promise<T>
): Promise<T> {
  const opts =
    typeof titleOrOptions === 'string'
      ? {
          title: titleOrOptions,
          subtitle: typeof subtitleOrWorkFn === 'string' ? subtitleOrWorkFn : undefined,
        }
      : titleOrOptions;

  const workFn =
    typeof subtitleOrWorkFn === 'function' ? subtitleOrWorkFn : maybeWorkFn!;

  await startHeavyTask(opts);
  try {
    return await workFn(updateHeavyTaskProgress);
  } finally {
    finishHeavyTask();
  }
}

export const GlobalHeavyTaskOverlay: React.FC = () => {
  const [task, setTask] = useState<HeavyTaskState>(() => ({ ...currentTaskState }));

  useEffect(() => {
    const handleTaskEvent = (e: Event) => {
      const custom = e as CustomEvent<Partial<HeavyTaskState>>;
      if (!custom.detail) return;
      setTask((prev) => ({
        ...prev,
        ...custom.detail,
      }));
    };

    window.addEventListener('ulm-heavy-task', handleTaskEvent);
    window.addEventListener('ulm-loading-gate', handleTaskEvent);
    return () => {
      window.removeEventListener('ulm-heavy-task', handleTaskEvent);
      window.removeEventListener('ulm-loading-gate', handleTaskEvent);
    };
  }, []);

  const safePct = Math.max(0, Math.min(100, Math.round(task.progress || 0)));
  const recordCounterText =
    task.total > 100
      ? `${(task.processed || 0).toLocaleString()} / ${task.total.toLocaleString()} records`
      : undefined;

  return (
    <GradientOperationOverlay
      visible={task.active}
      variant={task.variant || 'default'}
      title={task.title || 'Processing Library Operation...'}
      stage={task.subtitle || 'Hydrating library catalog...'}
      pct={safePct}
      startedAt={task.startedAt}
      filename={task.filename}
      recordCounterText={recordCounterText}
    />
  );
};

export const GlobalLoadingGate = GlobalHeavyTaskOverlay;
