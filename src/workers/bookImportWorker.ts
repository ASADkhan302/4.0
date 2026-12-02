import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import type { ImportFileType } from '../utils/importEtaCalculator';

export interface ParsedUniversalRow {
  rowNumber: number;
  title: string;
  accession_no: string;
  category: string;
  discipline: string;
  author: string;
  barcode: string;
  language: string;
  edition: string;
  publication_year: string;
  publisher: string;
  place: string;
  isbn: string;
  call_number: string;
  pages: string;
  price: number;
  binding: string;
  copies: number;
  date_added: string;
  shelf: string;
  status: string;
  remarks: string;
}

export type WorkerIncomingMessage =
  | {
      type: 'start';
      file: File;
      fileType: ImportFileType;
      chunkSize?: number;
    }
  | {
      type: 'ack';
      chunkIndex: number;
    }
  | {
      type: 'cancel';
    };

export type WorkerOutgoingMessage =
  | {
      type: 'stage';
      stage: 1 | 2;
      message: string;
      detectedDelimiter?: string;
      estimatedTotalRows?: number | null;
      detectedColumns?: string[];
    }
  | {
      type: 'chunk';
      rows: ParsedUniversalRow[];
      chunkIndex: number;
      bytesProcessed: number;
      totalRowsParsed: number;
      skippedRows: number;
      estimatedTotalRows: number | null;
    }
  | {
      type: 'done';
      totalRowsParsed: number;
      skippedRows: number;
      bytesProcessed: number;
      detectedColumns: string[];
    }
  | {
      type: 'error';
      message: string;
    };

type CanonicalField =
  | 'title'
  | 'accession_no'
  | 'category'
  | 'discipline'
  | 'author'
  | 'barcode'
  | 'language'
  | 'edition'
  | 'publication_year'
  | 'publisher'
  | 'place'
  | 'isbn'
  | 'call_number'
  | 'pages'
  | 'price'
  | 'binding'
  | 'copies'
  | 'date_added'
  | 'shelf'
  | 'status'
  | 'remarks';

const HEADER_ALIASES: Record<CanonicalField, string[]> = {
  title: [
    'book title',
    'title',
    'book name',
    'name of book',
    'book_name',
    'book_title',
    'booktitle',
    'bookname',
    'name',
    'volume title',
    'publication title',
    'کتاب کا نام',
    'عنوان',
    'نام کتاب',
  ],
  accession_no: [
    'accession no',
    'accession number',
    'acc no',
    'acc#',
    'acc_no',
    'accession_no',
    'accession_number',
    'accession',
    'acc',
    'sr no',
    'sr#',
    'sr_no',
    's no',
    's.no',
    'serial no',
    'serial number',
    'serial_no',
    'reg no',
    'registration no',
    'نمبر شمار',
    'رجسٹریشن نمبر',
    'اکسیشن نمبر',
  ],
  category: [
    'book group',
    'book_group',
    'group',
    'subject',
    'category',
    'main subject',
    'sub category',
    'genre',
    'classification',
    'collection',
    'مضمون',
    'زمرہ',
    'گروپ',
  ],
  discipline: [
    'discipline',
    'department',
    'dept',
    'faculty',
    'program',
    'branch',
    'school',
    'شعبہ',
  ],
  author: [
    'author',
    'author name',
    'authors',
    'author_name',
    'writer',
    'editor',
    'compiler',
    'by',
    'مصنف',
    'مؤلف',
    'مصنف کا نام',
  ],
  barcode: [
    'barcode',
    'barcode no',
    'barcode number',
    'barcode_no',
    'code',
    'book code',
    'book_code',
    'ean',
    'ean13',
    'item barcode',
    'بارکوڈ',
  ],
  language: ['language', 'lang', 'medium', 'زبان'],
  edition: ['edition', 'ed', 'ed.', 'edition no', 'ایڈیشن'],
  publication_year: [
    'year',
    'pub year',
    'pub_year',
    'publication year',
    'publication_year',
    'year of publication',
    'year_of_publication',
    'copyright year',
    'سال',
    'سال اشاعت',
  ],
  publisher: [
    'publisher',
    'publisher name',
    'publisher_name',
    'published by',
    'published_by',
    'press',
    'imprint',
    'ناشر',
  ],
  place: [
    'place',
    'place of pub',
    'place of publication',
    'place_of_pub',
    'place_of_publication',
    'city',
    'location',
    'مقام اشاعت',
  ],
  isbn: ['isbn', 'isbn 13', 'isbn-13', 'isbn13', 'isbn_13', 'isbn 10', 'isbn-10', 'isbn10', 'issn'],
  call_number: [
    'call number',
    'call no',
    'call_no',
    'call_number',
    'ddc',
    'dewey',
    'dewey call no',
    'dewey call number',
    'dewey_call_no',
    'dewey_call_number',
    'class no',
    'class number',
    'class_no',
    'کال نمبر',
  ],
  pages: ['pages', 'total pages', 'total_pages', 'page count', 'page_count', 'pp', 'صفحات'],
  price: [
    'price',
    'cost',
    'price rs',
    'price_rs',
    'price pkr',
    'price_pkr',
    'cost rs',
    'amount',
    'rate',
    'value',
    'قیمت',
  ],
  binding: ['binding', 'bind type', 'bind_type', 'cover', 'format', 'جلد'],
  copies: [
    'copies',
    'total copies',
    'total_copies',
    'total quantity',
    'total_quantity',
    'qty',
    'quantity',
    'copy',
    'stock',
    'volume count',
    'تعداد',
  ],
  date_added: [
    'date added',
    'date_added',
    'date',
    'date of entry',
    'date_of_entry',
    'entry date',
    'entry_date',
    'acquisition date',
    'acquisition_date',
    'added on',
    'created_at',
    'تاریخ',
  ],
  shelf: [
    'shelf',
    'shelf no',
    'shelf_no',
    'shelf label',
    'shelf_label',
    'almari',
    'almari code',
    'almari_code',
    'almari_name',
    'cupboard',
    'rack',
    'cabinet',
    'الماری',
    'شیلف',
  ],
  status: ['status', 'condition', 'copy_status', 'availability', 'حالت'],
  remarks: [
    'remarks',
    'notes',
    'source',
    'source remarks',
    'source_remarks',
    'source/remarks',
    'vendor',
    'donated by',
    'supplier',
    'description',
    'کیفیت',
  ],
};

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

