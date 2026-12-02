import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  FolderSync, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  ArrowRight, 
  FileSpreadsheet, 
  ShieldAlert, 
  Trash2,
  Edit3,
  PlusCircle
} from 'lucide-react';
import { ExternalChangesSummary } from '../../services/libraryDataFilesService';
import { Button } from '../ui/cnippet-button';

interface DataFilesDiffModalProps {
  isOpen: boolean;
  summary: ExternalChangesSummary | null;
  onImportChanges: (applyDeletions: boolean, preferredSource: 'xlsx' | 'csv') => void;
  onIgnoreAndRewrite: () => void;
  onClose: () => void;
}

export const DataFilesDiffModal: React.FC<DataFilesDiffModalProps> = ({
  isOpen,
  summary,
  onImportChanges,
  onIgnoreAndRewrite,
  onClose,
}) => {
  const [applyDeletions, setApplyDeletions] = useState(false);
  const [preferredSource, setPreferredSource] = useState<'xlsx' | 'csv'>('xlsx');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !summary || !summary.hasChanges || typeof document === 'undefined') return null;

  const { booksDiff, isConflict } = summary;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-3xl max-h-[90vh] rounded-[26px] overflow-hidden flex flex-col relative text-slate-900 dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <FolderSync className="w-5 h-5" strokeWidth={2} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                <span>External Library Data File Changes Detected</span>
                {isConflict && (
                  <span className="px-2 py-0.5 rounded-[6px] text-[10px] font-mono font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                    File Conflict
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                The data files in your library folder were modified outside this workstation session.
              </p>
            </div>
          </div>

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

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Conflict Notice */}
          {isConflict && (
            <div className="p-4 rounded-[12px] bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs space-y-2">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Conflict: Both LibraryData.xlsx and books.csv were modified with differing data</span>
              </div>
              <p className="text-[11px] text-amber-200/80">
                Please select which file should be treated as authoritative for this synchronisation:
              </p>
              <div className="flex items-center gap-4 pt-1">
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="radio"
                    name="preferredSource"
                    checked={preferredSource === 'xlsx'}
                    onChange={() => setPreferredSource('xlsx')}
                    className="accent-[#BC881B]"
                  />
                  <span>Use LibraryData.xlsx (Recommended)</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="radio"
                    name="preferredSource"
                    checked={preferredSource === 'csv'}
                    onChange={() => setPreferredSource('csv')}
                    className="accent-[#BC881B]"
                  />
                  <span>Use books.csv</span>
                </label>
              </div>
            </div>
          )}

          {/* Change Breakdown Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="p-4 rounded-[12px] bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                <PlusCircle className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">New Titles</p>
                <p className="text-xl font-bold text-white mt-0.5">{booksDiff.newRows.length}</p>
                <p className="text-[11px] text-emerald-400/80">Will be assigned barcodes</p>
              </div>
            </div>

            <div className="p-4 rounded-[12px] bg-sky-500/10 border border-sky-500/25 flex items-center gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-sky-500/20 text-sky-400 flex items-center justify-center">
                <Edit3 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-sky-300 uppercase tracking-wider">Modified Titles</p>
                <p className="text-xl font-bold text-white mt-0.5">{booksDiff.changedRows.length}</p>
                <p className="text-[11px] text-sky-400/80">Matched by Record ID</p>
              </div>
            </div>

            <div className="p-4 rounded-[12px] bg-rose-500/10 border border-rose-500/25 flex items-center gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-rose-500/20 text-rose-400 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-rose-300 uppercase tracking-wider">Missing in File</p>
                <p className="text-xl font-bold text-white mt-0.5">{booksDiff.missingRows.length}</p>
                <p className="text-[11px] text-rose-400/80">Kept safe in catalog</p>
              </div>
            </div>
          </div>

          {/* Safety Deletion Toggle */}
          {booksDiff.missingRows.length > 0 && (
            <div className="p-3.5 rounded-[10px] bg-[#141214] border border-white/10 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-white">Missing Record Preservation</p>
                <p className="text-[11px] text-[#B3AABD]">
                  By default, missing rows are preserved in catalog. Check this only if you intentionally deleted them.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#E0D8E6] font-semibold cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={applyDeletions}
                  onChange={(e) => setApplyDeletions(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#BC881B]"
                />
                <span>Also apply deletions</span>
              </label>
            </div>
          )}

          {/* Detailed Changes List */}
          {booksDiff.changedRows.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#D6CFE0]">
                Sample Field Updates ({booksDiff.changedRows.length} titles)
              </p>
              <div className="border border-white/10 rounded-[10px] bg-[#141214] max-h-48 overflow-y-auto divide-y divide-white/5">
                {booksDiff.changedRows.slice(0, 10).map((change, idx) => (
                  <div key={idx} className="p-3 text-xs flex items-center justify-between">
                    <div>
                      <p className="font-bold text-white">{(change.newData as any).book_name || (change.oldData as any).book_name}</p>
                      <p className="text-[11px] text-[#B3AABD]">Changed fields: {change.changedFields.join(', ')}</p>
                    </div>
                    <span className="text-[10px] font-mono text-sky-400">Record #{change.id.slice(-6)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 pb-5 pt-4 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={onIgnoreAndRewrite}
          >
            Ignore &amp; Rewrite Files from App
          </Button>

          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="light-white"
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={() => onImportChanges(applyDeletions, preferredSource)}
            >
              <CheckCircle2 className="w-4 h-4" strokeWidth={2} />
              <span>Import Changes to Database</span>
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
