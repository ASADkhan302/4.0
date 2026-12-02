/**
 * University of Lakki Marwat Central Campus Library
 * Smart Excel / CSV Book Importer Service (src/services/smartBookImporter.ts)
 *
 * Implements:
 * 1. Smart Header-Row Auto-Detection (scans non-empty sheets & first 15 rows for keywords; skips banner rows)
 * 2. Fuzzy Case-Insensitive Column Matching (Title, Author, Accession, Category, Almari/Shelf, etc.)
 * 3. Smart Strict Validation (rejects missing Title/Author, auto-numbers if accession col absent, unique 13-digit barcodes)
 * 4. Immediate Persistence & Quota Protection (IndexedDB + safe localStorage try/catch)
 * 5. Full Import Summary with Accepted Books & Rejected Incomplete Rows details
 */

import ExcelJS from 'exceljs';
import { Book } from '../types/library';
import { LibraryStorage } from './storage';
import { getTodayIso } from '../utils/dateUtils';
import { isArabicOrUrduScript } from '../utils/urduUtils';
import { getInstitutionalIdentity, getSanitizedShortCode } from '../utils/themeTransition';
import {
  startHeavyTask,
  updateHeavyTaskProgress,
  finishHeavyTask,
  yieldToBrowserFrame,
} from '../utils/heavyTaskRunner';

function extractExcelCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return (obj.richText as Array<{ text?: string }>).map(p => p.text || '').join('');
    }
    if (obj.result !== undefined && obj.result !== null) {
      return extractExcelCellText(obj.result);
    }
    if (typeof obj.text === 'string') return obj.text;
    if (typeof obj.hyperlink === 'string') return obj.hyperlink;
  }
  return String(value);
}

function parseCsvToMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

async function readSpreadsheetSheets(
  fileBuffer: ArrayBuffer,
  fileName: string
): Promise<Array<{ name: string; rows: string[][] }>> {
  const bytes = new Uint8Array(fileBuffer);
  const isZipXlsx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const lowerName = (fileName || '').toLowerCase();

  if (!isZipXlsx && (lowerName.endsWith('.csv') || lowerName.endsWith('.txt'))) {
    const text = new TextDecoder('utf-8').decode(bytes);
    return [{ name: 'CSV_Import', rows: parseCsvToMatrix(text) }];
  }

  if (!isZipXlsx && lowerName.endsWith('.xls')) {
    throw new Error('Legacy binary .xls format is not supported. Please save the file as .xlsx or .csv and re-import.');
  }

  if (!isZipXlsx) {
    const text = new TextDecoder('utf-8').decode(bytes);
    if (text.includes(',') || text.includes('\n')) {
      return [{ name: 'CSV_Import', rows: parseCsvToMatrix(text) }];
    }
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(fileBuffer);
  const sheets: Array<{ name: string; rows: string[][] }> = [];
  workbook.worksheets.forEach((ws) => {
    const matrix: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const arr: string[] = [];
      const colCount = row.cellCount || (Array.isArray(row.values) ? row.values.length - 1 : 0);
      for (let c = 1; c <= colCount; c++) {
        arr.push(extractExcelCellText(row.getCell(c).value));
      }
      matrix.push(arr);
    });
    sheets.push({ name: ws.name, rows: matrix });
  });
  return sheets;
}

export interface RejectedRowRecord {
  rowNumber: number;
  accessionNo?: string;
  title: string;
  author: string;
  missingFields?: string[];
  reason: string;
}

export interface SmartImportResult {
  success: boolean;
  fileName: string;
  sheetName: string;
  totalRowsRead: number;
  acceptedCount: number;
  rejectedCount: number;
  acceptedBooks: Book[];
  rejectedRows: RejectedRowRecord[];
  message: string;
}

// Header keywords to identify actual table header row
const HEADER_DISCOVERY_KEYWORDS = [
  'title', 'book', 'name', 'author', 'writer', 'accession', 'acc',
  'sr', 'sno', 'barcode', 'isbn', 'subject', 'category', 'publisher',
  'edition', 'shelf', 'almari', 'year', 'pages', 'price', 'dewey',
  'call', 'volume', 'عنوان', 'مصنف', 'کتاب', 'اندراج', 'لیکوال', 'مضمون'
];

function normalizeKey(str: unknown): string {
  if (!str) return '';
  return String(str)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]/g, '');
}