let cancelled = false;
let pendingAckChunkIndex: number | null = null;
let pendingAckResolver: (() => void) | null = null;

function releasePendingAck(): void {
  pendingAckChunkIndex = null;
  if (pendingAckResolver) {
    const fn = pendingAckResolver;
    pendingAckResolver = null;
    fn();
  }
}

function waitForChunkAck(chunkIndex: number): Promise<void> {
  if (cancelled) return Promise.resolve();
  pendingAckChunkIndex = chunkIndex;
  return new Promise<void>((resolve) => {
    pendingAckResolver = resolve;
  });
}

function normalizeHeaderToken(raw: string): string {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[_\-./\\|:#()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const EXACT_HEADER_LOOKUP = new Map<string, CanonicalField>();
(Object.keys(HEADER_ALIASES) as CanonicalField[]).forEach((field) => {
  for (const alias of HEADER_ALIASES[field]) {
    EXACT_HEADER_LOOKUP.set(normalizeHeaderToken(alias), field);
  }
});

function resolveCanonicalField(headerRaw: string): CanonicalField | null {
  const normalized = normalizeHeaderToken(headerRaw);
  if (!normalized) return null;

  const exact = EXACT_HEADER_LOOKUP.get(normalized);
  if (exact) return exact;

  // Substring fuzzy fallbacks for multi-word university headers
  if (normalized.includes('title') || normalized.includes('book name') || normalized.includes('کتاب')) {
    return 'title';
  }
  if (normalized.includes('accession') || normalized.startsWith('acc ') || normalized.includes('sr no') || normalized.includes('serial')) {
    return 'accession_no';
  }
  if (normalized.includes('author') || normalized.includes('writer') || normalized.includes('مصنف')) {
    return 'author';
  }
  if (normalized.includes('barcode') || normalized.includes('ean')) {
    return 'barcode';
  }
  if (normalized.includes('isbn') || normalized.includes('issn')) {
    return 'isbn';
  }
  if (normalized.includes('dewey') || normalized.includes('call no') || normalized.includes('call num') || normalized.includes('ddc')) {
    return 'call_number';
  }
  if (normalized.includes('discipline') || normalized.includes('department') || normalized.includes('faculty')) {
    return 'discipline';
  }
  if (normalized.includes('group') || normalized.includes('subject') || normalized.includes('category')) {
    return 'category';
  }
  if (normalized.includes('publisher') || normalized.includes('published by')) {
    return 'publisher';
  }
  if (normalized.includes('year') || normalized.includes('pub yr')) {
    return 'publication_year';
  }
  if (normalized.includes('edition')) {
    return 'edition';
  }
  if (normalized.includes('language') || normalized === 'lang') {
    return 'language';
  }
  if (normalized.includes('page')) {
    return 'pages';
  }
  if (normalized.includes('price') || normalized.includes('cost') || normalized.includes('amount')) {
    return 'price';
  }
  if (normalized.includes('binding') || normalized.includes('cover')) {
    return 'binding';
  }
  if (normalized.includes('cop') || normalized.includes('qty') || normalized.includes('quantity')) {
    return 'copies';
  }
  if (normalized.includes('almari') || normalized.includes('shelf') || normalized.includes('rack') || normalized.includes('cupboard')) {
    return 'shelf';
  }
  if (normalized.includes('date')) {
    return 'date_added';
  }
  if (normalized.includes('place') || normalized.includes('city')) {
    return 'place';
  }
  if (normalized.includes('status')) {
    return 'status';
  }
  if (normalized.includes('remark') || normalized.includes('note') || normalized.includes('source') || normalized.includes('vendor')) {
    return 'remarks';
  }
  return null;
}

function cleanString(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value).replace(/\r\n/g, ' ').replace(/[\r\n]+/g, ' ').trim();
  return s;
}

function cleanIdentifier(value: unknown): string {
  const s = cleanString(value);
  if (!s) return '';
  if (/^\d+\.0+$/.test(s)) return s.replace(/\.0+$/, '');
  return s;
}

function parseSafeNumber(value: unknown, fallback = 0): number {
  const s = cleanString(value).replace(/[,₹$€£]/g, '').replace(/^(rs\.?|pkr|usd)\s*/i, '');
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function stripDangerousKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDangerousKeys);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      out[k] = stripDangerousKeys(v);
    }
    return out;
  }
  return value;
}

interface ColumnMapResult {
  fieldByColIndex: Map<number, CanonicalField>;
  detectedColumns: string[];
  matchCount: number;
}

function buildColumnMapFromRow(cells: string[]): ColumnMapResult {
  const fieldByColIndex = new Map<number, CanonicalField>();
  const usedFields = new Set<CanonicalField>();
  const detectedColumns: string[] = [];

  for (let idx = 0; idx < cells.length; idx++) {
    const raw = cleanString(cells[idx]);
    if (!raw) continue;
    const canonical = resolveCanonicalField(raw);
    if (canonical && !usedFields.has(canonical)) {
      fieldByColIndex.set(idx, canonical);
      usedFields.add(canonical);
      detectedColumns.push(raw);
    }
  }

  return {
    fieldByColIndex,
    detectedColumns,
    matchCount: fieldByColIndex.size,
  };
}

