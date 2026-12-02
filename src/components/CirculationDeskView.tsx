import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  ArrowRightLeft, 
  ArrowLeftRight,
  RotateCcw, 
  User, 
  BookOpen, 
  Barcode as BarcodeIcon, 
  Plus, 
  Clock, 
  Calendar, 
  X, 
  Check,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Search,
  LayoutGrid,
  List,
  RefreshCw,
  Banknote,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { Transaction, Book, Borrower } from '../types/library';
import CustomSelect from './ui/CustomSelect';
import { TabCardItem } from './shared/TabCards';
import { StatusPill } from './shared/StatusPill';
import { DataTable, ColumnDef } from './shared/DataTable';
import { SharedCountService } from '../services/sharedCountService';
import { LibraryStorage } from '../services/storage';
import { UnlimitedStorageDriver } from '../services/unlimitedStorageDriver';
import { LiquidGlassCard } from './ui/liquid-weather-glass';
import { LiquidPillOverlay, LiquidIconFx } from './ui/liquid-pill-physics';
import { notifyGlassToast } from './ui/LiquidGlassToast';
import { AnimatedCounter } from './ui/MotionPrimitives';
import {
  getLocalTodayIso,
  computeOverdueDays,
  computeLoanFine,
  formatLibraryCurrency,
  formatLocalTime12h,
  getEffectiveFinePerDay,
  getRolePolicy,
} from '../utils/circulationRules';
import { useSystemSettings } from '../utils/themeTransition';
import { printFineReceipt } from '../services/printAndPdfEngine';
import { Button } from './ui/cnippet-button';
import { DeskFlipClock } from './ui/flip-clock';
import { TwinOrbit } from './ui/twin-orbit';

interface CirculationDeskProps {
  transactions: Transaction[];
  books: Book[];
  borrowers: Borrower[];
  onIssueBook: (
    bookId: string,
    borrowerId: string,
    days: number,
    options?: { overrideQuota?: boolean; overrideReason?: string; bookOverride?: Book }
  ) => { success: boolean; message: string } | void;
  onOpenIssueDialog?: () => void;
  onReturnBook: (transactionId: string) => void;
  onRenewLoan?: (transactionId: string) => void;
  onSettleFine?: (transactionId: string, action: 'PAYMENT' | 'WAIVER') => void;
  onOpenBookDetails: (bookId: string) => void;
  onOpenBorrowerDetails: (borrowerId: string) => void;
}

