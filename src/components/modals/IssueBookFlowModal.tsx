import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  BookOpen,
  User,
  Calendar,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  Sparkles,
  Barcode,
  Layers,
  UserPlus,
  RefreshCw,
  Library,
  MapPin,
  CalendarDays,
  ShieldCheck,
  Check,
  HelpCircle,
  AlertTriangle
} from 'lucide-react';
import { Book, Borrower, Transaction, BorrowerRole } from '../../types/library';
import { LibraryStorage } from '../../services/storage';
import { UnlimitedStorageDriver } from '../../services/unlimitedStorageDriver';
import { playClickSound, playSuccessBarcodeBeep, playErrorBeep } from '../../services/audio';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import {
  getLocalTodayIso,
  addDaysToLocalIso,
  evaluateBorrowerEligibility,
  isCopyLoanable,
  getCopyStatusMeta,
} from '../../utils/circulationRules';
import { AdminPinModal } from './AdminPinModal';
import { Button } from '../ui/cnippet-button';
import { getSanitizedShortCode } from '../../utils/themeTransition';

export interface IssueBookFlowModalProps {
  isOpen: boolean;
  onClose: () => void;
  // Starting pre-selections
  initialBook?: Book | null;
  initialBorrower?: Borrower | null;
  // App data
  books: Book[];
  borrowers: Borrower[];
  transactions: Transaction[];
  // Issue executor
  onIssueBook: (
    bookId: string,
    borrowerId: string,
    daysOrDueDate: number | string,
    options?: { overrideQuota?: boolean; overrideReason?: string; bookOverride?: Book }
  ) => { success: boolean; message: string; transaction?: Transaction } | void;
  // Fallback to open Add Borrower Modal inside flow
  onOpenAddBorrower?: () => void;
  // Newly registered borrower hook
  newlyRegisteredBorrower?: Borrower | null;
}

type FlowStep = 'person' | 'book' | 'time' | 'confirm';