function mapCellsToRow(
  cells: string[],
  fieldByColIndex: Map<number, CanonicalField>,
  rowNumber: number
): ParsedUniversalRow | null {
  const values: Partial<Record<CanonicalField, string>> = {};
  let nonEmptyCount = 0;

  if (fieldByColIndex.size > 0) {
    fieldByColIndex.forEach((field, colIdx) => {
      const val = cleanString(cells[colIdx]);
      if (val) {
        values[field] = val;
        nonEmptyCount++;
      }
    });
  } else {
    // Positional fallback if spreadsheet has no recognized headers
    const fallbackOrder: CanonicalField[] = [
      'accession_no',
      'title',
      'author',
      'category',
      'publisher',
      'publication_year',
      'isbn',
      'barcode',
    ];
    for (let i = 0; i < Math.min(cells.length, fallbackOrder.length); i++) {
      const val = cleanString(cells[i]);
      if (val) {
        values[fallbackOrder[i]] = val;
        nonEmptyCount++;
      }
    }
  }

  if (nonEmptyCount === 0) return null;

  const title = cleanString(values.title);
  const author = cleanString(values.author);
  const acc = cleanIdentifier(values.accession_no);
  const isbn = cleanIdentifier(values.isbn);
  const barcode = cleanIdentifier(values.barcode);

  // Skip banner/blank rows that lack any meaningful bibliographic field
  if (!title && !author && !acc && !isbn && !barcode) {
    return null;
  }

  const category = cleanString(values.category) || cleanString(values.discipline) || 'General';
  const discipline = cleanString(values.discipline) || category;
  const copiesRaw = Math.round(parseSafeNumber(values.copies, 1));
  const copies = Math.max(1, Math.min(500, copiesRaw || 1));
  const price = Math.max(0, parseSafeNumber(values.price, 0));

  return {
    rowNumber,
    title: title || (acc ? `Volume #${acc}` : `Untitled Book #${rowNumber}`),
    accession_no: acc,
    category,
    discipline,
    author: author || 'Unknown Author',
    barcode,
    language: cleanString(values.language) || 'English',
    edition: cleanString(values.edition),
    publication_year: cleanIdentifier(values.publication_year),
    publisher: cleanString(values.publisher),
    place: cleanString(values.place),
    isbn,
    call_number: cleanString(values.call_number),
    pages: cleanIdentifier(values.pages),
    price,
    binding: cleanString(values.binding) || 'Hardbound',
    copies,
    date_added: cleanString(values.date_added),
    shelf: cleanString(values.shelf),
    status: cleanString(values.status) || 'AVAILABLE',
    remarks: cleanString(values.remarks),
  };
}

function mapObjectToRow(
  rawObj: Record<string, unknown>,
  rowNumber: number
): ParsedUniversalRow | null {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return null;
  const values: Partial<Record<CanonicalField, string>> = {};
  let nonEmptyCount = 0;

  for (const [k, rawVal] of Object.entries(rawObj)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    if (rawVal === null || rawVal === undefined) continue;
    const strVal =
      typeof rawVal === 'object' ? '' : cleanString(rawVal);
    if (!strVal) continue;
    const field = resolveCanonicalField(k);
    if (field && !values[field]) {
      values[field] = strVal;
      nonEmptyCount++;
    }
  }

  if (nonEmptyCount === 0) return null;

  const title = cleanString(values.title);
  const author = cleanString(values.author);
  const acc = cleanIdentifier(values.accession_no);
  const isbn = cleanIdentifier(values.isbn);
  const barcode = cleanIdentifier(values.barcode);
  if (!title && !author && !acc && !isbn && !barcode) return null;

  const category = cleanString(values.category) || cleanString(values.discipline) || 'General';
  const discipline = cleanString(values.discipline) || category;
  const copiesRaw = Math.round(parseSafeNumber(values.copies, 1));
  const copies = Math.max(1, Math.min(500, copiesRaw || 1));
  const price = Math.max(0, parseSafeNumber(values.price, 0));

  return {
    rowNumber,
    title: title || (acc ? `Volume #${acc}` : `Untitled Book #${rowNumber}`),
    accession_no: acc,
    category,
    discipline,
    author: author || 'Unknown Author',
    barcode,
    language: cleanString(values.language) || 'English',
    edition: cleanString(values.edition),
    publication_year: cleanIdentifier(values.publication_year),
    publisher: cleanString(values.publisher),
    place: cleanString(values.place),
    isbn,
    call_number: cleanString(values.call_number),
    pages: cleanIdentifier(values.pages),
    price,
    binding: cleanString(values.binding) || 'Hardbound',
    copies,
    date_added: cleanString(values.date_added),
    shelf: cleanString(values.shelf),
    status: cleanString(values.status) || 'AVAILABLE',
    remarks: cleanString(values.remarks),
  };
}

// ---------------------------------------------------------------------------
// XML & XLSX Streaming Helpers (fflate)
// ---------------------------------------------------------------------------

function decodeXmlEntities(text: string): string {
  if (!text || text.indexOf('&') === -1) return text;
  return text.replace(
    /&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g,
    (match, entity: string) => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x')) {
            const code = parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          if (entity.startsWith('#')) {
            const code = parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          return match;
        }
      }
    }
  );
}