export const CirculationDeskView: React.FC<CirculationDeskProps> = ({
  transactions,
  books,
  borrowers,
  onIssueBook,
  onOpenIssueDialog,
  onReturnBook,
  onRenewLoan,
  onSettleFine,
  onOpenBookDetails,
  onOpenBorrowerDetails,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'OVERDUE' | 'RETURNED'>('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const viewSwitcherRef = useRef<HTMLDivElement | null>(null);
  const viewItemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [animTick, setAnimTick] = useState(1);

  const iconFxForMode = (mode: 'grid' | 'list'): LiquidIconFx => (mode === 'grid' ? 'pop' : 'hop');

  const handleSelectViewMode = (mode: 'grid' | 'list') => {
    setAnimTick((t) => t + 1);
    setViewMode(mode);
  };

  // Issue modal/form inline controls
  const [isIssuing, setIsIssuing] = useState(false);
  const [selectedBookId, setSelectedBookId] = useState('');
  const [inlineBookSearch, setInlineBookSearch] = useState('');
  const [diskInlineBooks, setDiskInlineBooks] = useState<Book[]>([]);
  const [selectedBorrowerId, setSelectedBorrowerId] = useState('');
  const [loanPeriodDays, setLoanPeriodDays] = useState(14);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [issueButtonState, setIssueButtonState] = useState<'idle' | 'loading' | 'success'>('idle');
  const [returningTxState, setReturningTxState] = useState<Record<string, 'loading' | 'success' | 'idle'>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 30;

  const [todayStr, setTodayStr] = useState<string>(() => getLocalTodayIso());
  const liveSettings = useSystemSettings();
  const fineRatePerDay = getEffectiveFinePerDay(liveSettings);
  const maxRenewals = Number.isFinite(Number(liveSettings.max_renewals))
    ? Number(liveSettings.max_renewals)
    : 2;

  // Shared aggregates calculation (Part 1.8)
  const sharedCounts = useMemo(() => {
    return SharedCountService.computeCounts(books, borrowers, transactions, todayStr);
  }, [books, borrowers, transactions, todayStr]);

  // Live UnlimitedStorageDriver lookup for the inline Issue form (>10,000 books)
  useEffect(() => {
    if (!isIssuing) {
      setDiskInlineBooks([]);
      return;
    }
    const q = inlineBookSearch.trim().replace(/^[*#\s]+|[*#\s]+$/g, '').trim();
    if (!q) {
      setDiskInlineBooks([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [exactHit, pageRes] = await Promise.all([
          UnlimitedStorageDriver.findBookByCodeOrId<Book>(q).catch(() => null),
          UnlimitedStorageDriver.queryPage<Book>(
            'books',
            { search: q, status: 'AVAILABLE' },
            { page: 1, offset: 0, limit: 20 }
          ).catch(() => ({ rows: [] as Book[] })),
        ]);
        if (cancelled) return;
        const merged: Book[] = [];
        const seen = new Set<string>();
        if (exactHit && exactHit.is_active !== false && (exactHit.available_quantity ?? 1) > 0) {
          seen.add(exactHit.id);
          merged.push(exactHit);
        }
        for (const r of pageRes.rows || []) {
          if (r && r.is_active !== false && (r.available_quantity ?? 1) > 0 && !seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        setDiskInlineBooks(merged);
        if (exactHit && exactHit.is_active !== false && (exactHit.available_quantity ?? 1) > 0) {
          setSelectedBookId(exactHit.id);
        }
      } catch {
        if (!cancelled) setDiskInlineBooks([]);
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isIssuing, inlineBookSearch]);

  // Active available books for issue (merges UnlimitedStorageDriver search hits + RAM page)
  const availableBooks = useMemo(() => {
    const merged: Book[] = [];
    const seen = new Set<string>();
    for (const b of diskInlineBooks) {
      if (b && b.is_active !== false && b.available_quantity > 0 && !seen.has(b.id)) {
        seen.add(b.id);
        merged.push(b);
      }
    }
    for (const b of books) {
      if (b && b.is_active !== false && b.available_quantity > 0 && !seen.has(b.id)) {
        seen.add(b.id);
        merged.push(b);
      }
    }
    return merged;
  }, [books, diskInlineBooks]);

  // Active borrowers
  const activeBorrowers = useMemo(() => {
    return borrowers.filter(b => b.is_active);
  }, [borrowers]);

  // Filtered transactions
  const filteredTxs = useMemo(() => {
    return transactions.filter(t => {
      const query = searchQuery.toLowerCase().trim();
      const matchesQuery = !query ||
        (t.book_name && t.book_name.toLowerCase().includes(query)) ||
        (t.borrower_name && t.borrower_name.toLowerCase().includes(query)) ||
        (t.barcode && t.barcode.toLowerCase().includes(query)) ||
        (t.student_id && t.student_id.toLowerCase().includes(query));

      const isReturned = t.status === 'RETURNED' || Boolean(t.return_date);
      const isOverdue = !isReturned && (t.status === 'OVERDUE' || (t.due_date && t.due_date < todayStr));
      const isActive = !isReturned && !isOverdue;

      if (statusFilter === 'ALL') return matchesQuery;
      if (statusFilter === 'OVERDUE') return matchesQuery && isOverdue;
      if (statusFilter === 'ACTIVE') return matchesQuery && isActive;
      if (statusFilter === 'RETURNED') return matchesQuery && isReturned;
      return matchesQuery;
    });
  }, [transactions, searchQuery, statusFilter, todayStr]);

  const handleCreateIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBookId) {
      const msg = 'Please select a book title with available shelf copies.';
      setIssueError(msg);
      notifyGlassToast({
        type: 'warning',
        title: 'Borrowing Policy Warning',
        message: msg,
      });
      return;
    }
    if (!selectedBorrowerId) {
      const msg = 'Please select a registered library member.';
      setIssueError(msg);
      notifyGlassToast({
        type: 'warning',
        title: 'Borrowing Policy Warning',
        message: msg,
      });
      return;
    }

    setIssueButtonState('loading');
    let pickedBook =
      availableBooks.find((b) => b.id === selectedBookId) ||
      books.find((b) => b.id === selectedBookId);
    if (!pickedBook) {
      pickedBook =
        (await UnlimitedStorageDriver.findBookByCodeOrId<Book>(selectedBookId).catch(() => null)) ||
        undefined;
    }

    const res = onIssueBook(
      selectedBookId,
      selectedBorrowerId,
      loanPeriodDays,
      pickedBook ? { bookOverride: pickedBook } : undefined
    );
    if (res && !res.success) {
      setIssueError(res.message);
      setIssueButtonState('idle');
      return;
    }

    setIssueButtonState('success');
    setSelectedBookId('');
    setInlineBookSearch('');
    setSelectedBorrowerId('');
    setIsIssuing(false);
    setIssueError(null);
    setIssueButtonState('idle');
  };

  // Immediate persistence on Return (no artificial 1,400ms delay risking unmount data loss)
  const handleReturnAction = (transactionId: string) => {
    setReturningTxState(prev => ({ ...prev, [transactionId]: 'success' }));
    onReturnBook(transactionId);
    setTimeout(() => {
      setReturningTxState(prev => {
        const next = { ...prev };
        delete next[transactionId];
        return next;
      });
    }, 350);
  };

  const handleRenewAction = (tx: Transaction) => {
    if (onRenewLoan) {
      onRenewLoan(tx.id);
      return;
    }
    const res = LibraryStorage.renewLoan(tx.id, 14);
    notifyGlassToast({
      type: res.success ? 'success' : 'warning',
      title: res.success ? 'Loan Renewed (+14 Days)' : 'Renewal Not Allowed',
      message: res.message,
      meta: tx.barcode || undefined,
    });
  };

  const handlePayFineAction = (tx: Transaction) => {
    if (onSettleFine) {
      onSettleFine(tx.id, 'PAYMENT');
      return;
    }
    const res = LibraryStorage.recordFineSettlement(tx.id, 'PAYMENT');
    notifyGlassToast({
      type: res.success ? 'success' : 'warning',
      title: res.success ? 'Fine Payment Recorded' : 'Fine Settlement',
      message: res.message,
      meta: res.entry?.receipt_no,
    });
    if (res.success && res.entry) {
      void printFineReceipt({
        receiptNo: res.entry.receipt_no,
        action: 'PAYMENT',
        amountPkr: res.entry.amount_pkr,
        borrowerName: res.entry.borrower_name,
        memberId: tx.student_id || tx.borrower_id,
        bookTitle: res.entry.book_name,
        barcode: tx.barcode || '',
        operator: res.entry.operator,
        dateTime: res.entry.created_at,
      });
    }
  };

  // Helper to calculate days overdue using deterministic local calendar dates
  const getDaysOverdue = (dueDateStr: string): number => {
    return computeOverdueDays(dueDateStr, todayStr);
  };

  // Helper for initials
  const getInitials = (name: string): string => {
    if (!name) return 'U';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  };

  // O(1) Books lookup maps by id & barcode for clean accession numbers on 50k catalogs
  const booksMap = useMemo(() => new Map(books.map(b => [b.id, b])), [books]);
  const booksByBarcodeMap = useMemo(() => {
    const m = new Map<string, Book>();
    for (const b of books) {
      if (b.barcode && !m.has(b.barcode)) m.set(b.barcode, b);
    }
    return m;
  }, [books]);

  const getLoanAccessionLabel = (tx: Transaction): string => {
    const b = booksMap.get(tx.book_id) || (tx.barcode ? booksByBarcodeMap.get(tx.barcode) : undefined);
    if (b?.accession_no) return `Acc #${b.accession_no}`;
    if (tx.barcode) return `Acc #${tx.barcode}`;
    return 'Acc #00001';
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTxs.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedTxs = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredTxs.slice(start, start + PAGE_SIZE);
  }, [filteredTxs, safePage]);

  // Four COUNT values and fractions for restyled Circulation Filter Cards
  const allLoansCount = transactions.length;
  // Shared count definition: active loans excluding overdue loans (not yet due)
  const activeLoansCount = Math.max(0, sharedCounts.activeLoans - sharedCounts.overdueLoans);
  const overdueLoansCount = sharedCounts.overdueLoans;
  const returnedLoansCount = sharedCounts.totalReturned;

  // Fraction calculations with zero-division safety (never NaN or Infinity)
  const activeFraction = allLoansCount > 0 ? activeLoansCount / allLoansCount : 0;
  const overdueFraction = allLoansCount > 0 ? overdueLoansCount / allLoansCount : 0;
  const returnedFraction = allLoansCount > 0 ? returnedLoansCount / allLoansCount : 0;

  // Stacked segments for All Loans card: active in green, overdue in danger, returned in muted blue
  const allLoansSegments = [
    { fraction: activeFraction, color: '#34D399', label: 'Active' },
    { fraction: overdueFraction, color: '#FB7185', label: 'Overdue' },
    { fraction: returnedFraction, color: '#6FA8D2', label: 'Returned' },
  ];

  // Preserved filterTabItems definition for reference and compatibility
  const filterTabItems: TabCardItem<'ALL' | 'ACTIVE' | 'OVERDUE' | 'RETURNED'>[] = [
    {
      id: 'ALL',
      label: 'All Loans',
      count: allLoansCount,
      accentColor: '#A66BC9', // purple
    },
    {
      id: 'ACTIVE',
      label: 'Active Loans',
      count: activeLoansCount,
      accentColor: '#34D399', // green
    },
    {
      id: 'OVERDUE',
      label: 'Overdue',
      count: overdueLoansCount,
      accentColor: '#FB7185', // danger
    },
    {
      id: 'RETURNED',
      label: 'Returned',
      count: returnedLoansCount,
      accentColor: '#6FA8D2', // muted-blue
    },
  ];

  // List View Columns
  const listColumns: ColumnDef<Transaction>[] = [
    {
      header: 'Accession / ID',
      width: '130px',
      cell: (tx) => (
        <span className="font-mono text-[12px] text-[#E0B450] font-bold" title={`Transaction ${tx.id} · Barcode ${tx.barcode || ''}`}>
          {getLoanAccessionLabel(tx)}
        </span>
      ),
    },
    {
      header: 'Status',
      width: '156px',
      headerClassName: 'whitespace-nowrap',
      className: 'whitespace-nowrap align-middle',
      cell: (tx) => {
        const isReturned = tx.status === 'RETURNED' || Boolean(tx.return_date);
        const isOverdue = !isReturned && (tx.status === 'OVERDUE' || (tx.due_date && tx.due_date < todayStr));
        if (isReturned) return <StatusPill label="Returned" variant="muted" dot />;
        if (isOverdue) return <StatusPill label="Overdue" variant="danger" dot />;
        return <StatusPill label="Active Loan" variant="green" dot />;
      },
    },
    {
      header: 'Book Title',
      cell: (tx) => (
        <div className="min-w-[180px]">
          <button
            type="button"
            onClick={() => onOpenBookDetails(tx.book_id)}
            className="text-[13px] font-semibold text-white hover:text-[#E0B450] text-left transition-colors cursor-pointer truncate max-w-[280px] block"
            title={tx.book_name}
            dir="auto"
          >
            {tx.book_name}
          </button>
          <span className="font-mono text-[11px] text-[#B3AABD] flex items-center gap-1 mt-0.5">
            <BarcodeIcon className="w-3 h-3 text-[#BC881B]" />
            <span>{tx.barcode}</span>
          </span>
        </div>
      ),
    },
    {
      header: 'Borrower',
      cell: (tx) => (
        <div className="flex items-center gap-2 min-w-[170px]">
          <div className="w-7 h-7 rounded-full bg-[#541A72]/30 border border-[#A66BC9]/30 text-[#C084FC] flex items-center justify-center font-bold text-[10px] shrink-0">
            {getInitials(tx.borrower_name || '')}
          </div>
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onOpenBorrowerDetails(tx.borrower_id)}
              className="text-[13px] font-semibold text-white hover:text-[#E0B450] text-left transition-colors cursor-pointer truncate max-w-[150px] block"
              title={tx.borrower_name}
              dir="auto"
            >
              {tx.borrower_name}
            </button>
            <span className="font-mono text-[11px] font-bold text-[#E0B450]">
              {tx.student_id}
            </span>
          </div>
        </div>
      ),
    },
    {
      header: 'Issued Date',
      cell: (tx) => {
        const issueTime12h = formatLocalTime12h(tx.issue_time);
        return (
          <div className="flex flex-col leading-tight">
            <span className="font-mono text-[12px] text-[#B3AABD]">
              {tx.issue_date || 'N/A'}
            </span>
            {issueTime12h && (
              <span className="font-mono text-[10.5px] text-slate-400/90 tabular-nums mt-0.5">
                {issueTime12h}
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: 'Due Date',
      cell: (tx) => {
        const isReturned = tx.status === 'RETURNED' || Boolean(tx.return_date);
        const isOverdue = !isReturned && (tx.status === 'OVERDUE' || (tx.due_date && tx.due_date < todayStr));
        const daysOverdue = isOverdue ? getDaysOverdue(tx.due_date) : 0;

        return (
          <div className="flex items-center gap-2">
            <span className={`font-mono text-[13px] ${isOverdue ? 'text-rose-400 font-bold' : 'text-white'}`}>
              {tx.due_date || 'N/A'}
            </span>
            {isOverdue && daysOverdue > 0 && (
              <StatusPill label={`${daysOverdue}d overdue`} variant="danger" />
            )}
          </div>
        );
      },
    },
    {
      header: 'Action',
      align: 'right',
      width: '185px',
      cell: (tx) => {
        const isReturned = tx.status === 'RETURNED' || Boolean(tx.return_date);
        if (isReturned) {
          const returnTime12h = formatLocalTime12h(tx.return_time || tx.returned_at);
          return (
            <div className="flex flex-col items-end leading-tight">
              <span className="text-[12px] font-mono text-[#B3AABD] flex items-center justify-end gap-1">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Returned {tx.return_date || ''}</span>
              </span>
              {returnTime12h && (
                <span className="font-mono text-[10.5px] text-slate-400/90 tabular-nums mt-0.5">
                  {returnTime12h}
                </span>
              )}
            </div>
          );
        }

        const state = returningTxState[tx.id] || 'idle';
        const fineInfo = computeLoanFine(tx, fineRatePerDay, todayStr);
        const renewalsUsed = Number(tx.renewed_count || 0);

        return (
          <div className="flex items-center justify-end gap-1.5">
            {fineInfo.outstandingPkr > 0 && (
              <Button
                type="button"
                variant="light-white"
                size="xs"
                className="border-amber-400/50 text-amber-700 dark:text-amber-300"
                onClick={() => handlePayFineAction(tx)}
                title={`Collect ${formatLibraryCurrency(fineInfo.outstandingPkr, liveSettings)} overdue fine`}
              >
                <Banknote className="w-3.5 h-3.5" strokeWidth={2} />
                <span>{formatLibraryCurrency(fineInfo.outstandingPkr, liveSettings)}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="light-white"
              size="xs"
              onClick={() => handleRenewAction(tx)}
              disabled={renewalsUsed >= maxRenewals}
              title={`Renew +14 days (${renewalsUsed}/${maxRenewals} used)`}
            >
              <RefreshCw className="w-3 h-3" strokeWidth={2} />
              <span>Renew</span>
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              onClick={() => handleReturnAction(tx.id)}
              disabled={state !== 'idle'}
              title="Return checked out volume"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Return</span>
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="w-full h-auto min-h-0 flex flex-col gap-5 px-4 sm:px-6 lg:px-8 pt-5 pb-12 overflow-visible">
      <div className="max-w-[1920px] w-full mx-auto space-y-5">

        {/* 1. Top Page Header Banner (Circulation Desk & Loan Registry) */}
        <div className="ulm-preserve-glass rounded-[24px] p-4 sm:p-5 bg-gradient-to-br from-white/60 via-white/40 to-white/25 dark:from-white/[0.08] dark:via-white/[0.035] dark:to-white/[0.015] backdrop-blur-2xl backdrop-saturate-[180%] border border-white/70 dark:border-white/[0.15] shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.65),0_10px_28px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_10px_28px_rgba(0,0,0,0.22)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#C8963E]/15 border border-[#C8963E]/40 flex items-center justify-center text-[#C8963E] shrink-0 shadow-2xs">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight truncate"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                Circulation Desk &amp; Loan Registry
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                Process campus checkouts, returns, loan renewals, and overdue records.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <DeskFlipClock onDateChange={setTodayStr} />
            <Button
              type="button"
              variant="default"
              size="default"
              onClick={() => {
                if (onOpenIssueDialog) {
                  onOpenIssueDialog();
                } else {
                  setIsIssuing(!isIssuing);
                  setIssueError(null);
                }
              }}
              title="Open Issue Book Flow"
            >
              <Plus className="w-4 h-4" strokeWidth={2} />
              <span>{isIssuing ? 'Cancel Issue' : 'Issue Book to Member'}</span>
            </Button>
          </div>
        </div>

        {/* Issue Drawer Form */}
        {isIssuing && (
          <form 
            onSubmit={handleCreateIssue}
            className="ulm-glass-modal-65 rounded-[26px] p-5 sm:p-6 space-y-4 animate-in fade-in duration-200"
          >
            <div className="flex items-center justify-between border-b border-slate-300/70 dark:border-white/12 pb-3">
              <div className="flex items-center gap-2.5 text-slate-900 dark:text-white font-bold text-sm">
                <div className="w-8 h-8 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" strokeWidth={2} />
                </div>
                <span>New Book Issue Transaction</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="hidden sm:inline-block text-[11px] font-mono text-slate-500 dark:text-[#B3AABD]">
                  Auto-updates catalog shelf availability
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    setIsIssuing(false);
                    setIssueError(null);
                  }}
                  title="Close Issue Form"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>
            </div>

            {issueError && (
              <div className="p-3 rounded-[10px] bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2 animate-in fade-in">
                <AlertCircle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0" />
                <span>{issueError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Select Book */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#E7E2EC] tracking-wide">
                  Select Book Title (Available Stock) <span className="text-[#E0B450]">*</span>
                </label>
                <input
                  type="text"
                  value={inlineBookSearch}
                  onChange={(e) => setInlineBookSearch(e.target.value)}
                  placeholder="Scan barcode, Acc #, or search catalog..."
                  className="w-full h-8 px-2.5 rounded-lg bg-white/80 dark:bg-white/[0.06] border border-slate-300/80 dark:border-white/15 text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#E0B450]"
                />
                <CustomSelect
                  value={selectedBookId}
                  onChange={(val) => setSelectedBookId(val)}
                  placeholder="-- Choose Book from Stacks --"
                  options={availableBooks.map(b => ({
                    value: b.id,
                    label: b.book_name,
                    sublabel: `${b.barcode} · ${b.author}`,
                    badge: `${b.available_quantity} Avail`
                  }))}
                  searchable
                  variant="dark"
                />
              </div>

              {/* Select Borrower */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#E7E2EC] mb-2 tracking-wide">
                  Select Borrower (Member) <span className="text-[#E0B450]">*</span>
                </label>
                <CustomSelect
                  value={selectedBorrowerId}
                  onChange={(val) => {
                    setSelectedBorrowerId(val);
                    const picked = activeBorrowers.find((b) => b.id === val);
                    if (picked) {
                      setLoanPeriodDays(getRolePolicy(picked.role, liveSettings).loan_days);
                    }
                  }}
                  placeholder="-- Choose Member / University ID --"
                  options={activeBorrowers.map(b => ({
                    value: b.id,
                    label: b.name,
                    sublabel: `${b.university_id || b.student_id} · ${b.department}`,
                    badge: b.role || 'Member'
                  }))}
                  searchable
                  variant="dark"
                />
              </div>

              {/* Loan Period */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#E7E2EC] mb-2 tracking-wide">
                  Loan Period Duration
                </label>
                <CustomSelect
                  value={loanPeriodDays}
                  onChange={(val) => setLoanPeriodDays(Number(val))}
                  options={(() => {
                    const baseOptions = [
                      { value: 7, label: '7 Days (Course Reserve)' },
                      { value: 14, label: '14 Days (Standard Loan)' },
                      { value: 21, label: '21 Days (Extended / Staff Loan)' },
                      { value: 30, label: '30 Days (Faculty / Research Loan)' },
                      { value: 60, label: '60 Days (Semester Extended Grant)' },
                    ];
                    if (!baseOptions.some((o) => o.value === loanPeriodDays)) {
                      baseOptions.unshift({
                        value: loanPeriodDays,
                        label: `${loanPeriodDays} Days (University Policy Default)`,
                      });
                    }
                    return baseOptions;
                  })()}
                  variant="dark"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-300/70 dark:border-white/12">
              <Button
                type="button"
                variant="light-white"
                size="default"
                onClick={() => {
                  setIsIssuing(false);
                  setIssueError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="default"
                size="default"
                disabled={issueButtonState !== 'idle'}
              >
                {issueButtonState === 'loading' ? (
                  <>
                    <TwinOrbit size="xs" variant="inherit" aria-hidden="true" />
                    <span>Validating &amp; Issuing...</span>
                  </>
                ) : issueButtonState === 'success' ? (
                  <>
                    <Check className="w-4 h-4" strokeWidth={2} />
                    <span>Loan Issued!</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" strokeWidth={2} />
                    <span>Confirm &amp; Issue Loan</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {/* 2. Top 4 Frosted Loan Metric Stat Cards — Exact Match to Books Catalog (No Dashed Lines) */}
        <div
          role="tablist"
          aria-label="Circulation desk loan status filters"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5"
          style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
        >
          {/* Card 1: ALL LOANS */}
          <LiquidGlassCard
            borderRadius="22px"
            blurIntensity="xl"
            onClick={() => setStatusFilter('ALL')}
            style={{ animationDelay: '0ms' }}
            className={`ulm-stagger-card ulm-card-hover p-4 flex flex-col justify-between gap-2 cursor-pointer transition-all ${
              statusFilter === 'ALL'
                ? 'border-[#FFD147]/70 ring-1 ring-[#FFD147]/45'
                : 'hover:border-[#FFD147]/55'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                All Loans
              </span>
              <div className="w-7 h-7 rounded-full bg-purple-500/15 border border-purple-400/30 flex items-center justify-center text-purple-600 dark:text-purple-300 shrink-0">
                <ArrowLeftRight className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className="text-[26px] font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={allLoansCount} />
              </span>
              <span className="text-[11px] italic font-medium text-slate-500 dark:text-slate-300/80 pr-1">
                total loans
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
              Active {activeLoansCount}, overdue {overdueLoansCount}, returned {returnedLoansCount} of {allLoansCount}
            </div>
          </LiquidGlassCard>

          {/* Card 2: ACTIVE LOANS */}
          <LiquidGlassCard
            borderRadius="22px"
            blurIntensity="xl"
            onClick={() => setStatusFilter('ACTIVE')}
            style={{ animationDelay: '45ms' }}
            className={`ulm-stagger-card ulm-card-hover p-4 flex flex-col justify-between gap-2 cursor-pointer transition-all ${
              statusFilter === 'ACTIVE'
                ? 'border-[#FFD147]/70 ring-1 ring-[#FFD147]/45'
                : 'hover:border-[#FFD147]/55'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                Active Loans
              </span>
              <div className="w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-600 dark:text-emerald-300 shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className="text-[26px] font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={activeLoansCount} />
              </span>
              <span className="text-[11px] italic font-medium text-slate-500 dark:text-slate-300/80 pr-1">
                not yet due
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
              {activeLoansCount} / {allLoansCount} active loans (not yet due)
            </div>
          </LiquidGlassCard>

          {/* Card 3: OVERDUE */}
          <LiquidGlassCard
            borderRadius="22px"
            blurIntensity="xl"
            onClick={() => setStatusFilter('OVERDUE')}
            style={{ animationDelay: '90ms' }}
            className={`ulm-stagger-card ulm-card-hover p-4 flex flex-col justify-between gap-2 cursor-pointer transition-all ${
              statusFilter === 'OVERDUE'
                ? 'border-[#FFD147]/70 ring-1 ring-[#FFD147]/45'
                : 'hover:border-[#FFD147]/55'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                Overdue
              </span>
              <div className="w-7 h-7 rounded-full bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-600 dark:text-rose-300 shrink-0">
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className="text-[26px] font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={overdueLoansCount} />
              </span>
              <span className="text-[11px] italic font-medium text-slate-500 dark:text-slate-300/80 pr-1">
                {overdueLoansCount === 0 ? 'none overdue' : 'past due date'}
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
              {overdueLoansCount} / {allLoansCount} loans overdue
            </div>
          </LiquidGlassCard>

          {/* Card 4: RETURNED */}
          <LiquidGlassCard
            borderRadius="22px"
            blurIntensity="xl"
            onClick={() => setStatusFilter('RETURNED')}
            style={{ animationDelay: '135ms' }}
            className={`ulm-stagger-card ulm-card-hover p-4 flex flex-col justify-between gap-2 cursor-pointer transition-all ${
              statusFilter === 'RETURNED'
                ? 'border-[#FFD147]/70 ring-1 ring-[#FFD147]/45'
                : 'hover:border-[#FFD147]/55'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                Returned
              </span>
              <div className="w-7 h-7 rounded-full bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-600 dark:text-sky-300 shrink-0">
                <RotateCcw className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className="text-[26px] font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={returnedLoansCount} />
              </span>
              <span className="text-[11px] italic font-medium text-slate-500 dark:text-slate-300/80 pr-1">
                completed
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
              {returnedLoansCount} / {allLoansCount} loans completed
            </div>
          </LiquidGlassCard>
        </div>

        {/* 3. Single-Row Frosted Search & View Switcher Toolbar (Fixes <Search /> Overlap & Empty Row) */}
        <LiquidGlassCard borderRadius="22px" blurIntensity="xl" className="p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Search Input with Proper pl-9 Icon Spacing */}
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none" />
              <input
                type="search"
                name="library_circulation_filter_nofill"
                autoComplete="new-password"
                data-lpignore="true"
                data-form-type="other"
                spellCheck={false}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by student, University ID, book title, or barcode..."
                className="w-full h-9 pl-9 pr-16 rounded-xl bg-white/55 dark:bg-white/[0.05] border border-slate-300/70 dark:border-white/10 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#FFD147]/75 transition-all"
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[10px] font-mono text-slate-400 dark:text-slate-500 bg-slate-200/60 dark:bg-white/[0.06] border border-slate-300/50 dark:border-white/10 pointer-events-none">
                Ctrl + K
              </span>
            </div>

            {/* View Switcher Pills (Same Row — No Empty Second Line) */}
            <div
              ref={viewSwitcherRef}
              className="relative isolate inline-flex items-center rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] p-1 border border-slate-300/60 dark:border-white/10 gap-1 shrink-0"
            >
              <LiquidPillOverlay
                containerRef={viewSwitcherRef}
                itemRefs={viewItemRefs}
                activeKey={viewMode}
                axis="x"
                variant="purple-pill"
                triggerTick={animTick}
              />
              <button
                ref={(el) => {
                  viewItemRefs.current['grid'] = el;
                }}
                type="button"
                onClick={() => handleSelectViewMode('grid')}
                data-liquid-active={viewMode === 'grid' ? 'true' : undefined}
                className={`relative z-10 h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'grid'
                    ? '!text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-white/10'
                }`}
              >
                <span
                  className="ulm-nv-ico"
                  key={viewMode === 'grid' ? animTick : 0}
                  data-fx={viewMode === 'grid' ? iconFxForMode('grid') : undefined}
                >
                  <LayoutGrid className={`w-3.5 h-3.5 ${viewMode === 'grid' ? '!text-white' : ''}`} />
                </span>
                <span className={viewMode === 'grid' ? '!text-white' : ''}>Grid View</span>
              </button>
              <button
                ref={(el) => {
                  viewItemRefs.current['list'] = el;
                }}
                type="button"
                onClick={() => handleSelectViewMode('list')}
                data-liquid-active={viewMode === 'list' ? 'true' : undefined}
                className={`relative z-10 h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'list'
                    ? '!text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-white/10'
                }`}
              >
                <span
                  className="ulm-nv-ico"
                  key={viewMode === 'list' ? animTick : 0}
                  data-fx={viewMode === 'list' ? iconFxForMode('list') : undefined}
                >
                  <List className={`w-3.5 h-3.5 ${viewMode === 'list' ? '!text-white' : ''}`} />
                </span>
                <span className={viewMode === 'list' ? '!text-white' : ''}>List View</span>
              </button>
            </div>
          </div>
        </LiquidGlassCard>

        {/* 4. Transactions Display (Grid or List View) */}
        <div key={viewMode} className="ulm-page-enter">
        {filteredTxs.length === 0 ? (
          <div className="ulm-preserve-glass rounded-[22px] bg-gradient-to-br from-white/55 via-white/35 to-white/20 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl border border-white/65 dark:border-white/[0.14] p-12 text-center text-slate-600 dark:text-[#B3AABD] space-y-3 shadow-sm">
            <ArrowRightLeft className="w-12 h-12 mx-auto text-slate-400 dark:text-[#6F6879]" />
            <h4 className="text-base font-semibold text-slate-900 dark:text-white">No circulation records found</h4>
            <p className="text-xs text-slate-500 dark:text-[#B3AABD] max-w-md mx-auto">
              No active or past loans match your current search query and status filter.
            </p>
            <Button
              type="button"
              variant="light-white"
              size="sm"
              onClick={() => { setSearchQuery(''); setStatusFilter('ALL'); }}
            >
              Reset Circulation Filters
            </Button>
          </div>
        ) : viewMode === 'grid' ? (
          /* Loan Grid Cards with Frosted Crystal Liquid-Glass & Architectural Status Micro-Tags */
          <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4">
            {paginatedTxs.map((tx, idx) => {
              const isReturned = tx.status === 'RETURNED' || Boolean(tx.return_date);
              const isOverdue = !isReturned && (tx.status === 'OVERDUE' || (tx.due_date && tx.due_date < todayStr));
              const isActiveLoan = !isReturned && !isOverdue;
              const daysOverdue = isOverdue ? getDaysOverdue(tx.due_date) : 0;
              const fineInfo = computeLoanFine(tx, fineRatePerDay, todayStr);
              const renewalsUsed = Number(tx.renewed_count || 0);
              const returnState = returningTxState[tx.id] || 'idle';

              const issueTime12h = formatLocalTime12h(tx.issue_time);
              const returnTime12h = formatLocalTime12h(tx.return_time || tx.returned_at);

              // 4px left status bar color
              const statusColor = isReturned ? '#6F6879' : isOverdue ? '#FB7185' : '#34D399';

              return (
                <div
                  key={tx.id}
                  className="ulm-stagger-card ulm-card-hover ulm-preserve-glass relative overflow-hidden rounded-[22px] pl-5 pr-4 py-4 bg-gradient-to-br from-white/55 via-white/35 to-white/20 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[175%] border border-white/65 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.45),0_8px_24px_rgba(0,0,0,0.16)] hover:border-[#FFD147]/55 transition-all flex flex-col justify-between gap-3 min-h-[260px]"
                  style={{ animationDelay: `${Math.min(idx, 11) * 28}ms` }}
                >
                  {/* 4px status bar on the left edge */}
                  <div 
                    className="absolute left-0 top-0 bottom-0 w-[4px]" 
                    style={{ backgroundColor: statusColor }} 
                  />

                  {/* Row 1: Accession Number + Issue Date + Architectural Status Micro-Tag */}
                  <div className="flex items-center justify-between gap-2.5 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="font-mono text-[12px] font-bold text-[#BC881B] dark:text-[#E0B450] bg-[#BC881B]/15 px-2.5 py-0.5 rounded-[6px] border border-[#BC881B]/30 whitespace-nowrap shrink-0"
                        title={`Transaction ${tx.id} · Barcode ${tx.barcode || ''}`}
                      >
                        {getLoanAccessionLabel(tx)}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {tx.issue_date ? `Issued ${tx.issue_date}${issueTime12h ? ` · ${issueTime12h}` : ''}` : ''}
                      </span>
                    </div>
                    <div className="shrink-0">
                      {isActiveLoan ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-300/70 dark:border-white/[0.10]">
                          <span className="w-1.5 h-1.5 rounded-[1.5px] bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.75)] shrink-0" />
                          <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200">
                            Active Loan
                          </span>
                        </span>
                      ) : isOverdue ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-400/40">
                          <span className="w-1.5 h-1.5 rounded-[1.5px] bg-rose-500 shadow-[0_0_5px_rgba(244,63,94,0.75)] shrink-0" />
                          <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-rose-700 dark:text-rose-300">
                            Overdue
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900/[0.03] dark:bg-white/[0.03] border border-slate-300/50 dark:border-white/[0.08]">
                          <span className="w-1.5 h-1.5 rounded-[1.5px] bg-slate-400 dark:bg-slate-500 shrink-0" />
                          <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                            Returned
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Title & Barcode */}
                  <div className="space-y-1">
                    <h3
                      onClick={() => onOpenBookDetails(tx.book_id)}
                      className="text-[15px] font-semibold text-slate-900 dark:text-white hover:text-[#BC881B] dark:hover:text-[#E0B450] cursor-pointer transition-colors line-clamp-2 leading-snug"
                      title={tx.book_name}
                      dir="auto"
                    >
                      {tx.book_name}
                    </h3>
                    <div className="flex items-center gap-1.5 text-[12px] font-mono text-slate-600 dark:text-[#B3AABD]">
                      <BarcodeIcon className="w-3.5 h-3.5 text-[#BC881B] shrink-0" />
                      <span>{tx.barcode}</span>
                    </div>
                  </div>

                  {/* Borrower Row: 38px avatar, name, and gold university ID chip */}
                  <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-slate-300/60 dark:border-white/10 flex-wrap">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-[38px] h-[38px] rounded-full bg-[#541A72]/20 border border-[#A66BC9]/30 text-[#7E22CE] dark:text-[#C084FC] flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                        {getInitials(tx.borrower_name || '')}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span
                          onClick={() => onOpenBorrowerDetails(tx.borrower_id)}
                          className="text-[14px] font-semibold text-slate-900 dark:text-white hover:text-[#BC881B] dark:hover:text-[#E0B450] cursor-pointer transition-colors block truncate"
                          title={tx.borrower_name}
                          dir="auto"
                        >
                          {tx.borrower_name}
                        </span>
                      </div>
                    </div>

                    <span className="px-2.5 py-0.5 rounded-[6px] text-[11px] font-mono font-bold bg-[rgba(188,136,27,0.14)] text-amber-800 dark:text-[#E0B450] border border-[#BC881B]/35 shrink-0 whitespace-nowrap">
                      {tx.student_id}
                    </span>
                  </div>

                  {/* Dates Row: 2 columns with calendar icons */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-300/60 dark:border-white/10 text-xs">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-[0.06em] text-slate-500 dark:text-[#B3AABD] flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400 dark:text-[#B3AABD]" />
                        <span>ISSUED</span>
                      </span>
                      <p className="font-mono text-[14px] text-slate-900 dark:text-white mt-0.5 leading-tight">
                        {tx.issue_date || 'N/A'}
                      </p>
                      {issueTime12h && (
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {issueTime12h}
                        </p>
                      )}
                    </div>

                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-[0.06em] text-slate-500 dark:text-[#B3AABD] flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400 dark:text-[#B3AABD]" />
                        <span>DUE DATE</span>
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                        <span className={`font-mono text-[14px] ${isOverdue ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-slate-900 dark:text-white'}`}>
                          {tx.due_date || 'N/A'}
                        </span>
                        {isOverdue && daysOverdue > 0 && (
                          <StatusPill label={`${daysOverdue}d overdue`} variant="danger" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Footer Actions: Return, Renew (+14d), and Settle Fine */}
                  <div className="pt-2 space-y-1.5">
                    {isReturned ? (
                      <div className="flex items-center justify-center gap-2 py-2 text-[12px] font-mono text-slate-500 dark:text-[#B3AABD] border-t border-slate-300/60 dark:border-white/10 tabular-nums">
                        <Check className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
                        <span>
                          Returned {tx.return_date || tx.issue_date}
                          {returnTime12h ? ` · ${returnTime12h}` : ''}
                        </span>
                      </div>
                    ) : (
                      <>
                        {fineInfo.outstandingPkr > 0 && (
                          <Button
                            type="button"
                            variant="light-white"
                            size="sm"
                            className="w-full border-amber-500/45 text-amber-800 dark:text-amber-300"
                            onClick={() => handlePayFineAction(tx)}
                          >
                            <Banknote className="w-3.5 h-3.5" strokeWidth={2} />
                            <span>
                              Settle Overdue Fine ({formatLibraryCurrency(fineInfo.outstandingPkr, liveSettings)})
                            </span>
                          </Button>
                        )}
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="light-white"
                            size="sm"
                            onClick={() => handleRenewAction(tx)}
                            disabled={renewalsUsed >= maxRenewals}
                            title={`Extend due date by 14 days (${renewalsUsed}/${maxRenewals} renewals used)`}
                          >
                            <RefreshCw className="w-3.5 h-3.5" strokeWidth={2} />
                            <span>+14d</span>
                          </Button>
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            className="flex-1"
                            onClick={() => handleReturnAction(tx.id)}
                            disabled={returnState !== 'idle'}
                          >
                            <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
                            <span>Return Book</span>
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* List View (48px rows, status pills, due date and days overdue, Renew & Return buttons) */
          <DataTable
            data={paginatedTxs}
            columns={listColumns}
            keyExtractor={(tx) => tx.id}
            rowHeightClass="min-h-[48px]"
          />
        )}

        {/* Pagination Bar for Large Circulation Histories */}
        {filteredTxs.length > PAGE_SIZE && (
          <div className="mt-4 flex items-center justify-between px-4 py-2.5 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-white/60 dark:border-white/10 text-xs">
            <span className="text-slate-600 dark:text-slate-300 font-medium">
              Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredTxs.length)} of {filteredTxs.length.toLocaleString()} loans
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="light-white"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Prev</span>
              </Button>
              <span className="font-mono font-bold text-slate-800 dark:text-white px-2">
                {safePage} / {totalPages}
              </span>
              <Button
                type="button"
                variant="light-white"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
              </Button>
            </div>
          </div>
        )}
        </div>

      </div>
    </div>
  );
};

export default CirculationDeskView;
