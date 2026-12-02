import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  BookOpen, 
  MapPin, 
  Barcode as BarcodeIcon, 
  Clock, 
  Edit3, 
  Printer, 
  ArrowRightLeft, 
  User, 
  CheckCircle2, 
  AlertTriangle,
  Trash2,
  Calendar
} from 'lucide-react';
import { Book, Transaction } from '../../types/library';
import { formatDisplayDate } from '../../utils/dateUtils';
import { isArabicOrUrduScript } from '../../utils/urduUtils';
import { AlmariService } from '../../services/almariService';
import { resolveBookAlmariAndShelf } from '../../services/libraryStorageAndMigration';
import { getCopyStatusMeta, isCopyLoanable } from '../../utils/circulationRules';
import { getSanitizedShortCode } from '../../utils/themeTransition';
import { Button } from '../ui/cnippet-button';

interface BookDetailsModalProps {
  book: Book | null;
  transactions: Transaction[];
  isOpen: boolean;
  onClose: () => void;
  onEdit: (book: Book) => void;
  onLoan: (book: Book) => void;
  onPrintBarcode: (book: Book) => void;
  onReturnLoan: (transactionId: string) => void;
  onDelete?: (book: Book) => void;
  onLocateInAlmari?: (book: Book) => void;
}

export const BookDetailsModal: React.FC<BookDetailsModalProps> = ({
  book,
  transactions,
  isOpen,
  onClose,
  onEdit,
  onLoan,
  onPrintBarcode,
  onReturnLoan,
  onDelete,
  onLocateInAlmari,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !book) return null;

  const copyStatusMeta = getCopyStatusMeta(book.copy_status);
  const loanability = isCopyLoanable(book);
  const isAvailable = loanability.ok;
  const activeLoans = transactions.filter(t => t.book_id === book.id && t.status !== 'RETURNED');
  const almaris = AlmariService.getAlmaris();
  const groups = AlmariService.getGroups();
  const resolvedPlacement = resolveBookAlmariAndShelf(book, almaris, groups);

  const renderBarcodeStrip = (code: string) => {
    return (
      <div 
        className="barcode-container flex items-center gap-[2px] h-10 px-3 py-1 bg-white rounded border border-slate-300 select-none shadow-xs"
        data-barcode-container="true"
      >
        {code.split('').map((char, idx) => {
          const num = parseInt(char, 10) || 3;
          const w = (num % 3) + 1.5;
          return (
            <div 
              key={idx} 
              className="barcode-bar h-full" 
              style={{ width: `${w}px`, backgroundColor: '#000000', minWidth: '1.5px' }} 
            />
          );
        })}
      </div>
    );
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div 
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 ulm-glass-backdrop bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md transition-all overflow-y-auto"
      onClick={onClose}
    >
      <div 
        onClick={(e) => e.stopPropagation()}
        className="ulm-glass-modal-65 relative w-full max-w-2xl rounded-[26px] overflow-hidden flex flex-col max-h-[90vh] text-slate-900 dark:text-white"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight truncate">
                Book Record Details
              </h3>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                Accession #{book.accession_no || '1'}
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

        {/* Content */}
        <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-5 flex-1 text-slate-900 dark:text-white">
          <div className="flex flex-col sm:flex-row gap-5">
            {/* Cover image or fallback */}
            <div 
              data-preserve-dark="true"
              className="w-36 h-52 rounded-xl ulm-preserve-dark shadow-xl relative overflow-hidden flex flex-col justify-between p-3 shrink-0 mx-auto sm:mx-0 bg-gradient-to-br from-[#2B1538] to-[#12091C] border border-[#C8963E]/50"
            >
              {book.book_image_path ? (
                <img
                  src={book.book_image_path}
                  alt={book.book_name}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : null}
              <div className="absolute left-0 top-0 bottom-0 w-2.5 bg-gradient-to-r from-amber-700/80 via-amber-400 to-amber-700/40 z-10 shadow" />
              <div className="relative z-0 text-[10px] space-y-1 pl-1.5">
                <span className="text-[9px] font-mono-code text-amber-300 font-bold uppercase">{getSanitizedShortCode()} PRESS</span>
                <p data-preserve-white="true" className="font-header font-bold text-[#F1F5F9] text-xs leading-snug line-clamp-4">{book.book_name}</p>
              </div>
              <span className="relative z-0 text-[9px] font-mono-code text-slate-300 pl-1.5">{book.dewey_call_number}</span>
            </div>

            {/* Main Meta Details */}
            <div className="flex-1 space-y-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-md text-xs font-extrabold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                  {resolvedPlacement.displayGroup || book.category}
                </span>
                {(book.language === 'Urdu' || isArabicOrUrduScript(book.book_name)) ? (
                  <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    اردو · Nastaliq
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 bg-white/55 dark:bg-white/10 border border-white/75 dark:border-white/15">
                    {book.language || 'English'}
                  </span>
                )}
                <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400">
                  {book.edition} · {book.publication_year}
                </span>
                <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${copyStatusMeta.toneClass}`}>
                  {copyStatusMeta.shortLabel}
                </span>
              </div>

              <h2 
                dir="auto"
                style={{ unicodeBidi: 'plaintext' }}
                className={`font-extrabold font-header text-slate-900 dark:text-white leading-snug ${
                  isArabicOrUrduScript(book.book_name) ? 'font-urdu text-2xl leading-[2.1] py-1' : 'text-xl'
                }`}
              >
                {book.book_name}
              </h2>
              {book.title_roman && (
                <p className="text-xs font-mono text-amber-700 dark:text-amber-400 font-semibold">
                  Roman Urdu: {book.title_roman}
                </p>
              )}

              <p 
                dir="auto"
                style={{ unicodeBidi: 'plaintext' }}
                className={`text-xs text-slate-600 dark:text-slate-300 ${
                  isArabicOrUrduScript(book.author) ? 'font-urdu text-base leading-[2]' : ''
                }`}
              >
                Author: <span className="font-bold text-slate-900 dark:text-white">{book.author}</span>
                {book.author_roman && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono ml-1.5">({book.author_roman})</span>
                )}
              </p>

              {book.publisher && (
                <p 
                  dir="auto"
                  style={{ unicodeBidi: 'plaintext' }}
                  className={`text-xs text-slate-600 dark:text-slate-400 ${
                    isArabicOrUrduScript(book.publisher) ? 'font-urdu leading-[2]' : ''
                  }`}
                >
                  Publisher: <span className="font-semibold text-slate-800 dark:text-slate-200">{book.publisher}</span>
                </p>
              )}

              {/* Physical Almari & Shelf Location */}
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white/55 dark:bg-white/[0.04] backdrop-blur-md text-amber-950 dark:text-amber-200 border border-white/75 dark:border-amber-500/35 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span className="font-bold shrink-0">Almari Placement:</span>
                  <span className="font-mono font-extrabold truncate">
                    {resolvedPlacement.almariCode
                      ? `${resolvedPlacement.almariCode} (${resolvedPlacement.almariName}) · Shelf ${resolvedPlacement.shelfNo}`
                      : resolvedPlacement.shelfLabel}
                  </span>
                </div>
                {resolvedPlacement.almariCode && onLocateInAlmari && (
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    onClick={() => onLocateInAlmari(book)}
                    title="Locate this book on the 2D Library Floor Map"
                  >
                    <MapPin className="w-3 h-3" strokeWidth={2} />
                    <span>Locate on Map</span>
                  </Button>
                )}
              </div>

              {/* Dewey Call Number, ISBN & Date Added */}
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-white/55 dark:bg-white/[0.04] backdrop-blur-md border border-white/75 dark:border-white/10">
                  <span className="text-[10px] uppercase font-mono text-slate-500 dark:text-slate-400 font-bold block">Dewey Class</span>
                  <span className="font-mono font-extrabold text-amber-700 dark:text-amber-400 truncate block">{book.dewey_call_number}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/55 dark:bg-white/[0.04] backdrop-blur-md border border-white/75 dark:border-white/10">
                  <span className="text-[10px] uppercase font-mono text-slate-500 dark:text-slate-400 font-bold block">ISBN-13</span>
                  <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 break-all block">{book.isbn || 'N/A'}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/55 dark:bg-white/[0.04] backdrop-blur-md border border-white/75 dark:border-white/10">
                  <span className="text-[10px] uppercase font-mono text-slate-500 dark:text-slate-400 font-bold block">Date Added</span>
                  <span className="font-mono text-amber-700 dark:text-[#FFD147] text-xs font-bold truncate flex items-center gap-1">
                    <Calendar className="w-3 h-3 shrink-0" />
                    {formatDisplayDate(book.date_added || book.created_at)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Barcode & Availability Bar */}
          <div className="p-3.5 rounded-xl bg-white/55 dark:bg-white/[0.04] backdrop-blur-md border border-white/75 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-slate-900 dark:text-white">
            <div className="space-y-1">
              <span className="text-[10px] uppercase font-mono font-bold text-slate-500 dark:text-slate-400 block">Scannable Barcode Identifier</span>
              <div className="flex items-center gap-3">
                <span className="text-sm font-mono font-extrabold text-slate-900 dark:text-white tracking-widest">{book.barcode}</span>
                {renderBarcodeStrip(book.barcode)}
              </div>
            </div>

            <div className="flex items-center gap-5">
              <div className="text-right">
                <span className="text-[10px] uppercase font-mono font-bold text-slate-500 dark:text-slate-400 block">Total Stacks</span>
                <span className="text-base font-mono font-extrabold text-slate-900 dark:text-white tabular-nums">{book.total_quantity}</span>
              </div>
              <div className="text-right">
                <span className="text-[10px] uppercase font-mono font-bold text-slate-500 dark:text-slate-400 block">Available</span>
                <span className={`text-base font-mono font-extrabold tabular-nums ${isAvailable ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {book.available_quantity}
                </span>
              </div>
            </div>
          </div>

          {/* Description */}
          {book.description && (
            <div className="space-y-1.5">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-300">Catalog Abstract & Course Notes</span>
              <p 
                dir="auto"
                style={{ unicodeBidi: 'plaintext' }}
                className={`text-sm text-slate-700 dark:text-slate-300 leading-relaxed bg-white/55 dark:bg-white/[0.04] backdrop-blur-md p-4 rounded-xl border border-white/75 dark:border-white/10 ${
                  isArabicOrUrduScript(book.description) ? 'font-urdu leading-[2.1]' : ''
                }`}
              >
                {book.description}
              </p>
            </div>
          )}

          {/* Active Loans */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-slate-700 dark:text-slate-300">
                Active Circulation Checkouts ({activeLoans.length} of {book.total_quantity} {book.total_quantity === 1 ? 'copy' : 'copies'})
              </span>
            </div>

            {activeLoans.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 italic bg-white/55 dark:bg-white/[0.04] backdrop-blur-md p-3 rounded-xl border border-white/75 dark:border-white/10">
                {book.total_quantity === 1 ? '1 copy on shelf — available for loan.' : `All ${book.total_quantity} copies are currently on shelves and available for loan.`}
              </p>
            ) : (
              <div className="space-y-1.5">
                {activeLoans.map(loan => (
                  <div key={loan.id} className="flex items-center justify-between bg-white/55 dark:bg-white/[0.04] backdrop-blur-md p-2.5 rounded-xl border border-white/75 dark:border-white/10 text-xs">
                    <div className="flex items-center gap-2">
                      <User className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      <span className="font-bold text-slate-900 dark:text-white">{loan.borrower_name}</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">({loan.student_id})</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-slate-600 dark:text-slate-400">Due: {loan.due_date}</span>
                      <Button
                        type="button"
                        variant="light-white"
                        size="xs"
                        onClick={() => onReturnLoan(loan.id)}
                      >
                        Return Copy
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Action Footer */}
        <div className="px-5 py-3.5 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="light-white"
              size="sm"
              onClick={() => onEdit(book)}
            >
              <Edit3 className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Edit Title</span>
            </Button>
            <Button
              type="button"
              variant="light-white"
              size="sm"
              onClick={() => onPrintBarcode(book)}
            >
              <Printer className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Print Barcode</span>
            </Button>
            {onDelete && (
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                onClick={() => onDelete(book)}
                title="Delete or archive this book"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Delete Book</span>
              </Button>
            )}
          </div>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => onLoan(book)}
            disabled={!isAvailable}
            title={!isAvailable ? (loanability.reason || 'Copy is not available for loan') : 'Issue this copy to a member'}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" strokeWidth={2} />
            <span>{!copyStatusMeta.loanable ? copyStatusMeta.shortLabel : 'Issue Copy'}</span>
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};