function parseSharedStringsXml(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    let combined = '';
    tRegex.lastIndex = 0;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      combined += decodeXmlEntities(tMatch[1]);
    }
    strings.push(combined);
  }
  return strings;
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    }
  }
  return Math.max(0, idx - 1);
}

function parseWorksheetRowXml(rowXml: string, sharedStrings: string[]): string[] {
  const cells: string[] = [];
  const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let nextImplicitCol = 0;
  let match: RegExpExecArray | null;

  while ((match = cellRegex.exec(rowXml)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';

    const refMatch = /\br="([A-Za-z]+)\d+"/.exec(attrs);
    const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : nextImplicitCol;
    nextImplicitCol = colIdx + 1;

    if (!inner) {
      cells[colIdx] = '';
      continue;
    }

    const typeMatch = /\bt="([^"]+)"/.exec(attrs);
    const cellType = typeMatch ? typeMatch[1] : '';

    let value = '';
    if (cellType === 's') {
      const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/.exec(inner);
      if (vMatch) {
        const idx = parseInt(vMatch[1].trim(), 10);
        value = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
      }
    } else if (cellType === 'inlineStr') {
      const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tRegex.exec(inner)) !== null) {
        value += decodeXmlEntities(tMatch[1]);
      }
    } else if (cellType === 'str' || cellType === 'b' || cellType === 'e') {
      const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/.exec(inner);
      value = vMatch ? decodeXmlEntities(vMatch[1]) : '';
    } else {
      const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/.exec(inner);
      if (vMatch) {
        value = decodeXmlEntities(vMatch[1].trim());
      } else {
        const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner);
        value = tMatch ? decodeXmlEntities(tMatch[1]) : '';
      }
    }

    cells[colIdx] = value;
  }

  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === undefined) cells[i] = '';
  }
  return cells;
}

function extractDimensionTotalRows(xmlHeaderChunk: string): number | null {
  const dimMatch = /<dimension\b[^>]*\bref="[A-Za-z]+\d+:[A-Za-z]+(\d+)"/i.exec(xmlHeaderChunk);
  if (!dimMatch) return null;
  const total = parseInt(dimMatch[1], 10);
  if (!Number.isFinite(total) || total <= 1) return null;
  return Math.max(1, total - 1);
}

