import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  FileSpreadsheet, 
  UploadCloud, 
  CheckCircle2, 
  AlertCircle, 
  AlertTriangle, 
  Download, 
  RefreshCw, 
  Printer, 
  Layers, 
  ShieldCheck, 
  FileText,
  Check,
  Ban,
  ChevronUp,
  ChevronDown,
  RotateCcw
} from 'lucide-react';
import { ImporterEngine, ImportPreviewReport, CleanedBookRow, RowProblem } from '../../services/importerEngine';
import { SmartBookImporter, SmartImportResult } from '../../services/smartBookImporter';
import { StagedImportEngine, StagedImportProgressUpdate } from '../../services/stagedImportEngine';
import { AlmariService } from '../../services/almariService';
import { ImportJob } from '../../types/library';
import { LibraryStorage } from '../../services/storage';
import {
  ACCEPTED_UNIVERSAL_IMPORT_EXTENSIONS,
  isSupportedImportFileName,
} from '../../utils/importEtaCalculator';
import {
  startUniversalStreamImport,
  type UniversalImportHandle,
  type UniversalImportProgressState,
} from '../../services/universalStreamImporter';
import { UniversalImportLoadingOverlay } from './UniversalImportLoadingOverlay';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';
import { TwinOrbit } from '../ui/twin-orbit';
import { getLocalTodayIso } from '../../utils/circulationRules';
import { getSanitizedShortCode } from '../../utils/themeTransition';

interface BookImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (batchId: string, importedCount: number, bookIds: string[], acceptedBooks?: import('../../types/library').Book[]) => void;
  onOpenLabelBatchPrint?: (bookIds: string[]) => void;
}