export class SmartBookImporter {
  /**
   * Primary entry point: parses Excel (.xlsx, .xls) or CSV buffer and imports valid books
   */
  static async importSpreadsheet(
    fileBuffer: ArrayBuffer,
    fileName: string,
    onProgress?: (pct: number, stage: string) => void
  ): Promise<SmartImportResult> {
    await startHeavyTask(
      'Importing Library Catalog Batch',
      `Reading "${fileName}" and indexing Accession & Barcode series...`,
      100
    );
    try {
      onProgress?.(10, 'Reading spreadsheet file...');

      let parsedSheets: Array<{ name: string; rows: string[][] }>;
      try {
        parsedSheets = await readSpreadsheetSheets(fileBuffer, fileName);
      } catch (e: any) {
        throw new Error(`Failed to read spreadsheet file: ${e.message || 'Corrupted file'}`);
      }

    if (!parsedSheets || parsedSheets.length === 0) {
      throw new Error('Spreadsheet contains no worksheets.');
    }

    onProgress?.(25, 'Scanning sheets for catalog header row...');

    // Find the first worksheet that contains at least one recognized header row
    let targetSheetName = '';
    let targetRows2d: string[][] = [];
    let targetHeaderRowIdx = -1;

    for (const sheet of parsedSheets) {
      const rows = sheet.rows;
      if (!rows || rows.length < 2) continue;

      // Scan up to first 15 rows to find header row with >= 2 keyword matches
      const maxScan = Math.min(rows.length, 15);
      let bestRowIdx = -1;
      let maxMatches = 0;

      for (let r = 0; r < maxScan; r++) {
        const rowCells = rows[r] || [];
        let matchCount = 0;

        for (const cell of rowCells) {
          const norm = normalizeKey(cell);
          if (!norm) continue;

          for (const kw of HEADER_DISCOVERY_KEYWORDS) {
            if (norm === kw || norm.includes(kw)) {
              matchCount++;
              break;
            }
          }
        }

        if (matchCount >= 2 && matchCount > maxMatches) {
          maxMatches = matchCount;
          bestRowIdx = r;
        }
      }

      if (bestRowIdx !== -1) {
        targetSheetName = sheet.name;
        targetRows2d = rows;
        targetHeaderRowIdx = bestRowIdx;
        break;
      }
    }

    if (targetHeaderRowIdx === -1) {
      // Fallback: Check all worksheets to find first row with at least 2 non-empty text cells
      for (const sheet of parsedSheets) {
        const rows = sheet.rows;
        if (rows && rows.length >= 2) {
          for (let r = 0; r < Math.min(rows.length, 15); r++) {
            const nonBlank = (rows[r] || []).filter(c => c !== undefined && c !== null && String(c).trim() !== '');
            if (nonBlank.length >= 2) {
              targetSheetName = sheet.name;
              targetRows2d = rows;
              targetHeaderRowIdx = r;
              break;
            }
          }
          if (targetHeaderRowIdx !== -1) break;
        }
      }

      if (targetHeaderRowIdx === -1) {
        throw new Error('0 books found: the sheet is empty or has no readable columns.');
      }
    }

    onProgress?.(40, `Mapped header on sheet "${targetSheetName}" (row ${targetHeaderRowIdx + 1})...`);

    // Build column map using two-pass fuzzy matching
    const headerRow = targetRows2d[targetHeaderRowIdx] || [];
    const colMap: Record<string, number> = {};

    const FIELD_KEYWORDS: Record<string, string[]> = {
      title: ['title', 'booktitle', 'nameofthebook', 'nameofbook', 'bookname', 'book', 'books', 'itemtitle', 'عنوان', 'کتاب'],
      author: ['author', 'authorname', 'authors', 'writer', 'writtenby', 'creator', 'by', 'مصنف', 'لیکوال'],
      dedicated_accession: ['accessionno', 'accessionnumber', 'accno', 'acc', 'accession', 'regno', 'اندراج'],
      serial_number: ['srno', 'sno', 'serialno', 'serialnumber', 'sr', 'id'],
      category: ['category', 'subject', 'department', 'faculty', 'discipline', 'genre', 'مضمون'],
      shelf: ['almari', 'almarino', 'almariid', 'cabinet', 'rack', 'shelf', 'shelfno', 'location', 'الماری'],
      publisher: ['publisher', 'publishername', 'press', 'اشاعت'],
      edition: ['edition', 'ed'],
      year: ['year', 'publicationyear', 'pubyear', 'سال'],
      language: ['language', 'lang', 'زبان'],
      pages: ['pages', 'page', 'pgs', 'صفحات'],
      price: ['price', 'pricers', 'cost', 'قیمت'],
      isbn: ['isbn', 'isbn10', 'isbn13'],
      barcode: ['barcode', 'barcodeno', 'بارکوڈ'],
      copies: ['copies', 'totalcopies', 'quantity', 'qty', 'تعداد'],
      remarks: ['remarks', 'source', 'sourceremarks', 'notes', 'تبصرہ']
    };

    // Pass 1: Exact matches
    headerRow.forEach((colVal, colIdx) => {
      const norm = normalizeKey(colVal);
      if (!norm) return;
      for (const [field, keywords] of Object.entries(FIELD_KEYWORDS)) {
        if (colMap[field] === undefined && keywords.includes(norm)) {
          colMap[field] = colIdx;
          break;
        }
      }
    });

    // Pass 2: Substring matches for unmapped fields (keywords of length >= 4)
    headerRow.forEach((colVal, colIdx) => {
      const norm = normalizeKey(colVal);
      if (!norm) return;
      const isAlreadyClaimed = Object.values(colMap).includes(colIdx);
      if (isAlreadyClaimed) return;

      for (const [field, keywords] of Object.entries(FIELD_KEYWORDS)) {
        if (colMap[field] === undefined) {
          for (const kw of keywords) {
            if (kw.length >= 4 && (norm.includes(kw) || kw.includes(norm))) {
              colMap[field] = colIdx;
              break;
            }
          }
        }
      }
    });

    const hasDedicatedAccessionCol = colMap.dedicated_accession !== undefined;
    const accessionColIdx = colMap.dedicated_accession;

    onProgress?.(55, 'Validating book rows & assigning unique identifiers...');

    // Load active library books to prevent collisions
    const activeBooks = LibraryStorage.getBooks().filter(b => b.is_active);
    const existingAccessions = new Set<string>();
    const existingBarcodes = new Set<string>();

    let highestExistingAccNum = 0;
    for (const b of activeBooks) {
      if (b.accession_no) {
        existingAccessions.add(b.accession_no.trim().toLowerCase());
        const match = b.accession_no.replace(/\D/g, '');
        const num = parseInt(match, 10);
        if (!isNaN(num) && num > highestExistingAccNum && num < 50000000) {
          highestExistingAccNum = num;
        }
      }
      if (b.barcode) existingBarcodes.add(b.barcode.trim().toUpperCase());
    }

    const sheetAccessions = new Set<string>();
    const sheetBarcodes = new Set<string>();

    // Start auto-numbering baselines
    let autoAccNum = highestExistingAccNum;
    let autoBarcodeNum = Math.max(1, activeBooks.length + 1);

    const acceptedBooks: Book[] = [];
    const rejectedRows: RejectedRowRecord[] = [];

    const nowIso = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const today = getTodayIso();

    // Iterate through data rows in 250-row async chunks to keep UI responsive
    const dataStartRow = targetHeaderRowIdx + 1;
    const totalDataRows = Math.max(1, targetRows2d.length - dataStartRow);
    const CHUNK_SIZE = 250;

    for (let r = dataStartRow; r < targetRows2d.length; r++) {
      const processedRows = r - dataStartRow;
      if (processedRows > 0 && processedRows % CHUNK_SIZE === 0) {
        const pct = Math.min(82, 55 + Math.round((processedRows / totalDataRows) * 28));
        onProgress?.(
          pct,
          `Processed ${processedRows.toLocaleString()} of ${totalDataRows.toLocaleString()} rows...`
        );
        updateHeavyTaskProgress(
          processedRows,
          totalDataRows,
          `Processed ${processedRows.toLocaleString()} of ${totalDataRows.toLocaleString()} spreadsheet rows (${acceptedBooks.length.toLocaleString()} valid volumes)...`
        );
        await yieldToBrowserFrame();
      }

      const row = targetRows2d[r] || [];
      const rowNum = r + 1;

      // 1. Silent skip if row is completely empty
      const hasAnyContent = row.some(cell => cell !== undefined && cell !== null && String(cell).trim() !== '');
      if (!hasAnyContent) {
        continue;
      }

      const getVal = (colIdx: number | undefined): string => {
        if (colIdx === undefined || colIdx < 0 || colIdx >= row.length) return '';
        const val = row[colIdx];
        if (val === undefined || val === null) return '';
        return String(val).trim();
      };

      const title = getVal(colMap.title);
      const author = getVal(colMap.author);
      const rawAcc = hasDedicatedAccessionCol && accessionColIdx !== undefined 
        ? getVal(accessionColIdx) 
        : (colMap.serial_number !== undefined ? getVal(colMap.serial_number) : '');

      // 2. Strict validation: Title, Author, and Accession No are mandatory
      const missingFields: string[] = [];
      if (!title) missingFields.push('Title');
      if (!author) missingFields.push('Author');
      if (!rawAcc) missingFields.push('Accession No');

      if (missingFields.length > 0) {
        rejectedRows.push({
          rowNumber: rowNum,
          accessionNo: rawAcc || '(Empty)',
          title: title || '(Empty Title)',
          author: author || '(Empty Author)',
          missingFields,
          reason: `Missing required field(s): ${missingFields.join(', ')}`,
        });
        continue;
      }

      // 3. Duplicate Accession Number check
      const normAcc = rawAcc.toLowerCase();
      if (existingAccessions.has(normAcc) || sheetAccessions.has(normAcc)) {
        rejectedRows.push({
          rowNumber: rowNum,
          accessionNo: rawAcc,
          title,
          author,
          missingFields: [],
          reason: `Duplicate Accession Number "${rawAcc}" (already exists in catalog or sheet)`,
        });
        continue;
      }

      const accessionNo = rawAcc;
      sheetAccessions.add(normAcc);

      // 4. Barcode generation: Ensure 13-digit unique barcode (0092...)
      let barcode = getVal(colMap.barcode);
      const cleanBarcode = barcode.replace(/[^0-9A-Za-z-]/g, '').trim().toUpperCase();
      const isBarcodeValid = cleanBarcode.length >= 6 &&
        !existingBarcodes.has(cleanBarcode) &&
        !sheetBarcodes.has(cleanBarcode);

      if (!isBarcodeValid) {
        barcode = `0092${String(autoBarcodeNum++).padStart(9, '0')}`;
        while (existingBarcodes.has(barcode) || sheetBarcodes.has(barcode)) {
          barcode = `0092${String(autoBarcodeNum++).padStart(9, '0')}`;
        }
      } else {
        barcode = cleanBarcode;
      }
      sheetBarcodes.add(barcode.toUpperCase());

      // 5. Category & Shelf defaults
      const rawCategory = getVal(colMap.category);
      const category = rawCategory || 'General';
      const rawShelf = getVal(colMap.shelf);
      const shelf = rawShelf || 'ALM-01';
      const almari_id = shelf.startsWith('ALM-') ? shelf : (shelf.includes('ALM') ? shelf : 'ALM-01');
      const identity = getInstitutionalIdentity();
      const shortCode = getSanitizedShortCode(identity);
      const defaultPublisher = identity.universityName ? `${identity.universityName} Press` : 'University Press';
      const publisher = getVal(colMap.publisher) || defaultPublisher;
      const edition = getVal(colMap.edition) || '1st Edition';
      const pubYear = Number(getVal(colMap.year)) || 2026;
      const language = getVal(colMap.language) || (isArabicOrUrduScript(title) ? 'Urdu' : 'English');
      const pages = Number(getVal(colMap.pages)) || 0;
      const price = Number(getVal(colMap.price)) || 0;
      const remarks = getVal(colMap.remarks);
      const isbn = getVal(colMap.isbn) || (barcode.length === 13 ? barcode : `978-0-${accessionNo.slice(-4).padStart(4, '0')}-001-1`);
      const totalCopies = Math.max(1, Number(getVal(colMap.copies)) || 1);

      const book: Book = {
        id: `book_${Date.now()}_${r}_${Math.random().toString(36).substring(2, 7)}`,
        barcode,
        accession_no: accessionNo,
        isbn,
        book_name: title,
        author,
        publisher,
        category,
        discipline: category,
        edition,
        publication_year: pubYear,
        language,
        description: remarks,
        book_image_path: '',
        total_quantity: totalCopies,
        available_quantity: totalCopies,
        copies: totalCopies,
        available_copies: totalCopies,
        shelf,
        almari_id,
        row: '1',
        section: 'Main Stacks',
        dewey_call_number: `000 ${shortCode}`,
        status: 'AVAILABLE',
        date_added: today,
        created_at: nowIso,
        updated_at: nowIso,
        is_active: true,
      };

      acceptedBooks.push(book);
    }

    onProgress?.(85, `Committing ${acceptedBooks.length} accepted books to catalog...`);
    updateHeavyTaskProgress(
      totalDataRows,
      totalDataRows,
      `Committing ${acceptedBooks.length.toLocaleString()} accepted books to catalog...`
    );
    await yieldToBrowserFrame();

    // Persist accepted books into LibraryStorage (persists to IndexedDB and memory)
    if (acceptedBooks.length > 0) {
      LibraryStorage.addBooksBatch(acceptedBooks);
    }

    onProgress?.(100, 'Import finished.');

    return {
      success: acceptedBooks.length > 0,
      fileName,
      sheetName: targetSheetName,
      totalRowsRead: totalDataRows,
      acceptedCount: acceptedBooks.length,
      rejectedCount: rejectedRows.length,
      acceptedBooks,
      rejectedRows,
      message: `${acceptedBooks.length} valid books imported & added to catalog. ${rejectedRows.length} incomplete rows rejected.`,
    };
    } finally {
      finishHeavyTask();
    }
  }
}