async function streamParseXlsx(file: File, chunkSize: number): Promise<void> {
  self.postMessage({
    type: 'stage',
    stage: 1,
    message: 'Unpacking Excel workbook structure…',
  } satisfies WorkerOutgoingMessage);

  const rawBuffer = new Uint8Array(await file.arrayBuffer());
  if (cancelled) return;

  // Step 1: Fast filtered extraction of sharedStrings.xml so it is ready before streaming any sheet
  let sharedStrings: string[] = [];
  let targetSheetPath = '';

  const metadataEntries = unzipSync(rawBuffer, {
    filter(entry) {
      const lower = entry.name.toLowerCase();
      if (lower === 'xl/sharedstrings.xml') return true;
      if (!targetSheetPath && /^xl\/worksheets\/sheet\d+\.xml$/i.test(lower)) {
        targetSheetPath = entry.name;
      }
      return false;
    },
  });

  if (cancelled) return;

  for (const [entryName, bytes] of Object.entries(metadataEntries)) {
    if (entryName.toLowerCase() === 'xl/sharedstrings.xml') {
      const xml = new TextDecoder('utf-8').decode(bytes);
      sharedStrings = parseSharedStringsXml(xml);
    }
  }

  if (!targetSheetPath) {
    // Fallback: pick first worksheet found in zip
    const sheetCandidates: string[] = [];
    unzipSync(rawBuffer, {
      filter(entry) {
        if (/^xl\/worksheets\/.*\.xml$/i.test(entry.name)) {
          sheetCandidates.push(entry.name);
        }
        return false;
      },
    });
    sheetCandidates.sort();
    targetSheetPath = sheetCandidates[0] || '';
  }

  if (!targetSheetPath) {
    throw new Error('No worksheet data found inside this Excel workbook.');
  }

  self.postMessage({
    type: 'stage',
    stage: 2,
    message: 'Streaming Excel rows through Web Worker…',
  } satisfies WorkerOutgoingMessage);

  let estimatedTotalRows: number | null = null;
  let dimensionChecked = false;
  let headerResolved = false;
  let headerCandidatesBuffer: Array<{ cells: string[]; rowNum: number }> = [];
  let fieldByColIndex = new Map<number, CanonicalField>();
  let detectedColumns: string[] = [];

  let chunkBuffer: ParsedUniversalRow[] = [];
  let chunkIndex = 0;
  let totalRowsParsed = 0;
  let skippedRows = 0;
  let rawRowCounter = 0;
  let xmlCarry = '';
  let decodedTextBytes = 0;
  const decoder = new TextDecoder('utf-8');

  let lastFlushedChunkIndex = 0;

  const flushChunk = (bytesProcessed: number) => {
    if (chunkBuffer.length === 0 || cancelled) return;
    chunkIndex++;
    lastFlushedChunkIndex = chunkIndex;
    const payload = chunkBuffer;
    chunkBuffer = [];
    self.postMessage({
      type: 'chunk',
      rows: payload,
      chunkIndex,
      bytesProcessed: Math.min(file.size, bytesProcessed),
      totalRowsParsed,
      skippedRows,
      estimatedTotalRows,
    } satisfies WorkerOutgoingMessage);
  };

  const processRowCells = (cells: string[], bytesProcessed: number) => {
    rawRowCounter++;
    if (!headerResolved) {
      const candidate = buildColumnMapFromRow(cells);
      if (candidate.matchCount >= 2) {
        headerResolved = true;
        fieldByColIndex = candidate.fieldByColIndex;
        detectedColumns = candidate.detectedColumns;
        headerCandidatesBuffer = [];
        self.postMessage({
          type: 'stage',
          stage: 2,
          message: `Matched ${detectedColumns.length} library columns — streaming records…`,
          detectedColumns,
          estimatedTotalRows,
        } satisfies WorkerOutgoingMessage);
        return;
      }

      headerCandidatesBuffer.push({ cells, rowNum: rawRowCounter });
      if (headerCandidatesBuffer.length >= 15) {
        // Pick best-matching row among first 15, or fall back to positional mapping
        let bestIdx = -1;
        let bestScore = 0;
        let bestMap: ColumnMapResult | null = null;
        for (let i = 0; i < headerCandidatesBuffer.length; i++) {
          const res = buildColumnMapFromRow(headerCandidatesBuffer[i].cells);
          if (res.matchCount > bestScore) {
            bestScore = res.matchCount;
            bestIdx = i;
            bestMap = res;
          }
        }
        headerResolved = true;
        if (bestMap && bestScore >= 1) {
          fieldByColIndex = bestMap.fieldByColIndex;
          detectedColumns = bestMap.detectedColumns;
          const remaining = headerCandidatesBuffer.slice(bestIdx + 1);
          headerCandidatesBuffer = [];
          for (const item of remaining) {
            const parsed = mapCellsToRow(item.cells, fieldByColIndex, item.rowNum);
            if (parsed) {
              chunkBuffer.push(parsed);
              totalRowsParsed++;
              if (chunkBuffer.length >= chunkSize) flushChunk(bytesProcessed);
            } else {
              skippedRows++;
            }
          }
        } else {
          const replay = headerCandidatesBuffer;
          headerCandidatesBuffer = [];
          for (const item of replay) {
            const parsed = mapCellsToRow(item.cells, fieldByColIndex, item.rowNum);
            if (parsed) {
              chunkBuffer.push(parsed);
              totalRowsParsed++;
              if (chunkBuffer.length >= chunkSize) flushChunk(bytesProcessed);
            } else {
              skippedRows++;
            }
          }
        }
      }
      return;
    }

    const parsed = mapCellsToRow(cells, fieldByColIndex, rawRowCounter);
    if (parsed) {
      chunkBuffer.push(parsed);
      totalRowsParsed++;
      if (chunkBuffer.length >= chunkSize) {
        flushChunk(bytesProcessed);
      }
    } else {
      skippedRows++;
    }
  };

  let streamError: Error | null = null;
  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);

  unzipper.onfile = (entry) => {
    if (entry.name !== targetSheetPath) return;
    entry.ondata = (err, data, final) => {
      if (err) {
        streamError = err;
        return;
      }
      if (cancelled) return;
      decodedTextBytes += data.byteLength;
      xmlCarry += decoder.decode(data, { stream: !final });

      if (!dimensionChecked && xmlCarry.length > 0) {
        if (xmlCarry.includes('<sheetData') || xmlCarry.length > 4096) {
          estimatedTotalRows = extractDimensionTotalRows(xmlCarry);
          dimensionChecked = true;
          if (estimatedTotalRows) {
            self.postMessage({
              type: 'stage',
              stage: 2,
              message: `Detected ~${estimatedTotalRows.toLocaleString()} spreadsheet rows…`,
              estimatedTotalRows,
            } satisfies WorkerOutgoingMessage);
          }
        }
      }

      // Estimate proportional file bytes processed
      const approxBytes = Math.min(
        file.size,
        Math.round(
          estimatedTotalRows && rawRowCounter > 0
            ? (rawRowCounter / Math.max(1, estimatedTotalRows)) * file.size
            : Math.min(file.size * 0.95, decodedTextBytes / 3.5)
        )
      );

      let searchStart = 0;
      while (!cancelled) {
        const rowStart = xmlCarry.indexOf('<row', searchStart);
        if (rowStart === -1) {
          // Keep tail in case "<row" was split across chunk boundary
          xmlCarry = xmlCarry.slice(Math.max(0, xmlCarry.length - 8));
          break;
        }
        const rowEnd = xmlCarry.indexOf('</row>', rowStart);
        if (rowEnd === -1) {
          // Also handle self-closing empty <row ... />
          const selfClose = xmlCarry.indexOf('/>', rowStart);
          const tagClose = xmlCarry.indexOf('>', rowStart);
          if (selfClose !== -1 && selfClose + 1 === tagClose) {
            searchStart = selfClose + 2;
            continue;
          }
          xmlCarry = xmlCarry.slice(rowStart);
          break;
        }
        const rowXml = xmlCarry.slice(rowStart, rowEnd + 6);
        searchStart = rowEnd + 6;
        const cells = parseWorksheetRowXml(rowXml, sharedStrings);
        processRowCells(cells, approxBytes);
      }

      if (final && !cancelled) {
        // Flush any buffered small-file rows (<15 rows total without obvious header)
        if (!headerResolved && headerCandidatesBuffer.length > 0) {
          const firstCandidate = buildColumnMapFromRow(headerCandidatesBuffer[0].cells);
          const startIdx = firstCandidate.matchCount >= 1 ? 1 : 0;
          if (firstCandidate.matchCount >= 1) {
            fieldByColIndex = firstCandidate.fieldByColIndex;
            detectedColumns = firstCandidate.detectedColumns;
          }
          for (let i = startIdx; i < headerCandidatesBuffer.length; i++) {
            const parsed = mapCellsToRow(
              headerCandidatesBuffer[i].cells,
              fieldByColIndex,
              headerCandidatesBuffer[i].rowNum
            );
            if (parsed) {
              chunkBuffer.push(parsed);
              totalRowsParsed++;
            } else {
              skippedRows++;
            }
          }
          headerCandidatesBuffer = [];
        }
        flushChunk(file.size);
      }
    };
    entry.start();
  };

  // Push compressed file in 128 KB slices and await main-thread ACK backpressure after flushed chunks
  const SLICE_BYTES = 128 * 1024;
  let ackedChunkIndex = 0;
  for (let offset = 0; offset < rawBuffer.byteLength; offset += SLICE_BYTES) {
    if (cancelled || streamError) break;
    const end = Math.min(rawBuffer.byteLength, offset + SLICE_BYTES);
    const isFinal = end >= rawBuffer.byteLength;
    unzipper.push(rawBuffer.subarray(offset, end), isFinal);
    if (lastFlushedChunkIndex > ackedChunkIndex && !cancelled && !streamError) {
      await waitForChunkAck(lastFlushedChunkIndex);
      ackedChunkIndex = lastFlushedChunkIndex;
    }
  }

  if (streamError) {
    throw streamError;
  }

  if (!cancelled) {
    self.postMessage({
      type: 'done',
      totalRowsParsed,
      skippedRows,
      bytesProcessed: file.size,
      detectedColumns,
    } satisfies WorkerOutgoingMessage);
  }
}