export const IssueBookFlowModal: React.FC<IssueBookFlowModalProps> = ({
  isOpen,
  onClose,
  initialBook,
  initialBorrower,
  books,
  borrowers,
  transactions,
  onIssueBook,
  onOpenAddBorrower,
  newlyRegisteredBorrower,
}) => {
  // Pre-selected state
  const [selectedBook, setSelectedBook] = useState<Book | null>(initialBook || null);
  const [selectedBorrower, setSelectedBorrower] = useState<Borrower | null>(initialBorrower || null);
  const [selectedCopyBarcode, setSelectedCopyBarcode] = useState<string>('');

  // Flow determination
  // If book is chosen, flow is: person -> time -> confirm
  // If borrower is chosen, flow is: book -> time -> confirm
  // If neither, flow is: book -> person -> time -> confirm (or person -> book)
  const initialMode = useMemo<'book-first' | 'person-first' | 'neither'>(() => {
    if (initialBook && !initialBorrower) return 'book-first';
    if (initialBorrower && !initialBook) return 'person-first';
    return 'neither';
  }, [initialBook, initialBorrower]);

  const [currentStep, setCurrentStep] = useState<FlowStep>('book');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [quotaOverrideConfirmed, setQuotaOverrideConfirmed] = useState(false);
  const [showOverridePinModal, setShowOverridePinModal] = useState(false);

  // Escape key dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  // Search queries (deferred for zero-lag typing on 50,000+ books)
  const [personSearch, setPersonSearch] = useState('');
  const [bookSearch, setBookSearch] = useState('');
  const [diskSearchedBooks, setDiskSearchedBooks] = useState<Book[]>([]);
  const deferredPersonSearch = useDeferredValue(personSearch);
  const deferredBookSearch = useDeferredValue(bookSearch);

  // Time step state
  const [presetDays, setPresetDays] = useState<number>(14);
  const [customDueDate, setCustomDueDate] = useState<string>('');
  const [isCustomDate, setIsCustomDate] = useState(false);

  // Input refs for barcode scanning
  const personSearchInputRef = useRef<HTMLInputElement>(null);
  const bookSearchInputRef = useRef<HTMLInputElement>(null);

  // Today ISO (local calendar date — no UTC drift)
  const todayStr = useMemo(() => getLocalTodayIso(), []);

  // Sync props when modal opens or initialBook/initialBorrower changes
  useEffect(() => {
    if (isOpen) {
      const initB = initialBook || null;
      const initP = initialBorrower || null;
      setSelectedBook(initB);
      setSelectedBorrower(initP);
      setSelectedCopyBarcode(initB?.barcode || '');
      setActionError(null);
      setIsSubmitting(false);
      setQuotaOverrideConfirmed(false);

      if (initB && !initP) {
        // Book already chosen -> select person
        setCurrentStep('person');
      } else if (initP && !initB) {
        // Person already chosen -> select book
        setCurrentStep('book');
      } else if (initB && initP) {
        // Both chosen -> go to time
        setCurrentStep('time');
      } else {
        // Neither chosen -> start with person or book. Catalog-first feels natural
        setCurrentStep('book');
      }

      // Default presets based on borrower role if known
      if (initP?.role === 'Faculty') {
        setPresetDays(30);
      } else {
        setPresetDays(14);
      }
      setIsCustomDate(false);
      setCustomDueDate('');
      setPersonSearch('');
      setBookSearch('');
    }
  }, [isOpen, initialBook, initialBorrower]);

  // If a newly registered borrower was passed in
  useEffect(() => {
    if (newlyRegisteredBorrower && isOpen) {
      setSelectedBorrower(newlyRegisteredBorrower);
      // If book is also chosen, advance to time
      if (selectedBook) {
        setCurrentStep('time');
      } else {
        setCurrentStep('book');
      }
    }
  }, [newlyRegisteredBorrower, isOpen]);

  // Auto-focus search input on step switch
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      if (currentStep === 'person') {
        personSearchInputRef.current?.focus();
      } else if (currentStep === 'book') {
        bookSearchInputRef.current?.focus();
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [currentStep, isOpen]);

  // When selected borrower changes, update preset days default
  useEffect(() => {
    if (selectedBorrower) {
      if (selectedBorrower.role === 'Faculty') {
        setPresetDays(30);
      } else if (selectedBorrower.role === 'Staff') {
        setPresetDays(21);
      } else {
        setPresetDays(14);
      }
    }
  }, [selectedBorrower]);

  // Compute calculated due date using local calendar arithmetic
  const calculatedDueDate = useMemo(() => {
    if (isCustomDate && customDueDate) {
      return customDueDate;
    }
    return addDaysToLocalIso(todayStr, presetDays);
  }, [presetDays, isCustomDate, customDueDate, todayStr]);

  // Format readable date
  const formatReadableDate = (iso: string) => {
    try {
      const parts = iso.split('-');
      if (parts.length === 3) {
        const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      }
      return iso;
    } catch {
      return iso;
    }
  };

  // Helper: check borrower eligibility via unified circulationRules engine
  const checkBorrowerEligibility = (borrower: Borrower): {
    eligible: boolean;
    quotaExceededOnly?: boolean;
    reason: string | null;
    activeLoansCount?: number;
    limit?: number;
    overdueCount?: number;
    unpaidFineTotal?: number;
  } => {
    const settings = LibraryStorage.getSettings();
    const res = evaluateBorrowerEligibility(borrower, transactions, settings);
    return {
      eligible: res.allowed,
      quotaExceededOnly: res.canOverrideQuota,
      reason: res.reasons.length > 0 ? res.reasons[0] : null,
      activeLoansCount: res.activeLoanCount,
      limit: res.borrowLimit,
      overdueCount: res.overdueCount,
      unpaidFineTotal: res.unpaidFinePkr,
    };
  };

  // Filtered borrowers list
  const filteredBorrowers = useMemo(() => {
    const q = deferredPersonSearch.trim().toLowerCase();
    if (!q) return borrowers.slice(0, 30);
    const matches: Borrower[] = [];
    const rawTrim = deferredPersonSearch.trim();
    for (let i = 0; i < borrowers.length && matches.length < 40; i++) {
      const b = borrowers[i];
      if (
        b.name.toLowerCase().includes(q) ||
        (b.university_id || b.student_id || '').toLowerCase().includes(q) ||
        (b.barcode || '').toLowerCase().includes(q) ||
        (b.phone || '').toLowerCase().includes(q) ||
        (b.email || '').toLowerCase().includes(q) ||
        (b.roll_number || '').toLowerCase().includes(q) ||
        (b.name_urdu || '').includes(rawTrim)
      ) {
        matches.push(b);
      }
    }
    return matches;
  }, [borrowers, deferredPersonSearch]);

  // Async UnlimitedStorageDriver search when typing or scanning in Unlimited Paged Mode (>10,000 books)
  useEffect(() => {
    if (!isOpen) {
      setDiskSearchedBooks([]);
      return;
    }
    const raw = deferredBookSearch.trim().replace(/^[*#\s]+|[*#\s]+$/g, '').trim();
    if (!raw) {
      setDiskSearchedBooks([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [exactHit, pageRes] = await Promise.all([
          UnlimitedStorageDriver.findBookByCodeOrId<Book>(raw).catch(() => null),
          UnlimitedStorageDriver.queryPage<Book>(
            'books',
            { search: raw },
            { page: 1, offset: 0, limit: 25 }
          ).catch(() => ({ rows: [] as Book[] })),
        ]);
        if (cancelled) return;
        const merged: Book[] = [];
        const seen = new Set<string>();
        if (exactHit && exactHit.is_active !== false && !seen.has(exactHit.id)) {
          seen.add(exactHit.id);
          merged.push(exactHit);
        }
        for (const r of pageRes.rows || []) {
          if (r && r.is_active !== false && !seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        setDiskSearchedBooks(merged);
      } catch {
        if (!cancelled) setDiskSearchedBooks([]);
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, deferredBookSearch]);

  // Filtered books list (merges UnlimitedStorageDriver search hits + RAM page matches)
  const filteredBooks = useMemo(() => {
    const q = deferredBookSearch.trim().replace(/^[*#\s]+|[*#\s]+$/g, '').trim().toLowerCase();
    if (!q) return books.slice(0, 30);
    const matches: Book[] = [];
    const seen = new Set<string>();

    for (const b of diskSearchedBooks) {
      if (b && b.is_active !== false && !seen.has(b.id)) {
        seen.add(b.id);
        matches.push(b);
      }
    }

    for (let i = 0; i < books.length && matches.length < 40; i++) {
      const b = books[i];
      if (!b || b.is_active === false || seen.has(b.id)) continue;
      const searchKey = (b as any)._searchKey as string | undefined;
      const matched = searchKey
        ? searchKey.includes(q)
        : b.book_name.toLowerCase().includes(q) ||
          (b.author || '').toLowerCase().includes(q) ||
          (b.barcode || '').toLowerCase().includes(q) ||
          (b.isbn || '').toLowerCase().includes(q) ||
          (b.accession_no || '').toLowerCase().includes(q);
      if (matched) {
        seen.add(b.id);
        matches.push(b);
      }
    }
    return matches;
  }, [books, diskSearchedBooks, deferredBookSearch]);

  // Find due back date for out-of-stock books
  const getBookNextDueBack = (bookId: string) => {
    const active = transactions.filter(t => t.book_id === bookId && t.status !== 'RETURNED');
    if (!active.length) return null;
    const sorted = [...active].sort((a, b) => a.due_date.localeCompare(b.due_date));
    return sorted[0].due_date;
  };

  // Barcode scan Enter handler in Person Search
  const handlePersonSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = personSearch.trim().toLowerCase();
      if (!q) return;
      // Exact match first
      const exact = borrowers.find(b => 
        (b.barcode && b.barcode.toLowerCase() === q) || 
        (b.university_id && b.university_id.toLowerCase() === q) ||
        (b.student_id && b.student_id.toLowerCase() === q)
      );
      if (exact) {
        const check = checkBorrowerEligibility(exact);
        if (check.eligible || check.quotaExceededOnly) {
          playSuccessBarcodeBeep();
          setSelectedBorrower(exact);
          setQuotaOverrideConfirmed(false);
          if (selectedBook) {
            setCurrentStep('time');
          } else {
            setCurrentStep('book');
          }
        } else {
          playErrorBeep();
          const msg = `Member ${exact.name} cannot borrow: ${check.reason}`;
          setActionError(msg);
          notifyGlassToast({
            type: 'warning',
            title: 'Borrowing Policy Warning',
            message: msg,
            meta: exact.university_id || exact.student_id || undefined,
          });
        }
      }
    }
  };

  // Barcode scan Enter handler in Book Search (supports 105k–1M+ disk-paged books)
  const handleBookSearchKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const rawClean = bookSearch.trim().replace(/^[*#\s]+|[*#\s]+$/g, '').trim();
      const q = rawClean.toLowerCase();
      if (!q) return;
      let exact: Book | undefined =
        books.find(
          (b) =>
            b.is_active !== false &&
            ((b.barcode && b.barcode.toLowerCase() === q) ||
              (b.isbn && b.isbn.toLowerCase() === q) ||
              (b.accession_no && b.accession_no.toLowerCase() === q))
        ) ||
        diskSearchedBooks.find(
          (b) =>
            b.is_active !== false &&
            ((b.barcode && b.barcode.toLowerCase() === q) ||
              (b.isbn && b.isbn.toLowerCase() === q) ||
              (b.accession_no && b.accession_no.toLowerCase() === q))
        );

      if (!exact) {
        const diskHit = await UnlimitedStorageDriver.findBookByCodeOrId<Book>(rawClean).catch(
          () => null
        );
        if (diskHit) exact = diskHit;
      }

      if (exact) {
        const loanability = isCopyLoanable(exact);
        if (loanability.ok) {
          playSuccessBarcodeBeep();
          setSelectedBook(exact);
          setSelectedCopyBarcode(exact.barcode);
          if (selectedBorrower) {
            setCurrentStep('time');
          } else {
            setCurrentStep('person');
          }
        } else {
          playErrorBeep();
          const dueBack = getBookNextDueBack(exact.id);
          const msg = loanability.reason || `All copies of "${exact.book_name}" are issued${dueBack ? ` (due back ${formatReadableDate(dueBack)})` : ''}.`;
          setActionError(msg);
          notifyGlassToast({
            type: 'warning',
            title: 'Copy Unavailable',
            message: msg,
            meta: exact.barcode || undefined,
          });
        }
      }
    }
  };

  const selectedBorrowerEligibility = selectedBorrower
    ? checkBorrowerEligibility(selectedBorrower)
    : null;
  const needsQuotaOverride = Boolean(selectedBorrowerEligibility?.quotaExceededOnly);
  const adminPinHash = LibraryStorage.getSettings().admin_pin_hash || '';

  const executeIssueTransaction = async () => {
    if (!selectedBook || !selectedBorrower) return;
    setIsSubmitting(true);
    setActionError(null);

    try {
      const dueParam = isCustomDate && customDueDate ? customDueDate : presetDays;
      const issueOpts = {
        ...(needsQuotaOverride && quotaOverrideConfirmed
          ? { overrideQuota: true, overrideReason: 'Librarian Issue Flow Override' }
          : {}),
        bookOverride: selectedBook,
      };
      const result = onIssueBook(
        selectedBook.id,
        selectedBorrower.id,
        dueParam,
        issueOpts
      );

      if (result && typeof result === 'object' && result.success === false) {
        playErrorBeep();
        setActionError(result.message || 'Issue operation failed.');
        setIsSubmitting(false);
        return;
      }

      playSuccessBarcodeBeep();
      onClose();
    } catch (err: any) {
      playErrorBeep();
      setActionError(err.message || 'Unexpected error while processing loan.');
      setIsSubmitting(false);
    }
  };

  // Execute issue transaction
  const handleConfirmIssue = async () => {
    if (isSubmitting) return;
    if (!selectedBook) {
      const msg = 'Please select a book to issue.';
      setActionError(msg);
      notifyGlassToast({ type: 'warning', title: 'Borrowing Policy Warning', message: msg });
      setCurrentStep('book');
      return;
    }
    const loanability = isCopyLoanable(selectedBook);
    if (!loanability.ok) {
      const msg = loanability.reason || 'This book copy cannot be checked out.';
      setActionError(msg);
      notifyGlassToast({ type: 'warning', title: 'Copy Unavailable', message: msg });
      return;
    }
    if (!selectedBorrower) {
      const msg = 'Please select a member to issue the book to.';
      setActionError(msg);
      notifyGlassToast({ type: 'warning', title: 'Borrowing Policy Warning', message: msg });
      setCurrentStep('person');
      return;
    }
    if (needsQuotaOverride && !quotaOverrideConfirmed) {
      const msg = 'Member has reached borrowing quota. Confirm the Librarian Quota Override checkbox to proceed.';
      setActionError(msg);
      notifyGlassToast({ type: 'warning', title: 'Borrowing Policy Warning', message: msg });
      return;
    }
    if (needsQuotaOverride && adminPinHash) {
      setShowOverridePinModal(true);
      return;
    }
    await executeIssueTransaction();
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-3xl rounded-[26px] overflow-hidden flex flex-col max-h-[92vh] select-none text-slate-900 dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-300/65 dark:border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" strokeWidth={2} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold tracking-wide text-slate-900 dark:text-white font-cinzel">
                  Issue Book to Member
                </h2>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-violet-600/12 text-violet-800 border border-violet-600/20 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30 font-semibold">
                  CIRCULATION
                </span>
              </div>
              <p className="text-[12px] text-slate-600 dark:text-slate-300 mt-0.5">
                Central Campus Library · Universal Loan Dispatch Flow
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            title="Close dialog"
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </Button>
        </div>

        {/* 2. Step Navigator Tabs */}
        <div className="px-5 sm:px-6 py-2.5 bg-white/45 dark:bg-white/[0.025] border-b border-slate-300/65 dark:border-white/10 flex items-center justify-between gap-2 overflow-x-auto">
          {/* Step 1: Book */}
          <button
            type="button"
            onClick={() => {
              playClickSound();
              setCurrentStep('book');
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              currentStep === 'book'
                ? 'bg-violet-600/12 text-violet-900 border border-violet-600/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                : selectedBook
                ? 'text-emerald-700 dark:text-emerald-400 hover:bg-slate-200/50 dark:hover:bg-white/[0.05]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono font-bold ${
              selectedBook
                ? 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/40 dark:text-emerald-300'
                : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-white'
            }`}>
              {selectedBook ? <Check className="w-3 h-3" strokeWidth={2.5} /> : '1'}
            </span>
            <span>Book</span>
            {selectedBook && (
              <span className="text-[10px] text-slate-500 dark:text-white/50 max-w-[120px] truncate hidden sm:inline">
                ({selectedBook.book_name})
              </span>
            )}
          </button>

          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-white/25 shrink-0" />

          {/* Step 2: Member */}
          <button
            type="button"
            onClick={() => {
              playClickSound();
              setCurrentStep('person');
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              currentStep === 'person'
                ? 'bg-violet-600/12 text-violet-900 border border-violet-600/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                : selectedBorrower
                ? 'text-emerald-700 dark:text-emerald-400 hover:bg-slate-200/50 dark:hover:bg-white/[0.05]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono font-bold ${
              selectedBorrower
                ? 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/40 dark:text-emerald-300'
                : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-white'
            }`}>
              {selectedBorrower ? <Check className="w-3 h-3" strokeWidth={2.5} /> : '2'}
            </span>
            <span>Member</span>
            {selectedBorrower && (
              <span className="text-[10px] text-slate-500 dark:text-white/50 max-w-[120px] truncate hidden sm:inline">
                ({selectedBorrower.name})
              </span>
            )}
          </button>

          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-white/25 shrink-0" />

          {/* Step 3: Time / Duration */}
          <button
            type="button"
            onClick={() => {
              playClickSound();
              setCurrentStep('time');
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              currentStep === 'time'
                ? 'bg-violet-600/12 text-violet-900 border border-violet-600/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <span className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono font-bold bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-white">
              3
            </span>
            <span>Duration</span>
            <span className="text-[10px] text-violet-700 dark:text-amber-300 hidden sm:inline font-mono">
              ({isCustomDate ? customDueDate || 'Custom' : `${presetDays}d`})
            </span>
          </button>

          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-white/25 shrink-0" />

          {/* Step 4: Confirm */}
          <button
            type="button"
            onClick={() => {
              playClickSound();
              setCurrentStep('confirm');
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              currentStep === 'confirm'
                ? 'bg-violet-600/12 text-violet-900 border border-violet-600/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <span className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono font-bold bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-white">
              4
            </span>
            <span>Review &amp; Issue</span>
          </button>
        </div>

        {/* Action Error Banner */}
        {actionError && (
          <div className="mx-5 sm:mx-6 mt-4 p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs flex items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" strokeWidth={2} />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-rose-700 dark:text-rose-300 hover:underline text-xs font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 3. Main Modal Body Container */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* ================= STEP: BOOK ================= */}
          {currentStep === 'book' && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                    <span>Select Book Title</span>
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Scan book barcode or search by title, author, ISBN or accession number.
                  </p>
                </div>

                {selectedBook && (
                  <div className="flex items-center gap-2 bg-violet-600/10 dark:bg-amber-400/15 px-3 py-1 rounded-lg border border-violet-600/25 dark:border-amber-400/30 text-xs">
                    <span className="text-slate-600 dark:text-slate-300">Selected:</span>
                    <span className="text-violet-900 dark:text-amber-300 font-bold truncate max-w-[200px]">
                      {selectedBook.book_name}
                    </span>
                  </div>
                )}
              </div>

              {/* Search / Scan Box */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" strokeWidth={2} />
                <input
                  ref={bookSearchInputRef}
                  type="text"
                  value={bookSearch}
                  onChange={(e) => setBookSearch(e.target.value)}
                  onKeyDown={handleBookSearchKeyDown}
                  placeholder={`Scan book barcode (e.g. ${getSanitizedShortCode() || 'LIB'}-0001) or search title / author / ISBN...`}
                  className="w-full h-10 pl-10 pr-4 rounded-xl text-[13px] font-medium outline-none transition-all bg-white/88 border border-slate-300/90 text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15"
                />
              </div>

              {/* Books Live List */}
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {filteredBooks.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400 bg-white/50 dark:bg-white/[0.03] rounded-xl border border-dashed border-slate-300 dark:border-white/15">
                    No matching books found in catalog. Try another title or barcode.
                  </div>
                ) : (
                  filteredBooks.map((b) => {
                    const copyMeta = getCopyStatusMeta(b.copy_status);
                    const loanability = isCopyLoanable(b);
                    const isAvail = loanability.ok;
                    const isSelected = selectedBook?.id === b.id;
                    const dueBack = !isAvail ? getBookNextDueBack(b.id) : null;

                    return (
                      <div
                        key={b.id}
                        onClick={() => {
                          if (!isAvail) return;
                          playClickSound();
                          setSelectedBook(b);
                          setSelectedCopyBarcode(b.barcode);
                          setActionError(null);
                        }}
                        className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-violet-600/10 border-violet-600/50 dark:bg-amber-400/15 dark:border-amber-400/60 shadow-xs'
                            : isAvail
                            ? 'bg-white/75 border-slate-300/75 hover:border-violet-500/50 hover:bg-white dark:bg-white/[0.04] dark:border-white/10 dark:hover:border-amber-400/40 dark:hover:bg-white/[0.07] cursor-pointer'
                            : 'bg-slate-100/60 border-slate-200/80 dark:bg-white/[0.02] dark:border-white/[0.06] opacity-60 cursor-not-allowed'
                        }`}
                      >
                        {/* Book Info */}
                        <div className="flex items-center gap-3 min-w-0">
                          {b.book_image_path ? (
                            <img
                              src={b.book_image_path}
                              alt=""
                              className="w-10 h-14 object-cover rounded-md border border-slate-300/70 dark:border-white/10 shrink-0 bg-slate-200 dark:bg-black/40"
                            />
                          ) : (
                            <div className="w-10 h-14 rounded-md bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center font-bold text-xs shrink-0">
                              {b.book_name.charAt(0)}
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                {b.book_name}
                              </h4>
                              {b.accession_no && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-200/70 text-slate-700 border border-slate-300/70 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10">
                                  #{b.accession_no}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                              {b.author} · <span className="font-mono">{b.barcode}</span>
                            </p>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                              <span>Almari: {b.almari_id || 'Main'}</span>
                              <span>·</span>
                              <span>Shelf: {b.shelf || '1'}</span>
                            </p>
                          </div>
                        </div>

                        {/* Availability Pill / Status */}
                        <div className="text-right shrink-0">
                          {isAvail ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Available ({b.available_quantity} {b.available_quantity === 1 ? 'copy' : 'copies'})
                              </span>
                              {isSelected && (
                                <span className="text-[10px] font-semibold text-violet-700 dark:text-amber-300 flex items-center gap-1">
                                  <Check className="w-3 h-3" strokeWidth={2.5} /> Selected
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-col items-end gap-1">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                                {!copyMeta.loanable ? copyMeta.shortLabel : 'All copies issued'}
                              </span>
                              {dueBack && (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                  Due back: {formatReadableDate(dueBack)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Specific copy selector if title has copies */}
              {selectedBook && selectedBook.available_quantity > 1 && (
                <div className="p-3 bg-white/70 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/10 rounded-xl flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <Barcode className="w-4 h-4 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                    <span className="text-slate-600 dark:text-slate-300">Selected Copy Barcode:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{selectedCopyBarcode || selectedBook.barcode}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Primary shelf copy assigned
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= STEP: PERSON ================= */}
          {currentStep === 'person' && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <User className="w-4 h-4 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                    <span>Select Registered Member</span>
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Scan member barcode or search by name, University ID, phone or email.
                  </p>
                </div>

                {onOpenAddBorrower && (
                  <Button
                    type="button"
                    variant="light-white"
                    size="sm"
                    onClick={() => {
                      playClickSound();
                      onOpenAddBorrower();
                    }}
                    title="Register new student or staff"
                  >
                    <UserPlus className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Register New Person</span>
                  </Button>
                )}
              </div>

              {/* Search / Scan Box */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" strokeWidth={2} />
                <input
                  ref={personSearchInputRef}
                  type="text"
                  value={personSearch}
                  onChange={(e) => setPersonSearch(e.target.value)}
                  onKeyDown={handlePersonSearchKeyDown}
                  placeholder="Scan member card barcode or search student ID, name, phone, roll #..."
                  className="w-full h-10 pl-10 pr-4 rounded-xl text-[13px] font-medium outline-none transition-all bg-white/88 border border-slate-300/90 text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15"
                />
              </div>

              {/* Borrowers Live List */}
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {filteredBorrowers.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400 bg-white/50 dark:bg-white/[0.03] rounded-xl border border-dashed border-slate-300 dark:border-white/15">
                    No members found. Use [Register New Person] to add an account.
                  </div>
                ) : (
                  filteredBorrowers.map((b) => {
                    const eligibility = checkBorrowerEligibility(b);
                    const isSelected = selectedBorrower?.id === b.id;

                    return (
                      <div
                        key={b.id}
                        onClick={() => {
                          if (!eligibility.eligible && !eligibility.quotaExceededOnly) {
                            playErrorBeep();
                            setActionError(`Member cannot borrow: ${eligibility.reason}`);
                            return;
                          }
                          playClickSound();
                          setSelectedBorrower(b);
                          setQuotaOverrideConfirmed(false);
                          setActionError(null);
                        }}
                        className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-violet-600/10 border-violet-600/50 dark:bg-amber-400/15 dark:border-amber-400/60 shadow-xs'
                            : eligibility.eligible
                            ? 'bg-white/75 border-slate-300/75 hover:border-violet-500/50 hover:bg-white dark:bg-white/[0.04] dark:border-white/10 dark:hover:border-amber-400/40 dark:hover:bg-white/[0.07] cursor-pointer'
                            : eligibility.quotaExceededOnly
                            ? 'bg-amber-500/10 border-amber-500/40 hover:border-amber-400 cursor-pointer'
                            : 'bg-slate-100/60 border-slate-200/80 dark:bg-white/[0.02] dark:border-white/[0.06] opacity-55 cursor-not-allowed'
                        }`}
                      >
                        {/* Member Portrait + Identity */}
                        <div className="flex items-center gap-3 min-w-0">
                          {b.photo_url || b.photo_path ? (
                            <img
                              src={b.photo_url || b.photo_path}
                              alt=""
                              className="w-11 h-11 rounded-full object-cover border border-slate-300/70 dark:border-white/10 shrink-0 bg-slate-200 dark:bg-black/40"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-full bg-violet-600/15 border border-violet-600/25 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center font-bold text-xs shrink-0">
                              {b.name.charAt(0)}
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                {b.name}
                              </h4>
                              {b.name_urdu && (
                                <span className="font-urdu text-xs text-violet-700 dark:text-amber-300 hidden sm:inline" dir="rtl">
                                  {b.name_urdu}
                                </span>
                              )}
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-white/[0.08] dark:text-slate-300">
                                {b.role}
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                              <span className="font-mono text-slate-900 dark:text-white font-semibold">{b.university_id || b.student_id}</span>
                              {b.roll_number && <span> · Roll: {b.roll_number}</span>}
                              <span> · {b.department}</span>
                            </p>

                            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Phone: {b.phone} · Valid: {b.valid_until || 'Indefinite'}
                            </p>
                          </div>
                        </div>

                        {/* Loan Stats / Reason */}
                        <div className="text-right shrink-0">
                          {eligibility.eligible ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-bold">
                                Books on loan: {eligibility.activeLoansCount} / {eligibility.limit}
                              </span>
                              {(eligibility.overdueCount ?? 0) > 0 ? (
                                <span className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
                                  {eligibility.overdueCount} overdue item
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                  Good standing
                                </span>
                              )}
                              {isSelected && (
                                <span className="text-[10px] font-semibold text-violet-700 dark:text-amber-300 flex items-center gap-1">
                                  <Check className="w-3 h-3" strokeWidth={2.5} /> Selected
                                </span>
                              )}
                            </div>
                          ) : eligibility.quotaExceededOnly ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40">
                                <AlertTriangle className="w-3 h-3" strokeWidth={2} /> Quota Full ({eligibility.activeLoansCount}/{eligibility.limit})
                              </span>
                              <span className="text-[10px] text-amber-700 dark:text-amber-200/90">
                                Click for Librarian Override
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-col items-end gap-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                                <AlertTriangle className="w-3 h-3" strokeWidth={2} /> Blocked
                              </span>
                              <span className="text-[10px] text-rose-600 dark:text-rose-300 max-w-[170px] truncate" title={eligibility.reason || ''}>
                                {eligibility.reason}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ================= STEP: TIME ================= */}
          {currentStep === 'time' && (
            <div className="space-y-5 animate-in fade-in duration-150">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                  <span>Loan Period &amp; Due Date Calculation</span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Select predefined circulation duration or choose a specific calendar due date.
                </p>
              </div>

              {/* Today Info Card */}
              <div className="p-4 bg-white/70 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/10 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center">
                    <Clock className="w-5 h-5" strokeWidth={2} />
                  </div>
                  <div>
                    <span className="text-[10.5px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-bold">
                      Issue Date (Today)
                    </span>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      {formatReadableDate(todayStr)}
                    </h4>
                  </div>
                </div>

                <div className="sm:text-right border-t sm:border-t-0 border-slate-200 dark:border-white/10 pt-2 sm:pt-0">
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-bold">
                    Target Due Date
                  </span>
                  <h4 className="text-sm sm:text-base font-bold text-violet-800 dark:text-amber-300 font-mono">
                    {formatReadableDate(calculatedDueDate)}
                  </h4>
                </div>
              </div>

              {/* Preset Buttons */}
              <div className="space-y-2">
                <label className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200">
                  Quick Duration Presets
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
                  {([
                    {
                      days: 7 as const,
                      title: '7 Days',
                      description: 'Course reserve / Exam fast return',
                    },
                    {
                      days: 14 as const,
                      title: '14 Days',
                      description: 'Standard undergraduate borrowing',
                    },
                    {
                      days: 30 as const,
                      title: '30 Days',
                      description: 'Faculty & postgraduate research',
                    },
                  ]).map((preset) => {
                    const isSelected = !isCustomDate && presetDays === preset.days;
                    return (
                      <button
                        key={preset.days}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          playClickSound();
                          setIsCustomDate(false);
                          setPresetDays(preset.days);
                        }}
                        className={`group flex flex-col justify-between items-stretch gap-2 h-full w-full p-3.5 rounded-xl! whitespace-normal! overflow-visible! border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-violet-600/10 border-violet-600/70 ring-1 ring-violet-600/20 shadow-sm dark:bg-amber-400/14 dark:border-amber-400/70 dark:ring-amber-400/25'
                            : 'bg-white/85 border-slate-300/80 hover:border-violet-500/45 hover:bg-white dark:bg-white/[0.04] dark:border-white/12 dark:hover:border-amber-400/45 dark:hover:bg-white/[0.07]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full min-h-[22px]">
                          <span
                            className={`text-[13.5px] font-extrabold tracking-tight leading-none ${
                              isSelected
                                ? 'text-violet-900 dark:text-amber-300'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {preset.title}
                          </span>
                          {isSelected ? (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-violet-600 text-white dark:bg-amber-400 dark:text-slate-950 shrink-0 shadow-xs">
                              <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3} />
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center justify-center w-5 h-5 rounded-full border border-slate-300/90 dark:border-white/20 shrink-0 group-hover:border-violet-500/60 dark:group-hover:border-amber-400/60 transition-colors"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <p
                          className={`text-[11.5px] leading-snug whitespace-normal! break-words m-0 ${
                            isSelected
                              ? 'text-violet-900/85 dark:text-amber-100/85'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Date Picker */}
              <div className="p-4 bg-white/70 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/10 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                    <span>Or Pick a Custom Due Date</span>
                  </label>
                  {isCustomDate && (
                    <button
                      type="button"
                      onClick={() => setIsCustomDate(false)}
                      className="text-[11px] text-violet-700 dark:text-amber-300 hover:underline cursor-pointer font-semibold"
                    >
                      Revert to preset
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <input
                    type="date"
                    min={todayStr}
                    value={customDueDate || calculatedDueDate}
                    onChange={(e) => {
                      setCustomDueDate(e.target.value);
                      setIsCustomDate(true);
                    }}
                    className="w-full sm:w-auto flex-1 h-10 px-3.5 rounded-xl text-[13px] font-medium outline-none transition-all bg-white/88 border border-slate-300/90 text-slate-900 focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15 cursor-pointer"
                  />
                  <div className="text-xs text-slate-600 dark:text-slate-300 self-start sm:self-center">
                    Must be later than today ({formatReadableDate(todayStr)})
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= STEP: CONFIRM ================= */}
          {currentStep === 'confirm' && (
            <div className="space-y-5 animate-in fade-in duration-150">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                  <span>Review Loan Transaction Summary</span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Verify book, borrower and due date before writing the official transaction to the ledger.
                </p>
              </div>

              {/* Summary Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Book Summary Card */}
                <div className="p-4 bg-white/70 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/10 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-violet-800 dark:text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5" strokeWidth={2} /> Book Volume
                    </span>
                    <button
                      type="button"
                      onClick={() => setCurrentStep('book')}
                      className="text-[11px] text-slate-600 dark:text-slate-300 hover:text-violet-700 dark:hover:text-amber-300 underline cursor-pointer"
                    >
                      Change
                    </button>
                  </div>

                  {selectedBook ? (
                    <div className="space-y-1.5">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                        {selectedBook.book_name}
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Author: {selectedBook.author}
                      </p>
                      <div className="pt-2 border-t border-slate-200 dark:border-white/10 flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">Barcode:</span>
                        <span className="font-mono text-slate-900 dark:text-white font-semibold">
                          {selectedCopyBarcode || selectedBook.barcode}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">Shelf Placement:</span>
                        <span className="text-slate-700 dark:text-slate-300">
                          Almari {selectedBook.almari_id || 'Main'} · Shelf {selectedBook.shelf || '1'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">Inventory Impact:</span>
                        <span className="text-emerald-700 dark:text-emerald-400 font-mono font-semibold">
                          {selectedBook.available_quantity} → {selectedBook.available_quantity - 1} available
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-rose-600 dark:text-rose-300 py-3">
                      No book chosen. Please go back to Step 1.
                    </div>
                  )}
                </div>

                {/* Borrower Summary Card */}
                <div className="p-4 bg-white/70 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/10 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-violet-800 dark:text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5" strokeWidth={2} /> Member Account
                    </span>
                    <button
                      type="button"
                      onClick={() => setCurrentStep('person')}
                      className="text-[11px] text-slate-600 dark:text-slate-300 hover:text-violet-700 dark:hover:text-amber-300 underline cursor-pointer"
                    >
                      Change
                    </button>
                  </div>

                  {selectedBorrower ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                          {selectedBorrower.name}
                        </h4>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-white/[0.08] dark:text-slate-300">
                          {selectedBorrower.role}
                        </span>
                      </div>
                      {selectedBorrower.name_urdu && (
                        <p className="font-urdu text-xs text-violet-700 dark:text-amber-300" dir="rtl">
                          {selectedBorrower.name_urdu}
                        </p>
                      )}
                      <div className="pt-2 border-t border-slate-200 dark:border-white/10 flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">University ID:</span>
                        <span className="font-mono text-slate-900 dark:text-white font-semibold">
                          {selectedBorrower.university_id || selectedBorrower.student_id}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">Department:</span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {selectedBorrower.department}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">Phone Contact:</span>
                        <span className="text-slate-700 dark:text-slate-300 font-mono">
                          {selectedBorrower.phone}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-rose-600 dark:text-rose-300 py-3">
                      No member chosen. Please go back to Step 2.
                    </div>
                  )}
                </div>
              </div>

              {/* Time Schedule Banner */}
              <div className="p-4 bg-white/70 dark:bg-white/[0.04] border border-violet-600/25 dark:border-amber-400/35 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center">
                    <Calendar className="w-5 h-5" strokeWidth={2} />
                  </div>
                  <div>
                    <span className="text-[10.5px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-bold">
                      Loan Due Date Schedule
                    </span>
                    <h4 className="text-sm sm:text-base font-bold text-violet-900 dark:text-amber-300 font-mono">
                      Due on {formatReadableDate(calculatedDueDate)} ({isCustomDate ? 'Custom Date' : `${presetDays} days`})
                    </h4>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentStep('time')}
                  className="text-xs text-slate-600 dark:text-slate-300 hover:text-violet-700 dark:hover:text-amber-300 underline cursor-pointer self-start sm:self-center font-semibold"
                >
                  Adjust time
                </button>
              </div>

              {/* Librarian Quota Override Confirmation (Audited) */}
              {needsQuotaOverride && selectedBorrowerEligibility && (
                <div className="p-4 rounded-xl bg-amber-500/12 border border-amber-500/40 space-y-2.5">
                  <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" strokeWidth={2} />
                    <div className="text-xs leading-relaxed">
                      <strong>Borrowing Quota Reached:</strong> {selectedBorrower?.name} currently holds{' '}
                      <strong>
                        {selectedBorrowerEligibility.activeLoansCount} / {selectedBorrowerEligibility.limit}
                      </strong>{' '}
                      books. Authorize a supervised override below to proceed.
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white/75 dark:bg-black/35 border border-amber-500/30 cursor-pointer text-xs text-amber-950 dark:text-amber-100">
                    <input
                      type="checkbox"
                      checked={quotaOverrideConfirmed}
                      onChange={(e) => setQuotaOverrideConfirmed(e.target.checked)}
                      className="mt-0.5 accent-violet-700 dark:accent-amber-500 cursor-pointer"
                    />
                    <span>
                      <strong>Confirm Librarian Quota Override:</strong> Approve issuing beyond member limit and record a permanent audit-log entry.
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Footer Actions */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
          <div>
            {currentStep !== 'book' && (
              <Button
                type="button"
                variant="light-white"
                size="default"
                onClick={() => {
                  playClickSound();
                  if (currentStep === 'confirm') setCurrentStep('time');
                  else if (currentStep === 'time') setCurrentStep(selectedBorrower ? 'person' : 'book');
                  else if (currentStep === 'person') setCurrentStep('book');
                }}
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={2} />
                <span>Back</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="light-white"
              size="default"
              onClick={onClose}
            >
              Cancel
            </Button>

            {currentStep !== 'confirm' ? (
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={() => {
                  playClickSound();
                  if (currentStep === 'book') {
                    if (!selectedBook) {
                      setActionError('Please select a book from the list first.');
                      return;
                    }
                    setCurrentStep('person');
                  } else if (currentStep === 'person') {
                    if (!selectedBorrower) {
                      setActionError('Please select a member first.');
                      return;
                    }
                    setCurrentStep('time');
                  } else if (currentStep === 'time') {
                    setCurrentStep('confirm');
                  }
                }}
              >
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" strokeWidth={2} />
              </Button>
            ) : (
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={handleConfirmIssue}
                loading={isSubmitting}
                disabled={isSubmitting || !selectedBook || !selectedBorrower || (needsQuotaOverride && !quotaOverrideConfirmed)}
              >
                <CheckCircle2 className="w-4 h-4" strokeWidth={2} />
                <span>
                  {isSubmitting
                    ? 'Processing Transaction...'
                    : needsQuotaOverride
                    ? 'Override & Issue Book'
                    : 'Issue Book'}
                </span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Admin PIN Gate for Librarian Quota Override */}
      <AdminPinModal
        isOpen={showOverridePinModal}
        title="Authorize Borrowing Quota Override"
        description="This member has reached their borrowing quota. Enter your Librarian Admin PIN to authorize issuing beyond the standard limit."
        expectedPinHash={adminPinHash}
        confirmLabel="Authorize & Issue"
        onVerified={() => {
          setShowOverridePinModal(false);
          void executeIssueTransaction();
        }}
        onCancel={() => setShowOverridePinModal(false)}
      />
    </div>,
    document.body
  );
};
