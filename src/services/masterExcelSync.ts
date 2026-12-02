import ExcelJS from 'exceljs';
import type { Almari, Book, Borrower, Transaction } from '../types/library';
import { saveAutoBackupToDisk, writeFileToRepoFolder } from './desktopBridge';
import { sanitizeSpreadsheetCell } from '../utils/csvWriter';
import { getInstitutionalIdentity, getSanitizedShortCode } from '../utils/themeTransition';

export const MASTER_EXCEL_DISK_FILENAME = 'ULM_Master_Books_Register.xlsx';
export const AUTO_BACKUP_DISK_FILENAME = 'ULM_Library_AutoBackup.json';

export function getMasterExcelDiskFilename(): string {
  return `${getSanitizedShortCode()}_Master_Books_Register.xlsx`;
}

export function getAutoBackupDiskFilename(): string {
  return `${getSanitizedShortCode()}_Library_AutoBackup.json`;
}
const LAST_SYNC_META_KEY = 'ulm_last_master_excel_sync_v1';
const LARGE_CATALOG_AUTO_SYNC_THRESHOLD = 2000;

let masterExcelDirty = false;

export function isMasterExcelDirty(): boolean {
  return masterExcelDirty;
}

export function clearMasterExcelDirty(): void {
  masterExcelDirty = false;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ulm-master-excel-dirty', { detail: { dirty: false } }));
  }
}

export function markMasterExcelDirty(): void {
  if (!masterExcelDirty) {
    masterExcelDirty = true;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ulm-master-excel-dirty', { detail: { dirty: true } }));
    }
  }
}

export interface MasterExcelSyncResult {
  ok: boolean;
  excelWritten: boolean;
  backupWritten: boolean;
  bookCount: number;
  syncedAt: string;
  fullPath?: string;
}

/**
 * Builds the official multi-sheet ULM Master Excel workbook (`Books Catalog`, `Members`, `Circulation Loans`, `Almaris`)
 * and writes both `ULM_Master_Books_Register.xlsx` and `ULM_Library_AutoBackup.json` into the chosen data folder.
 */