// ---------------------------------------------------------------------------
// Delimited Text (.csv, .tsv, .txt) Streaming Parser
// ---------------------------------------------------------------------------

function detectDelimiter(sampleText: string, fileType: ImportFileType): string {
  if (fileType === 'tsv') return '\t';
  const lines = sampleText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 8);

  const candidates = [',', '\t', ';'];
  let best = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = lines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (!inQuotes && ch === delim) count++;
      }
      return count;
    });
    const nonZero = counts.filter((c) => c > 0);
    if (nonZero.length === 0) continue;
    const avg = nonZero.reduce((a, b) => a + b, 0) / nonZero.length;
    const consistency = nonZero.length / Math.max(1, lines.length);
    const score = avg * consistency;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }

  return best;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        fields.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  fields.push(current);
  return fields;
}

async function streamParseDelimited(
  file: File,
  fileType: ImportFileType,
  chunkSize: number
): Promise<void> {
  self.postMessage({
    type: 'stage',
    stage: 1,
    message: 'Inspecting text stream & auto-detecting delimiter…',
  } satisfies WorkerOutgoingMessage);

  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8');

  let delimiter: string | null = null;
  let carry = '';
  let inQuotes = false;
  let bytesProcessed = 0;
  let headerResolved = false;
  let headerCandidates: Array<{ cells: string[]; rowNum: number }> = [];
  let fieldByColIndex = new Map<number, CanonicalField>();
  let detectedColumns: string[] = [];

  let chunkBuffer: ParsedUniversalRow[] = [];
  let chunkIndex = 0;
  let totalRowsParsed = 0;
  let skippedRows = 0;
  let rawRowCounter = 0;

  const flushChunk = async () => {
    if (chunkBuffer.length === 0 || cancelled) return;
    chunkIndex++;
    const currentIdx = chunkIndex;
    const payload = chunkBuffer;
    chunkBuffer = [];
    const avgBytesPerRow = totalRowsParsed > 0 ? bytesProcessed / totalRowsParsed : 145;
    const estTotal =
      avgBytesPerRow > 0 ? Math.max(totalRowsParsed, Math.round(file.size / avgBytesPerRow)) : null;

    self.postMessage({
      type: 'chunk',
      rows: payload,
      chunkIndex: currentIdx,
      bytesProcessed: Math.min(file.size, bytesProcessed),
      totalRowsParsed,
      skippedRows,
      estimatedTotalRows: estTotal,
    } satisfies WorkerOutgoingMessage);
    await waitForChunkAck(currentIdx);
  };

  const handleCompleteLine = (line: string) => {
    const trimmed = line.replace(/^\uFEFF/, '');
    if (!trimmed.trim()) return;
    rawRowCounter++;
    const cells = parseDelimitedLine(trimmed, delimiter || ',');

    if (!headerResolved) {
      const candidate = buildColumnMapFromRow(cells);
      if (candidate.matchCount >= 2) {
        headerResolved = true;
        fieldByColIndex = candidate.fieldByColIndex;
        detectedColumns = candidate.detectedColumns;
        headerCandidates = [];
        self.postMessage({
          type: 'stage',
          stage: 2,
          message: `Detected ${detectedColumns.length} columns — streaming records…`,
          detectedDelimiter: delimiter || ',',
          detectedColumns,
        } satisfies WorkerOutgoingMessage);
        return;
      }

      headerCandidates.push({ cells, rowNum: rawRowCounter });
      if (headerCandidates.length >= 15) {
        let bestIdx = -1;
        let bestScore = 0;
        let bestMap: ColumnMapResult | null = null;
        for (let i = 0; i < headerCandidates.length; i++) {
          const res = buildColumnMapFromRow(headerCandidates[i].cells);
          if (res.matchCount > bestScore) {
            bestScore = res.matchCount;
            bestIdx = i;
            bestMap = res;
          }
        }
        headerResolved = true;
        const replayStart = bestMap && bestScore >= 1 ? bestIdx + 1 : 0;
        if (bestMap && bestScore >= 1) {
          fieldByColIndex = bestMap.fieldByColIndex;
          detectedColumns = bestMap.detectedColumns;
        }
        for (let i = replayStart; i < headerCandidates.length; i++) {
          const parsed = mapCellsToRow(
            headerCandidates[i].cells,
            fieldByColIndex,
            headerCandidates[i].rowNum
          );
          if (parsed) {
            chunkBuffer.push(parsed);
            totalRowsParsed++;
          } else {
            skippedRows++;
          }
        }
        headerCandidates = [];
      }
      return;
    }

    const parsed = mapCellsToRow(cells, fieldByColIndex, rawRowCounter);
    if (parsed) {
      chunkBuffer.push(parsed);
      totalRowsParsed++;
    } else {
      skippedRows++;
    }
  };

  try {
    while (!cancelled) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesProcessed += value.byteLength;
      const decoded = decoder.decode(value, { stream: true });
      carry += decoded;

      if (!delimiter) {
        delimiter = detectDelimiter(carry.slice(0, 8192), fileType);
        self.postMessage({
          type: 'stage',
          stage: 2,
          message: `Streaming ${delimiter === '\t' ? 'TSV' : 'CSV'} records in real time…`,
          detectedDelimiter: delimiter,
        } satisfies WorkerOutgoingMessage);
      }

      // Extract quote-safe complete lines from carry
      let lineStart = 0;
      for (let i = 0; i < carry.length; i++) {
        const ch = carry[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
          const line = carry.slice(lineStart, i);
          if (ch === '\r' && i + 1 < carry.length && carry[i + 1] === '\n') {
            i++;
          }
          lineStart = i + 1;
          handleCompleteLine(line);
          if (chunkBuffer.length >= chunkSize) {
            await flushChunk();
            if (cancelled) break;
          }
        }
      }
      carry = carry.slice(lineStart);
    }

    if (cancelled) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel error
      }
      return;
    }

    carry += decoder.decode();
    if (carry.trim()) {
      handleCompleteLine(carry);
    }

    if (!headerResolved && headerCandidates.length > 0) {
      const firstCandidate = buildColumnMapFromRow(headerCandidates[0].cells);
      const startIdx = firstCandidate.matchCount >= 1 ? 1 : 0;
      if (firstCandidate.matchCount >= 1) {
        fieldByColIndex = firstCandidate.fieldByColIndex;
        detectedColumns = firstCandidate.detectedColumns;
      }
      for (let i = startIdx; i < headerCandidates.length; i++) {
        const parsed = mapCellsToRow(
          headerCandidates[i].cells,
          fieldByColIndex,
          headerCandidates[i].rowNum
        );
        if (parsed) {
          chunkBuffer.push(parsed);
          totalRowsParsed++;
        } else {
          skippedRows++;
        }
      }
      headerCandidates = [];
    }

    await flushChunk();

    self.postMessage({
      type: 'done',
      totalRowsParsed,
      skippedRows,
      bytesProcessed: file.size,
      detectedColumns,
    } satisfies WorkerOutgoingMessage);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// JSON & NDJSON Streaming Parser (Prototype-Pollution Safe)
