import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  FileSpreadsheet,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Layers,
  ArrowRight,
  Plus,
} from 'lucide-react';
import {
  BatchImportSummary,
  syncMasterExcelRegister,
  getImportedSheetsLog,
  getCurrentMaxSeriesNumber,
  getTrueDatabaseBookCount,
  markWorkstationSetupCompleted,
} from '../../services/libraryStorageAndMigration';
import { markMasterExcelDirty } from '../../services/masterExcelSync';
import {
  ACCEPTED_UNIVERSAL_IMPORT_EXTENSIONS,
  detectImportFileType,
  formatFileSizeMB,
  getDisplayFormatLabel,
  isSupportedImportFileName,
} from '../../utils/importEtaCalculator';
import {
  startUniversalStreamImport,
  type UniversalImportHandle,
  type UniversalImportProgressState,
} from '../../services/universalStreamImporter';
import { GradientOperationOverlay } from '../ui/GradientOperationOverlay';
import { handleCrestFallback } from '../../constants/ulmOfficialCrest';
import {
  getActiveUniversityLogo,
  getSanitizedShortCode,
  useInstitutionalIdentity,
} from '../../utils/themeTransition';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';

export interface ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (importedCount: number) => void;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
}) => {
  const identity = useInstitutionalIdentity();
  const activeLogoSrc = getActiveUniversityLogo(identity);
  const shortCode = getSanitizedShortCode(identity);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [importStartedAt, setImportStartedAt] = useState<number>(() => Date.now());
  const [overlayState, setOverlayState] = useState<UniversalImportProgressState | null>(null);
  const [summary, setSummary] = useState<BatchImportSummary | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [existingCount, setExistingCount] = useState<number>(0);
  const [maxSeries, setMaxSeries] = useState<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeImportHandleRef = useRef<UniversalImportHandle | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let isSubscribed = true;
    const loadStats = async () => {
      try {
        const count = await getTrueDatabaseBookCount();
        const max = await getCurrentMaxSeriesNumber();
        if (isSubscribed) {
          setExistingCount(count);
          setMaxSeries(max);
        }
      } catch (e) {
        console.warn('[ExcelImportModal] Error loading existing series stats:', e);
      }
    };
    loadStats();
    return () => {
      isSubscribed = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!isSupportedImportFileName(file.name)) {
        const msg =
          'Please select a supported library file (.xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson, or .zip).';
        setErrorMessage(msg);
        notifyGlassToast({ type: 'warning', title: 'Unsupported File Type', message: msg });
        return;
      }
      setSelectedFile(file);
      setErrorMessage(null);
      setSummary(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && isSupportedImportFileName(file.name)) {
      setSelectedFile(file);
      setErrorMessage(null);
      setSummary(null);
    } else {
      const msg =
        'Please select a supported library file (.xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson, or .zip).';
      setErrorMessage(msg);
      notifyGlassToast({ type: 'warning', title: 'Unsupported File Type', message: msg });
    }
  };

  const handleCancelActiveImport = () => {
    if (activeImportHandleRef.current) {
      activeImportHandleRef.current.cancel();
      setOverlayState((prev) => (prev ? { ...prev, isCancelling: true } : prev));
    }
  };

  const handleStartImport = async () => {
    if (!selectedFile) return;

    const startedAt = Date.now();
    setImportStartedAt(startedAt);
    setIsImporting(true);
    setErrorMessage(null);
    setOverlayState({
      isActive: true,
      fileName: selectedFile.name,
      fileType: detectImportFileType(selectedFile.name),
      formatLabel: getDisplayFormatLabel(selectedFile.name, detectImportFileType(selectedFile.name)),
      fileSizeBytes: selectedFile.size,
      fileSizeLabel: formatFileSizeMB(selectedFile.size),
      stage: 1,
      stageMessage: 'Reading file and initializing streaming worker...',
      progressPercent: 2,
      processedRows: 0,
      estimatedTotalRows: null,
      rowsPerSec: 0,
      formattedEta: 'Calculating...',
      formattedElapsed: '0s',
      isCancelling: false,
      isBackupRestore: detectImportFileType(selectedFile.name) === 'zip',
    });

    // Yield one paint frame so the animated gradient overlay paints smoothly before worker/ZIP work begins
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 50));
    });

    try {
      const handle = startUniversalStreamImport(selectedFile, (nextState) => {
        setOverlayState(nextState);
      });
      activeImportHandleRef.current = handle;

      const res = await handle.promise;
      activeImportHandleRef.current = null;
      if (res.success && !res.cancelled) {
        setOverlayState((prev) =>
          prev
            ? {
                ...prev,
                progressPercent: 100,
                stage: 4,
                stageMessage: `Imported ${res.importedCount.toLocaleString()} records cleanly`,
                processedRows: res.importedCount,
                formattedEta: 'Done',
              }
            : null
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 400));
      }
      setOverlayState(null);

      if (res.cancelled) {
        setErrorMessage(res.errorMessage || 'Import cancelled safely.');
        notifyGlassToast({
          type: 'warning',
          title: 'Import Cancelled',
          message: res.errorMessage || 'Import stopped safely.',
          meta: selectedFile.name,
        });
        if (res.importedCount > 0) {
          setExistingCount(res.totalBooksInDb);
          setMaxSeries(res.endingSeries);
          onImportComplete(res.importedCount);
        }
        return;
      }

      if (!res.success) {
        const finalMsg = res.errorMessage || 'Failed to complete file import.';
        setErrorMessage(finalMsg);
        notifyGlassToast({
          type: 'danger',
          title: 'Import Failed',
          message: finalMsg,
          meta: selectedFile.name,
        });
        return;
      }

      const batchSummary: BatchImportSummary = {
        totalInput: res.importedCount + res.skippedCount,
        processed: res.importedCount + res.skippedCount,
        inserted: res.importedCount,
        updated: 0,
        skippedDuplicates: res.skippedCount,
        rejected: 0,
        errors: [],
        finalDbBooks: res.totalBooksInDb,
        durationMs: res.durationMs,
        cancelled: false,
      };

      setSummary(batchSummary);
      markWorkstationSetupCompleted('excel_imported');
      if (res.totalBooksInDb <= 2000) {
        try {
          await syncMasterExcelRegister();
        } catch (syncErr) {
          console.warn('[ExcelImport] Master register sync notice:', syncErr);
        }
      } else {
        markMasterExcelDirty();
      }
      setExistingCount(res.totalBooksInDb);
      setMaxSeries(res.endingSeries || res.totalBooksInDb);

      if (typeof onImportComplete === 'function') {
        onImportComplete(res.importedCount);
      }
    } catch (err: any) {
      activeImportHandleRef.current = null;
      setOverlayState(null);
      console.warn('[ExcelImportModal] Import warning:', err);
      const msg =
        err && typeof err === 'object' && typeof err.message === 'string'
          ? err.message
          : typeof err === 'string'
          ? err
          : 'Failed to complete batch import.';
      const finalMsg = msg || 'An unexpected error occurred during import.';
      setErrorMessage(finalMsg);
      notifyGlassToast({
        type: 'danger',
        title: 'Import Failed',
        message: finalMsg,
        meta: selectedFile?.name || undefined,
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleClose = () => {
    if (isImporting) return;
    onClose();
  };

  const modalContent = (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md overflow-y-auto ulm-glass-backdrop">
      <div className="ulm-glass-modal-65 rounded-[26px] w-full max-w-[540px] mx-4 overflow-hidden flex flex-col max-h-[90vh] my-auto">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0 overflow-hidden p-1">
              <img
                src={activeLogoSrc}
                alt={identity.universityName || 'University Logo'}
                onError={handleCrestFallback}
                className="w-full h-full object-contain"
                draggable={false}
              />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-wide font-display">
                Universal Library File Importer
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Streaming Web Worker for Excel, CSV/TSV, JSON/NDJSON &amp; ZIP Backups
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleClose}
            disabled={isImporting}
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </Button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          {!summary ? (
            <>
              {/* Continuous Series Preview Banner */}
              <div className="p-3.5 bg-amber-500/12 border border-amber-500/30 rounded-xl flex items-start gap-3">
                <Layers className="w-4 h-4 text-amber-700 dark:text-amber-400 mt-0.5 shrink-0" strokeWidth={2} />
                <div className="space-y-0.5">
                  <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                    Continuous Series Auto-Continuation
                  </p>
                  <p className="text-[11px] text-amber-900 dark:text-amber-200/90 leading-relaxed font-medium">
                    {existingCount > 0
                      ? `Existing Library: ${existingCount.toLocaleString()} Books (Series #1 – #${maxSeries.toLocaleString()}) → This Sheet will be added as Series #${(maxSeries + 1).toLocaleString()} – #...`
                      : `Existing Library: 0 Books → This Sheet will be added starting as Series #1 – #... in strict sequential series`}
                  </p>
                </div>
              </div>

              {/* Drop Area */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => !isImporting && fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-3 ${
                  isDragging
                    ? 'border-violet-600 dark:border-amber-400 bg-violet-500/10 dark:bg-amber-400/10'
                    : selectedFile
                    ? 'border-emerald-600/50 bg-emerald-500/10'
                    : 'border-slate-300/90 hover:border-violet-600/60 bg-white/65 dark:border-white/15 dark:hover:border-amber-400/50 dark:bg-white/[0.04]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_UNIVERSAL_IMPORT_EXTENSIONS}
                  onChange={handleFileChange}
                  className="hidden"
                />

                {selectedFile ? (
                  <>
                    <FileSpreadsheet className="w-10 h-10 text-emerald-600 dark:text-emerald-400 animate-in zoom-in-75 duration-200" strokeWidth={1.8} />
                    <div className="space-y-1">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                        {selectedFile.name}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                        .{getDisplayFormatLabel(selectedFile.name, detectImportFileType(selectedFile.name))} · {formatFileSizeMB(selectedFile.size)} · Ready to stream
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <UploadCloud className="w-10 h-10 text-violet-700 dark:text-amber-300" strokeWidth={1.8} />
                    <div className="space-y-1">
                      <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                        Click to browse or drag &amp; drop any library data file
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Supports .xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson &amp; .zip backups of any size
                      </p>
                    </div>
                  </>
                )}
              </div>

              {/* Specifications Reminder */}
              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-700 dark:text-slate-300 font-medium">
                <div className="p-2.5 bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2} />
                  <span>Leading zeros preserved in Accession No.</span>
                </div>
                <div className="p-2.5 bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-violet-600 dark:text-amber-400 shrink-0" strokeWidth={2} />
                  <span>Series: 100000 → 100001 sequential</span>
                </div>
              </div>
            </>
          ) : (
            /* Summary Report */
            <div className="space-y-4">
              <div className="p-4 bg-emerald-500/12 border border-emerald-500/35 rounded-xl flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" strokeWidth={2} />
                <div className="space-y-1">
                  <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Added {summary.inserted.toLocaleString()} Books in Series #
                    {Math.max(1, summary.finalDbBooks - summary.inserted + 1).toLocaleString()} – #
                    {summary.finalDbBooks.toLocaleString()}
                  </h4>
                  <p className="text-xs text-emerald-900 dark:text-emerald-200/90 font-medium">
                    Total Catalog:{' '}
                    <span className="font-extrabold text-slate-900 dark:text-white">
                      {summary.finalDbBooks.toLocaleString()} Books
                    </span>{' '}
                    • All records committed to SQLite &amp; IndexedDB with continuous series.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl text-center">
                  <p className="text-[11px] uppercase text-slate-600 dark:text-slate-300 font-bold">
                    Total Rows
                  </p>
                  <p className="text-lg font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                    {summary.totalInput.toLocaleString()}
                  </p>
                </div>
                <div className="p-3 bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl text-center">
                  <p className="text-[11px] uppercase text-slate-600 dark:text-slate-300 font-bold">
                    Inserted
                  </p>
                  <p className="text-lg font-extrabold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {summary.inserted.toLocaleString()}
                  </p>
                </div>
                <div className="p-3 bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl text-center">
                  <p className="text-[11px] uppercase text-slate-600 dark:text-slate-300 font-bold">
                    Duration
                  </p>
                  <p className="text-lg font-extrabold font-mono text-violet-700 dark:text-amber-400 mt-0.5">
                    {((summary.durationMs || 0) / 1000).toFixed(1)}s
                  </p>
                </div>
              </div>

              {/* Imported Sheets Ledger Badge History */}
              <div className="p-3.5 bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-slate-200">
                  <span className="flex items-center gap-1.5 text-violet-800 dark:text-amber-400">
                    <FileSpreadsheet className="w-4 h-4" strokeWidth={2} />
                    <span>Permanent Multi-Sheet Ledger</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {getImportedSheetsLog().length} sheet(s) tracked
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scrollbar">
                  {getImportedSheetsLog().map((item, idx) => (
                    <span
                      key={item.id || idx}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono bg-white/80 dark:bg-white/[0.06] text-slate-900 dark:text-slate-200 border border-slate-200/80 dark:border-white/10"
                    >
                      <span className="text-violet-700 dark:text-amber-400 font-bold">#{idx + 1}</span>
                      <span className="truncate max-w-[120px]">{item.filename}</span>
                      <span className="text-emerald-700 dark:text-emerald-400">(+{item.rowsCount})</span>
                    </span>
                  ))}
                </div>
              </div>

              <p className="text-xs sm:text-[13px] leading-relaxed break-words text-slate-600 dark:text-slate-300">
                Master Excel Register (
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                  {shortCode}_Master_Books_Register.xlsx
                </span>
                ) has been automatically updated with continuous sequential series.
              </p>
            </div>
          )}

          {errorMessage && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/25 rounded-xl text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" strokeWidth={2} />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-4 border-t border-slate-300/70 dark:border-white/12 shrink-0">
          {!summary ? (
            <div className="flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="light-white"
                size="default"
                onClick={handleClose}
                disabled={isImporting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={handleStartImport}
                disabled={!selectedFile || isImporting}
                loading={isImporting}
              >
                <span>{isImporting ? 'Importing...' : 'Start Import'}</span>
                {!isImporting && <ArrowRight className="w-4 h-4" strokeWidth={2} />}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
              <Button
                type="button"
                variant="light-white"
                size="default"
                onClick={() => {
                  setSummary(null);
                  setSelectedFile(null);
                  setOverlayState(null);
                  setErrorMessage(null);
                }}
                className="w-full"
              >
                <Plus className="w-4 h-4" strokeWidth={2} />
                <span>Import Another File</span>
              </Button>

              <Button
                type="button"
                variant="default"
                size="default"
                onClick={handleClose}
                className="w-full"
              >
                <CheckCircle2 className="w-4 h-4" strokeWidth={2} />
                <span>Done &amp; View Catalog</span>
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Animated Gradient Streaming Import & ETA Overlay (z-[120000]) */}
      <GradientOperationOverlay
        visible={Boolean(overlayState?.isActive)}
        variant="default"
        title={
          overlayState?.isBackupRestore
            ? 'Restoring Library Backup...'
            : 'Importing Catalog Workbook...'
        }
        doneTitle={
          overlayState?.isBackupRestore
            ? 'Backup Restored Successfully'
            : 'Catalog Import Complete'
        }
        filename={
          overlayState
            ? `${overlayState.fileName} · ${overlayState.fileSizeLabel}`
            : undefined
        }
        stage={overlayState?.stageMessage}
        pct={overlayState?.progressPercent ?? 0}
        startedAt={importStartedAt}
        recordCounterText={
          overlayState && overlayState.processedRows > 0
            ? overlayState.estimatedTotalRows &&
              overlayState.estimatedTotalRows >= overlayState.processedRows
              ? `${overlayState.processedRows.toLocaleString()} / ~${overlayState.estimatedTotalRows.toLocaleString()} rows`
              : `${overlayState.processedRows.toLocaleString()} rows imported`
            : undefined
        }
        etaOverride={
          overlayState?.formattedEta &&
          overlayState.formattedEta !== 'Estimating…' &&
          overlayState.formattedEta !== 'Calculating...'
            ? overlayState.formattedEta
            : undefined
        }
        onCancel={handleCancelActiveImport}
        isCancelling={Boolean(overlayState?.isCancelling)}
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
export default ExcelImportModal;
