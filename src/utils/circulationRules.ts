import { Book, Borrower, CopyLifecycleStatus, RolePolicyRule, SystemSettings, Transaction } from '../types/library';
import { resolveMemberCardStanding } from './memberStanding';

/**
 * Single deterministic source of truth for University Library circulation,
 * currency formatting, role policies, overdue calculations, copy lifecycle eligibility,
 * and Admin PIN verification.
 */

const DEFAULT_ROLE_POLICIES: Record<'Student' | 'Faculty' | 'Staff' | 'Visitor', RolePolicyRule> = {
  Student: { max_books: 3, loan_days: 14 },
  Faculty: { max_books: 10, loan_days: 30 },
  Staff: { max_books: 5, loan_days: 21 },
  Visitor: { max_books: 2, loan_days: 7 },
};

/**
 * Formats a monetary fine amount using the institution's configured currency_symbol.
 * Single-character prefix symbols ($, £, €, ¥, ₹) render compactly (e.g. "$50");
 * multi-character symbols/abbreviations (Rs., AED, SAR, PKR) render with a space (e.g. "Rs. 50").
 */
export function formatLibraryCurrency(
  amount: number,
  settings?: Partial<SystemSettings> | null
): string {
  const numeric = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const formatted = numeric.toLocaleString();
  const symbol = (settings?.currency_symbol || 'Rs.').trim() || 'Rs.';
  const compactSymbols = new Set(['$', '£', '€', '¥', '₹', '₺', '₩', '₽']);
  return compactSymbols.has(symbol) ? `${symbol}${formatted}` : `${symbol} ${formatted}`;
}

/**
 * Resolves the configured borrowing policy (max_books & loan_days) for a member role.
 */
export function getRolePolicy(
  role?: string | null,
  settings?: Partial<SystemSettings> | null
): RolePolicyRule {
  const normalized = String(role || 'Student').trim().toLowerCase();
  const policies = settings?.role_policies;

  if (normalized.includes('faculty') || normalized.includes('teacher') || normalized.includes('prof')) {
    return policies?.Faculty || DEFAULT_ROLE_POLICIES.Faculty;
  }
  if (normalized.includes('staff') || normalized.includes('admin') || normalized.includes('librarian')) {
    return policies?.Staff || DEFAULT_ROLE_POLICIES.Staff;
  }
  if (normalized.includes('visitor') || normalized.includes('guest') || normalized.includes('external')) {
    return policies?.Visitor || DEFAULT_ROLE_POLICIES.Visitor;
  }
  return policies?.Student || DEFAULT_ROLE_POLICIES.Student;
}

/**
 * Resolves the active per-day overdue fine rate from universal settings.
 */
export function getEffectiveFinePerDay(settings?: Partial<SystemSettings> | null): number {
  if (Number.isFinite(Number(settings?.fine_per_day))) {
    return Math.max(0, Number(settings?.fine_per_day));
  }
  if (Number.isFinite(Number(settings?.fine_per_day_pkr))) {
    return Math.max(0, Number(settings?.fine_per_day_pkr));
  }
  return 10;
}

/**
 * Resolves the active maximum unpaid fine threshold from universal settings.
 */
export function getEffectiveMaxUnpaidFine(settings?: Partial<SystemSettings> | null): number {
  if (Number.isFinite(Number(settings?.max_unpaid_fine))) {
    return Math.max(0, Number(settings?.max_unpaid_fine));
  }
  if (Number.isFinite(Number(settings?.max_unpaid_fine_pkr))) {
    return Math.max(0, Number(settings?.max_unpaid_fine_pkr));
  }
  return 500;
}

/**
 * Interpolates {CURRENCY} and {FINE} tokens inside ID card terms templates.
 */