// ---------------------------------------------------------------------------

async function streamParseJsonOrNdjson(file: File, chunkSize: number): Promise<void> {
  self.postMessage({
    type: 'stage',
    stage: 1,
    message: 'Inspecting JSON / NDJSON stream…',
  } satisfies WorkerOutgoingMessage);

  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8');

  let bytesProcessed = 0;
  let chunkBuffer: ParsedUniversalRow[] = [];
  let chunkIndex = 0;
  let totalRowsParsed = 0;
  let skippedRows = 0;
  let rawRowCounter = 0;
  const detectedColumnSet = new Set<string>();

  const flushChunk = async () => {
    if (chunkBuffer.length === 0 || cancelled) return;
    chunkIndex++;
    const currentIdx = chunkIndex;
    const payload = chunkBuffer;
    chunkBuffer = [];
    const avgBytes = totalRowsParsed > 0 ? bytesProcessed / totalRowsParsed : 220;
    const estTotal =
      avgBytes > 0 ? Math.max(totalRowsParsed, Math.round(file.size / avgBytes)) : null;

    self.postMessage({
      type: 'chunk',
      rows: payload,
      chunkIndex: currentIdx,
      bytesProcessed: Math.min(file.size, bytesProcessed),
      totalRowsParsed,
      skippedRows,
      estimatedTotalRows: estTotal,
    } satisfies WorkerOutgoingMessage);
    await waitForChunkAck(currentIdx);
  };

  const ingestObject = (obj: unknown) => {
    const clean = stripDangerousKeys(obj);
    if (!clean || typeof clean !== 'object' || Array.isArray(clean)) {
      skippedRows++;
      return;
    }
    rawRowCounter++;
    const record = clean as Record<string, unknown>;
    if (detectedColumnSet.size < 25) {
      for (const k of Object.keys(record)) {
        if (resolveCanonicalField(k)) detectedColumnSet.add(k);
      }
    }
    const parsed = mapObjectToRow(record, rawRowCounter);
    if (parsed) {
      chunkBuffer.push(parsed);
      totalRowsParsed++;
    } else {
      skippedRows++;
    }
  };

  // Sniff first non-empty chunk to decide NDJSON vs JSON array/wrapper
  let initialText = '';
  let streamDone = false;
  while (!streamDone && initialText.trim().length < 256 && !cancelled) {
    const { value, done } = await reader.read();
    if (done) {
      streamDone = true;
      break;
    }
    bytesProcessed += value.byteLength;
    initialText += decoder.decode(value, { stream: true });
  }

  if (cancelled) {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    return;
  }

  const trimmedStart = initialText.replace(/^\uFEFF/, '').trimStart();
  const isNdjsonByName = file.name.toLowerCase().endsWith('.ndjson');
  const firstNewline = trimmedStart.indexOf('\n');
  const firstLine = firstNewline !== -1 ? trimmedStart.slice(0, firstNewline).trim() : '';
  const looksLikeNdjson =
    isNdjsonByName ||
    (trimmedStart.startsWith('{') &&
      firstLine.endsWith('}') &&
      (() => {
        try {
          const parsedLine = JSON.parse(firstLine);
          if (parsedLine && typeof parsedLine === 'object' && !Array.isArray(parsedLine)) {
            // If it's a wrapper like {"books": [...]}, not NDJSON
            const vals = Object.values(parsedLine);
            if (vals.some((v) => Array.isArray(v))) return false;
            return true;
          }
        } catch {
          return false;
        }
        return false;
      })());

  self.postMessage({
    type: 'stage',
    stage: 2,
    message: looksLikeNdjson
      ? 'Streaming NDJSON records line by line…'
      : 'Streaming JSON catalog array records…',
  } satisfies WorkerOutgoingMessage);

  try {
    if (looksLikeNdjson) {
      let carry = initialText.replace(/^\uFEFF/, '');
      const processLines = async () => {
        let idx = carry.indexOf('\n');
        while (idx !== -1 && !cancelled) {
          const line = carry.slice(0, idx).trim();
          carry = carry.slice(idx + 1);
          if (line) {
            try {
              ingestObject(JSON.parse(line));
              if (chunkBuffer.length >= chunkSize) {
                await flushChunk();
              }
            } catch {
              skippedRows++;
            }
          }
          idx = carry.indexOf('\n');
        }
      };

      await processLines();

      while (!streamDone && !cancelled) {
        const { value, done } = await reader.read();
        if (done) break;
        bytesProcessed += value.byteLength;
        carry += decoder.decode(value, { stream: true });
        await processLines();
      }

      if (cancelled) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return;
      }

      carry += decoder.decode();
      if (carry.trim()) {
        try {
          ingestObject(JSON.parse(carry.trim()));
        } catch {
          skippedRows++;
        }
      }
      await flushChunk();
    } else {
      // Streaming top-level JSON array object extractor (supports `[...]` and `{"books":[...]}`)
      let carry = initialText.replace(/^\uFEFF/, '');
      let arrayStarted = false;
      let inString = false;
      let escaped = false;
      let braceDepth = 0;
      let objectStart = -1;

      const scanBuffer = async () => {
        let consumedUntil = 0;

        for (let i = 0; i < carry.length; i++) {
          if (cancelled) return;
          const ch = carry[i];

          if (inString) {
            if (escaped) {
              escaped = false;
            } else if (ch === '\\') {
              escaped = true;
            } else if (ch === '"') {
              inString = false;
            }
            continue;
          }

          if (ch === '"') {
            inString = true;
            continue;
          }

          if (!arrayStarted) {
            if (ch === '[') {
              arrayStarted = true;
              consumedUntil = i + 1;
            }
            continue;
          }

          if (ch === '{') {
            if (braceDepth === 0) {
              objectStart = i;
            }
            braceDepth++;
          } else if (ch === '}') {
            braceDepth--;
            if (braceDepth === 0 && objectStart !== -1) {
              const objJson = carry.slice(objectStart, i + 1);
              objectStart = -1;
              consumedUntil = i + 1;
              try {
                ingestObject(JSON.parse(objJson));
                if (chunkBuffer.length >= chunkSize) {
                  await flushChunk();
                }
              } catch {
                skippedRows++;
              }
            }
          } else if (ch === ']' && braceDepth === 0) {
            consumedUntil = i + 1;
            break;
          }
        }

        if (objectStart !== -1) {
          carry = carry.slice(objectStart);
          objectStart = 0;
        } else if (consumedUntil > 0) {
          carry = carry.slice(consumedUntil);
        }
      };

      await scanBuffer();

      while (!streamDone && !cancelled) {
        const { value, done } = await reader.read();
        if (done) break;
        bytesProcessed += value.byteLength;
        carry += decoder.decode(value, { stream: true });
        await scanBuffer();
      }

      if (cancelled) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return;
      }

      carry += decoder.decode();
      await scanBuffer();
      await flushChunk();
    }

    self.postMessage({
      type: 'done',
      totalRowsParsed,
      skippedRows,
      bytesProcessed: file.size,
      detectedColumns: Array.from(detectedColumnSet),
    } satisfies WorkerOutgoingMessage);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// Worker Message Handler