export async function syncMasterExcelToDisk(
  books: Book[],
  members: Borrower[] = [],
  loans: Transaction[] = [],
  almaris: Almari[] = []
): Promise<MasterExcelSyncResult> {
  const syncedAt = new Date().toISOString();
  const safeBooks = Array.isArray(books) ? books.filter((b) => b && b.is_active !== false) : [];
  const safeMembers = Array.isArray(members) ? members : [];
  const safeLoans = Array.isArray(loans) ? loans : [];
  const safeAlmaris = Array.isArray(almaris) ? almaris : [];

  try {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Digital Library Management System';
    wb.created = new Date();

    const addSheet = (
      name: string,
      headers: string[],
      rows: Array<Array<string | number | boolean>>
    ) => {
      const ws = wb.addWorksheet(name);
      ws.addRow(headers);
      for (const row of rows) {
        ws.addRow(row);
      }
      ws.getRow(1).font = { bold: true };
    };

    // Sheet 1: Books Catalog (all string cells formula-sanitized)
    addSheet(
      'Books Catalog',
      [
        'S.No', 'Accession No', 'Barcode', 'Title', 'Author', 'Category', 'ISBN',
        'Dewey Call No', 'Publisher', 'Edition', 'Year', 'Language', 'Almari',
        'Shelf No', 'Status', 'Date Added',
      ],
      safeBooks.map((b, idx) => [
        idx + 1,
        sanitizeSpreadsheetCell(b.accession_no || ''),
        sanitizeSpreadsheetCell(b.barcode || ''),
        sanitizeSpreadsheetCell(b.book_name || ''),
        sanitizeSpreadsheetCell(b.author || ''),
        sanitizeSpreadsheetCell(b.category || ''),
        sanitizeSpreadsheetCell(b.isbn || ''),
        sanitizeSpreadsheetCell(b.dewey_call_number || ''),
        sanitizeSpreadsheetCell(b.publisher || ''),
        sanitizeSpreadsheetCell(b.edition || ''),
        b.publication_year || '',
        sanitizeSpreadsheetCell(b.language || 'English'),
        sanitizeSpreadsheetCell((b as Book & { almari_code?: string }).almari_code || b.almari_id || ''),
        sanitizeSpreadsheetCell(b.shelf_no || b.shelf || ''),
        b.is_checked_out || Number(b.available_quantity ?? 1) === 0 ? 'CHECKED OUT' : 'AVAILABLE',
        sanitizeSpreadsheetCell(b.date_added || (b.created_at ? b.created_at.slice(0, 10) : '')),
      ])
    );

    // Sheet 2: Members
    addSheet(
      'Members',
      [
        'S.No', 'Member ID', 'Barcode', 'Full Name', 'Role', 'Department', 'Program',
        'Roll No', 'Session', 'Phone', 'Email', 'Status', 'Borrow Limit', 'Valid Until',
      ],
      safeMembers.map((m, idx) => [
        idx + 1,
        sanitizeSpreadsheetCell(m.university_id || m.student_id || ''),
        sanitizeSpreadsheetCell(m.barcode || m.university_id || m.student_id || ''),
        sanitizeSpreadsheetCell(m.name || ''),
        sanitizeSpreadsheetCell(m.role || 'Student'),
        sanitizeSpreadsheetCell(m.department || ''),
        sanitizeSpreadsheetCell(m.program || ''),
        sanitizeSpreadsheetCell(m.roll_number || ''),
        sanitizeSpreadsheetCell(m.session || ''),
        sanitizeSpreadsheetCell(m.phone || ''),
        sanitizeSpreadsheetCell(m.email || ''),
        sanitizeSpreadsheetCell(m.status || 'active'),
        m.borrow_limit ?? 3,
        sanitizeSpreadsheetCell(m.valid_until || ''),
      ])
    );

    // Sheet 3: Circulation Loans
    addSheet(
      'Circulation Loans',
      [
        'S.No', 'Loan ID', 'Book Title', 'Barcode', 'Borrower Name', 'Member ID',
        'Issue Date', 'Due Date', 'Return Date', 'Status', 'Fine Amount',
      ],
      safeLoans.map((t, idx) => [
        idx + 1,
        sanitizeSpreadsheetCell(t.id || ''),
        sanitizeSpreadsheetCell(t.book_name || ''),
        sanitizeSpreadsheetCell(t.barcode || ''),
        sanitizeSpreadsheetCell(t.borrower_name || ''),
        sanitizeSpreadsheetCell(t.student_id || t.borrower_id || ''),
        sanitizeSpreadsheetCell(t.issue_date || ''),
        sanitizeSpreadsheetCell(t.due_date || ''),
        sanitizeSpreadsheetCell(t.return_date || ''),
        sanitizeSpreadsheetCell(t.status || ''),
        (t as Transaction & { fine_amount?: number }).fine_amount ?? 0,
      ])
    );

    // Sheet 4: Almaris
    addSheet(
      'Almaris',
      ['S.No', 'Code', 'Name', 'Shelves', 'Books Per Shelf', 'Location', 'Active'],
      safeAlmaris.map((a, idx) => [
        idx + 1,
        sanitizeSpreadsheetCell(a.code || ''),
        sanitizeSpreadsheetCell(a.name_en || ''),
        a.shelf_count || 5,
        a.books_per_shelf || 30,
        sanitizeSpreadsheetCell(a.location_note || ''),
        a.is_active !== false ? 'Yes' : 'No',
      ])
    );

    const xlsxArrayBuffer = await wb.xlsx.writeBuffer();
    const xlsxBytes = new Uint8Array(xlsxArrayBuffer);

    const identity = getInstitutionalIdentity();
    const excelWriteRes = await writeFileToRepoFolder(
      getMasterExcelDiskFilename(),
      xlsxBytes,
      true
    );

    const backupPayload = {
      schema_version: '2.0',
      application: `${identity.universityName || 'University Library Management System'} — ${identity.libraryDepartmentName || 'Central Campus Library'}`,
      synced_at: syncedAt,
      counts: {
        books: safeBooks.length,
        members: safeMembers.length,
        loans: safeLoans.length,
        almaris: safeAlmaris.length,
      },
      books: safeBooks,
      borrowers: safeMembers,
      transactions: safeLoans,
      almaris: safeAlmaris,
    };

    const backupWriteRes = await saveAutoBackupToDisk(backupPayload, getAutoBackupDiskFilename());

    try {
      localStorage.setItem(
        LAST_SYNC_META_KEY,
        JSON.stringify({
          syncedAt,
          bookCount: safeBooks.length,
          memberCount: safeMembers.length,
          loanCount: safeLoans.length,
          excelWritten: excelWriteRes.ok,
          backupWritten: backupWriteRes.ok,
          fullPath: excelWriteRes.fullPath || backupWriteRes.fullPath || null,
        })
      );
      localStorage.setItem('ulm_master_excel_book_count', String(safeBooks.length));
    } catch {
      // Ignore storage quota restrictions
    }

    clearMasterExcelDirty();

    return {
      ok: excelWriteRes.ok || backupWriteRes.ok,
      excelWritten: excelWriteRes.ok,
      backupWritten: backupWriteRes.ok,
      bookCount: safeBooks.length,
      syncedAt,
      fullPath: excelWriteRes.fullPath || backupWriteRes.fullPath,
    };
  } catch (err) {
    console.warn('[ULM-MasterExcelSync] Silent sync note:', err);
    return {
      ok: false,
      excelWritten: false,
      backupWritten: false,
      bookCount: safeBooks.length,
      syncedAt,
    };
  }
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Debounced (800ms) live Master Excel & AutoBackup disk sync.
 * For large catalogs (>2,000 books), marks `masterExcelDirty = true` instead of
 * running synchronous `XLSX.write()` on the UI thread after every edit or loan.
 */
export function scheduleMasterExcelSync(
  getSnapshot: () => {
    books: Book[];
    members: Borrower[];
    loans: Transaction[];
    almaris: Almari[];
  },
  delayMs: number = 800
): void {
  if (typeof window === 'undefined') return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    try {
      const snap = getSnapshot();
      if (Array.isArray(snap.books) && snap.books.length > LARGE_CATALOG_AUTO_SYNC_THRESHOLD) {
        markMasterExcelDirty();
        return;
      }
      void syncMasterExcelToDisk(snap.books, snap.members, snap.loans, snap.almaris);
    } catch {
      // Never block UI on background disk sync
    }
  }, delayMs);
}