export const BookImportModal: React.FC<BookImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
  onOpenLabelBatchPrint,
}) => {
  const [stage, setStage] = useState<'upload' | 'parsing' | 'preview' | 'importing' | 'complete'>('upload');
  const [progressPct, setProgressPct] = useState(0);
  const [progressMsg, setProgressMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [smartResult, setSmartResult] = useState<SmartImportResult | null>(null);
  const [showRejectedDetails, setShowRejectedDetails] = useState(false);
  const [previewReport, setPreviewReport] = useState<ImportPreviewReport | null>(null);
  const [selectedFilter, setSelectedFilter] = useState<'ALL' | 'ERRORS' | 'DUPLICATES' | 'WARNINGS'>('ALL');
  const [lastBatchResult, setLastBatchResult] = useState<{ batchId: string; count: number; bookIds: string[] } | null>(null);

  const [activeJob, setActiveJob] = useState<ImportJob | null>(() => StagedImportEngine.getActiveJob());
  const [stagedProgress, setStagedProgress] = useState<StagedImportProgressUpdate | null>(null);
  const [autoArrangeNew] = useState(false);
  const [undoStatusMsg, setUndoStatusMsg] = useState<string | null>(null);
  const [overlayState, setOverlayState] = useState<UniversalImportProgressState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const shouldCancelRef = useRef<{ current: boolean }>({ current: false });
  const activeImportHandleRef = useRef<UniversalImportHandle | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'parsing' && stage !== 'importing') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, stage, onClose]);

  if (!isOpen) return null;

  const handleReset = () => {
    setStage('upload');
    setProgressPct(0);
    setProgressMsg('');
    setErrorMsg(null);
    setPreviewReport(null);
    setSmartResult(null);
    setShowRejectedDetails(false);
    setSelectedFilter('ALL');
    shouldCancelRef.current.current = false;
  };

  const handleCancelUniversalImport = () => {
    if (activeImportHandleRef.current) {
      activeImportHandleRef.current.cancel();
      setOverlayState((prev) => (prev ? { ...prev, isCancelling: true } : prev));
    }
  };

  const handleFileSelected = async (file: File) => {
    if (!isSupportedImportFileName(file.name)) {
      const msg =
        'Unsupported file format. Please upload .xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson, or .zip.';
      setErrorMsg(msg);
      notifyGlassToast({ type: 'warning', title: 'Unsupported File Type', message: msg, meta: file.name });
      return;
    }

    setErrorMsg(null);
    setStage('importing');
    setProgressPct(2);
    setProgressMsg('Launching streaming Web Worker & calculating live ETA...');

    try {
      const handle = startUniversalStreamImport(file, (nextState) => {
        setOverlayState(nextState);
        setProgressPct(Math.round(nextState.progressPercent));
        setProgressMsg(nextState.stageMessage);
      });
      activeImportHandleRef.current = handle;

      const res = await handle.promise;
      activeImportHandleRef.current = null;
      setOverlayState(null);

      if (res.cancelled) {
        const msg = res.errorMessage || 'Import cancelled safely.';
        setErrorMsg(msg);
        notifyGlassToast({
          type: 'warning',
          title: 'Import Cancelled',
          message: msg,
          meta: file.name,
        });
        if (res.importedCount > 0) {
          onImportComplete(
            res.batchId,
            res.importedCount,
            res.bookIds,
            res.sampleBooks.length > 0 ? res.sampleBooks : undefined
          );
        }
        setStage('upload');
        return;
      }

      if (!res.success && res.importedCount === 0) {
        const msg =
          res.errorMessage || '0 books found: no valid library records were detected in this file.';
        setErrorMsg(msg);
        notifyGlassToast({ type: 'danger', title: 'Import Failed', message: msg, meta: file.name });
        setStage('upload');
        return;
      }

      const mappedSmartResult: SmartImportResult = {
        success: true,
        fileName: res.fileName,
        sheetName: res.isBackupRestore
          ? 'Verified ZIP Library Backup'
          : `.${res.formatLabel} Stream (${res.detectedColumns.length || 'Auto'} columns)`,
        totalRowsRead: res.importedCount + res.skippedCount,
        acceptedCount: res.importedCount,
        rejectedCount: res.skippedCount,
        acceptedBooks: res.sampleBooks,
        rejectedRows: [],
        message: `Successfully imported ${res.importedCount.toLocaleString()} record(s).`,
      };

      setSmartResult(mappedSmartResult);
      setLastBatchResult({
        batchId: res.batchId,
        count: res.importedCount,
        bookIds: res.bookIds,
      });
      setStage('complete');
      onImportComplete(
        res.batchId,
        res.importedCount,
        res.bookIds,
        res.sampleBooks.length > 0 ? res.sampleBooks : undefined
      );
    } catch (err: any) {
      activeImportHandleRef.current = null;
      setOverlayState(null);
      const msg = err?.message || '0 books found: the file is empty or could not be parsed.';
      setErrorMsg(msg);
      notifyGlassToast({ type: 'danger', title: 'Import Failed', message: msg, meta: file.name });
      setStage('upload');
    }
  };

  const handleDownloadBlankTemplate = async () => {
    try {
      const blob = await ImporterEngine.generateBlankEntrySheet();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ULM_Book_Entry_Sheet.xlsx';
      a.click();
      URL.revokeObjectURL(url);
      notifyGlassToast({
        type: 'info',
        title: 'Export Saved',
        message: 'Blank Book Entry Sheet template downloaded.',
        meta: 'ULM_Book_Entry_Sheet.xlsx',
      });
    } catch (err: any) {
      const msg = `Failed to generate template: ${err.message}`;
      setErrorMsg(msg);
      notifyGlassToast({ type: 'danger', title: 'Export Failed', message: msg });
    }
  };

  const handleDownloadProblemReport = () => {
    if (!previewReport) return;
    const blob = ImporterEngine.generateProblemReportCsv(previewReport);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const shortCode = getSanitizedShortCode() || 'LIB';
    const filename = `${shortCode}_Import_Problem_Report_${getLocalTodayIso()}.csv`;
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    notifyGlassToast({
      type: 'info',
      title: 'Export Saved',
      message: 'Import validation problem report downloaded.',
      meta: filename,
    });
  };

  const handleExecuteImport = async () => {
    if (!previewReport || previewReport.readyRows.length === 0) return;

    setStage('importing');
    setProgressPct(0);
    setProgressMsg('Initializing staged atomic import (1,000 volumes per round)...');
    shouldCancelRef.current.current = false;

    try {
      const fileHash = `${previewReport.fileName}_${previewReport.fileSizeBytes || previewReport.totalRowsRead}`;
      const job = await StagedImportEngine.initJob(
        fileHash,
        previewReport.fileName,
        previewReport.readyRows,
        1000,
        autoArrangeNew
      );
      setActiveJob(job);

      const result = await StagedImportEngine.runJob(
        job,
        previewReport.readyRows,
        (update) => {
          setStagedProgress(update);
          setProgressPct(update.percent);
          setProgressMsg(update.currentStage);
        }
      );

      if (result.success && result.job) {
        setLastBatchResult({
          batchId: result.job.id,
          count: result.job.total_rows,
          bookIds: result.job.all_imported_book_ids,
        });
        setActiveJob(null);
        setStage('complete');
        onImportComplete(result.job.id, result.job.total_rows, result.job.all_imported_book_ids);
      } else {
        setActiveJob(result.job);
        if (result.job.status === 'paused') {
          setProgressMsg('Import job paused cleanly. All completed rounds preserved.');
        } else {
          setErrorMsg(result.message);
          notifyGlassToast({ type: 'danger', title: 'Import Failed', message: result.message });
          setStage('preview');
        }
      }
    } catch (err: any) {
      const msg = err.message || 'Import execution failed';
      setErrorMsg(msg);
      notifyGlassToast({ type: 'danger', title: 'Import Failed', message: msg });
      setStage('preview');
    }
  };

  const handleCancelImport = () => {
    StagedImportEngine.cancel();
    setProgressMsg('Stopping import after current round... Completed rounds will be preserved.');
  };

  const handleResumeJob = async () => {
    if (!activeJob) return;
    const stored = StagedImportEngine.getStoredRows(activeJob.file_hash);
    if (!stored || stored.length === 0) {
      setErrorMsg('Cached file rows for this job expired. Please re-upload the spreadsheet.');
      return;
    }
    setStage('importing');
    setProgressPct(Math.round((activeJob.next_row / activeJob.total_rows) * 100));
    setProgressMsg(`Resuming import from row ${activeJob.next_row + 1}...`);
    try {
      const result = await StagedImportEngine.runJob(activeJob, stored, (update) => {
        setStagedProgress(update);
        setProgressPct(update.percent);
        setProgressMsg(update.currentStage);
      });
      if (result.success && result.job) {
        setLastBatchResult({
          batchId: result.job.id,
          count: result.job.total_rows,
          bookIds: result.job.all_imported_book_ids,
        });
        setActiveJob(null);
        setStage('complete');
        onImportComplete(result.job.id, result.job.total_rows, result.job.all_imported_book_ids);
      }
    } catch (err: any) {
      const msg = err.message || 'Failed to resume import';
      setErrorMsg(msg);
      notifyGlassToast({ type: 'danger', title: 'Import Failed', message: msg });
    }
  };

  const handleDiscardJob = () => {
    if (!activeJob) return;
    StagedImportEngine.undoWholeJob(activeJob.id);
    setActiveJob(null);
    handleReset();
  };

  const handleUndoImport = () => {
    if (!lastBatchResult) return;
    const res = StagedImportEngine.undoWholeJob(lastBatchResult.batchId);
    setUndoStatusMsg(res.message);
    notifyGlassToast({
      type: 'danger',
      title: 'Import Batch Undone',
      message: res.message,
    });
  };

  const handleDownloadShelvingList = () => {
    if (!lastBatchResult) return;
    const all = LibraryStorage.getBooks();
    const mockJob: ImportJob = {
      id: lastBatchResult.batchId,
      file_hash: '',
      file_name: previewReport?.fileName || 'Import',
      total_rows: lastBatchResult.count,
      next_row: lastBatchResult.count,
      rounds_done: 1,
      total_rounds: 1,
      round_size: 1000,
      status: 'completed',
      auto_arrange: true,
      pause_after_round: false,
      created_at: '',
      updated_at: '',
      round_history: [],
      all_imported_book_ids: lastBatchResult.bookIds,
      created_almari_ids: [],
    };
    const shelving = StagedImportEngine.generateShelvingList(mockJob, all);
    const headers = ['Almari Name', 'Almari Code', 'Shelf No', 'Accession Range', 'Book Count', 'Sample Titles'];
    const rows = shelving.map(s => [
      `"${s.almariName.replace(/"/g, '""')}"`,
      s.code,
      s.shelfNo,
      `"${s.rangeStr}"`,
      s.count,
      `"${s.titles.join('; ').replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ULM_Shelving_List_${lastBatchResult.batchId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Filter problems table
  const filteredProblems = (previewReport?.problems || []).filter(p => {
    if (selectedFilter === 'ERRORS') return p.type === 'ERROR';
    if (selectedFilter === 'DUPLICATES') return p.type === 'DUPLICATE';
    if (selectedFilter === 'WARNINGS') return p.type === 'WARNING';
    return true;
  });

  const modalContent = (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md overflow-y-auto ulm-glass-backdrop"
      onClick={onClose}
    >
      <div 
        className="w-full max-w-4xl max-h-[92vh] ulm-glass-modal-65 rounded-[26px] overflow-hidden flex flex-col relative my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" strokeWidth={2} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
                Universal Library File Importer
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Upload .xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson, or .zip backup files to stream into your catalog.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="light-white"
              size="sm"
              onClick={handleDownloadBlankTemplate}
              title="Download standard blank ULM_Book_Entry_Sheet.xlsx template"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden sm:inline">Blank Sheet</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close"
            >
              <X className="w-4 h-4" strokeWidth={2} />
            </Button>
          </div>
        </div>

        {/* Error Notification */}
        {errorMsg && (
          <div className="mx-6 mt-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-800 dark:text-rose-200 text-xs flex items-center gap-2.5 shadow-sm animate-in fade-in">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" strokeWidth={2} />
            <span className="flex-1 font-medium">{errorMsg}</span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setErrorMsg(null)}
            >
              Dismiss
            </Button>
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* STAGE: UPLOAD */}
          {stage === 'upload' && (
            <div className="space-y-6">
              {/* Unfinished Import Job Banner */}
              {activeJob && (activeJob.status === 'paused' || activeJob.status === 'pending') && (
                <div className="p-4 rounded-xl bg-amber-500/12 border border-amber-500/35 flex flex-col sm:flex-row items-center justify-between gap-3 animate-in fade-in">
                  <div className="space-y-0.5 text-left">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" strokeWidth={2} />
                      Unfinished Import Job Detected
                    </h4>
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      Paused at row {activeJob.next_row.toLocaleString()} of {activeJob.total_rows.toLocaleString()} (Round {activeJob.rounds_done + 1} of {activeJob.total_rounds}).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={handleResumeJob}
                    >
                      Resume from row {activeJob.next_row + 1}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive-outline"
                      size="sm"
                      onClick={handleDiscardJob}
                    >
                      Discard
                    </Button>
                  </div>
                </div>
              )}

              {/* Drop Zone */}
              <div 
                className="border-2 border-dashed border-slate-300/90 hover:border-violet-600/60 dark:border-white/15 dark:hover:border-amber-400/50 rounded-2xl p-8 sm:p-12 text-center bg-white/60 hover:bg-white/80 dark:bg-white/[0.04] dark:hover:bg-white/[0.07] transition-all cursor-pointer group flex flex-col items-center justify-center space-y-3"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleFileSelected(file);
                }}
              >
                <div className="w-16 h-16 rounded-2xl bg-violet-600/12 border border-violet-600/20 text-violet-700 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center group-hover:scale-105 transition-transform shadow-sm">
                  <UploadCloud className="w-8 h-8" strokeWidth={1.8} />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white tracking-wide">
                    Drop any Library File (.xlsx, .xlsm, .csv, .tsv, .json, .ndjson, .zip) or click to browse
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                    Auto-detects format &amp; delimiter, fuzzy-maps university columns, streams in a Web Worker, and assigns barcodes.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_UNIVERSAL_IMPORT_EXTENSIONS}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileSelected(file);
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Specification checklist cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="p-3.5 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" strokeWidth={2} />
                    <span>Required Columns</span>
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Accession No and Title must be present on every row. Author is optional.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" strokeWidth={2} />
                    <span>Automatic Barcodes</span>
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Every volume automatically receives a permanent barcode (e.g. {getSanitizedShortCode() || 'LIB'}-00123).
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
                    <span>Full Urdu &amp; Script Support</span>
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Preserves Nastaliq typography, normalizes variants for search, and auto-detects language.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STAGE: PARSING */}
          {stage === 'parsing' && (
            <div className="py-12 flex flex-col items-center justify-center space-y-4 text-center">
              <TwinOrbit size="lg" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white">{progressMsg}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">Validating headers, cleaning text, and detecting duplicates...</p>
              </div>
              <div className="w-72 bg-slate-200/80 dark:bg-white/10 h-2 rounded-full overflow-hidden">
                <div 
                  className="bg-violet-700 dark:bg-amber-400 h-full transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* STAGE: PREVIEW */}
          {stage === 'preview' && previewReport && (
            <div className="space-y-5">
              {/* Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                <div className="p-3 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 text-center">
                  <p className="text-[11px] font-semibold uppercase text-slate-600 dark:text-slate-300">Rows Read</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{previewReport.totalRowsRead.toLocaleString()}</p>
                </div>

                <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-center">
                  <p className="text-[11px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">Ready to Add</p>
                  <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">{previewReport.readyToImportCount.toLocaleString()}</p>
                </div>

                <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/30 text-center">
                  <p className="text-[11px] font-semibold uppercase text-amber-700 dark:text-amber-300">File Duplicates</p>
                  <p className="text-lg font-bold text-amber-700 dark:text-amber-400 mt-0.5">{previewReport.duplicatesInFileCount}</p>
                </div>

                <div className="p-3 rounded-xl bg-violet-500/12 border border-violet-500/30 text-center">
                  <p className="text-[11px] font-semibold uppercase text-violet-700 dark:text-violet-300">In Catalog</p>
                  <p className="text-lg font-bold text-violet-700 dark:text-violet-400 mt-0.5">{previewReport.alreadyInLibraryCount}</p>
                </div>

                <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/30 text-center">
                  <p className="text-[11px] font-semibold uppercase text-rose-700 dark:text-rose-300">Errors (Skipped)</p>
                  <p className="text-lg font-bold text-rose-700 dark:text-rose-400 mt-0.5">{previewReport.errorsCount}</p>
                </div>

                <div className="p-3 rounded-xl bg-sky-500/12 border border-sky-500/30 text-center">
                  <p className="text-[11px] font-semibold uppercase text-sky-700 dark:text-sky-300">Warnings</p>
                  <p className="text-lg font-bold text-sky-700 dark:text-sky-400 mt-0.5">{previewReport.warningsCount}</p>
                </div>
              </div>

              {/* Informational Alerts */}
              {previewReport.leadingZerosCount > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={2} />
                  <span>
                    Notice: <strong>{previewReport.leadingZerosCount}</strong> accession numbers had leading zeros. They will appear and sort without leading zeros in the numerical accession ledger.
                  </span>
                </div>
              )}

              {previewReport.blankAuthorCount > 0 && (
                <div className="p-3 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <FileText className="w-4 h-4 shrink-0 text-violet-600 dark:text-violet-400" strokeWidth={2} />
                  <span>
                    Info: <strong>{previewReport.blankAuthorCount}</strong> rows have no author and will be registered as <em>Anonymous / Organization</em>.
                  </span>
                </div>
              )}

              {previewReport.unknownHeaders.length > 0 && (
                <div className="p-3 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={2} />
                  <span>
                    Ignored unrecognized columns: {previewReport.unknownHeaders.map(h => `"${h}"`).join(', ')}.
                  </span>
                </div>
              )}

              {/* Staged Execution & Auto-Arrange Settings */}
              <div className="p-4 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Staged Import Pipeline (1,000 Volumes per Round)
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    {previewReport.readyToImportCount <= 1000
                      ? `Single atomic batch of ${previewReport.readyToImportCount.toLocaleString()} volumes.`
                      : `Will execute in ${Math.ceil(previewReport.readyToImportCount / 1000)} atomic rounds. Can be paused, resumed, or rolled back.`}
                  </p>
                </div>
              </div>

              {/* Filter Tabs & Problem Report Table */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10">
                    <button
                      onClick={() => setSelectedFilter('ALL')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                        selectedFilter === 'ALL' ? 'bg-violet-700 dark:bg-amber-400 text-white dark:text-slate-950' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      All Issues ({previewReport.problems.length})
                    </button>
                    <button
                      onClick={() => setSelectedFilter('ERRORS')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                        selectedFilter === 'ERRORS' ? 'bg-rose-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Errors ({previewReport.errorsCount})
                    </button>
                    <button
                      onClick={() => setSelectedFilter('DUPLICATES')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                        selectedFilter === 'DUPLICATES' ? 'bg-amber-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Duplicates ({previewReport.duplicatesInFileCount + previewReport.alreadyInLibraryCount})
                    </button>
                    <button
                      onClick={() => setSelectedFilter('WARNINGS')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                        selectedFilter === 'WARNINGS' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Warnings ({previewReport.warningsCount})
                    </button>
                  </div>

                  {previewReport.problems.length > 0 && (
                    <Button
                      type="button"
                      variant="light-white"
                      size="sm"
                      onClick={handleDownloadProblemReport}
                    >
                      <Download className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Download Problem Report CSV</span>
                    </Button>
                  )}
                </div>

                {/* Table */}
                <div className="border border-slate-200/80 dark:border-white/10 rounded-xl overflow-hidden bg-white/70 dark:bg-black/25 max-h-56 overflow-y-auto">
                  {filteredProblems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-600 dark:text-slate-300">
                      No issues found in this category. All rows in this view are clean.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100/90 dark:bg-white/[0.06] border-b border-slate-200/80 dark:border-white/10 text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200 sticky top-0">
                        <tr>
                          <th className="px-3.5 py-2.5 w-24">Excel Row</th>
                          <th className="px-3.5 py-2.5 w-32">Accession #</th>
                          <th className="px-3.5 py-2.5 w-28">Type</th>
                          <th className="px-3.5 py-2.5">Problem Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-white/5">
                        {filteredProblems.map((prob, idx) => (
                          <tr key={idx} className="hover:bg-slate-100/60 dark:hover:bg-white/[0.03]">
                            <td className="px-3.5 py-2 font-mono text-slate-600 dark:text-slate-300">Row {prob.excelRowNumber}</td>
                            <td className="px-3.5 py-2 font-mono text-slate-900 dark:text-white">{prob.accessionNo}</td>
                            <td className="px-3.5 py-2">
                              <span className={`px-2 py-0.5 rounded-[6px] text-[10px] font-mono font-bold ${
                                prob.type === 'ERROR'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                                  : prob.type === 'DUPLICATE'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35'
                                  : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/35'
                              }`}>
                                {prob.type}
                              </span>
                            </td>
                            <td className="px-3.5 py-2 text-slate-800 dark:text-slate-200">{prob.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STAGE: IMPORTING */}
          {stage === 'importing' && (
            <div className="py-12 flex flex-col items-center justify-center space-y-4 text-center">
              <TwinOrbit size="lg" aria-hidden="true" />
              <div className="space-y-1 max-w-md">
                <p className="text-sm font-bold text-slate-900 dark:text-white">{progressMsg}</p>
                <div className="flex items-center justify-center gap-3 text-xs text-slate-600 dark:text-slate-300 pt-1 font-mono">
                  <span>Round {stagedProgress?.roundNo || 1} of {stagedProgress?.totalRounds || 1}</span>
                  <span>•</span>
                  <span>{progressPct}% Completed</span>
                  {stagedProgress?.memoryMb && (
                    <>
                      <span>•</span>
                      <span>Memory: {stagedProgress.memoryMb} MB</span>
                    </>
                  )}
                </div>
                {stagedProgress?.placedSummaryText && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 font-mono mt-1">{stagedProgress.placedSummaryText}</p>
                )}
              </div>
              <div className="w-80 bg-slate-200/80 dark:bg-white/10 h-2.5 rounded-full overflow-hidden">
                <div 
                  className="bg-emerald-500 h-full transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="flex items-center gap-3 mt-4">
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  onClick={handleCancelImport}
                >
                  <Ban className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Stop After Current Round</span>
                </Button>
              </div>
            </div>
          )}

          {/* STAGE: COMPLETE (Import Summary Modal) */}
          {stage === 'complete' && lastBatchResult && (
            <div className="py-6 flex flex-col items-center justify-center space-y-5 text-center">
              <div className="w-14 h-14 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Check className="w-8 h-8" strokeWidth={2.5} />
              </div>

              <div className="space-y-1 max-w-lg">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Import Summary Report</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  File: <strong className="text-slate-900 dark:text-white">{smartResult?.fileName || 'Spreadsheet'}</strong> (Sheet: {smartResult?.sheetName || 'Default'})
                </p>
              </div>

              {/* Status Badges */}
              <div className="w-full max-w-lg grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                <div className="p-4 rounded-xl bg-emerald-500/12 border border-emerald-500/35 flex items-center gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2} />
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 block">Accepted &amp; Cataloged</span>
                    <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                      {smartResult ? smartResult.acceptedCount.toLocaleString() : lastBatchResult.count.toLocaleString()} Valid Books
                    </span>
                  </div>
                </div>

                <div className={`p-4 rounded-xl border flex items-center gap-3 ${
                  smartResult && smartResult.rejectedCount > 0
                    ? 'bg-amber-500/12 border-amber-500/35'
                    : 'bg-white/65 dark:bg-white/[0.04] border-slate-200/80 dark:border-white/10'
                }`}>
                  <AlertTriangle className={`w-6 h-6 shrink-0 ${
                    smartResult && smartResult.rejectedCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                  }`} strokeWidth={2} />
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 block">Rejected Incomplete</span>
                    <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                      {smartResult ? smartResult.rejectedCount.toLocaleString() : '0'} Rows
                    </span>
                  </div>
                </div>
              </div>

              {/* Expandable Rejected Rows Table */}
              {smartResult && smartResult.rejectedRows.length > 0 && (
                <div className="w-full max-w-lg text-left space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Rejected Incomplete Rows ({smartResult.rejectedRows.length}):
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setShowRejectedDetails(!showRejectedDetails)}
                    >
                      <span>{showRejectedDetails ? 'Hide Details' : 'View Details'}</span>
                      {showRejectedDetails ? (
                        <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                      )}
                    </Button>
                  </div>

                  {showRejectedDetails && (
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/75 dark:bg-black/30 text-xs">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-slate-100/90 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 text-[11px] uppercase tracking-wider sticky top-0">
                          <tr>
                            <th className="p-2 border-b border-slate-200/80 dark:border-white/10">Row #</th>
                            <th className="p-2 border-b border-slate-200/80 dark:border-white/10">Accession No</th>
                            <th className="p-2 border-b border-slate-200/80 dark:border-white/10">Title</th>
                            <th className="p-2 border-b border-slate-200/80 dark:border-white/10">Author</th>
                            <th className="p-2 border-b border-slate-200/80 dark:border-white/10">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06] text-slate-800 dark:text-slate-200">
                          {smartResult.rejectedRows.map((rej, idx) => (
                            <tr key={idx} className="hover:bg-slate-100/60 dark:hover:bg-white/[0.03]">
                              <td className="p-2 font-mono text-amber-700 dark:text-amber-400">{rej.rowNumber}</td>
                              <td className="p-2 font-mono text-[11px] text-violet-700 dark:text-amber-300">{rej.accessionNo || '(None)'}</td>
                              <td className="p-2 truncate max-w-[120px]" title={rej.title}>{rej.title}</td>
                              <td className="p-2 truncate max-w-[100px]" title={rej.author}>{rej.author}</td>
                              <td className="p-2 text-rose-700 dark:text-rose-300">{rej.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Primary Actions */}
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-3">
                <Button
                  type="button"
                  variant="default"
                  size="default"
                  onClick={onClose}
                >
                  <Check className="w-4 h-4" strokeWidth={2} />
                  <span>Close &amp; View Catalog</span>
                </Button>

                {onOpenLabelBatchPrint && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="default"
                    onClick={() => {
                      onClose();
                      onOpenLabelBatchPrint(lastBatchResult.bookIds);
                    }}
                  >
                    <Printer className="w-4 h-4" strokeWidth={2} />
                    <span>Print Barcode Labels</span>
                  </Button>
                )}

                <Button
                  type="button"
                  variant="light-white"
                  size="default"
                  onClick={handleReset}
                >
                  <RefreshCw className="w-4 h-4" strokeWidth={2} />
                  <span>Import Another Sheet</span>
                </Button>
                {handleUndoImport && (
                  <Button
                    type="button"
                    variant="destructive-outline"
                    size="default"
                    onClick={handleUndoImport}
                  >
                    <RotateCcw className="w-4 h-4" strokeWidth={2} />
                    <span>Undo This Import</span>
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        {stage === 'preview' && previewReport && (
          <div className="px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <Button
              type="button"
              variant="light-white"
              size="default"
              onClick={handleReset}
            >
              Choose Different File
            </Button>

            <div className="flex items-center gap-2.5">
              <Button
                type="button"
                variant="light-white"
                size="default"
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={handleExecuteImport}
                disabled={previewReport.readyToImportCount === 0}
              >
                <CheckCircle2 className="w-4 h-4" strokeWidth={2} />
                <span>Import {previewReport.readyToImportCount.toLocaleString()} Books</span>
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Flagship 65% Frosted Crystal Streaming Import & ETA Overlay */}
      <UniversalImportLoadingOverlay
        state={overlayState}
        onCancel={handleCancelUniversalImport}
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