// ---------------------------------------------------------------------------

self.onmessage = async (event: MessageEvent<WorkerIncomingMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'ack') {
    if (pendingAckChunkIndex === null || msg.chunkIndex >= pendingAckChunkIndex) {
      releasePendingAck();
    }
    return;
  }

  if (msg.type === 'cancel') {
    cancelled = true;
    releasePendingAck();
    return;
  }

  if (msg.type === 'start') {
    cancelled = false;
    const chunkSize = Math.max(250, Math.min(5000, msg.chunkSize || 2000));

    try {
      if (msg.fileType === 'xlsx') {
        await streamParseXlsx(msg.file, chunkSize);
      } else if (msg.fileType === 'csv' || msg.fileType === 'tsv') {
        await streamParseDelimited(msg.file, msg.fileType, chunkSize);
      } else if (msg.fileType === 'json') {
        await streamParseJsonOrNdjson(msg.file, chunkSize);
      } else {
        throw new Error(`Unsupported worker format: ${msg.fileType}`);
      }
    } catch (err) {
      if (!cancelled) {
        const message =
          err instanceof Error ? err.message : 'Unexpected file parsing error in worker.';
        self.postMessage({
          type: 'error',
          message,
        } satisfies WorkerOutgoingMessage);
      }
    }
  }
};
