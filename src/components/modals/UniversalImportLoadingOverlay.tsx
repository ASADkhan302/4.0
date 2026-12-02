import React from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock,
  Database,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Gauge,
  Layers,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Button } from '../ui/cnippet-button';
import { TwinOrbit } from '../ui/twin-orbit';
import type {
  ImportPipelineStage,
  UniversalImportProgressState,
} from '../../services/universalStreamImporter';

interface UniversalImportLoadingOverlayProps {
  state: UniversalImportProgressState | null;
  onCancel: () => void;
}

const PIPELINE_STAGES: Array<{ id: ImportPipelineStage; label: string }> = [
  { id: 1, label: 'Reading File' },
  { id: 2, label: 'Streaming Records' },
  { id: 3, label: 'Saving to Database' },
  { id: 4, label: 'Updating Charts' },
];

function renderFormatIcon(fileType: UniversalImportProgressState['fileType']) {
  const iconClass = 'w-7 h-7 text-[#4c1d95] dark:text-[#FFD147]';
  switch (fileType) {
    case 'xlsx':
      return <FileSpreadsheet className={iconClass} strokeWidth={1.85} />;
    case 'csv':
    case 'tsv':
      return <FileText className={iconClass} strokeWidth={1.85} />;
    case 'zip':
      return <FileArchive className={iconClass} strokeWidth={1.85} />;
    case 'json':
    default:
      return <Database className={iconClass} strokeWidth={1.85} />;
  }
}

export const UniversalImportLoadingOverlay: React.FC<
  UniversalImportLoadingOverlayProps
