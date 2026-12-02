import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Building2, 
  Trash2, 
  AlertTriangle, 
  X, 
  Check, 
  ArrowRight,
  BookOpen,
  Clock,
  HelpCircle,
  ShieldAlert
} from 'lucide-react';
import { Almari, Book } from '../../types/library';
import { AlmariService } from '../../services/almariService';
import { Button } from '../ui/cnippet-button';

export interface DeleteAlmariModalProps {
  almari: Almari;
  allBooks: Book[];
  isOpen: boolean;
  onClose: () => void;
  onConfirmDelete: (almariId: string, action: 'move' | 'unassign', targetAlmariId?: string) => void;
}

export const DeleteAlmariModal: React.FC<DeleteAlmariModalProps> = ({
  almari,
  allBooks,
  isOpen,
  onClose,
  onConfirmDelete,
}) => {
  const [action, setAction] = useState<'move' | 'unassign'>('unassign');
  const [targetAlmariId, setTargetAlmariId] = useState<string>('');
  const [hasConfirmedCheckbox, setHasConfirmedCheckbox] = useState(false);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);

  // Compute books placed in this almari
  const placedBooks = useMemo(() => {
    return allBooks.filter(b => b.is_active && b.almari_id === almari.id);
  }, [allBooks, almari.id]);

  // Compute on loan books
  const booksOnLoan = useMemo(() => {
    return placedBooks.filter(b => {
      const avail = b.available_quantity !== undefined ? b.available_quantity : b.total_quantity;
      return (b.total_quantity - avail) > 0;
    });
  }, [placedBooks]);

  const totalCopies = useMemo(() => {
    return placedBooks.reduce((sum, b) => sum + (b.total_quantity || 1), 0);
  }, [placedBooks]);

  // Available destination almaris with capacity left
  const availableAlmaris = useMemo(() => {
    const list = AlmariService.getAlmaris().filter(a => a.is_active && a.id !== almari.id);
    return list.map(a => {
      const bks = allBooks.filter(b => b.is_active && b.almari_id === a.id);
      const totalPlaced = bks.reduce((sum, b) => sum + (b.total_quantity || 1), 0);
      const cap = AlmariService.getAlmariTotalCapacity(a);
      const capacityLeft = Math.max(0, cap - totalPlaced);
      return {
        ...a,
        totalPlaced,
        totalCapacity: cap,
        capacityLeft,
      };
    });
  }, [allBooks, almari.id]);

  useEffect(() => {
    if (action === 'move' && !targetAlmariId && availableAlmaris.length > 0) {
      setTargetAlmariId(availableAlmaris[0].id);
    }
  }, [action, targetAlmariId, availableAlmaris]);

  if (!isOpen || typeof document === 'undefined') return null;

  const hasBooks = placedBooks.length > 0;
  const canDelete = !hasBooks || (hasConfirmedCheckbox && (action !== 'move' || Boolean(targetAlmariId)));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasBooks) {
      if (action === 'move' && (!targetAlmariId || availableAlmaris.length === 0)) {
        setBlockedMessage('Delete blocked: Please select a valid destination almari to receive the books.');
        return;
      }
      if (!hasConfirmedCheckbox) {
        setBlockedMessage(`Delete blocked: Please confirm the checkbox acknowledging that ${placedBooks.length} book(s) will be ${action === 'move' ? 'moved' : 'unassigned'}.`);
        return;
      }
    }
    setBlockedMessage(null);
    onConfirmDelete(almari.id, action, action === 'move' ? targetAlmariId : undefined);
  };

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[9999] w-screen h-screen flex items-center justify-center p-4 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-almari-title"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="ulm-glass-modal-65 w-full max-w-[540px] rounded-[26px] p-6 overflow-hidden flex flex-col max-h-[92vh] text-slate-900 dark:text-white"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-300/70 dark:border-white/12">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" strokeWidth={2} />
            </div>
            <div>
              <h3 id="delete-almari-title" className="text-[16px] font-bold text-slate-900 dark:text-white leading-snug font-['Plus_Jakarta_Sans']">
                Delete {almari.name_en} - {almari.code}?
              </h3>
              <p className="text-[12px] text-slate-600 dark:text-slate-300 font-urdu" dir="auto">
                {almari.name_ur}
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

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="pt-4 overflow-y-auto space-y-4 text-[13px] pr-1">
          {/* Reassurance Banner: Books are NEVER deleted */}
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <strong className="text-amber-800 dark:text-amber-300 font-bold block mb-0.5">Books are NEVER deleted:</strong>
              Deleting this cupboard only removes the physical cupboard structure and shelves. All {placedBooks.length} titles and {totalCopies} copies remain safely in the catalog registry.
            </div>
          </div>

          {/* Impact Summary Metrics */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-white/75 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.10] text-center">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider block font-bold">Shelves</span>
              <span className="text-[18px] font-['Space_Grotesk'] font-bold tabular-nums text-slate-900 dark:text-white">{almari.shelf_count}</span>
            </div>
            <div className="p-3 rounded-xl bg-white/75 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.10] text-center">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider block font-bold">Placed Books</span>
              <span className={`text-[18px] font-['Space_Grotesk'] font-bold tabular-nums ${hasBooks ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-white'}`}>
                {placedBooks.length} <span className="text-xs text-slate-500 dark:text-slate-400">({totalCopies} cps)</span>
              </span>
            </div>
            <div className="p-3 rounded-xl bg-white/75 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.10] text-center">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider block font-bold">On Loan</span>
              <span className={`text-[18px] font-['Space_Grotesk'] font-bold tabular-nums ${booksOnLoan.length > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}`}>
                {booksOnLoan.length}
              </span>
            </div>
          </div>

          {/* Placement Choice (if books exist) */}
          {hasBooks ? (
            <div className="space-y-3 pt-1">
              <label className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5">
                Where should the {placedBooks.length} placed books go?
              </label>

              <div className="space-y-2.5">
                {/* Option A: Move to another Almari */}
                <label
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-start gap-3 ${
                    action === 'move'
                      ? 'bg-violet-500/10 border-violet-500/35 dark:bg-amber-400/10 dark:border-amber-400/35'
                      : 'bg-white/60 dark:bg-white/[0.04] border-slate-300/80 dark:border-white/12'
                  }`}
                >
                  <input
                    type="radio"
                    name="delete-action"
                    checked={action === 'move'}
                    onChange={() => {
                      setAction('move');
                      if (!targetAlmariId && availableAlmaris.length > 0) {
                        setTargetAlmariId(availableAlmaris[0].id);
                      }
                    }}
                    className="accent-violet-700 dark:accent-amber-400 mt-1 cursor-pointer"
                  />
                  <div className="flex-1 min-w-0">
                    <span className="font-bold text-slate-900 dark:text-white block">Move the books to another almari</span>
                    <span className="text-[12px] text-slate-600 dark:text-slate-300/85 block mt-0.5">
                      Transfers the books' placement into another active cupboard.
                    </span>

                    {action === 'move' && (
                      <div className="mt-3">
                        <select
                          value={targetAlmariId}
                          onChange={e => setTargetAlmariId(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl text-[13px] font-mono font-medium outline-none transition-all bg-white/88 border border-slate-300/90 text-slate-900 focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15 cursor-pointer"
                        >
                          {availableAlmaris.map(a => (
                            <option key={a.id} value={a.id}>
                              {a.code} — {a.name_en} ({a.capacityLeft} slots available of {a.totalCapacity})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </label>

                {/* Option B: Leave Unassigned */}
                <label
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-start gap-3 ${
                    action === 'unassign'
                      ? 'bg-violet-500/10 border-violet-500/35 dark:bg-amber-400/10 dark:border-amber-400/35'
                      : 'bg-white/60 dark:bg-white/[0.04] border-slate-300/80 dark:border-white/12'
                  }`}
                >
                  <input
                    type="radio"
                    name="delete-action"
                    checked={action === 'unassign'}
                    onChange={() => setAction('unassign')}
                    className="accent-amber-600 mt-1 cursor-pointer"
                  />
                  <div>
                    <span className="font-bold text-slate-900 dark:text-white block">Leave them unassigned (No almari)</span>
                    <span className="text-[12px] text-slate-600 dark:text-slate-300/85 block mt-0.5">
                      Books remain in the catalog and will appear under the "No Almari (Unassigned)" banner for future manual assignment.
                    </span>
                  </div>
                </label>
              </div>

              {/* Confirmation Checkbox */}
              <div className="pt-1">
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-800 dark:text-rose-200 cursor-pointer text-xs font-bold">
                  <input
                    type="checkbox"
                    checked={hasConfirmedCheckbox}
                    onChange={e => {
                      setHasConfirmedCheckbox(e.target.checked);
                      if (blockedMessage) setBlockedMessage(null);
                    }}
                    className="accent-rose-600 w-4 h-4 cursor-pointer rounded"
                  />
                  <span>I understand the books will be {action === 'move' ? 'moved' : 'unassigned'} and this cupboard will be removed</span>
                </label>
              </div>
            </div>
          ) : (
            <p className="text-slate-600 dark:text-slate-300 text-xs font-medium">
              This cupboard is currently empty (0 books). Deleting it will mark it inactive and update campus capacity counters immediately.
            </p>
          )}

          {/* Blocked message notice */}
          {blockedMessage && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5 animate-in fade-in">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{blockedMessage}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="mt-5 pt-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-end gap-2.5">
            <Button type="button" variant="light-white" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={canDelete ? 'destructive' : 'destructive-outline'}
            >
              <Trash2 className="w-4 h-4" strokeWidth={2} />
              <span>Delete Almari</span>
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