export function formatIdCardTerm(
  template: string,
  settings?: Partial<SystemSettings> | null
): string {
  const currency = (settings?.currency_symbol || 'Rs.').trim() || 'Rs.';
  const fine = getEffectiveFinePerDay(settings);
  return String(template || '')
    .replace(/\{CURRENCY\}/gi, currency)
    .replace(/\{FINE\}/gi, String(fine));
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function getLocalTodayIso(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Returns the workstation's real local wall-clock time as "HH:mm:ss" (never UTC).
 */
export function getLocalTimeIso(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${hh}:${mi}:${ss}`;
}

/**
 * Returns the workstation's real local date & time as "YYYY-MM-DD HH:mm:ss" (never UTC).
 */
export function getLocalDateTimeIso(now: Date = new Date()): string {
  return `${getLocalTodayIso(now)} ${getLocalTimeIso(now)}`;
}

/**
 * Formats a Date object's local wall-clock time in 12-hour AM/PM notation
 * (e.g., "03:37 PM" or "03:37:45 PM" when includeSeconds is true).
 */
export function getLocalTime12h(now: Date = new Date(), includeSeconds: boolean = false): string {
  const rawHours = now.getHours();
  const period = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = rawHours % 12 || 12;
  const hh = String(hours12).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  if (includeSeconds) {
    const ss = String(now.getSeconds()).padStart(2, '0');
    return `${hh}:${mi}:${ss} ${period}`;
  }
  return `${hh}:${mi} ${period}`;
}

/**
 * Parses a local time ("HH:mm:ss" / "HH:mm") or local datetime ("YYYY-MM-DD HH:mm:ss")
 * into 12-hour AM/PM display (e.g., "03:37 PM"). Returns "" if missing or invalid.
 */
export function formatLocalTime12h(
  timeOrDateTime?: string | null,
  includeSeconds: boolean = false
): string {
  if (!timeOrDateTime || typeof timeOrDateTime !== 'string') return '';
  const trimmed = timeOrDateTime.trim();
  if (!trimmed) return '';
  const timeMatch = /(?:^|\s|T)(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(trimmed);
  if (!timeMatch) return '';
  const rawHours = Number(timeMatch[1]);
  const rawMins = Number(timeMatch[2]);
  const rawSecs = timeMatch[3] !== undefined ? Number(timeMatch[3]) : 0;
  if (
    !Number.isFinite(rawHours) ||
    !Number.isFinite(rawMins) ||
    rawHours < 0 ||
    rawHours > 23 ||
    rawMins < 0 ||
    rawMins > 59
  ) {
    return '';
  }
  const period = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = rawHours % 12 || 12;
  const hh = String(hours12).padStart(2, '0');
  const mi = String(rawMins).padStart(2, '0');
  if (includeSeconds) {
    const ss = String(Number.isFinite(rawSecs) && rawSecs >= 0 && rawSecs <= 59 ? rawSecs : 0).padStart(2, '0');
    return `${hh}:${mi}:${ss} ${period}`;
  }
  return `${hh}:${mi} ${period}`;
}

/**
 * Formats a Date or YYYY-MM-DD string as "01 Dec 2026" using local calendar date components.
 */
export function formatLocalDateDisplay(isoOrDate?: string | Date | null): string {
  if (!isoOrDate) return '';
  if (isoOrDate instanceof Date) {
    if (Number.isNaN(isoOrDate.getTime())) return '';
    const dd = String(isoOrDate.getDate()).padStart(2, '0');
    const mon = SHORT_MONTHS[isoOrDate.getMonth()];
    return `${dd} ${mon} ${isoOrDate.getFullYear()}`;
  }
  const trimmed = String(isoOrDate).trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const monthIdx = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    if (monthIdx >= 0 && monthIdx <= 11 && day >= 1 && day <= 31) {
      return `${String(day).padStart(2, '0')} ${SHORT_MONTHS[monthIdx]} ${year}`;
    }
  }
  return trimmed;
}

/**
 * Safely formats a date and optional local time as "01 Dec 2026 · 03:37 PM".
 * Gracefully displays date-only ("01 Dec 2026") for older records that have no recorded time.
 */
export function formatLocalDateTimeDisplay(
  isoOrDate?: string | null,
  timeStr?: string | null,
  includeSeconds: boolean = false
): string {
  if (!isoOrDate && !timeStr) return '';
  const datePart = formatLocalDateDisplay(isoOrDate);
  let resolvedTime = timeStr ? formatLocalTime12h(timeStr, includeSeconds) : '';
  if (!resolvedTime && typeof isoOrDate === 'string' && /\d{1,2}:\d{2}/.test(isoOrDate)) {
    resolvedTime = formatLocalTime12h(isoOrDate, includeSeconds);
  }
  if (datePart && resolvedTime) return `${datePart} · ${resolvedTime}`;
  return datePart || resolvedTime;
}

export function addDaysToLocalIso(isoDate: string, days: number): string {
  const parsed = parseIsoDateToLocalMidnight(isoDate) ?? new Date();
  const next = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() + days);
  return getLocalTodayIso(next);
}

/**
 * Returns a local calendar YYYY-MM-DD date string shifted backward by `daysAgo`
 * (or forward if `daysAgo` is negative), avoiding UTC midnight drift.
 */
export function getLocalDateOffsetIso(daysAgo: number, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - daysAgo);
  return getLocalTodayIso(d);
}

export function parseIsoDateToLocalMidnight(raw?: string | null): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const dt = new Date(year, month, day);
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  const fallback = new Date(trimmed);
  if (Number.isNaN(fallback.getTime())) return null;
  return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
}

/**
 * Computes overdue days using local calendar dates (no UTC off-by-one drift).
 */
export function computeOverdueDays(
  dueDateIso?: string | null,
  referenceDateIso?: string | null
): number {
  const due = parseIsoDateToLocalMidnight(dueDateIso);
  if (!due) return 0;
  const ref = referenceDateIso
    ? parseIsoDateToLocalMidnight(referenceDateIso)
    : parseIsoDateToLocalMidnight(getLocalTodayIso());
  if (!ref) return 0;
  const diffMs = ref.getTime() - due.getTime();
  if (diffMs <= 0) return 0;
  return Math.floor(diffMs / 86_400_000);
}

export function isLoanOverdue(tx: Pick<Transaction, 'status' | 'due_date'>, todayIso?: string): boolean {
  if (tx.status === 'RETURNED') return false;
  return computeOverdueDays(tx.due_date, todayIso) > 0;
}

export interface LoanFineBreakdown {
  overdueDays: number;
  grossFinePkr: number;
  paidPkr: number;
  waivedPkr: number;
  outstandingPkr: number;
  isSettled: boolean;
}

export function computeLoanFine(
  tx: Transaction,
  finePerDayPkr: number = 10,
  todayIso?: string
): LoanFineBreakdown {
  const rate = Number.isFinite(finePerDayPkr) && finePerDayPkr >= 0 ? finePerDayPkr : 10;
  const reference = tx.status === 'RETURNED' && tx.return_date ? tx.return_date : (todayIso || getLocalTodayIso());
  const overdueDays = computeOverdueDays(tx.due_date, reference);
  const grossFinePkr = overdueDays * rate;
  const paidPkr = Math.max(0, Number(tx.fine_paid_pkr || 0));
  const waivedPkr = Math.max(0, Number(tx.fine_waived_pkr || 0));
  const outstandingPkr = tx.fine_settled ? 0 : Math.max(0, grossFinePkr - paidPkr - waivedPkr);
  const isSettled = Boolean(tx.fine_settled) || outstandingPkr === 0;

  return {
    overdueDays,
    grossFinePkr,
    paidPkr,
    waivedPkr,
    outstandingPkr,
    isSettled,
  };
}

export function getNormalizedCopyStatus(book?: Pick<Book, 'copy_status'> | null): CopyLifecycleStatus {
  const raw = String(book?.copy_status || 'AVAILABLE').toUpperCase();
  if (
    raw === 'REFERENCE_ONLY' ||
    raw === 'DAMAGED' ||
    raw === 'LOST' ||
    raw === 'UNDER_REPAIR'
  ) {
    return raw;
  }
  return 'AVAILABLE';
}

export function getCopyStatusMeta(status?: CopyLifecycleStatus | string | null): {
  code: CopyLifecycleStatus;
  label: string;
  shortLabel: string;
  loanable: boolean;
  toneClass: string;
} {
  const code = getNormalizedCopyStatus({ copy_status: status as CopyLifecycleStatus });
  switch (code) {
    case 'REFERENCE_ONLY':
      return {
        code,
        label: 'Reference Only (In-Library Use)',
        shortLabel: 'Reference Only',
        loanable: false,
        toneClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30',
      };
    case 'DAMAGED':
      return {
        code,
        label: 'Damaged Copy',
        shortLabel: 'Damaged',
        loanable: false,
        toneClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    case 'LOST':
      return {
        code,
        label: 'Lost / Missing Copy',
        shortLabel: 'Lost',
        loanable: false,
        toneClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    case 'UNDER_REPAIR':
      return {
        code,
        label: 'Under Repair / Binding',
        shortLabel: 'Under Repair',
        loanable: false,
        toneClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
      };
    default:
      return {
        code: 'AVAILABLE',
        label: 'Available for Circulation',
        shortLabel: 'Loanable',
        loanable: true,
        toneClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
  }
}

export function isCopyLoanable(book?: Book | null): { ok: boolean; reason?: string } {
  if (!book || book.is_active === false) {
    return { ok: false, reason: 'Book copy is archived or not found.' };
  }
  const statusMeta = getCopyStatusMeta(book.copy_status);
  if (!statusMeta.loanable) {
    return {
      ok: false,
      reason: `Copy "${book.barcode || book.accession_no || book.book_name}" is marked ${statusMeta.label} and cannot be checked out.`,
    };
  }
  if (book.is_checked_out || (book.available_quantity ?? 0) <= 0) {
    return {
      ok: false,
      reason: `Copy "${book.barcode || book.accession_no || book.book_name}" is currently checked out.`,
    };
  }
  return { ok: true };
}

export interface BorrowerEligibilityResult {
  allowed: boolean;
  hardBlock: boolean;
  canOverrideQuota: boolean;
  reasons: string[];
  activeLoanCount: number;
  borrowLimit: number;
  overdueCount: number;
  unpaidFinePkr: number;
  maxUnpaidFinePkr: number;
  cardStanding: ReturnType<typeof resolveMemberCardStanding>;
}

/**
 * Evaluates whether a borrower is eligible to issue a book under ULM Library policy.
 * - Suspended / Left / Expired Card => HARD BLOCK (cannot override).
 * - Unpaid fine exceeding `max_unpaid_fine_pkr` => HARD BLOCK (must settle/waive fine first).
 * - Quota reached (`activeLoans >= borrow_limit`) => soft block (`canOverrideQuota: true`).
 */
export function evaluateBorrowerEligibility(
  borrower: Borrower,
  allTransactions: Transaction[],
  settings?: Partial<SystemSettings> | null,
  options?: { allowQuotaOverride?: boolean }
): BorrowerEligibilityResult {
  const todayIso = getLocalTodayIso();
  const fineRate = getEffectiveFinePerDay(settings);
  const maxUnpaidFinePkr = getEffectiveMaxUnpaidFine(settings);

  const borrowerTxs = allTransactions.filter((t) => t.borrower_id === borrower.id);
  const activeLoans = borrowerTxs.filter((t) => t.status === 'ACTIVE' || t.status === 'OVERDUE');
  const overdueLoans = activeLoans.filter((t) => isLoanOverdue(t, todayIso));

  let unpaidFinePkr = 0;
  for (const tx of borrowerTxs) {
    const fine = computeLoanFine(tx, fineRate, todayIso);
    unpaidFinePkr += fine.outstandingPkr;
  }

  const cardStanding = resolveMemberCardStanding(borrower);
  const rolePolicy = getRolePolicy(borrower.role, settings);
  const borrowLimit = borrower.borrow_limit || rolePolicy.max_books;

  const reasons: string[] = [];
  let hardBlock = false;

  if (borrower.is_active === false || borrower.status === 'suspended' || borrower.status === 'left') {
    hardBlock = true;
    reasons.push(`Account status is "${borrower.status.toUpperCase()}". Circulation is blocked.`);
  } else if (cardStanding.state === 'EXPIRED') {
    hardBlock = true;
    reasons.push(`Library ID Card expired (${borrower.valid_until || 'renew card to continue'}).`);
  }

  if (maxUnpaidFinePkr >= 0 && unpaidFinePkr > maxUnpaidFinePkr) {
    hardBlock = true;
    reasons.push(
      `Unpaid fine ${formatLibraryCurrency(unpaidFinePkr, settings)} exceeds library threshold (${formatLibraryCurrency(maxUnpaidFinePkr, settings)}). Settle or waive fine first.`
    );
  }

  const quotaReached = activeLoans.length >= borrowLimit;
  if (quotaReached && !options?.allowQuotaOverride) {
    reasons.push(`Borrowing limit reached (${activeLoans.length}/${borrowLimit} active loans).`);
  }

  const allowed = !hardBlock && (!quotaReached || Boolean(options?.allowQuotaOverride));

  return {
    allowed,
    hardBlock,
    canOverrideQuota: !hardBlock && quotaReached,
    reasons,
    activeLoanCount: activeLoans.length,
    borrowLimit,
    overdueCount: overdueLoans.length,
    unpaidFinePkr,
    maxUnpaidFinePkr,
    cardStanding,
  };
}

/**
 * Hashes an Admin PIN with SHA-256 + static application salt using Web Crypto API
 * (with deterministic pure-JS SHA-256 fallback if running on insecure HTTP context).
 */
const PIN_SALT = 'ULM_CENTRAL_LIBRARY_ADMIN_PIN_V1::';

function sha256FallbackHex(ascii: string): string {
  const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
  const maxWord = Math.pow(2, 32);
  let result = '';
  const words: number[] = [];
  const asciiBitLength = ascii.length * 8;

  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;
  const isComposite: Record<number, number> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  let msg = ascii + '\x80';
  while ((msg.length % 64) - 56) msg += '\x00';
  for (let i = 0; i < msg.length; i++) {
    const j = msg.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);

    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));

      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }

    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

export async function hashAdminPin(pin: string): Promise<string> {
  const normalized = `${PIN_SALT}${String(pin || '').trim()}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoder = new TextEncoder();
      const data = encoder.encode(normalized);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  return sha256FallbackHex(normalized);
}

export async function verifyAdminPin(pin: string, expectedHash?: string | null): Promise<boolean> {
  if (!expectedHash) return true;
  const computed = await hashAdminPin(pin);
  return computed === expectedHash;
}