> = ({ state, onCancel }) => {
  if (!state || !state.isActive) return null;
  if (typeof document === 'undefined') return null;

  const pct = Math.max(0, Math.min(100, Math.round(state.progressPercent)));
  const showEstimatedTotal =
    state.estimatedTotalRows !== null &&
    state.estimatedTotalRows > 0 &&
    state.estimatedTotalRows >= state.processedRows;

  return createPortal(
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center p-4 sm:p-6 ulm-glass-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ulm-universal-import-title"
      aria-describedby="ulm-universal-import-subtitle"
    >
      <div className="ulm-glass-modal-65 w-full max-w-[640px] rounded-[26px] overflow-hidden text-slate-900 dark:text-slate-100 animate-in fade-in zoom-in-95 duration-200">
        {/* Top Accent Hairline */}
        <div
          className="h-[2px] w-full bg-gradient-to-r from-transparent via-[#4c1d95] to-transparent dark:via-[#FFD147] opacity-80"
          aria-hidden="true"
        />

        <div className="p-6 sm:p-8 space-y-6">
          {/* Header with Pulsing File-Type Icon Ring */}
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="relative flex items-center justify-center">
              <span
                className="ulm-import-ring-pulse absolute inset-0 rounded-2xl border border-[#4c1d95]/30 dark:border-[#FFD147]/35"
                aria-hidden="true"
              />
              <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-[#4c1d95]/10 dark:bg-[#FFD147]/12 border border-[#4c1d95]/20 dark:border-[#FFD147]/28 shadow-sm">
                {renderFormatIcon(state.fileType)}
              </div>
            </div>

            <div className="space-y-1.5 max-w-lg">
              <h2
                id="ulm-universal-import-title"
                className="text-xl sm:text-[22px] font-bold tracking-tight text-slate-900 dark:text-white"
              >
                Adding Data to Your Digital Library
              </h2>
              <p
                id="ulm-universal-import-subtitle"
                className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed"
              >
                Your file is being imported and indexed — please wait while we finish safely.
              </p>
            </div>

            {/* Clean File Identity Metadata Line */}
            <div className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white/55 dark:bg-slate-900/45 border border-slate-200/80 dark:border-white/10 rounded-xl px-3.5 py-1.5 max-w-full">
              <span className="truncate max-w-[280px] sm:max-w-[360px] font-semibold text-slate-900 dark:text-white">
                {state.fileName}
              </span>
              <span className="opacity-45" aria-hidden="true">
                ·
              </span>
              <span className="font-mono font-semibold text-[#4c1d95] dark:text-[#FFD147]">
                .{state.formatLabel}
              </span>
              <span className="opacity-45" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums">{state.fileSizeLabel}</span>
            </div>
          </div>

          {/* 4-Stage Live Pipeline Indicator */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {PIPELINE_STAGES.map((step) => {
              const isCompleted = state.stage > step.id || pct >= 100;
              const isCurrent = !isCompleted && state.stage === step.id;

              return (
                <div
                  key={step.id}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2.5 border transition-colors ${
                    isCompleted
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                      : isCurrent
                      ? 'bg-[#4c1d95]/10 dark:bg-[#FFD147]/12 border-[#4c1d95]/35 dark:border-[#FFD147]/40 text-slate-900 dark:text-white shadow-xs'
                      : 'bg-white/40 dark:bg-slate-900/35 border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <div className="shrink-0">
                    {isCompleted ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    ) : isCurrent ? (
                      <TwinOrbit size="xs" aria-hidden="true" />
                    ) : (
                      <span className="flex h-4 w-4 items-center justify-center rounded-full border border-slate-300 dark:border-slate-600 text-[10px] font-mono font-semibold">
                        {step.id}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-semibold leading-tight truncate">
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Smooth Progress Bar (0% -> 100%) with Subtle Light-Sweep Shimmer */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                {state.isCancelling ? 'Stopping import safely…' : state.stageMessage}
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                {pct}%
              </span>
            </div>

            <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10 border border-slate-300/60 dark:border-white/10">
              <div
                className="ulm-import-shimmer-bar relative h-full rounded-full transition-[width] duration-300 ease-out bg-gradient-to-r from-[#4c1d95] via-[#6d28d9] to-[#7c3aed] dark:from-[#d97706] dark:via-[#f59e0b] dark:to-[#FFD147]"
                style={{ width: `${Math.max(2, pct)}%` }}
              />
            </div>
          </div>

          {/* 3 Clean Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Card 1: Records Added */}
            <div className="rounded-2xl bg-white/55 dark:bg-slate-900/45 border border-slate-200/80 dark:border-white/10 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Layers className="w-3.5 h-3.5 text-[#4c1d95] dark:text-[#FFD147]" />
                <span>Records Added</span>
              </div>
              <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white leading-tight">
                {state.processedRows.toLocaleString()}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {showEstimatedTotal
                  ? `of ~${state.estimatedTotalRows!.toLocaleString()} est.`
                  : state.isBackupRestore
                  ? 'Full backup restore'
                  : 'Counting stream…'}
              </div>
            </div>

            {/* Card 2: Live Import Speed */}
            <div className="rounded-2xl bg-white/55 dark:bg-slate-900/45 border border-slate-200/80 dark:border-white/10 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Gauge className="w-3.5 h-3.5 text-[#4c1d95] dark:text-[#FFD147]" />
                <span>Live Import Speed</span>
              </div>
              <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white leading-tight">
                {state.rowsPerSec > 0
                  ? `${state.rowsPerSec.toLocaleString()}`
                  : 'Calibrating…'}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {state.rowsPerSec > 0 ? 'rows / sec' : 'measuring hardware'}
              </div>
            </div>

            {/* Card 3: Estimated Wait Time */}
            <div className="rounded-2xl bg-white/55 dark:bg-slate-900/45 border border-slate-200/80 dark:border-white/10 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Clock className="w-3.5 h-3.5 text-[#4c1d95] dark:text-[#FFD147]" />
                <span>Estimated Wait Time</span>
              </div>
              <div className="font-mono text-base sm:text-[17px] font-bold tabular-nums text-slate-900 dark:text-white leading-tight">
                {state.formattedEta}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                Elapsed: {state.formattedElapsed}
              </div>
            </div>
          </div>

          {/* Safe Cancel Footer */}
          <div className="pt-2 border-t border-slate-200/80 dark:border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Do not close the app while records are committing</span>
            </div>

            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              disabled={state.isCancelling}
              onClick={onCancel}
              className="shrink-0"
            >
              <XCircle className="w-4 h-4" />
              {state.isCancelling ? 'Cancelling…' : 'Cancel Import'}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default UniversalImportLoadingOverlay;
