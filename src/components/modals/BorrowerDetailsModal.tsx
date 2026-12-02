import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  User, 
  GraduationCap, 
  Phone, 
  Mail, 
  BookOpen, 
  RotateCcw, 
  AlertTriangle, 
  CheckCircle2, 
  Barcode as BarcodeIcon, 
  Printer, 
  Edit3, 
  Coins, 
  FileText, 
  Clock, 
  ShieldAlert, 
  PlusCircle,
  MapPin,
  Calendar,
  RefreshCw,
  Banknote,
  Award,
  ShieldCheck
} from 'lucide-react';
import { Borrower, Transaction } from '../../types/library';
import { LibraryStorage } from '../../services/storage';
import {
  getActiveUniversityLogo,
  useInstitutionalIdentity,
  useSystemSettings,
} from '../../utils/themeTransition';
import {
  getLocalDateTimeIso,
  computeLoanFine,
  formatLibraryCurrency,
  formatLocalTime12h,
  formatLocalDateTimeDisplay,
  getEffectiveFinePerDay,
  getEffectiveMaxUnpaidFine,
} from '../../utils/circulationRules';
import { useLocalTodayIso } from '../../hooks/useLiveLocalClock';
import { printFineReceipt, printClearanceCertificate } from '../../services/printAndPdfEngine';
import { AdminPinModal } from './AdminPinModal';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';

interface BorrowerDetailsModalProps {
  borrower: Borrower | null;
  transactions: Transaction[];
  isOpen: boolean;
  onClose: () => void;
  onReturnLoan: (transactionId: string) => void;
  onRenewLoan?: (transactionId: string) => void;
  onSettleFine?: (transactionId: string, action: 'PAYMENT' | 'WAIVER') => void;
  onOpenBookDetails: (bookId: string) => void;
  onEditBorrower?: (borrower: Borrower) => void;
  onIssueBook?: (borrower: Borrower) => void;
  onPrintCard?: (borrower: Borrower) => void;
  onToggleStatus?: (borrower: Borrower) => void;
}

