import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  AlertTriangle, 
  Trash2, 
  X, 
  Archive, 
  AlertOctagon, 
  User, 
  ShieldAlert,
  GraduationCap,
  BookOpen
} from 'lucide-react';
import { Borrower, Transaction } from '../../types/library';
import { Button } from '../ui/cnippet-button';

interface DeleteBorrowerConfirmModalProps {
  borrower: Borrower | null;
  transactions: Transaction[];
  isOpen: boolean;
  onClose: () => void;
  onConfirmDelete: (borrowerId: string, permanent: boolean) => void;
}

export const DeleteBorrowerConfirmModal: React.FC<DeleteBorrowerConfirmModalProps> = ({
  borrower,
  transactions,
  isOpen,
  onClose,
  onConfirmDelete,
}) => {
  const [isPermanent, setIsPermanent] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setIsPermanent(false);
      setConfirmInput('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !borrower) return null;

  // Active loans check (Cannot delete if borrower still has checked out books)
  const activeLoans = transactions.filter(
    t => t.borrower_id === borrower.id && String(t.status || '').toUpperCase() !== 'RETURNED' && !t.return_date
  );
  const hasActiveLoans = activeLoans.length > 0;

  const handleDelete = () => {
    if (hasActiveLoans) return;
    onConfirmDelete(borrower.id, isPermanent);
    onClose();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-lg rounded-[26px] overflow-hidden flex flex-col max-h-[92vh] text-slate-900 dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" strokeWidth={2} />
            </div>
            <div>
              <h3 className="font-header text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Delete Member / Student Record
              </h3>
              <p className="text-[11px] text-rose-700 dark:text-rose-300 font-mono-code font-normal">
                BORROWER DIRECTORY DE-REGISTRATION
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </Button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Member Summary Card */}
          <div className="flex items-center gap-4 p-4 bg-slate-50 dark:bg-[#020617] rounded-xl border border-slate-200 dark:border-[#1E293B]">
            {borrower.photo_url ? (
              <img
                src={borrower.photo_url}
                alt={borrower.name}
                className="w-14 h-14 rounded-full object-cover border-2 border-amber-500/40 shadow-sm shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-amber-500/15 border-2 border-amber-500/40 flex items-center justify-center text-amber-700 dark:text-amber-400 font-bold font-header text-xl shadow-xs shrink-0">
                {borrower.name.charAt(0)}
              </div>
            )}

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h4 className="font-header text-base font-bold text-slate-900 dark:text-[#F1F5F9] truncate">
                  {borrower.name}
                </h4>
                <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20 shrink-0">
                  {borrower.department.split(' ')[0]}
                </span>
              </div>
              <p className="text-xs font-mono-code text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                {borrower.student_id}
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                <GraduationCap className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{borrower.program}</span>
              </div>
            </div>
          </div>

          {/* Active Loans Alert (Blocking) */}
          {hasActiveLoans ? (
            <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl space-y-3">
              <div className="flex items-start gap-2.5 text-amber-800 dark:text-amber-300">
                <AlertOctagon className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                <div className="space-y-1">
                  <h5 className="text-xs font-bold uppercase tracking-wider">
                    Cannot Delete: Active Book Loans Outstanding
                  </h5>
                  <p className="text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                    <strong>{borrower.name}</strong> currently has <strong>{activeLoans.length} active loan{activeLoans.length > 1 ? 's' : ''}</strong> issued. In accordance with university library regulations, all books must be checked back into the Circulation Desk before removing this member.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5 pl-7">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Books currently issued:</p>
                {activeLoans.map(loan => (
                  <div key={loan.id} className="flex items-center justify-between text-xs bg-slate-900/60 dark:bg-black/40 px-2.5 py-1.5 rounded-lg border border-amber-500/20">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 truncate mr-2">
                      <BookOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="truncate">{loan.book_name || 'Book Volume'}</span>
                    </span>
                    <span className="font-mono-code text-[11px] text-amber-700 dark:text-amber-400 shrink-0">
                      Due: {loan.due_date}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* Deletion Mode Selector */
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Choose the desired deletion policy for this student / faculty record:
              </p>

              <div className="space-y-2.5">
                {/* Option 1: Soft Delete (Archive / Deactivate) */}
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                    !isPermanent
                      ? 'bg-violet-500/10 border-violet-500/35 dark:bg-amber-400/10 dark:border-amber-400/35 shadow-2xs'
                      : 'bg-white/60 dark:bg-white/[0.04] border-slate-300/80 dark:border-white/12 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <input
                    type="radio"
                    name="borrowerDeleteMode"
                    checked={!isPermanent}
                    onChange={() => setIsPermanent(false)}
                    className="mt-0.5 accent-violet-700 dark:accent-amber-400"
                  />
                  <div className="space-y-0.5 flex-1 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                      <Archive className="w-3.5 h-3.5 text-violet-700 dark:text-amber-400" strokeWidth={2} />
                      <span>Deactivate &amp; Archive Profile (Recommended)</span>
                    </div>
                    <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-normal">
                      Hides member from the active directory and circulation desk, but preserves past loan history and circulation ledgers in SQLite.
                    </p>
                  </div>
                </label>

                {/* Option 2: Permanent Purge */}
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                    isPermanent
                      ? 'bg-rose-500/10 border-rose-500/45 shadow-2xs'
                      : 'bg-white/60 dark:bg-white/[0.04] border-slate-300/80 dark:border-white/12 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <input
                    type="radio"
                    name="borrowerDeleteMode"
                    checked={isPermanent}
                    onChange={() => setIsPermanent(true)}
                    className="mt-0.5 accent-rose-600"
                  />
                  <div className="space-y-0.5 flex-1 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-500" strokeWidth={2} />
                      <span>Permanent Database Purge</span>
                    </div>
                    <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-normal">
                      Permanently wipes the student profile and photo from SQLite. This operation cannot be undone.
                    </p>
                  </div>
                </label>
              </div>

              {/* Extra confirmation safeguard for permanent deletion */}
              {isPermanent && (
                <div className="p-3.5 bg-rose-500/10 border border-rose-500/25 rounded-xl space-y-2 animate-in fade-in duration-150">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <ShieldAlert className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Permanent Purge Safeguard</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    To confirm permanent deletion, type <code className="px-1.5 py-0.5 bg-rose-100 dark:bg-rose-950 font-mono-code font-bold text-rose-800 dark:text-rose-300 rounded">DELETE</code> below:
                  </p>
                  <input
                    type="text"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    placeholder="Type DELETE to confirm"
                    className="w-full h-10 px-3.5 rounded-xl text-[13px] font-mono-code font-medium outline-none transition-all bg-white/88 border border-slate-300/90 text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div className="px-6 pb-5 pt-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-end gap-2.5">
          <Button type="button" variant="light-white" onClick={onClose}>
            Cancel
          </Button>

          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={hasActiveLoans || (isPermanent && confirmInput.trim().toUpperCase() !== 'DELETE')}
          >
            <Trash2 className="w-4 h-4" strokeWidth={2} />
            <span>{isPermanent ? 'Purge Member Record' : 'Confirm Delete Student'}</span>
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};
