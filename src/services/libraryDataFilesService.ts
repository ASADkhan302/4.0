import ExcelJS from 'exceljs';
import { Book, Borrower, Transaction } from '../types/library';
import { LibraryStorage } from './storage';
import { BarcodeService } from './barcodeService';
import { UsbBackupService } from './usbBackupService';
import { isArabicOrUrduScript } from '../utils/urduUtils';
import { sanitizeSpreadsheetCell } from '../utils/csvWriter';
import { getLocalTodayIso } from '../utils/circulationRules';
import { UnlimitedStorageDriver } from './unlimitedStorageDriver';

export interface LibraryDataDownloadResult {
  format: 'xlsx' | 'csv_fallback';
  totalBooks: number;
  filename: string;
  message: string;
}

export interface DataFileHashes {
  xlsxHash?: string;
  booksCsvHash?: string;
  membersCsvHash?: string;
  transactionsCsvHash?: string;
  lastUpdated: string;
}

export interface TableDiff<T> {
  newRows: T[];
  changedRows: { id: string; oldData: T; newData: T; changedFields: string[] }[];
  missingRows: T[];
}

export interface ExternalChangesSummary {
  hasChanges: boolean;
  isConflict: boolean; // xlsx and csv both changed differently
  booksDiff: TableDiff<Partial<Book>>;
  membersCount: number;
  transactionsCount: number;
  message: string;
}

export class LibraryDataFilesService {
  private static syncTimer: any = null;
  private static isSyncing = false;
  private static HASH_STORAGE_KEY = 'ulm_lms_data_files_hashes_v1';