export const BorrowerDetailsModal: React.FC<BorrowerDetailsModalProps> = ({
  borrower,
  transactions,
  isOpen,
  onClose,
  onReturnLoan,
  onRenewLoan,
  onSettleFine,
  onOpenBookDetails,
  onEditBorrower,
  onIssueBook,
  onPrintCard,
  onToggleStatus,
}) => {
  const identity = useInstitutionalIdentity();
  const settings = useSystemSettings();
  const activeLogoSrc = getActiveUniversityLogo(identity);
  const [activeTab, setActiveTab] = useState<'current' | 'history' | 'fines' | 'notes'>('current');
  const [ledgerRefreshTick, setLedgerRefreshTick] = useState(0);
  const [pendingWaiveTxId, setPendingWaiveTxId] = useState<string | null>(null);
  const todayStr = useLocalTodayIso();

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

  if (!isOpen || !borrower) return null;

  const uid = borrower.university_id || borrower.student_id;
  const borrowerTxs = transactions.filter(t => t.borrower_id === borrower.id);
  const activeLoans = borrowerTxs.filter(t => String(t.status || '').toUpperCase() !== 'RETURNED' && !t.return_date);
  const pastLoans = borrowerTxs.filter(t => String(t.status || '').toUpperCase() === 'RETURNED' || Boolean(t.return_date));

  // Fine calculations via unified circulationRules engine
  const fineRate = getEffectiveFinePerDay(settings);
  const maxFineLimit = getEffectiveMaxUnpaidFine(settings);
  const maxRenewals = Number.isFinite(Number(settings.max_renewals)) ? Math.max(0, Number(settings.max_renewals)) : 2;
  const adminPinHash = settings.admin_pin_hash || '';

  let totalUnpaidFine = 0;
  const activeLoansWithFine = activeLoans.map(loan => {
    const fine = computeLoanFine(loan, fineRate, todayStr);
    const isOverdue = fine.overdueDays > 0;
    totalUnpaidFine += fine.outstandingPkr;
    return {
      ...loan,
      isOverdue,
      daysOverdue: fine.overdueDays,
      fineDue: fine.outstandingPkr,
      fineBreakdown: fine,
    };
  });

  // Also include any unsettled returned fines
  const unsettledReturnedLoans = pastLoans
    .map(loan => ({ loan, fine: computeLoanFine(loan, fineRate, todayStr) }))
    .filter(item => item.fine.outstandingPkr > 0);
  for (const item of unsettledReturnedLoans) {
    totalUnpaidFine += item.fine.outstandingPkr;
  }

  // Fine ledger history for this borrower
  void ledgerRefreshTick;
  const borrowerFineLedger = LibraryStorage.getFineLedger().filter(e => e.borrower_id === borrower.id);
  const isClearForCertificate = activeLoans.length === 0 && totalUnpaidFine === 0;

  const handleRenewClick = (loanId: string) => {
    if (onRenewLoan) {
      onRenewLoan(loanId);
      setLedgerRefreshTick(t => t + 1);
      return;
    }
    const res = LibraryStorage.renewLoan(loanId, 14);
    notifyGlassToast({
      type: res.success ? 'success' : 'warning',
      title: res.success ? 'Loan Renewed (+14 Days)' : 'Renewal Not Allowed',
      message: res.message,
    });
    setLedgerRefreshTick(t => t + 1);
  };

  const executeFineSettlement = async (txId: string, action: 'PAYMENT' | 'WAIVER') => {
    if (onSettleFine) {
      onSettleFine(txId, action);
      setLedgerRefreshTick(t => t + 1);
      return;
    }
    const res = LibraryStorage.recordFineSettlement(txId, action);
    if (res.success && res.entry) {
      notifyGlassToast({
        type: 'success',
        title: action === 'WAIVER' ? 'Fine Waived' : 'Fine Payment Recorded',
        message: res.message,
      });
      setLedgerRefreshTick(t => t + 1);
      await printFineReceipt({
        receiptNo: res.entry.receipt_no,
        action: res.entry.action,
        amountPkr: res.entry.amount_pkr,
        borrowerName: res.entry.borrower_name,
        memberId: uid,
        bookTitle: res.entry.book_name,
        barcode: res.transaction?.barcode || '',
        operator: res.entry.operator,
        dateTime: res.entry.created_at,
        note: res.entry.note,
      });
    } else {
      notifyGlassToast({
        type: 'warning',
        title: 'Settlement Notice',
        message: res.message,
      });
    }
  };

  const handleRequestWaiveFine = (txId: string) => {
    if (adminPinHash) {
      setPendingWaiveTxId(txId);
    } else {
      void executeFineSettlement(txId, 'WAIVER');
    }
  };

  const handlePrintClearance = async () => {
    const certNo = `CLR-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
    await printClearanceCertificate({
      certificateNo: certNo,
      memberName: borrower.name,
      fatherName: (borrower as any).father_name || undefined,
      memberId: uid,
      role: borrower.role,
      department: borrower.department,
      program: borrower.program,
      session: borrower.session,
      totalReturnedLoans: pastLoans.length,
      operator: LibraryStorage.getOperatorName(),
      issuedDate: getLocalDateTimeIso(),
    });
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div 
      className="ulm-glass-backdrop fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-2xl rounded-[26px] overflow-hidden flex flex-col max-h-[90vh] text-slate-900 dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0 p-1 overflow-hidden">
              <img
                src={activeLogoSrc}
                alt={identity.universityName || 'University Logo'}
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white font-cinzel leading-tight">
                Institutional Member Detail Dossier
              </h3>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                {identity.libraryDepartmentName || 'Central Campus Library'} Ledger · Real-Time Account Verification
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

        {/* Member Profile Banner */}
        <div className="relative overflow-hidden p-6 border-b border-slate-200/80 dark:border-white/[0.10] bg-slate-50/70 dark:bg-white/[0.025] flex flex-wrap items-center justify-between gap-4">
          <img
            src={activeLogoSrc}
            alt=""
            aria-hidden="true"
            className="pointer-events-none select-none absolute right-6 top-1/2 -translate-y-1/2 w-28 h-28 object-contain opacity-[0.07] z-0"
          />
          <div className="relative z-10 flex items-center gap-4 min-w-0">
            {borrower.photo_url || borrower.photo_path ? (
              <img
                src={borrower.photo_url || borrower.photo_path}
                alt={borrower.name}
                className="w-16 h-16 rounded-2xl object-cover border-2 border-amber-500/50 shadow-md shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-amber-500/[0.14] border-2 border-amber-500/40 flex items-center justify-center text-amber-700 dark:text-[#FFD147] font-cinzel font-black text-2xl shrink-0">
                {borrower.name.charAt(0)}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white font-['Plus_Jakarta_Sans'] truncate">
                  {borrower.name}
                </h2>
                {borrower.name_urdu && (
                  <span
                    dir="rtl"
                    className="font-urdu text-amber-700 dark:text-[#FFD147] font-bold text-base mr-1 leading-none"
                    style={{ fontFamily: 'var(--font-urdu)' }}
                  >
                    {borrower.name_urdu}
                  </span>
                )}
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase tracking-wider ${
                  borrower.role === 'Faculty'
                    ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/40'
                    : borrower.role === 'Staff'
                    ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/20 dark:text-teal-300 dark:border-teal-500/40'
                    : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40'
                }`}>
                  {borrower.role}
                </span>

                <span className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase tracking-wider ${
                  borrower.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/12 dark:text-emerald-400 dark:border-emerald-500/30'
                    : borrower.status === 'suspended'
                    ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/12 dark:text-rose-400 dark:border-rose-500/30'
                    : 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-white/[0.08] dark:text-slate-300 dark:border-white/[0.15]'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-[1.5px] ${
                    borrower.status === 'active' ? 'bg-emerald-500' : borrower.status === 'suspended' ? 'bg-rose-500' : 'bg-slate-400'
                  }`} />
                  {borrower.status}
                </span>

                {borrower.blood_group && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 font-mono">
                    Blood: {borrower.blood_group}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                <span className="text-xs font-mono text-amber-700 dark:text-[#FFD147] font-semibold tracking-wide">
                  {uid}
                </span>
                {borrower.roll_number && (
                  <span className="text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white/80 dark:bg-white/[0.06] px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-white/[0.10]">
                    Roll: {borrower.roll_number}
                  </span>
                )}
                {borrower.employee_no && (
                  <span className="text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white/80 dark:bg-white/[0.06] px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-white/[0.10]">
                    Emp: {borrower.employee_no}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-[#B3AABD] mt-1 flex-wrap">
                <span className="flex items-center gap-1">
                  <GraduationCap className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{borrower.department}</span>
                </span>
                <span>•</span>
                <span>
                  {borrower.role === 'Student'
                    ? `${borrower.degree_level ? borrower.degree_level + ' ' : ''}${borrower.program || 'Student'} (${borrower.session || 'Class'}${borrower.study_mode ? ` · ${borrower.study_mode}` : ''}) · Sem ${borrower.semester || 1}`
                    : (borrower.designation || borrower.role)}
                </span>
              </div>
            </div>
          </div>

          {/* Quick Metrics */}
          <div className="flex items-center gap-2.5 text-right relative z-10">
            <div className="px-3 py-2 rounded-xl bg-white/80 dark:bg-white/[0.05] border border-slate-200/85 dark:border-white/[0.12]">
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#B3AABD] block uppercase">Quota Limit</span>
              <span className="text-xs font-mono font-bold text-slate-900 dark:text-white">
                {activeLoans.length} / {borrower.borrow_limit} Books
              </span>
            </div>

            <div className="px-3 py-2 rounded-xl bg-white/80 dark:bg-white/[0.05] border border-slate-200/85 dark:border-white/[0.12]">
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#B3AABD] block uppercase">Unpaid Fines</span>
              <span className={`text-xs font-mono font-bold ${totalUnpaidFine > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {formatLibraryCurrency(totalUnpaidFine, settings)}
              </span>
            </div>
          </div>
        </div>

        {/* Contact Strip */}
        <div className="px-6 py-2.5 bg-white/60 dark:bg-white/[0.02] border-b border-slate-200/80 dark:border-white/[0.08] flex flex-wrap items-center justify-between text-xs text-slate-600 dark:text-[#B3AABD] gap-3">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="flex items-center gap-1.5 font-mono text-slate-800 dark:text-slate-200">
              <Phone className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>{borrower.phone}</span>
            </span>
            {borrower.email && (
              <span className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                <Mail className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>{borrower.email}</span>
              </span>
            )}
            {borrower.address && (
              <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 truncate max-w-xs">
                <MapPin className="w-3.5 h-3.5 text-slate-500" />
                <span className="truncate">{borrower.address}</span>
              </span>
            )}
          </div>

          <div className="text-[11px] font-mono text-slate-500 dark:text-[#B3AABD] flex items-center gap-2">
            <span>Joined: {borrower.joined_date}</span>
            {borrower.valid_until && <span>· Valid: {borrower.valid_until}</span>}
          </div>
        </div>

        {/* Segmented Tabs Navigation */}
        <div className="px-6 pt-3 bg-slate-100/60 dark:bg-white/[0.02] border-b border-slate-200/80 dark:border-white/[0.10] flex items-center gap-2 overflow-x-auto">
          {[
            { id: 'current', label: `Current Loans (${activeLoans.length})`, icon: BookOpen },
            { id: 'history', label: `Loan History (${pastLoans.length})`, icon: Clock },
            { id: 'fines', label: `Fines & Ledger`, icon: Coins },
            { id: 'notes', label: `Notes & Details`, icon: FileText },
          ].map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`py-2 px-3 rounded-t-xl text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'border-[#BC881B] text-amber-800 dark:text-[#FFD147] bg-amber-500/12 font-bold'
                    : 'border-transparent text-slate-600 dark:text-[#B3AABD] hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/[0.05]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Panels */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1">
          {/* TAB 1: CURRENT LOANS */}
          {activeTab === 'current' && (
            <div className="space-y-3">
              {activeLoansWithFine.length === 0 ? (
                <div className="p-8 rounded-2xl bg-white/70 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.10] text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">No Active Borrowed Books</h4>
                  <p className="text-xs text-slate-600 dark:text-[#B3AABD] max-w-sm mx-auto">
                    Borrower account is in good standing with full circulation quota available.
                  </p>
                </div>
              ) : (
                activeLoansWithFine.map((loan) => (
                  <div
                    key={loan.id}
                    className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
                      loan.isOverdue
                        ? 'bg-rose-50 dark:bg-rose-950/25 border-rose-300 dark:border-rose-500/40'
                        : 'bg-white/75 dark:bg-white/[0.03] border-slate-200/85 dark:border-white/[0.10]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <button
                        onClick={() => onOpenBookDetails(loan.book_id)}
                        className="font-bold text-sm text-slate-900 dark:text-white hover:text-amber-700 dark:hover:text-[#FFD147] text-left block truncate transition-colors cursor-pointer"
                      >
                        {loan.book_name}
                      </button>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-[#B3AABD] mt-0.5 flex flex-wrap items-center gap-2 tabular-nums">
                        <BarcodeIcon className="w-3 h-3 text-slate-400" />
                        <span>{loan.barcode}</span>
                        <span>·</span>
                        <span>
                          Issued: {loan.issue_date}
                          {formatLocalTime12h(loan.issue_time) ? ` · ${formatLocalTime12h(loan.issue_time)}` : ''}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-right mr-1">
                        <span className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#B3AABD] block">Due Date</span>
                        <span className={`font-mono font-bold ${loan.isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'}`}>
                          {loan.due_date}
                        </span>
                        {loan.isOverdue && (
                          <span className="text-[10px] font-mono text-rose-600 dark:text-rose-400 block font-semibold">
                            {loan.daysOverdue}d overdue · Fine {formatLibraryCurrency(loan.fineDue, settings)}
                          </span>
                        )}
                        {(loan.renewed_count ?? 0) > 0 && (
                          <span className="text-[10px] font-mono text-sky-600 dark:text-sky-400 block">
                            Renewed {loan.renewed_count}/{maxRenewals}
                          </span>
                        )}
                      </div>

                      {!loan.isOverdue && (loan.renewed_count ?? 0) < maxRenewals && (
                        <Button
                          type="button"
                          variant="light-white"
                          size="xs"
                          onClick={() => handleRenewClick(loan.id)}
                          title="Extend loan due date by 14 days"
                        >
                          <RefreshCw className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>Renew +14d</span>
                        </Button>
                      )}

                      {loan.fineDue > 0 && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          onClick={() => void executeFineSettlement(loan.id, 'PAYMENT')}
                          title="Collect fine and print official receipt"
                        >
                          <Banknote className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>Pay Fine</span>
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        onClick={() => onReturnLoan(loan.id)}
                      >
                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
                        <span>Return Copy</span>
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 2: HISTORY */}
          {activeTab === 'history' && (
            <div className="space-y-2">
              {pastLoans.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#B3AABD] italic p-6 rounded-2xl bg-white/70 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.10] text-center">
                  No historical loan transactions recorded for this member yet.
                </p>
              ) : (
                pastLoans.map((loan) => {
                  const issueTime12h = formatLocalTime12h(loan.issue_time);
                  const returnTime12h = formatLocalTime12h(loan.return_time || loan.returned_at);
                  return (
                    <div
                      key={loan.id}
                      className="p-3 rounded-xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 font-mono"
                    >
                      <div className="truncate mr-3">
                        <span className="text-slate-900 dark:text-white font-medium block truncate">{loan.book_name}</span>
                        <span className="text-[10px] text-slate-500 dark:text-[#B3AABD] tabular-nums">
                          {loan.barcode} · Issued {loan.issue_date}{issueTime12h ? ` · ${issueTime12h}` : ''}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold block">
                          Returned {loan.return_date || '-'}
                        </span>
                        {returnTime12h && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums block">
                            {returnTime12h}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 3: FINES & LEDGER */}
          {activeTab === 'fines' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] space-y-1">
                  <span className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#B3AABD] block font-semibold">
                    Current Outstanding Fine
                  </span>
                  <p className={`text-xl font-mono font-bold ${totalUnpaidFine > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {formatLibraryCurrency(totalUnpaidFine, settings)}
                  </p>
                  <p className="text-[10.5px] text-slate-500 dark:text-[#B3AABD] font-mono">
                    Rate: {formatLibraryCurrency(fineRate, settings)} / day per overdue book
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] space-y-1">
                  <span className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#B3AABD] block font-semibold">
                    Account Clearance Status
                  </span>
                  <p className={`text-xl font-bold ${totalUnpaidFine > maxFineLimit ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {totalUnpaidFine > maxFineLimit ? `Blocked (> ${formatLibraryCurrency(maxFineLimit, settings)})` : 'Clear (Within Limits)'}
                  </p>
                  <p className="text-[10.5px] text-slate-500 dark:text-[#B3AABD] font-mono">
                    Max threshold before blocking: {formatLibraryCurrency(maxFineLimit, settings)}
                  </p>
                </div>
              </div>

              {/* Outstanding Overdue Items with Collect / Waive Buttons */}
              {totalUnpaidFine > 0 ? (
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Outstanding Overdue Fines — Collect or Waive</span>
                  </div>
                  {[
                    ...activeLoansWithFine
                      .filter(l => l.fineDue > 0)
                      .map(l => ({ id: l.id, book_name: l.book_name, barcode: l.barcode, daysOverdue: l.daysOverdue, amount: l.fineDue })),
                    ...unsettledReturnedLoans.map(item => ({
                      id: item.loan.id,
                      book_name: item.loan.book_name,
                      barcode: item.loan.barcode,
                      daysOverdue: item.fine.overdueDays,
                      amount: item.fine.outstandingPkr,
                    })),
                  ].map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/25 border border-amber-300/70 dark:border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">{item.book_name}</p>
                        <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                          {item.barcode} · {item.daysOverdue}d overdue · <strong className="text-rose-600 dark:text-rose-400">{formatLibraryCurrency(item.amount, settings)}</strong>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="default"
                          size="xs"
                          onClick={() => void executeFineSettlement(item.id, 'PAYMENT')}
                        >
                          <Banknote className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>Collect Fine</span>
                        </Button>
                        <Button
                          type="button"
                          variant="light-white"
                          size="xs"
                          onClick={() => handleRequestWaiveFine(item.id)}
                          title={adminPinHash ? 'Requires Admin PIN authorization' : 'Waive overdue fine'}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>Waive Fine</span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>No outstanding fines. Borrower ledger is completely clear.</span>
                </div>
              )}

              {/* Settled Fine Receipts Ledger */}
              {borrowerFineLedger.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-white/10">
                  <span className="text-[11px] font-mono uppercase tracking-wider font-bold text-slate-500 dark:text-[#B3AABD] block">
                    Recorded Receipts &amp; Waivers ({borrowerFineLedger.length})
                  </span>
                  {borrowerFineLedger.slice(0, 15).map((entry) => (
                    <div
                      key={entry.id}
                      className="p-2.5 rounded-xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/10 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {entry.book_name}{' '}
                          <span className="font-mono text-[10px] text-slate-500">({entry.receipt_no})</span>
                        </p>
                        <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {entry.action} · {formatLibraryCurrency(entry.amount_pkr, settings)} · {entry.operator} · {formatLocalDateTimeDisplay(entry.created_at) || entry.created_at}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="light-white"
                        size="xs"
                        onClick={() => {
                          const linkedTx = borrowerTxs.find((t) => t.id === entry.transaction_id);
                          void printFineReceipt({
                            receiptNo: entry.receipt_no,
                            action: entry.action,
                            amountPkr: entry.amount_pkr,
                            borrowerName: entry.borrower_name,
                            memberId: uid,
                            bookTitle: entry.book_name,
                            barcode: linkedTx?.barcode || '',
                            operator: entry.operator,
                            dateTime: entry.created_at,
                            note: entry.note,
                          });
                        }}
                      >
                        <Printer className="w-3 h-3" strokeWidth={2} />
                        <span>Reprint</span>
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: NOTES & DETAILS */}
          {activeTab === 'notes' && (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] space-y-2">
                <span className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-[#B3AABD] font-bold block">
                  Institutional Record Remarks
                </span>
                <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {borrower.notes || 'No custom administrative remarks logged for this member.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs font-mono text-slate-500 dark:text-[#B3AABD]">
                <div className="p-3 rounded-xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10]">
                  <span className="block text-[10px] text-slate-500 dark:text-[#B3AABD] uppercase">Created Timestamp</span>
                  <span className="text-slate-800 dark:text-slate-200">{borrower.created_at}</span>
                </div>
                <div className="p-3 rounded-xl bg-white/75 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10]">
                  <span className="block text-[10px] text-slate-500 dark:text-[#B3AABD] uppercase">Last Updated</span>
                  <span className="text-slate-800 dark:text-slate-200">{borrower.updated_at}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Action Footer with Non-Merging Buttons: Edit, Issue book, Print member card */}
        <div className="px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {onToggleStatus && (
              <Button
                type="button"
                variant={borrower.status === 'active' ? 'destructive-outline' : 'light-white'}
                size="sm"
                onClick={() => onToggleStatus(borrower)}
              >
                <span>{borrower.status === 'active' ? 'Suspend Account' : 'Reactivate Account'}</span>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="light-white"
              size="sm"
              disabled={!isClearForCertificate}
              onClick={() => void handlePrintClearance()}
              title={
                isClearForCertificate
                  ? 'Print official No-Dues / Library Clearance Certificate'
                  : 'All active loans and unpaid fines must be cleared before printing a Clearance Certificate'
              }
            >
              <Award className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span>Clearance Certificate</span>
            </Button>

            {onPrintCard && (
              <Button
                type="button"
                variant="light-white"
                size="sm"
                onClick={() => onPrintCard(borrower)}
              >
                <Printer className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span>Print Member Card</span>
              </Button>
            )}

            {onIssueBook && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onIssueBook(borrower)}
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span>Issue Book</span>
              </Button>
            )}

            {onEditBorrower && (
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => onEditBorrower(borrower)}
              >
                <Edit3 className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span>Edit Profile</span>
              </Button>
            )}
          </div>
        </div>

      </div>

      {/* Admin PIN Gate for Fine Waivers */}
      <AdminPinModal
        isOpen={Boolean(pendingWaiveTxId)}
        title="Authorize Fine Waiver"
        description="Enter your Librarian Admin PIN to waive this overdue fine and print an official waiver slip."
        expectedPinHash={adminPinHash}
        confirmLabel="Authorize & Waive"
        onVerified={() => {
          const txId = pendingWaiveTxId;
          setPendingWaiveTxId(null);
          if (txId) void executeFineSettlement(txId, 'WAIVER');
        }}
        onCancel={() => setPendingWaiveTxId(null)}
      />
    </div>,
    document.body
  );
};

export default BorrowerDetailsModal;
