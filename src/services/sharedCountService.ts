import { Book, Borrower, Transaction } from '../types/library';
import { LibraryStorage } from './storage';
import {
  computeLoanFine,
  getEffectiveFinePerDay,
  getLocalTodayIso,
} from '../utils/circulationRules';

export interface LibraryCounts {
  totalTitles: number;
  totalCopies: number;
  copiesOnShelf: number;
  copiesOnLoan: number;
  activeLoans: number;
  overdueLoans: number;
  activeBorrowers: number;
  totalRegisteredBorrowers: number;
  returnedOnTime: number;
  totalReturned: number;
  finesDue: number;
  overdueRatePercent: number;
}

export class SharedCountService {
  /**
   * Computes standardized SQL-aggregate counts across the entire library system.
   * Feeds Sidebar badges, Circulation Desk, Borrowers Directory, Catalog, and Reports.
   */
  static computeCounts(
    books: Book[],
    borrowers: Borrower[],
    transactions: Transaction[],
    currentDate?: string
  ): LibraryCounts {
    const todayStr = currentDate || getLocalTodayIso();

    // 1. Titles & Copies (Active bibliographic records)
    const activeBooks = books.filter(b => b.is_active === undefined || b.is_active === true || (b.is_active as any) === 1 || (b.is_active as any) === '1' || b.is_active !== false);
    const totalTitles = activeBooks.length;
    
    let totalCopies = 0;
    let copiesOnShelf = 0;
    for (const b of activeBooks) {
      const copies = Number(b.total_quantity || (b as any).copies || 1) || 1;
      totalCopies += copies;
      const isIssued = String(b.status || '').trim().toUpperCase() === 'ISSUED';
      const rawAvail = b.available_quantity ?? (b as any).available_copies;
      const avail = isIssued ? 0 : (rawAvail !== undefined && rawAvail !== null && String(rawAvail) !== '' ? Number(rawAvail) : copies);
      copiesOnShelf += Math.min(avail, copies);
    }
    const explicitIssuedCount = activeBooks.filter(b => String(b.status || '').trim().toUpperCase() === 'ISSUED').length;
    let copiesOnLoan = explicitIssuedCount;

    // 2. Loans & Circulation
    let activeLoans = 0;
    let overdueLoans = 0;
    let returnedOnTime = 0;
    let totalReturned = 0;
    let finesDue = 0;

    // Distinct borrowers holding active loans
    const borrowersWithActiveLoans = new Set<string>();

    const fineRate = getEffectiveFinePerDay(LibraryStorage.getSettings());

    for (const t of transactions) {
      const isReturned = t.status === 'RETURNED' || Boolean(t.return_date);

      if (isReturned) {
        totalReturned += 1;
        if (t.return_date && t.due_date && t.return_date <= t.due_date) {
          returnedOnTime += 1;
        } else if (!t.return_date) {
          // If marked returned without explicit date
          returnedOnTime += 1;
        }
      } else {
        // Active unreturned loan
        activeLoans += 1;
        if (t.borrower_id) {
          borrowersWithActiveLoans.add(t.borrower_id);
        }

        const fineInfo = computeLoanFine(t, fineRate, todayStr);
        const isOverdue = t.status === 'OVERDUE' || fineInfo.overdueDays > 0;
        if (isOverdue) {
          overdueLoans += 1;
          finesDue += fineInfo.outstandingPkr;
        }
      }
    }

    copiesOnLoan = Math.max(activeLoans, explicitIssuedCount);
    copiesOnShelf = Math.max(0, totalCopies - copiesOnLoan);

    // 3. Borrowers
    const activeRegisteredBorrowers = borrowers.filter(b => b.is_active === undefined || b.is_active === true || (b.is_active as any) === 1 || b.is_active !== false).length;
    const activeBorrowersWithLoans = borrowersWithActiveLoans.size;

    // 4. Overdue rate (Overdue loans / Active loans percentage)
    const overdueRatePercent = activeLoans > 0 
      ? Math.round((overdueLoans / activeLoans) * 100) 
      : 0;

    return {
      totalTitles,
      totalCopies,
      copiesOnShelf,
      copiesOnLoan,
      activeLoans,
      overdueLoans,
      activeBorrowers: activeRegisteredBorrowers, // Total active registered library members
      totalRegisteredBorrowers: activeRegisteredBorrowers,
      returnedOnTime,
      totalReturned,
      finesDue,
      overdueRatePercent,
    };
  }
}