  /**
   * Schedules debounced write to data files within 30 seconds of any mutation
   */
  static scheduleSync(delayMs: number = 30000): void {
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
    }
    this.syncTimer = setTimeout(() => {
      this.writeLibraryDataFiles().catch(err => {
        console.warn('Background data files auto-sync notice:', err.message);
      });
    }, delayMs);
  }

  /**
   * Cancels any pending background sync timer
   */
  static cancelScheduledSync(): void {
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
  }

  /**
   * Generates LibraryData.xlsx workbook with Books, Members, Transactions, and About sheets
   */
  static async generateLibraryDataWorkbook(
    books: Book[],
    borrowers: Borrower[],
    transactions: Transaction[]
  ): Promise<ExcelJS.Workbook> {
    const settings = LibraryStorage.getSettings();
    const uniName = (settings.university_name || 'Digital Library System').trim();
    const currencyCode = (settings.currency_code || 'PKR').trim();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = `${uniName} LMS`;
    workbook.created = new Date();

    // ------------------------------------------------------------------------
    // SHEET 1: BOOKS
    // ------------------------------------------------------------------------
    const booksSheet = workbook.addWorksheet('Books', {
      views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }],
    });

    booksSheet.columns = [
      { header: 'Record ID', key: 'record_id', width: 22 },
      { header: 'Accession No', key: 'accession_no', width: 16 },
      { header: 'Barcode', key: 'barcode', width: 18 },
      { header: 'Author', key: 'author', width: 26 },
      { header: 'Title', key: 'title', width: 38 },
      { header: 'Edition', key: 'edition', width: 16 },
      { header: 'Place & Publisher', key: 'place_publisher', width: 30 },
      { header: 'Year', key: 'year', width: 12 },
      { header: 'Pages', key: 'pages', width: 12 },
      { header: `Price (${currencyCode})`, key: 'price', width: 16 },
      { header: 'Binding', key: 'binding', width: 16 },
      { header: 'ISBN', key: 'isbn', width: 22 },
      { header: 'Source / Remarks', key: 'remarks', width: 28 },
      { header: 'Date Added', key: 'date_added', width: 16 },
      { header: 'Language', key: 'language', width: 14 },
      { header: 'Category', key: 'category', width: 22 },
      { header: 'Dewey Call Number', key: 'call_number', width: 18 },
      { header: 'Shelf', key: 'shelf', width: 16 },
      { header: 'Status', key: 'status', width: 16 },
    ];

    // Style Header Row
    const bHeader = booksSheet.getRow(1);
    bHeader.height = 26;
    bHeader.eachCell((cell, colNumber) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      if (colNumber === 1) {
        // Grey header for Record ID
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF475569' } };
        cell.note = 'Record ID: Managed automatically by LMS database. Do NOT edit.';
      } else {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF541A72' } };
      }
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFBC881B' } },
        bottom: { style: 'medium', color: { argb: 'FFBC881B' } },
      };
    });

    const activeBooks = books.filter(b => b.is_active);
    for (const b of activeBooks) {
      const placePub = b.place && b.publisher
        ? `${b.place}: ${b.publisher}`
        : (b.publisher || b.place || 'Academic Press');

      const status = b.available_quantity <= 0
        ? 'Issued'
        : b.available_quantity <= 2
        ? 'Low Stock'
        : 'Available';

      const row = booksSheet.addRow({
        record_id: sanitizeSpreadsheetCell(b.id),
        accession_no: sanitizeSpreadsheetCell(b.accession_no || b.barcode.replace(/^[A-Z]+-/, '')),
        barcode: sanitizeSpreadsheetCell(b.barcode),
        author: sanitizeSpreadsheetCell(b.author),
        title: sanitizeSpreadsheetCell(b.book_name),
        edition: sanitizeSpreadsheetCell(b.edition || '1st Edition'),
        place_publisher: sanitizeSpreadsheetCell(placePub),
        year: b.publication_year || 2024,
        pages: b.pages || 350,
        price: b.price || 0,
        binding: sanitizeSpreadsheetCell(b.binding || 'HB'),
        isbn: sanitizeSpreadsheetCell(b.isbn),
        remarks: sanitizeSpreadsheetCell(b.source_remarks || b.description || ''),
        date_added: sanitizeSpreadsheetCell(b.date_added || (b.created_at ? b.created_at.split(' ')[0] : '2024-01-01')),
        language: sanitizeSpreadsheetCell(b.language || 'English'),
        category: sanitizeSpreadsheetCell(b.category),
        call_number: sanitizeSpreadsheetCell(b.dewey_call_number),
        shelf: sanitizeSpreadsheetCell(b.shelf),
        status: sanitizeSpreadsheetCell(status),
      });

      row.height = 20;

      // Text format for ISBN, Barcode, Accession
      row.getCell('accession_no').numFmt = '@';
      row.getCell('barcode').numFmt = '@';
      row.getCell('isbn').numFmt = '@';

      // Grey out Record ID column to visually discourage editing
      const recCell = row.getCell('record_id');
      recCell.font = { color: { argb: 'FF94A3B8' }, size: 9 };
      recCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

      // RTL for Urdu text
      if (b.language?.toLowerCase() === 'urdu' || isArabicOrUrduScript(b.book_name)) {
        row.getCell('title').alignment = { horizontal: 'right', readingOrder: 'rtl' };
        row.getCell('author').alignment = { horizontal: 'right', readingOrder: 'rtl' };
      }
    }

    // Set Data Validation dropdowns for rows 2 to max (skip above 10,000 rows to prevent ExcelJS slowdown/memory bloat)
    if (activeBooks.length <= 10_000) {
      const maxRow = Math.max(activeBooks.length + 50, 100);
      for (let r = 2; r <= maxRow; r++) {
        const row = booksSheet.getRow(r);
        row.getCell('language').dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: ['"English,Urdu,Arabic,Pashto,Other"'],
        };
        row.getCell('binding').dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: ['"Hardbound,Paperback,Spiral,Other"'],
        };
        row.getCell('status').dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: ['"Available,Issued,Low Stock"'],
        };
      }
    }

    // ------------------------------------------------------------------------
    // SHEET 2: MEMBERS
    // ------------------------------------------------------------------------
    const memSheet = workbook.addWorksheet('Members', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    memSheet.columns = [
      { header: 'Record ID', key: 'id', width: 22 },
      { header: 'University ID / Barcode', key: 'uni_id', width: 22 },
      { header: 'Role', key: 'role', width: 14 },
      { header: 'Full Name', key: 'name', width: 26 },
      { header: 'Department', key: 'department', width: 24 },
      { header: 'Program / Designation', key: 'program', width: 22 },
      { header: 'Phone', key: 'phone', width: 18 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Joined Date', key: 'joined', width: 16 },
      { header: 'Borrow Limit', key: 'limit', width: 14 },
      { header: 'Status', key: 'status', width: 14 },
    ];

    const mHeader = memSheet.getRow(1);
    mHeader.height = 26;
    mHeader.eachCell((cell, colNum) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: colNum === 1 ? 'FF475569' : 'FF29658E' }, // Slate Blue
      };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    for (const m of borrowers.filter(b => b.is_active)) {
      const row = memSheet.addRow({
        id: sanitizeSpreadsheetCell(m.id),
        uni_id: sanitizeSpreadsheetCell(m.university_id || m.student_id),
        role: sanitizeSpreadsheetCell(m.role || 'Student'),
        name: sanitizeSpreadsheetCell(m.name),
        department: sanitizeSpreadsheetCell(m.department),
        program: sanitizeSpreadsheetCell(m.program || m.designation || ''),
        phone: sanitizeSpreadsheetCell(m.phone),
        email: sanitizeSpreadsheetCell(m.email || ''),
        joined: sanitizeSpreadsheetCell(m.joined_date || m.created_at.split(' ')[0]),
        limit: m.borrow_limit || 3,
        status: sanitizeSpreadsheetCell(m.status || 'active'),
      });
      row.getCell('uni_id').numFmt = '@';
    }

    // ------------------------------------------------------------------------
    // SHEET 3: TRANSACTIONS
    // ------------------------------------------------------------------------
    const txSheet = workbook.addWorksheet('Transactions', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    txSheet.columns = [
      { header: 'Transaction ID', key: 'id', width: 22 },
      { header: 'Book Barcode', key: 'barcode', width: 18 },
      { header: 'Book Title', key: 'title', width: 34 },
      { header: 'Member ID', key: 'member_id', width: 18 },
      { header: 'Member Name', key: 'member_name', width: 24 },
      { header: 'Action', key: 'action', width: 14 },
      { header: 'Issue Date', key: 'issue_date', width: 16 },
      { header: 'Due Date', key: 'due_date', width: 16 },
      { header: 'Return Date', key: 'return_date', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
    ];

    const tHeader = txSheet.getRow(1);
    tHeader.height = 26;
    tHeader.eachCell((cell, colNum) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: colNum === 1 ? 'FF475569' : 'FF541A72' },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    for (const t of transactions) {
      txSheet.addRow({
        id: sanitizeSpreadsheetCell(t.id),
        barcode: sanitizeSpreadsheetCell(t.barcode || ''),
        title: sanitizeSpreadsheetCell(t.book_name || ''),
        member_id: sanitizeSpreadsheetCell(t.student_id || ''),
        member_name: sanitizeSpreadsheetCell(t.borrower_name || ''),
        action: sanitizeSpreadsheetCell(t.action),
        issue_date: sanitizeSpreadsheetCell(t.issue_date),
        due_date: sanitizeSpreadsheetCell(t.due_date),
        return_date: sanitizeSpreadsheetCell(t.return_date || 'N/A'),
        status: sanitizeSpreadsheetCell(t.status),
      });
    }

    // ------------------------------------------------------------------------
    // SHEET 4: ABOUT & EDITING RULES
    // ------------------------------------------------------------------------
    const aboutSheet = workbook.addWorksheet('About');
    aboutSheet.columns = [{ width: 85 }];
    aboutSheet.addRow([`${uniName.toUpperCase()} - CENTRAL LIBRARY`]).font = { bold: true, size: 14, color: { argb: 'FF541A72' } };
    aboutSheet.addRow(['LIBRARY DATA REPOSITORY SPECIFICATION & TWO-WAY SYNC RULES']).font = { bold: true, size: 11 };
    aboutSheet.addRow([]);
    aboutSheet.addRow(['1. The SQLite Database remains the engine and ultimate source of truth.']);
    aboutSheet.addRow(['2. This workbook is regenerated automatically when changes occur in the application.']);
    aboutSheet.addRow(['3. You may edit titles, authors, shelves, and add new rows in Excel while the app is closed.']);
    aboutSheet.addRow(['4. DO NOT EDIT the "Record ID" column: it is required for matching existing records.']);
    aboutSheet.addRow(['5. DO NOT EDIT barcodes manually: barcodes are immutable once generated.']);
    aboutSheet.addRow(['6. When you launch the LMS, any external modifications are detected and a confirmation dialog is presented.']);

    return workbook;
  }

  /**
   * Generates sanitized RFC-4180 CSV with UTF-8 BOM and formula injection neutralization
   */
  static generateBooksCsv(books: Book[]): string {
    const currencyCode = (LibraryStorage.getSettings().currency_code || 'PKR').trim();
    const headers = [
      'Record ID',
      'Accession No',
      'Barcode',
      'Author',
      'Title',
      'Edition',
      'Place & Publisher',
      'Year',
      'Pages',
      `Price (${currencyCode})`,
      'Binding',
      'ISBN',
      'Source / Remarks',
      'Date Added',
      'Language',
      'Category',
      'Dewey Call Number',
      'Shelf',
      'Status',
    ];

    const lines: string[] = [headers.join(',')];

    for (const b of books.filter(b => b.is_active)) {
      const placePub = b.place && b.publisher
        ? `${b.place}: ${b.publisher}`
        : (b.publisher || b.place || 'Academic Press');

      const status = b.available_quantity <= 0
        ? 'Issued'
        : b.available_quantity <= 2
        ? 'Low Stock'
        : 'Available';

      const fields = [
        b.id,
        b.accession_no || b.barcode.replace(/^[A-Z]+-/, ''),
        b.barcode,
        b.author,
        b.book_name,
        b.edition || '1st Edition',
        placePub,
        String(b.publication_year || 2024),
        String(b.pages || 350),
        String(b.price || 0),
        b.binding || 'HB',
        b.isbn,
        b.source_remarks || b.description || '',
        b.date_added || (b.created_at ? b.created_at.split(' ')[0] : '2024-01-01'),
        b.language || 'English',
        b.category,
        b.dewey_call_number,
        b.shelf,
        status,
      ];

      const escaped = fields.map(val => {
        let text = String(val ?? '').replace(/"/g, '""');
        // Neutralize CSV formula injection
        if (/^[=+\-@]/.test(text)) {
          text = `'${text}`;
        }
        return `"${text}"`;
      });

      lines.push(escaped.join(','));
    }

    return '\uFEFF' + lines.join('\r\n');
  }

  /**
   * Generates members.csv
   */
  static generateMembersCsv(borrowers: Borrower[]): string {
    const headers = ['Record ID', 'University ID', 'Role', 'Name', 'Department', 'Program', 'Phone', 'Email', 'Joined Date', 'Status'];
    const lines = [headers.join(',')];

    for (const m of borrowers.filter(b => b.is_active)) {
      const fields = [
        m.id,
        m.university_id || m.student_id,
        m.role || 'Student',
        m.name,
        m.department,
        m.program || m.designation || '',
        m.phone,
        m.email || '',
        m.joined_date || m.created_at.split(' ')[0],
        m.status || 'active',
      ];
      const escaped = fields.map(f => {
        let text = String(f ?? '').replace(/"/g, '""');
        if (/^[=+\-@]/.test(text)) text = `'${text}`;
        return `"${text}"`;
      });
      lines.push(escaped.join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  /**
   * Generates transactions.csv
   */
  static generateTransactionsCsv(transactions: Transaction[]): string {
    const headers = ['Transaction ID', 'Barcode', 'Book Title', 'Member ID', 'Member Name', 'Action', 'Issue Date', 'Due Date', 'Return Date', 'Status'];
    const lines = [headers.join(',')];

    for (const t of transactions) {
      const fields = [
        t.id,
        t.barcode || '',
        t.book_name || '',
        t.student_id || '',
        t.borrower_name || '',
        t.action,
        t.issue_date,
        t.due_date,
        t.return_date || 'N/A',
        t.status,
      ];
      const escaped = fields.map(f => {
        let text = String(f ?? '').replace(/"/g, '""');
        if (/^[=+\-@]/.test(text)) text = `'${text}`;
        return `"${text}"`;
      });
      lines.push(escaped.join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  /**
   * Writes the data files to the active library folder handle if available,
   * otherwise stores snapshots and checksums in storage.
   */
  static async writeLibraryDataFiles(): Promise<{ success: boolean; message: string }> {
    if (this.isSyncing) return { success: true, message: 'Sync already in flight' };
    this.isSyncing = true;

    try {
      const books = LibraryStorage.getBooks();
      const borrowers = LibraryStorage.getBorrowers();
      const transactions = LibraryStorage.getTransactions();

      const workbook = await this.generateLibraryDataWorkbook(books, borrowers, transactions);
      const xlsxBuffer = await workbook.xlsx.writeBuffer();
      const booksCsv = this.generateBooksCsv(books);
      const membersCsv = this.generateMembersCsv(borrowers);
      const txCsv = this.generateTransactionsCsv(transactions);

      // Compute SHA-256 for integrity and change tracking
      const sha256 = async (data: string | ArrayBuffer) => {
        const buf = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
        const hashBuf = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
      };

      const [xlsxHash, booksCsvHash, membersCsvHash, txCsvHash] = await Promise.all([
        sha256(xlsxBuffer),
        sha256(booksCsv),
        sha256(membersCsv),
        sha256(txCsv),
      ]);

      const hashes: DataFileHashes = {
        xlsxHash,
        booksCsvHash,
        membersCsvHash,
        transactionsCsvHash: txCsvHash,
        lastUpdated: new Date().toISOString(),
      };
      localStorage.setItem(this.HASH_STORAGE_KEY, JSON.stringify(hashes));

      // If Directory Handle is open (File System Access API), write files to disk
      const dirHandle = LibraryStorage.getDirectoryHandle();
      if (dirHandle) {
        try {
          // Write LibraryData.xlsx
          const xlsxHandle = await dirHandle.getFileHandle('LibraryData.xlsx', { create: true });
          const xlsxWritable = await xlsxHandle.createWritable();
          await xlsxWritable.write(xlsxBuffer);
          await xlsxWritable.close();

          // Write books.csv
          const bHandle = await dirHandle.getFileHandle('books.csv', { create: true });
          const bWritable = await bHandle.createWritable();
          await bWritable.write(booksCsv);
          await bWritable.close();

          // Write members.csv
          const mHandle = await dirHandle.getFileHandle('members.csv', { create: true });
          const mWritable = await mHandle.createWritable();
          await mWritable.write(membersCsv);
          await mWritable.close();

          // Write transactions.csv
          const tHandle = await dirHandle.getFileHandle('transactions.csv', { create: true });
          const tWritable = await tHandle.createWritable();
          await tWritable.write(txCsv);
          await tWritable.close();
        } catch (diskErr: any) {
          if (diskErr?.message?.includes('EBUSY') || diskErr?.name === 'NoModificationAllowedError') {
            return {
              success: false,
              message: 'Close Excel to refresh the data files.',
            };
          }
        }
      }

      return {
        success: true,
        message: `Library data files in sync (${books.filter(b => b.is_active).length} books, ${borrowers.length} members).`,
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Retrieves last recorded file sync timestamp
   */
  static getLastSyncInfo(): { lastUpdated: string; inSync: boolean } {
    try {
      const data = localStorage.getItem(this.HASH_STORAGE_KEY);
      if (!data) return { lastUpdated: 'Never', inSync: false };
      const parsed: DataFileHashes = JSON.parse(data);
      return {
        lastUpdated: new Date(parsed.lastUpdated).toLocaleTimeString(),
        inSync: true,
      };
    } catch {
      return { lastUpdated: 'Never', inSync: false };
    }
  }

  /**
   * Streams the complete Books & Copies catalog directly from UnlimitedStorageDriver
   * in 5,000-row chunks into an RFC-4180 UTF-8 BOM CSV Blob (supports 300k–1M+ books in low RAM).
   */
  static async exportBooksCatalogCsvStreamed(
    onProgress?: (exported: number, total: number) => void
  ): Promise<{ exportedCount: number; filename: string }> {
    const todayStr = getLocalTodayIso();
    const filename = `ULM_Books_Catalog_${todayStr}.csv`;
    const headers = [
      'Barcode',
      'AccessionNo',
      'ISBN',
      'BookTitle',
      'Author',
      'Category',
      'Language',
      'TitleRoman',
      'AuthorRoman',
      'Publisher',
      'TotalCopies',
      'AvailableCopies',
      'IssuedCopies',
      'Shelf',
      'Row',
      'CallNumber',
      'DateAdded',
    ];

    const escapeCsvCell = (val: unknown): string => {
      let text = String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""');
      if (/^[=+\-@]/.test(text)) {
        text = `'${text}`;
      }
      return `"${text}"`;
    };

    const formatBookRow = (b: Book): string => {
      const totalCopies = Number(b.total_quantity ?? 1) || 1;
      const availCopies = Number(b.available_quantity ?? totalCopies);
      const issuedCopies = Math.max(0, totalCopies - availCopies);
      const fields = [
        b.barcode || '',
        b.accession_no || '',
        b.isbn || '',
        b.book_name || '',
        b.author || '',
        b.category || '',
        b.language || 'English',
        b.title_roman || '',
        b.author_roman || '',
        b.publisher || '',
        totalCopies,
        availCopies,
        issuedCopies,
        b.shelf || '',
        b.row || '',
        b.dewey_call_number || '',
        b.date_added || (b.created_at ? String(b.created_at).split(' ')[0] : todayStr),
      ];
      return fields.map(escapeCsvCell).join(',');
    };

    const stats = await UnlimitedStorageDriver.refreshStats().catch(() =>
      UnlimitedStorageDriver.getStats().catch(() => null)
    );
    const estimatedTotal = stats?.totalBooks || 0;

    const csvChunks: BlobPart[] = ['\uFEFF' + headers.join(',') + '\r\n'];
    let exportedCount = 0;

    await UnlimitedStorageDriver.iterateTableInChunks<Book>('books', 5000, async (chunk) => {
      const lines: string[] = [];
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i];
        if (!b || b.is_active === false) continue;
        lines.push(formatBookRow(b));
        exportedCount++;
      }
      if (lines.length > 0) {
        csvChunks.push(lines.join('\r\n') + '\r\n');
      }
      onProgress?.(exportedCount, Math.max(estimatedTotal, exportedCount));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    // Fallback to legacy in-memory catalog if UnlimitedStorageDriver had 0 rows
    if (exportedCount === 0) {
      const legacyBooks = LibraryStorage.getBooks().filter((b) => b.is_active !== false);
      if (legacyBooks.length > 0) {
        const lines = legacyBooks.map(formatBookRow);
        exportedCount = legacyBooks.length;
        csvChunks.push(lines.join('\r\n') + '\r\n');
        onProgress?.(exportedCount, exportedCount);
      }
    }

    const blob = new Blob(csvChunks, { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    return { exportedCount, filename };
  }

  /**
   * Triggers download of LibraryData.xlsx (or automatic lossless Books CSV when > 100,000 books
   * because browser ExcelJS cannot safely serialize > 100k styled XLSX rows without exhausting RAM).
   */
  static async downloadLibraryDataXlsx(
    onProgress?: (exported: number, total: number) => void
  ): Promise<LibraryDataDownloadResult> {
    const XLSX_SAFE_ROW_LIMIT = 100_000;
    let books = LibraryStorage.getBooks();
    const stats = await UnlimitedStorageDriver.refreshStats().catch(() =>
      UnlimitedStorageDriver.getStats().catch(() => null)
    );
    const totalDbBooks = stats?.totalBooks || 0;
    const effectiveTotal = Math.max(books.length, totalDbBooks);

    if (effectiveTotal > XLSX_SAFE_ROW_LIMIT) {
      const csvRes = await this.exportBooksCatalogCsvStreamed(onProgress);
      return {
        format: 'csv_fallback',
        totalBooks: csvRes.exportedCount,
        filename: csvRes.filename,
        message: `Catalog has ${csvRes.exportedCount.toLocaleString()} books (exceeds ExcelJS 100,000-row browser limit). Exported full lossless CSV (${csvRes.filename}) instead — use Export Transfer ZIP for complete multi-table backups.`,
      };
    }

    if (totalDbBooks > books.length) {
      const loaded: Book[] = [];
      await UnlimitedStorageDriver.iterateTableInChunks<Book>('books', 5000, async (chunk) => {
        for (let i = 0; i < chunk.length; i++) {
          loaded.push(chunk[i]);
        }
        onProgress?.(loaded.length, totalDbBooks);
      });
      if (loaded.length > 0) {
        books = loaded;
      }
    }

    const borrowers = LibraryStorage.getBorrowers();
    const transactions = LibraryStorage.getTransactions();

    const wb = await this.generateLibraryDataWorkbook(books, borrowers, transactions);
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const filename = `LibraryData_${getLocalTodayIso()}.xlsx`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    const activeCount = books.filter((b) => b.is_active !== false).length;
    return {
      format: 'xlsx',
      totalBooks: activeCount,
      filename,
      message: `Generated and downloaded ${filename} with ${activeCount.toLocaleString()} books & ${borrowers.length.toLocaleString()} members.`,
    };
  }
}
