import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, XCircle } from 'lucide-react';
import { BackgroundGradientAnimation } from './background-gradient-animation';
import { Button } from './cnippet-button';
import { TwinOrbit } from './twin-orbit';

export interface GradientOperationOverlayProps {
  visible: boolean;
  variant?: 'default' | 'danger';
  title: string;
  doneTitle?: string;
  stage?: string;
  pct: number;
  startedAt: number;
  filename?: string;
  recordCounterText?: string;
  /** Optional custom ETA string (e.g. from streaming worker) */
  etaOverride?: string;
  /** Optional safe cancel handler (used by streaming workbook imports) */
  onCancel?: () => void;
  isCancelling?: boolean;
}

export function formatElapsedSeconds(elapsedSec: number): string {
  const safe = Math.max(0, Math.floor(elapsedSec));
  if (safe < 60) return `${safe}s`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}m ${s}s`;
}

export function formatEta(pct: number, startedAt: number, nowMs = Date.now()): string {
  const safePct = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  if (safePct >= 100) return 'Done';
  if (safePct >= 99) return 'Finishing up...';

  const elapsedSec = Math.max(0, (nowMs - (startedAt || nowMs)) / 1000);
  if (safePct < 8 || elapsedSec < 1.2) return 'Calculating...';

  const totalEstimatedSec = elapsedSec / (safePct / 100);
  const remainingSec = Math.max(1, Math.round(totalEstimatedSec - elapsedSec));
  if (remainingSec < 60) {
    return `~${remainingSec}s remaining`;
  }
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `~${mins}m ${secs}s remaining`;
}

export const GradientOperationOverlay: React.FC<GradientOperationOverlayProps> = ({
  visible,
  variant = 'default',
  title,
  doneTitle,
  stage,
  pct,
  startedAt,
  filename,
  recordCounterText,
  etaOverride,
  onCancel,
  isCancelling = false,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!visible) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [visible, startedAt]);

  if (!visible || typeof document === 'undefined') {
    return null;
  }

  const clampedPct = Math.max(0, Math.min(100, Math.round(Number.isFinite(pct) ? pct : 0)));
  const isDone = clampedPct >= 100;
  const elapsedSec = Math.max(0, (nowMs - (startedAt || nowMs)) / 1000);
  const elapsedLabel = formatElapsedSeconds(elapsedSec);
  const waitLabel =
    isDone
      ? 'Done'
      : etaOverride && etaOverride.trim()
      ? etaOverride.trim()
      : formatEta(clampedPct, startedAt, nowMs);

  const badgeToneClass = isDone
    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-400'
    : variant === 'danger'
    ? 'bg-rose-500/14 border-rose-500/35 text-rose-600 dark:text-rose-400'
    : 'bg-violet-600/12 border-violet-600/25 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/35 dark:text-[#fbbf24]';

  const barFillClass = isDone
    ? 'bg-gradient-to-r from-emerald-500 via-emerald-400 to-teal-400'
    : variant === 'danger'
    ? 'bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500'
    : 'bg-gradient-to-r from-[#4c1d95] via-[#7c3aed] to-[#a855f7] dark:from-[#7c3aed] dark:via-[#a855f7] dark:to-[#fbbf24]';

  const pctColorClass = isDone
    ? 'text-emerald-600 dark:text-emerald-400'
    : variant === 'danger'
    ? 'text-rose-600 dark:text-rose-400'
    : 'text-[#4c1d95] dark:text-[#fbbf24]';

  return createPortal(
    <BackgroundGradientAnimation
      theme="auto"
      interactive={false}
      containerClassName="fixed inset-0 z-[120000] w-screen h-screen select-none"
    >
      <div
        role="status"
        aria-live="polite"
        aria-busy={!isDone}
        className="ulm-preserve-glass w-full max-w-[440px] rounded-[22px] px-7 pt-7 pb-5 text-center backdrop-blur-[28px] backdrop-saturate-[165%] bg-white/72 border border-white/85 shadow-[0_24px_64px_-16px_rgba(76,29,149,0.16),inset_0_1px_0_rgba(255,255,255,0.9)] dark:bg-[#16102c]/68 dark:border-white/16 dark:shadow-[0_28px_72px_-12px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.16)] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Centered Icon Badge */}
        <div
          className={`w-12 h-12 rounded-[14px] mx-auto mb-3.5 border flex items-center justify-center transition-colors duration-200 ${badgeToneClass}`}
        >
          {isDone ? (
            <Check className="w-5 h-5" strokeWidth={2.5} aria-hidden="true" />
          ) : (
            <TwinOrbit
              size="sm"
              variant={variant === 'danger' ? 'danger' : 'default'}
              aria-hidden="true"
            />
          )}
        </div>

        {/* Title */}
        <h2 className="font-['Plus_Jakarta_Sans'] text-[17px] font-extrabold tracking-tight text-slate-900 dark:text-white mb-1.5">
          {isDone && doneTitle ? doneTitle : title}
        </h2>

        {/* Optional Filename Chip */}
        {filename && (
          <div className="mb-2.5 flex justify-center">
            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-900/5 dark:bg-white/[0.07] border border-slate-900/10 dark:border-white/12 font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 max-w-full truncate">
              {filename}
            </span>
          </div>
        )}

        {/* Live Stage Subtitle */}
        <p className="text-[12.5px] font-medium text-slate-600 dark:text-slate-300 min-h-[19px] mb-4 leading-snug">
          {isCancelling
            ? 'Stopping operation safely...'
            : stage || (isDone ? 'Operation verified and complete.' : 'Preparing operation...')}
        </p>

        {/* Progress Bar */}
        <div className="h-2 w-full rounded-full bg-slate-900/10 dark:bg-white/11 overflow-hidden mb-2.5">
          <div
            className={`h-full rounded-full transition-[width] duration-200 ease-out ${barFillClass}`}
            style={{ width: `${Math.max(2, clampedPct)}%` }}
          />
        </div>

        {/* Percentage + Record Counter Row */}
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <span className={`font-mono text-sm font-bold tabular-nums ${pctColorClass}`}>
            {clampedPct}%
          </span>
          {recordCounterText ? (
            <span className="font-mono text-[11.5px] font-semibold tabular-nums text-slate-600 dark:text-slate-300 truncate">
              {recordCounterText}
            </span>
          ) : (
            <span className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {isDone ? 'Verified' : 'Processing'}
            </span>
          )}
        </div>

        {/* Footer: Elapsed & Estimated Wait Time */}
        <div className="pt-3 border-t border-slate-900/8 dark:border-white/10 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
          <span>Elapsed: {elapsedLabel}</span>
          <span>Wait time: {waitLabel}</span>
        </div>

        {/* Optional Cancel Action (for long streaming imports) */}
        {onCancel && !isDone && (
          <div className="mt-3 flex justify-center">
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              disabled={isCancelling}
              onClick={onCancel}
            >
              <XCircle className="w-3.5 h-3.5" strokeWidth={2} />
              <span>{isCancelling ? 'Cancelling...' : 'Cancel Import'}</span>
            </Button>
          </div>
        )}

        {/* Bottom Note */}
        <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          Please keep this window open until the operation completes.
        </p>
      </div>
    </BackgroundGradientAnimation>,
    document.body
  );
};

export default GradientOperationOverlay;
