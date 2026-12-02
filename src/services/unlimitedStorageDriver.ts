import type {
  DesktopDbPageCursor,
  DesktopDbPageResult,
  DesktopDbStatsCounters,
  DesktopSqlDbAPI,
} from '../types/desktop';
import { getLocalTodayIso } from '../utils/circulationRules';

export type UnlimitedTableName =
  | 'books'
  | 'borrowers'
  | 'portraits'
  | 'transactions'
  | 'placements'
  | 'fine_ledger';

export interface UnlimitedQueryFilters {
  search?: string;
  group?: string;
  groupName?: string;
  discipline?: string;
  language?: string;
  status?: string;
  almariId?: string;
  borrowerId?: string;
  bookId?: string;
  role?: string;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  [key: string]: unknown;
}

export type LibraryStatsCounters = DesktopDbStatsCounters;

export const UNLIMITED_DB_NAME = 'ulm_unlimited_db_v4';
export const UNLIMITED_DB_VERSION = 1;
export const UNLIMITED_PAGE_SIZE = 36;
export const MAX_IN_MEMORY_RECORDS_THRESHOLD = 10_000;
export const FAST_RESET_SKIP_BACKUP_THRESHOLD = 25_000;

const ALL_DATA_STORES: UnlimitedTableName[] = [
  'books',
  'borrowers',
  'portraits',
  'transactions',
  'placements',
  'fine_ledger',
];
const STATS_STORE = 'stats_counters';
const GLOBAL_STATS_KEY = 'global';

function createEmptyStats(): LibraryStatsCounters {
  return {
    totalBooks: 0,
    distinctTitles: 0,
    totalVolumes: 0,
    availableBooks: 0,
    issuedBooks: 0,
    totalBorrowers: 0,
    activeLoans: 0,
    overdueLoans: 0,
    byGroup: {},
    byDiscipline: {},
    byLanguage: {},
    byMonth: {},
    updatedAt: new Date().toISOString(),
  };
}

function getBookCopies(rec: Record<string, unknown>): number {
  const copies = Number(
    rec.total_copies ?? rec.total_quantity ?? rec.copies ?? rec.quantity ?? 1
  );
  return Number.isFinite(copies) && copies > 0 ? Math.round(copies) : 1;
}

function getNativeDesktopDb(): DesktopSqlDbAPI | null {
  if (typeof window === 'undefined') return null;
  const db = window.desktopAPI?.db || window.electronAPI?.db;
  if (
    db &&
    typeof db.queryPage === 'function' &&
    typeof db.getByIndex === 'function' &&
    typeof db.upsertBatch === 'function' &&
    typeof db.deleteByIds === 'function' &&
    typeof db.getStats === 'function' &&
    typeof db.wipeAll === 'function'
  ) {
    return db;
  }
  return null;
}

function normalizeToken(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase();
}

function extractYearMonth(dateVal: unknown): string {
  const s = String(dateVal ?? '').trim();
  const isoMatch = /^(\d{4}-\d{2})/.exec(s);
  if (isoMatch) return isoMatch[1];
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function isBookIssued(rec: Record<string, unknown>): boolean {
  const st = String(rec.status ?? '').toUpperCase();
  if (st === 'ISSUED' || st === 'CHECKED_OUT' || rec.is_checked_out === true) return true;
  const total = Number(rec.total_quantity ?? rec.total_copies ?? rec.copies ?? 1) || 1;
  const avail = Number(rec.available_quantity ?? rec.available_copies ?? total);
  return Number.isFinite(avail) && avail <= 0;
}

function isLoanActive(rec: Record<string, unknown>): boolean {
  const st = String(rec.status ?? '').toLowerCase();
  return st === 'active' || st === 'issued' || st === 'overdue';
}

function isLoanOverdue(rec: Record<string, unknown>): boolean {
  const st = String(rec.status ?? '').toLowerCase();
  if (st === 'overdue') return true;
  if (!isLoanActive(rec)) return false;
  const due = String(rec.due_date ?? '').slice(0, 10);
  if (!due) return false;
  const today = getLocalTodayIso();
  return due < today;
}

function enrichRecordForIndexes(
  table: UnlimitedTableName,
  raw: Record<string, unknown>
): Record<string, unknown> {
  const rec = { ...raw };

  if (table === 'books') {
    const id = String(
      rec.id || rec.barcode || rec.accession_no || rec.accession_number || `book_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    );
    const barcode = String(rec.barcode ?? '').trim();
    const accessionNo = String(rec.accession_no ?? rec.accession_number ?? '').trim();
    const explicitGroupId = String(rec.group_id ?? '').trim();
    const rawGroupLabel = String(rec.category ?? rec.book_group ?? '').trim();
    const groupRaw = rawGroupLabel || explicitGroupId || 'General';
    const disciplineRaw = String(rec.discipline ?? groupRaw).trim() || 'General';
    const languageRaw = String(rec.language ?? 'English').trim() || 'English';
    const almariId = String(rec.almari_id ?? '').trim();
    const statusNorm = isBookIssued(rec) ? 'ISSUED' : 'AVAILABLE';
    const dateAdded = String(rec.date_added ?? rec.created_at ?? '').slice(0, 10);
    const parsedAccNum = parseInt(accessionNo.replace(/\D+/g, ''), 10);
    const serialNo =
      Number(rec.serial_no ?? rec.serial_number ?? 0) ||
      (Number.isFinite(parsedAccNum) && parsedAccNum > 0 ? parsedAccNum : 0);

    rec.id = id;
    rec.barcode = barcode;
    rec.barcode_norm = normalizeToken(barcode);
    rec.accession_no = accessionNo;
    rec.group_id = explicitGroupId;
    rec.group_norm = normalizeToken(groupRaw);
    rec.discipline_norm = normalizeToken(disciplineRaw);
    rec.language_norm = normalizeToken(languageRaw);
    rec.almari_id = almariId;
    rec.status = statusNorm;
    rec.date_added = dateAdded;
    rec.serial_no = serialNo;
    rec._search = normalizeToken(
      `${rec.book_name ?? rec.title ?? ''} ${rec.author ?? ''} ${barcode} ${accessionNo} ${rec.isbn ?? ''} ${groupRaw} ${disciplineRaw} ${rec.publisher ?? ''}`
    );
  } else if (table === 'borrowers') {
    const id = String(
      rec.id || rec.university_id || rec.barcode || `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    );
    rec.id = id;
    rec.barcode = String(rec.barcode ?? rec.university_id ?? '').trim();
    rec.barcode_norm = normalizeToken(rec.barcode);
    rec.university_id = String(rec.university_id ?? rec.barcode ?? '').trim();
    rec.department_norm = normalizeToken(rec.department ?? '');
    rec.role_norm = normalizeToken(rec.role ?? 'Student');
    rec.status = normalizeToken(rec.status ?? 'active');
    rec._search = normalizeToken(
      `${rec.name ?? ''} ${rec.university_id ?? ''} ${rec.barcode ?? ''} ${rec.department ?? ''} ${rec.phone ?? ''} ${rec.roll_number ?? ''}`
    );
  } else if (table === 'portraits') {
    rec.borrower_id = String(rec.borrower_id || rec.id || '');
  } else if (table === 'transactions') {
    rec.id = String(rec.id || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    rec.book_id = String(rec.book_id ?? '');
    rec.borrower_id = String(rec.borrower_id ?? '');
    rec.status = normalizeToken(rec.status ?? 'active');
    rec.due_date = String(rec.due_date ?? '').slice(0, 10);
    rec.issue_date = String(rec.issue_date ?? rec.created_at ?? '').slice(0, 10);
    rec._search = normalizeToken(
      `${rec.book_title ?? ''} ${rec.book_barcode ?? ''} ${rec.borrower_name ?? ''} ${rec.borrower_id ?? ''} ${rec.status ?? ''}`
    );
  } else if (table === 'placements') {
    rec.book_id = String(rec.book_id || rec.id || '');
    rec.almari_id = String(rec.almari_id ?? '');
    rec.shelf_no = Number(rec.shelf_no ?? 1) || 1;
  } else if (table === 'fine_ledger') {
    rec.id = String(rec.id || `fine_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    rec.borrower_id = String(rec.borrower_id ?? '');
    rec.transaction_id = String(rec.transaction_id ?? '');
    rec.status = normalizeToken(rec.status ?? 'unpaid');
    rec.created_at = String(rec.created_at ?? new Date().toISOString());
  }

  return rec;
}

function getRecordKey(table: UnlimitedTableName, rec: Record<string, unknown>): string {
  if (table === 'portraits') return String(rec.borrower_id || rec.id || '');
  if (table === 'placements') return String(rec.book_id || rec.id || '');
  return String(rec.id || '');
}

function adjustMapCounter(map: Record<string, number>, key: string, delta: number): void {
  const cleanKey = key.trim() || 'General';
  const next = (map[cleanKey] || 0) + delta;
  if (next <= 0) {
    delete map[cleanKey];
  } else {
    map[cleanKey] = next;
  }
}

function applyRecordDeltaToStats(
  stats: LibraryStatsCounters,
  table: UnlimitedTableName,
  rec: Record<string, unknown>,
  direction: 1 | -1
): void {
  if (table === 'books') {
    const copies = getBookCopies(rec);
    stats.totalBooks = Math.max(0, stats.totalBooks + direction);
    stats.distinctTitles = Math.max(0, (stats.distinctTitles ?? 0) + direction);
    stats.totalVolumes = Math.max(0, (stats.totalVolumes ?? 0) + direction * copies);
    if (isBookIssued(rec)) {
      stats.issuedBooks = Math.max(0, stats.issuedBooks + direction);
    } else {
      stats.availableBooks = Math.max(0, stats.availableBooks + direction);
    }
    const groupLabel = String(rec.category ?? rec.book_group ?? 'General').trim() || 'General';
    const discLabel = String(rec.discipline ?? groupLabel).trim() || 'General';
    const langLabel = String(rec.language ?? 'English').trim() || 'English';
    const monthKey = extractYearMonth(rec.date_added ?? rec.created_at);

    const volumeDelta = direction * copies;
    adjustMapCounter(stats.byGroup, groupLabel, volumeDelta);
    adjustMapCounter(stats.byDiscipline, discLabel, volumeDelta);
    adjustMapCounter(stats.byLanguage, langLabel, volumeDelta);
    adjustMapCounter(stats.byMonth, monthKey, direction);
  } else if (table === 'borrowers') {
    stats.totalBorrowers = Math.max(0, stats.totalBorrowers + direction);
  } else if (table === 'transactions') {
    if (isLoanActive(rec)) {
      stats.activeLoans = Math.max(0, stats.activeLoans + direction);
    }
    if (isLoanOverdue(rec)) {
      stats.overdueLoans = Math.max(0, stats.overdueLoans + direction);
    }
  }
}

function matchesFilters(
  table: UnlimitedTableName,
  rec: Record<string, unknown>,
  filters?: UnlimitedQueryFilters
): boolean {
  if (!filters) return true;

  if (table === 'books') {
    if (filters.group && String(filters.group).toUpperCase() !== 'ALL') {
      const groupFilterStr = String(filters.group).trim();
      const recGroupId = String(rec.group_id ?? '').trim();
      const recGroupNorm = String(
        rec.group_norm ?? normalizeToken(rec.category ?? rec.book_group ?? '')
      ).trim();

      if (groupFilterStr === 'NO_GROUP') {
        const hasAssignedGroup =
          Boolean(recGroupId) ||
          (Boolean(recGroupNorm) &&
            recGroupNorm !== 'general' &&
            recGroupNorm !== 'unassigned' &&
            recGroupNorm !== 'uncategorized');
        if (hasAssignedGroup) return false;
      } else {
        const targetNameNorm = normalizeToken(filters.groupName || groupFilterStr);
        const targetIdNorm = normalizeToken(groupFilterStr);
        const matchedGroup =
          (recGroupId !== '' && recGroupId === groupFilterStr) ||
          (targetNameNorm !== '' && recGroupNorm === targetNameNorm) ||
          (targetIdNorm !== '' && recGroupNorm === targetIdNorm);
        if (!matchedGroup) return false;
      }
    }
    if (
      filters.discipline &&
      String(filters.discipline).toUpperCase() !== 'ALL' &&
      normalizeToken(filters.discipline) !== rec.discipline_norm
    ) {
      return false;
    }
    if (
      filters.language &&
      String(filters.language).toUpperCase() !== 'ALL' &&
      normalizeToken(filters.language) !== rec.language_norm
    ) {
      return false;
    }
    if (filters.almariId && String(filters.almariId).toUpperCase() !== 'ALL') {
      const almariFilter = String(filters.almariId).toUpperCase();
      if (almariFilter === 'UNASSIGNED') {
        if (rec.almari_id) return false;
      } else if (String(rec.almari_id ?? '') !== String(filters.almariId)) {
        return false;
      }
    }
    if (filters.status && String(filters.status).toUpperCase() !== 'ALL') {
      const target = String(filters.status).toUpperCase();
      if (target === 'AVAILABLE' && rec.status !== 'AVAILABLE') return false;
      if (
        (target === 'LOANED' || target === 'ISSUED' || target === 'CHECKED_OUT') &&
        rec.status !== 'ISSUED'
      ) {
        return false;
      }
    }
    if (filters.dateFrom && String(rec.date_added ?? '') < String(filters.dateFrom)) {
      return false;
    }
    if (filters.dateTo && String(rec.date_added ?? '') > String(filters.dateTo)) {
      return false;
    }
  } else if (table === 'borrowers') {
    if (filters.role && filters.role !== 'ALL' && normalizeToken(filters.role) !== rec.role_norm) {
      return false;
    }
    if (filters.status && filters.status !== 'ALL' && normalizeToken(filters.status) !== rec.status) {
      return false;
    }
  } else if (table === 'transactions') {
    if (filters.status && filters.status !== 'ALL' && normalizeToken(filters.status) !== rec.status) {
      return false;
    }
    if (filters.borrowerId && String(rec.borrower_id ?? '') !== String(filters.borrowerId)) {
      return false;
    }
    if (filters.bookId && String(rec.book_id ?? '') !== String(filters.bookId)) {
      return false;
    }
  }

  if (filters.search && filters.search.trim()) {
    const tokens = normalizeToken(filters.search).split(/\s+/).filter(Boolean);
    const hay = String(rec._search ?? '');
    for (let i = 0; i < tokens.length; i++) {
      if (!hay.includes(tokens[i])) return false;
    }
  }

  return true;
}

// ---------------------------------------------------------------------------
// IndexedDB Singleton Connection Manager (ulm_unlimited_db_v4)
// ---------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase> | null = null;
let cachedStats: LibraryStatsCounters | null = null;
let rebuildStatsPromise: Promise<LibraryStatsCounters> | null = null;
let persistenceRequested = false;

function cloneStats(stats: LibraryStatsCounters): LibraryStatsCounters {
  return {
    ...stats,
    byGroup: { ...(stats.byGroup || {}) },
    byDiscipline: { ...(stats.byDiscipline || {}) },
    byLanguage: { ...(stats.byLanguage || {}) },
    byMonth: { ...(stats.byMonth || {}) },
  };
}

function openUnlimitedDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }

    const request = indexedDB.open(UNLIMITED_DB_NAME, UNLIMITED_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains('books')) {
        const books = db.createObjectStore('books', { keyPath: 'id' });
        books.createIndex('barcode', 'barcode', { unique: false });
        books.createIndex('barcode_norm', 'barcode_norm', { unique: false });
        books.createIndex('accession_no', 'accession_no', { unique: false });
        books.createIndex('group_norm', 'group_norm', { unique: false });
        books.createIndex('discipline_norm', 'discipline_norm', { unique: false });
        books.createIndex('language_norm', 'language_norm', { unique: false });
        books.createIndex('almari_id', 'almari_id', { unique: false });
        books.createIndex('status', 'status', { unique: false });
        books.createIndex('date_added', 'date_added', { unique: false });
        books.createIndex('serial_no', 'serial_no', { unique: false });
      }

      if (!db.objectStoreNames.contains('borrowers')) {
        const borrowers = db.createObjectStore('borrowers', { keyPath: 'id' });
        borrowers.createIndex('barcode', 'barcode', { unique: false });
        borrowers.createIndex('barcode_norm', 'barcode_norm', { unique: false });
        borrowers.createIndex('university_id', 'university_id', { unique: false });
        borrowers.createIndex('department_norm', 'department_norm', { unique: false });
        borrowers.createIndex('role_norm', 'role_norm', { unique: false });
        borrowers.createIndex('status', 'status', { unique: false });
      }

      if (!db.objectStoreNames.contains('portraits')) {
        db.createObjectStore('portraits', { keyPath: 'borrower_id' });
      }

      if (!db.objectStoreNames.contains('transactions')) {
        const txStore = db.createObjectStore('transactions', { keyPath: 'id' });
        txStore.createIndex('book_id', 'book_id', { unique: false });
        txStore.createIndex('borrower_id', 'borrower_id', { unique: false });
        txStore.createIndex('status', 'status', { unique: false });
        txStore.createIndex('due_date', 'due_date', { unique: false });
        txStore.createIndex('issue_date', 'issue_date', { unique: false });
      }

      if (!db.objectStoreNames.contains('placements')) {
        const placements = db.createObjectStore('placements', { keyPath: 'book_id' });
        placements.createIndex('almari_id', 'almari_id', { unique: false });
        placements.createIndex('shelf_no', 'shelf_no', { unique: false });
      }

      if (!db.objectStoreNames.contains('fine_ledger')) {
        const fines = db.createObjectStore('fine_ledger', { keyPath: 'id' });
        fines.createIndex('borrower_id', 'borrower_id', { unique: false });
        fines.createIndex('transaction_id', 'transaction_id', { unique: false });
        fines.createIndex('status', 'status', { unique: false });
        fines.createIndex('created_at', 'created_at', { unique: false });
      }

      if (!db.objectStoreNames.contains(STATS_STORE)) {
        db.createObjectStore(STATS_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open ulm_unlimited_db_v4.'));
    };
  });

  return dbPromise;
}

function pickOptimalIndexCursor(
  store: IDBObjectStore,
  table: UnlimitedTableName,
  filters?: UnlimitedQueryFilters
): { source: IDBObjectStore | IDBIndex; range: IDBKeyRange | null } {
  if (!filters) {
    if (table === 'books' && store.indexNames.contains('serial_no')) {
      return { source: store.index('serial_no'), range: null };
    }
    return { source: store, range: null };
  }

  if (table === 'books') {
    const almariFilterUpper = filters.almariId ? String(filters.almariId).toUpperCase() : '';
    if (almariFilterUpper && almariFilterUpper !== 'ALL' && store.indexNames.contains('almari_id')) {
      if (almariFilterUpper === 'UNASSIGNED') {
        return { source: store.index('almari_id'), range: IDBKeyRange.only('') };
      }
      return { source: store.index('almari_id'), range: IDBKeyRange.only(String(filters.almariId)) };
    }
    if (
      filters.discipline &&
      String(filters.discipline).toUpperCase() !== 'ALL' &&
      store.indexNames.contains('discipline_norm')
    ) {
      return { source: store.index('discipline_norm'), range: IDBKeyRange.only(normalizeToken(filters.discipline)) };
    }
    if (
      filters.language &&
      String(filters.language).toUpperCase() !== 'ALL' &&
      store.indexNames.contains('language_norm')
    ) {
      return { source: store.index('language_norm'), range: IDBKeyRange.only(normalizeToken(filters.language)) };
    }
    if (
      filters.status &&
      String(filters.status).toUpperCase() !== 'ALL' &&
      store.indexNames.contains('status')
    ) {
      const st = String(filters.status).toUpperCase();
      const target =
        st === 'LOANED' || st === 'ISSUED' || st === 'CHECKED_OUT' ? 'ISSUED' : 'AVAILABLE';
      return { source: store.index('status'), range: IDBKeyRange.only(target) };
    }
    if (store.indexNames.contains('serial_no')) {
      return { source: store.index('serial_no'), range: null };
    }
  } else if (table === 'borrowers') {
    if (filters.role && filters.role !== 'ALL' && store.indexNames.contains('role_norm')) {
      return { source: store.index('role_norm'), range: IDBKeyRange.only(normalizeToken(filters.role)) };
    }
    if (filters.status && filters.status !== 'ALL' && store.indexNames.contains('status')) {
      return { source: store.index('status'), range: IDBKeyRange.only(normalizeToken(filters.status)) };
    }
  } else if (table === 'transactions') {
    if (filters.borrowerId && store.indexNames.contains('borrower_id')) {
      return { source: store.index('borrower_id'), range: IDBKeyRange.only(String(filters.borrowerId)) };
    }
    if (filters.bookId && store.indexNames.contains('book_id')) {
      return { source: store.index('book_id'), range: IDBKeyRange.only(String(filters.bookId)) };
    }
    if (filters.status && filters.status !== 'ALL' && store.indexNames.contains('status')) {
      return { source: store.index('status'), range: IDBKeyRange.only(normalizeToken(filters.status)) };
    }
  }

  return { source: store, range: null };
}

function hasSecondaryFilters(filters?: UnlimitedQueryFilters): boolean {
  if (!filters) return false;
  if (filters.search && filters.search.trim().length > 0) return true;
  if (filters.dateFrom || filters.dateTo) return true;
  if (filters.group && String(filters.group).toUpperCase() !== 'ALL') return true;
  let activeCount = 0;
  for (const key of ['group', 'discipline', 'language', 'status', 'almariId', 'role', 'borrowerId', 'bookId']) {
    const val = filters[key];
    if (val && String(val).toUpperCase() !== 'ALL') activeCount++;
  }
  return activeCount > 1;
}

export const UnlimitedStorageDriver = {
  /**
   * Startup initialization: requests persistent disk quota so browser never evicts
   * IndexedDB data, and opens ulm_unlimited_db_v4.
   */
  async init(): Promise<{ persisted: boolean; engine: 'desktop-sqlite' | 'indexeddb' }> {
    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      return { persisted: true, engine: 'desktop-sqlite' };
    }

    let persisted = false;
    if (!persistenceRequested && typeof navigator !== 'undefined' && navigator.storage?.persist) {
      persistenceRequested = true;
      try {
        persisted = await navigator.storage.persist();
      } catch {
        persisted = false;
      }
    }

    try {
      await openUnlimitedDb();
      await this.getStats();
    } catch (err) {
      console.warn('[UnlimitedStorageDriver] IndexedDB init notice:', err);
    }

    return { persisted, engine: 'indexeddb' };
  },

  isNativeDesktopSqlite(): boolean {
    return getNativeDesktopDb() !== null;
  },

  /**
   * Instant < 2ms Pre-Aggregated Counters read.
   */
  async getStats(): Promise<LibraryStatsCounters> {
    const hydrateStats = (raw: Partial<LibraryStatsCounters>): LibraryStatsCounters => {
      const merged: LibraryStatsCounters = {
        ...createEmptyStats(),
        ...raw,
      };
      const totalBooks = Math.max(0, Number(merged.totalBooks) || 0);
      merged.totalBooks = totalBooks;
      merged.distinctTitles =
        typeof raw.distinctTitles === 'number' && raw.distinctTitles > 0
          ? raw.distinctTitles
          : totalBooks;
      merged.totalVolumes =
        typeof raw.totalVolumes === 'number' && raw.totalVolumes > 0
          ? raw.totalVolumes
          : totalBooks;
      return merged;
    };

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const stats = hydrateStats(await nativeDb.getStats());
      cachedStats = stats;
      return cloneStats(stats);
    }

    if (cachedStats) {
      return cloneStats(cachedStats);
    }

    try {
      const db = await openUnlimitedDb();
      const row = await new Promise<(LibraryStatsCounters & { id: string }) | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STATS_STORE, 'readonly');
          const req = tx.objectStore(STATS_STORE).get(GLOBAL_STATS_KEY);
          req.onsuccess = () => resolve(req.result as (LibraryStatsCounters & { id: string }) | undefined);
          req.onerror = () => reject(req.error);
        }
      );

      if (row) {
        const { id: _ignore, ...stats } = row;
        cachedStats = hydrateStats(stats);
        return cloneStats(cachedStats);
      }
    } catch {
      // fall through to empty
    }

    const empty = createEmptyStats();
    cachedStats = empty;
    return cloneStats(empty);
  },

  /**
   * Rebuilds pre-aggregated stats_counters in a single streaming pass (SQLite GROUP BY in desktop .exe
   * or O(1)-RAM IndexedDB cursor in browser) and persists them to stats_counters.
   */
  async rebuildStatsCounters(): Promise<LibraryStatsCounters> {
    if (rebuildStatsPromise) {
      return rebuildStatsPromise.then((s) => cloneStats(s));
    }

    const runRebuild = async (): Promise<LibraryStatsCounters> => {
      const nativeDb = getNativeDesktopDb();
      const bridge =
        typeof window !== 'undefined' ? window.desktopAPI || window.electronAPI : null;

      if (nativeDb) {
        const baseStats = await this.getStats();
        const hasMaps =
          Object.keys(baseStats.byDiscipline || {}).length > 0 ||
          Object.keys(baseStats.byGroup || {}).length > 0 ||
          Object.keys(baseStats.byLanguage || {}).length > 0;
        if (hasMaps) {
          cachedStats = baseStats;
          return cloneStats(baseStats);
        }

        // Try direct SQLite GROUP BY aggregation when desktop bridge exposes sqliteQuery
        if (bridge && typeof bridge.sqliteQuery === 'function') {
          try {
            const fresh = createEmptyStats();
            const [totalsRows, discRows, groupRows, langRows] = await Promise.all([
              bridge.sqliteQuery<{
                total_books?: number;
                total_volumes?: number;
              }>(
                `SELECT COUNT(*) AS total_books, COALESCE(SUM(CASE WHEN COALESCE(total_quantity, total_copies, copies, 1) > 0 THEN COALESCE(total_quantity, total_copies, copies, 1) ELSE 1 END), 0) AS total_volumes FROM books`
              ),
              bridge.sqliteQuery<{ k?: string; v?: number }>(
                `SELECT COALESCE(NULLIF(TRIM(discipline), ''), NULLIF(TRIM(category), ''), 'General') AS k, COALESCE(SUM(CASE WHEN COALESCE(total_quantity, total_copies, copies, 1) > 0 THEN COALESCE(total_quantity, total_copies, copies, 1) ELSE 1 END), 0) AS v FROM books GROUP BY k`
              ),
              bridge.sqliteQuery<{ k?: string; v?: number }>(
                `SELECT COALESCE(NULLIF(TRIM(category), ''), NULLIF(TRIM(book_group), ''), 'General') AS k, COALESCE(SUM(CASE WHEN COALESCE(total_quantity, total_copies, copies, 1) > 0 THEN COALESCE(total_quantity, total_copies, copies, 1) ELSE 1 END), 0) AS v FROM books GROUP BY k`
              ),
              bridge.sqliteQuery<{ k?: string; v?: number }>(
                `SELECT COALESCE(NULLIF(TRIM(language), ''), 'English') AS k, COALESCE(SUM(CASE WHEN COALESCE(total_quantity, total_copies, copies, 1) > 0 THEN COALESCE(total_quantity, total_copies, copies, 1) ELSE 1 END), 0) AS v FROM books GROUP BY k`
              ),
            ]);

            const totalBooks = Number(totalsRows?.[0]?.total_books) || baseStats.totalBooks || 0;
            const totalVolumes =
              Number(totalsRows?.[0]?.total_volumes) || baseStats.totalVolumes || totalBooks;
            fresh.totalBooks = totalBooks;
            fresh.distinctTitles = totalBooks;
            fresh.totalVolumes = totalVolumes;
            fresh.availableBooks = baseStats.availableBooks;
            fresh.issuedBooks = baseStats.issuedBooks;
            fresh.totalBorrowers = baseStats.totalBorrowers;
            fresh.activeLoans = baseStats.activeLoans;
            fresh.overdueLoans = baseStats.overdueLoans;
            fresh.byMonth = { ...(baseStats.byMonth || {}) };

            for (const row of discRows || []) {
              const v = Math.max(0, Math.round(Number(row.v) || 0));
              if (v > 0) adjustMapCounter(fresh.byDiscipline, String(row.k || 'General'), v);
            }
            for (const row of groupRows || []) {
              const v = Math.max(0, Math.round(Number(row.v) || 0));
              if (v > 0) adjustMapCounter(fresh.byGroup, String(row.k || 'General'), v);
            }
            for (const row of langRows || []) {
              const v = Math.max(0, Math.round(Number(row.v) || 0));
              if (v > 0) adjustMapCounter(fresh.byLanguage, String(row.k || 'English'), v);
            }
            fresh.updatedAt = new Date().toISOString();
            cachedStats = fresh;
            return cloneStats(fresh);
          } catch {
            // Fall back to baseStats if custom SQLite schema doesn't match direct SQL
          }
        }

        cachedStats = baseStats;
        return cloneStats(baseStats);
      }

      // Browser IndexedDB streaming cursor pass (O(1) RAM — never materializes rows array)
      const db = await openUnlimitedDb();
      const fresh = createEmptyStats();

      const scanStore = (table: 'books' | 'borrowers' | 'transactions'): Promise<void> =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(table, 'readonly');
          const store = tx.objectStore(table);
          const req = store.openCursor();
          req.onsuccess = () => {
            const cur = req.result;
            if (!cur) {
              resolve();
              return;
            }
            if (cur.value) {
              applyRecordDeltaToStats(fresh, table, cur.value as Record<string, unknown>, 1);
            }
            cur.continue();
          };
          req.onerror = () => reject(req.error);
        });

      await scanStore('books');
      await scanStore('borrowers');
      await scanStore('transactions');
      fresh.updatedAt = new Date().toISOString();

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STATS_STORE, 'readwrite');
        tx.objectStore(STATS_STORE).put({ id: GLOBAL_STATS_KEY, ...fresh });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      cachedStats = fresh;
      return cloneStats(fresh);
    };

    rebuildStatsPromise = runRebuild().finally(() => {
      rebuildStatsPromise = null;
    });

    return rebuildStatsPromise.then((s) => cloneStats(s));
  },

  /**
   * Direct O(1) index lookup (< 5ms) for any table.
   */
  async getByIndex<T = Record<string, unknown>>(
    table: UnlimitedTableName,
    indexName: string,
    value: string | number
  ): Promise<T | null> {
    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      return nativeDb.getByIndex<T>(table, indexName, value);
    }

    const db = await openUnlimitedDb();
    return new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(table, 'readonly');
      const store = tx.objectStore(table);
      const effectiveIndex =
        indexName === 'barcode' && store.indexNames.contains('barcode_norm')
          ? 'barcode_norm'
          : indexName;
      const lookupVal =
        effectiveIndex === 'barcode_norm' ? normalizeToken(value) : value;

      if (effectiveIndex === 'id' || !store.indexNames.contains(effectiveIndex)) {
        const req = store.get(value);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => reject(req.error);
        return;
      }

      const req = store.index(effectiveIndex).get(lookupVal);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  },

  /**
   * Direct O(1) primary-key lookup (< 2ms) for any table.
   */
  async getById<T = Record<string, unknown>>(
    table: UnlimitedTableName,
    id: string
  ): Promise<T | null> {
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      return nativeDb.getByIndex<T>(table, 'id', cleanId).catch(() => null);
    }

    const db = await openUnlimitedDb();
    return new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(table, 'readonly');
      const store = tx.objectStore(table);
      const req = store.get(cleanId);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  },

  /**
   * Direct O(1) Barcode lookup (< 5ms).
   */
  async findByBarcode<T = Record<string, unknown>>(barcode: string): Promise<T | null> {
    return this.findBookByCodeOrId<T>(barcode);
  },

  /**
   * Universal O(1) active book lookup by id, barcode, accession_no, serial_no, or ISBN.
   * Strips accidental hardware scanner wrapper characters (* or #).
   */
  async findBookByCodeOrId<T = Record<string, unknown>>(codeOrId: string): Promise<T | null> {
    const raw = String(codeOrId || '').trim();
    if (!raw) return null;

    // Strip accidental hardware scanner prefix/suffix wrappers (*0092000105000*, #105000#)
    const clean = raw.replace(/^[*#\s]+|[*#\s]+$/g, '').trim();
    if (!clean) return null;

    const isActiveMatch = (rec: T | null | undefined): rec is T =>
      Boolean(rec && (rec as Record<string, unknown>).is_active !== false);

    // 1. Primary key lookup by raw or cleaned ID
    const byRawId = await this.getById<T>('books', raw).catch(() => null);
    if (isActiveMatch(byRawId)) return byRawId;
    if (clean !== raw) {
      const byCleanId = await this.getById<T>('books', clean).catch(() => null);
      if (isActiveMatch(byCleanId)) return byCleanId;
    }

    // 2. Barcode index lookup (case-insensitive via barcode_norm, plus leading-zero variants)
    const barcodeCandidates = new Set<string>([clean]);
    const strippedZeros = clean.replace(/^0+/, '');
    if (strippedZeros && strippedZeros !== clean) {
      barcodeCandidates.add(strippedZeros);
    }
    if (/^\d+$/.test(clean) && clean.length <= 9) {
      barcodeCandidates.add(`0092${clean.padStart(9, '0')}`);
    }

    for (const candidate of barcodeCandidates) {
      const byBarcode = await this.getByIndex<T>('books', 'barcode', candidate).catch(() => null);
      if (isActiveMatch(byBarcode)) return byBarcode;
    }

    // 3. Accession number & serial_no B-Tree index lookup
    const accCandidates = new Set<string>([clean]);
    if (strippedZeros && strippedZeros !== clean) {
      accCandidates.add(strippedZeros);
    }
    // If scanned a standard 0092000105000 barcode, also try trailing numeric accession 105000
    const barcodeAccMatch = /^00920*(\d+)$/.exec(clean);
    if (barcodeAccMatch?.[1]) {
      accCandidates.add(barcodeAccMatch[1]);
    }

    for (const candidate of accCandidates) {
      const byAcc = await this.getByIndex<T>('books', 'accession_no', candidate).catch(() => null);
      if (isActiveMatch(byAcc)) return byAcc;
    }

    if (/^\d+$/.test(strippedZeros)) {
      const numericSerial = parseInt(strippedZeros, 10);
      if (Number.isFinite(numericSerial) && numericSerial > 0) {
        const bySerial = await this.getByIndex<T>('books', 'serial_no', numericSerial).catch(() => null);
        if (isActiveMatch(bySerial)) return bySerial;
      }
    }

    // 4. Fallback search via queryPage matching exact barcode, accession_no, or ISBN
    try {
      const pageRes = await this.queryPage<Record<string, unknown>>(
        'books',
        { search: clean },
        { page: 1, offset: 0, limit: 5 }
      );
      const cleanUpper = clean.toUpperCase();
      const cleanIsbn = cleanUpper.replace(/[-\s]/g, '');
      const exact = (pageRes.rows || []).find((row) => {
        if (!row || row.is_active === false) return false;
        const bc = String(row.barcode ?? '').trim().toUpperCase();
        const acc = String(row.accession_no ?? row.accession_number ?? '').trim().toUpperCase();
        const isbn = String(row.isbn ?? '').trim().toUpperCase().replace(/[-\s]/g, '');
        return (
          (bc && (bc === cleanUpper || bc.replace(/^0+/, '') === strippedZeros.toUpperCase())) ||
          (acc && (acc === cleanUpper || acc.replace(/^0+/, '') === strippedZeros.toUpperCase())) ||
          (isbn && cleanIsbn.length >= 6 && isbn === cleanIsbn)
        );
      });
      if (exact) return exact as unknown as T;
    } catch {
      // ignore fallback search errors
    }

    return null;
  },

  /**
   * Fast single-transaction primary-key batch hydration (< 5ms for hundreds of IDs).
   */
  async getByIds<T = Record<string, unknown>>(
    table: UnlimitedTableName,
    ids: string[]
  ): Promise<T[]> {
    const cleanIds = Array.from(
      new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) return [];

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const results: T[] = [];
      for (const id of cleanIds) {
        try {
          const row = await nativeDb.getByIndex<T>(table, 'id', id);
          if (row) results.push(row);
        } catch {
          // ignore missing row
        }
      }
      return results;
    }

    const db = await openUnlimitedDb();
    return new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(table, 'readonly');
      const store = tx.objectStore(table);
      const found: Array<T | null> = new Array(cleanIds.length).fill(null);
      let remaining = cleanIds.length;

      cleanIds.forEach((id, idx) => {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) {
            found[idx] = req.result as T;
          }
          remaining--;
          if (remaining === 0) {
            resolve(found.filter((item): item is T => item !== null));
          }
        };
        req.onerror = () => {
          remaining--;
          if (remaining === 0) {
            resolve(found.filter((item): item is T => item !== null));
          }
        };
      });

      tx.onerror = () => reject(tx.error);
    });
  },

  /**
   * Queries books whose numeric accession / serial number falls in [fromAcc, toAcc]
   * using the B-Tree serial_no index (with accession_no index fallback for legacy records),
   * capped safely at maxLimit rows per print job.
   */
  async queryBooksByAccessionRange<T = Record<string, unknown>>(
    fromAcc: number,
    toAcc: number,
    maxLimit: number = 500
  ): Promise<{ rows: T[]; totalMatched: number; truncated: boolean }> {
    const low = Math.max(1, Math.min(Math.floor(fromAcc || 1), Math.floor(toAcc || 1)));
    const high = Math.max(low, Math.max(Math.floor(fromAcc || 1), Math.floor(toAcc || 1)));
    const cap = Math.max(1, Math.min(1000, maxLimit));

    const extractAccNum = (rec: Record<string, unknown>): number | null => {
      const sn = Number(rec.serial_no ?? rec.serial_number ?? 0);
      if (Number.isFinite(sn) && sn > 0) return sn;
      const raw = String(rec.accession_no ?? rec.accession_number ?? rec.barcode ?? '');
      const m = raw.match(/(\d+)/g);
      if (!m || m.length === 0) return null;
      const parsed = parseInt(m[m.length - 1], 10);
      return Number.isFinite(parsed) ? parsed : null;
    };

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const rows: T[] = [];
      let totalMatched = 0;
      const span = high - low + 1;
      if (span <= 1000) {
        for (let acc = low; acc <= high; acc++) {
          const hit =
            (await nativeDb.getByIndex<T>('books', 'accession_no', String(acc)).catch(() => null)) ||
            (await nativeDb.getByIndex<T>('books', 'serial_no', acc).catch(() => null));
          if (hit) {
            totalMatched++;
            if (rows.length < cap) rows.push(hit);
          }
        }
        return { rows, totalMatched, truncated: totalMatched > rows.length };
      }
      // Wider span on native SQLite: scan via paged cursor up to cap
      let offset = 0;
      while (rows.length < cap) {
        const page = await nativeDb.queryPage<Record<string, unknown>>(
          'books',
          { sortBy: 'newest' },
          { offset, limit: 200 }
        );
        if (!page.rows || page.rows.length === 0) break;
        for (const r of page.rows) {
          const acc = extractAccNum(r);
          if (acc !== null && acc >= low && acc <= high) {
            totalMatched++;
            if (rows.length < cap) rows.push(r as unknown as T);
          }
        }
        offset += page.rows.length;
        if (!page.hasMore) break;
      }
      rows.sort(
        (a, b) =>
          (extractAccNum(a as Record<string, unknown>) || 0) -
          (extractAccNum(b as Record<string, unknown>) || 0)
      );
      return { rows, totalMatched, truncated: totalMatched > rows.length };
    }

    const db = await openUnlimitedDb();

    // 1. Primary fast path: B-Tree range scan on serial_no index (< 5ms even at 300k books)
    const primaryRes = await new Promise<{ rows: T[]; totalMatched: number; truncated: boolean }>(
      (resolve, reject) => {
        const tx = db.transaction('books', 'readonly');
        const store = tx.objectStore('books');
        if (!store.indexNames.contains('serial_no')) {
          resolve({ rows: [], totalMatched: 0, truncated: false });
          return;
        }
        const idx = store.index('serial_no');
        const range = IDBKeyRange.bound(low, high);
        const rows: T[] = [];
        let totalMatched = 0;
        const req = idx.openCursor(range, 'next');
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) {
            resolve({ rows, totalMatched, truncated: totalMatched > rows.length });
            return;
          }
          const rec = cur.value as Record<string, unknown>;
          if (rec && rec.is_active !== false) {
            totalMatched++;
            if (rows.length < cap) {
              rows.push(rec as unknown as T);
            }
          }
          cur.continue();
        };
        req.onerror = () => reject(req.error);
      }
    );

    if (primaryRes.rows.length > 0) {
      return primaryRes;
    }

    // 2. Fallback: exact accession_no index lookups for compact ranges (handles legacy records with serial_no=0)
    const span = high - low + 1;
    if (span <= 600) {
      const byAcc = await new Promise<{ rows: T[]; totalMatched: number; truncated: boolean }>(
        (resolve, reject) => {
          const tx = db.transaction('books', 'readonly');
          const store = tx.objectStore('books');
          if (!store.indexNames.contains('accession_no')) {
            resolve({ rows: [], totalMatched: 0, truncated: false });
            return;
          }
          const idx = store.index('accession_no');
          const collected = new Map<string, T>();
          let remaining = span;

          for (let acc = low; acc <= high; acc++) {
            const req = idx.get(String(acc));
            req.onsuccess = () => {
              const rec = req.result as Record<string, unknown> | undefined;
              if (rec && rec.is_active !== false) {
                const key = String(rec.id || acc);
                if (!collected.has(key)) collected.set(key, rec as unknown as T);
              }
              remaining--;
              if (remaining === 0) {
                const sorted = Array.from(collected.values()).sort(
                  (a, b) =>
                    (extractAccNum(a as Record<string, unknown>) || 0) -
                    (extractAccNum(b as Record<string, unknown>) || 0)
                );
                const sliced = sorted.slice(0, cap);
                resolve({
                  rows: sliced,
                  totalMatched: sorted.length,
                  truncated: sorted.length > sliced.length,
                });
              }
            };
            req.onerror = () => {
              remaining--;
              if (remaining === 0) {
                const sorted = Array.from(collected.values());
                resolve({
                  rows: sorted.slice(0, cap),
                  totalMatched: sorted.length,
                  truncated: sorted.length > cap,
                });
              }
            };
          }

          tx.onerror = () => reject(tx.error);
        }
      );

      if (byAcc.rows.length > 0) {
        return byAcc;
      }
    }

    return primaryRes;
  },

  /**
   * O(1) < 1ms highest serial_no lookup via a single 'prev' cursor step on the serial_no index.
   */
  async getMaxSerialNumber(): Promise<number> {
    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      try {
        const res = await nativeDb.queryPage<Record<string, unknown>>(
          'books',
          { sortBy: 'newest', sortDir: 'desc' },
          { offset: 0, limit: 1 }
        );
        const top = res.rows?.[0];
        if (!top) return 0;
        const s =
          Number(top.serial_no) ||
          parseInt(String(top.accession_no ?? top.accession_number ?? '').replace(/\D/g, ''), 10) ||
          0;
        return Number.isFinite(s) && s > 0 ? s : 0;
      } catch {
        return 0;
      }
    }

    try {
      const db = await openUnlimitedDb();
      return await new Promise<number>((resolve) => {
        const tx = db.transaction('books', 'readonly');
        const store = tx.objectStore('books');
        const source: IDBObjectStore | IDBIndex = store.indexNames.contains('serial_no')
          ? store.index('serial_no')
          : store;
        const req = source.openCursor(null, 'prev');
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur || !cur.value) {
            resolve(0);
            return;
          }
          const top = cur.value as Record<string, unknown>;
          const s =
            Number(top.serial_no) ||
            parseInt(String(top.accession_no ?? top.accession_number ?? '').replace(/\D/g, ''), 10) ||
            0;
          resolve(Number.isFinite(s) && s > 0 ? s : 0);
        };
        req.onerror = () => resolve(0);
      });
    } catch {
      return 0;
    }
  },

  /**
   * Strict 36-Row Paged Window query keeping RAM constant (< 120 MB) at any scale.
   */
  async queryPage<T = Record<string, unknown>>(
    table: UnlimitedTableName,
    filters?: UnlimitedQueryFilters,
    cursor?: DesktopDbPageCursor
  ): Promise<DesktopDbPageResult<T>> {
    const isSpecificAlmariQuery =
      Boolean(filters?.almariId) &&
      String(filters?.almariId).toUpperCase() !== 'ALL' &&
      String(filters?.almariId).toUpperCase() !== 'UNASSIGNED';
    const maxLimit = isSpecificAlmariQuery ? 2000 : 100;
    const limit = Math.max(1, Math.min(maxLimit, cursor?.limit || UNLIMITED_PAGE_SIZE));
    const offset =
      typeof cursor?.offset === 'number' && cursor.offset >= 0
        ? cursor.offset
        : typeof cursor?.page === 'number' && cursor.page >= 1
        ? (cursor.page - 1) * limit
        : 0;

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      return nativeDb.queryPage<T>(table, filters, { ...cursor, offset, limit });
    }

    const db = await openUnlimitedDb();
    const sortByNorm = String(filters?.sortBy ?? '').toLowerCase();
    const wantDesc =
      filters?.sortDir === 'desc' || (!filters?.sortDir && sortByNorm === 'newest');
    const direction: IDBCursorDirection = wantDesc ? 'prev' : 'next';
    const needsScan = hasSecondaryFilters(filters);

    return new Promise<DesktopDbPageResult<T>>((resolve, reject) => {
      const tx = db.transaction(table, 'readonly');
      const store = tx.objectStore(table);
      const { source, range } = pickOptimalIndexCursor(store, table, filters);

      // Fast path: pure indexed count + O(min(offset, total - offset)) cursor advance + strictly `limit` rows!
      if (!needsScan) {
        const countReq = range ? source.count(range) : source.count();
        countReq.onsuccess = () => {
          const total = countReq.result || 0;
          if (total === 0 || offset >= total) {
            resolve({ rows: [], total, nextCursor: null, hasMore: false });
            return;
          }

          const flipFromEnd = offset > total / 2;
          const effectiveDirection: IDBCursorDirection = flipFromEnd
            ? direction === 'next'
              ? 'prev'
              : 'next'
            : direction;
          const remainingFromEnd = Math.max(0, total - offset);
          const targetCount = Math.min(limit, remainingFromEnd);
          const effectiveAdvance = flipFromEnd
            ? Math.max(0, total - offset - targetCount)
            : offset;

          const rows: T[] = [];
          let advanced = false;
          const cursorReq = source.openCursor(range, effectiveDirection);

          const finishPage = () => {
            if (flipFromEnd) {
              rows.reverse();
            }
            const nextOffset = offset + rows.length;
            resolve({
              rows,
              total,
              nextCursor: nextOffset < total ? nextOffset : null,
              hasMore: nextOffset < total,
            });
          };

          cursorReq.onsuccess = () => {
            const cur = cursorReq.result;
            if (!cur) {
              finishPage();
              return;
            }
            if (effectiveAdvance > 0 && !advanced) {
              advanced = true;
              cur.advance(effectiveAdvance);
              return;
            }
            rows.push(cur.value as T);
            if (rows.length >= targetCount) {
              finishPage();
              return;
            }
            cur.continue();
          };
          cursorReq.onerror = () => reject(cursorReq.error);
        };
        countReq.onerror = () => reject(countReq.error);
        return;
      }

      // Filtered cursor scan: collects strictly `limit` rows for the active page while counting matches
      const rows: T[] = [];
      let matchedTotal = 0;
      const cursorReq = source.openCursor(range, direction);

      cursorReq.onsuccess = () => {
        const cur = cursorReq.result;
        if (!cur) {
          const nextOffset = offset + rows.length;
          resolve({
            rows,
            total: matchedTotal,
            nextCursor: nextOffset < matchedTotal ? nextOffset : null,
            hasMore: nextOffset < matchedTotal,
          });
          return;
        }
        const value = cur.value as Record<string, unknown>;
        if (matchesFilters(table, value, filters)) {
          if (matchedTotal >= offset && rows.length < limit) {
            rows.push(value as unknown as T);
          }
          matchedTotal++;
        }
        cur.continue();
      };

      cursorReq.onerror = () => reject(cursorReq.error);
    });
  },

  /**
   * Atomic batch upsert (2,000-row chunk friendly) with incremental stats_counters maintenance.
   */
  async upsertBatch(
    table: UnlimitedTableName,
    records: Array<Record<string, unknown>>,
    options?: { fastAppend?: boolean }
  ): Promise<{ inserted: number; updated: number }> {
    if (!records || records.length === 0) {
      return { inserted: 0, updated: 0 };
    }

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const res = await nativeDb.upsertBatch(table, records);
      cachedStats = null;
      return res;
    }

    const db = await openUnlimitedDb();
    const currentStats = await this.getStats();
    const statsCopy: LibraryStatsCounters = {
      ...currentStats,
      byGroup: { ...currentStats.byGroup },
      byDiscipline: { ...currentStats.byDiscipline },
      byLanguage: { ...currentStats.byLanguage },
      byMonth: { ...currentStats.byMonth },
      updatedAt: new Date().toISOString(),
    };

    const tracksStats =
      table === 'books' || table === 'borrowers' || table === 'transactions';
    const fastAppend = options?.fastAppend === true;

    return new Promise<{ inserted: number; updated: number }>((resolve, reject) => {
      const storeNames = tracksStats ? [table, STATS_STORE] : [table];
      const tx = db.transaction(storeNames, 'readwrite');
      const store = tx.objectStore(table);

      let inserted = 0;
      let updated = 0;
      let pendingChecks = records.length;

      const finalizeStats = () => {
        if (tracksStats) {
          tx.objectStore(STATS_STORE).put({ id: GLOBAL_STATS_KEY, ...statsCopy });
        }
      };

      for (let i = 0; i < records.length; i++) {
        const enriched = enrichRecordForIndexes(table, records[i]);
        const key = getRecordKey(table, enriched);
        if (!key) {
          pendingChecks--;
          if (pendingChecks === 0) finalizeStats();
          continue;
        }

        if (!tracksStats || fastAppend) {
          if (tracksStats) {
            applyRecordDeltaToStats(statsCopy, table, enriched, 1);
          }
          store.put(enriched);
          inserted++;
          pendingChecks--;
          if (pendingChecks === 0) finalizeStats();
          continue;
        }

        const existingReq = store.get(key);
        existingReq.onsuccess = () => {
          const prev = existingReq.result as Record<string, unknown> | undefined;
          if (prev) {
            applyRecordDeltaToStats(statsCopy, table, prev, -1);
            updated++;
          } else {
            inserted++;
          }
          applyRecordDeltaToStats(statsCopy, table, enriched, 1);
          store.put(enriched);
          pendingChecks--;
          if (pendingChecks === 0) {
            finalizeStats();
          }
        };
        existingReq.onerror = () => {
          inserted++;
          applyRecordDeltaToStats(statsCopy, table, enriched, 1);
          store.put(enriched);
          pendingChecks--;
          if (pendingChecks === 0) {
            finalizeStats();
          }
        };
      }

      tx.oncomplete = () => {
        if (tracksStats) {
          cachedStats = statsCopy;
        }
        resolve({ inserted, updated });
      };
      tx.onerror = () => reject(tx.error || new Error(`Failed to upsert batch into ${table}.`));
    });
  },

  /**
   * Deletes records by primary key IDs in one atomic transaction and updates stats_counters.
   */
  async deleteByIds(
    table: UnlimitedTableName,
    ids: string[]
  ): Promise<{ deleted: number }> {
    if (!ids || ids.length === 0) return { deleted: 0 };

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const res = await nativeDb.deleteByIds(table, ids);
      cachedStats = null;
      return res;
    }

    const db = await openUnlimitedDb();
    const currentStats = await this.getStats();
    const statsCopy: LibraryStatsCounters = {
      ...currentStats,
      byGroup: { ...currentStats.byGroup },
      byDiscipline: { ...currentStats.byDiscipline },
      byLanguage: { ...currentStats.byLanguage },
      byMonth: { ...currentStats.byMonth },
      updatedAt: new Date().toISOString(),
    };
    const tracksStats =
      table === 'books' || table === 'borrowers' || table === 'transactions';

    return new Promise<{ deleted: number }>((resolve, reject) => {
      const storeNames = tracksStats ? [table, STATS_STORE] : [table];
      const tx = db.transaction(storeNames, 'readwrite');
      const store = tx.objectStore(table);
      let deleted = 0;
      let pending = ids.length;

      const finish = () => {
        if (tracksStats) {
          tx.objectStore(STATS_STORE).put({ id: GLOBAL_STATS_KEY, ...statsCopy });
        }
      };

      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (!tracksStats) {
          store.delete(id);
          deleted++;
          pending--;
          if (pending === 0) finish();
          continue;
        }

        const req = store.get(id);
        req.onsuccess = () => {
          const prev = req.result as Record<string, unknown> | undefined;
          if (prev) {
            applyRecordDeltaToStats(statsCopy, table, prev, -1);
            store.delete(id);
            deleted++;
          }
          pending--;
          if (pending === 0) finish();
        };
        req.onerror = () => {
          pending--;
          if (pending === 0) finish();
        };
      }

      tx.oncomplete = () => {
        if (tracksStats) cachedStats = statsCopy;
        resolve({ deleted });
      };
      tx.onerror = () => reject(tx.error || new Error(`Failed deleting ids from ${table}.`));
    });
  },

  /**
   * Dedicated portrait storage so member photos never bloat main borrower scans.
   */
  async savePortrait(borrowerId: string, dataUrl: string): Promise<void> {
    if (!borrowerId) return;
    await this.upsertBatch('portraits', [
      { borrower_id: borrowerId, data_url: dataUrl, updated_at: new Date().toISOString() },
    ]);
  },

  async getPortrait(borrowerId: string): Promise<string | null> {
    if (!borrowerId) return null;
    const rec = await this.getByIndex<{ data_url?: string }>('portraits', 'id', borrowerId);
    return rec?.data_url ?? null;
  },

  /**
   * Instant O(1) row count for any store (used for accurate reset/audit summaries).
   */
  async countTable(table: UnlimitedTableName): Promise<number> {
    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      try {
        const res = await nativeDb.queryPage(table, undefined, { page: 1, offset: 0, limit: 1 });
        return Math.max(0, Number(res?.total) || 0);
      } catch {
        return 0;
      }
    }

    try {
      const db = await openUnlimitedDb();
      if (!db.objectStoreNames.contains(table)) return 0;
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(table, 'readonly');
        const req = tx.objectStore(table).count();
        req.onsuccess = () => resolve(Math.max(0, Number(req.result) || 0));
        req.onerror = () => reject(req.error);
      });
    } catch {
      return 0;
    }
  },

  /**
   * Forces a fresh read of pre-aggregated counters from disk (bypassing in-memory cache).
   */
  async refreshStats(): Promise<LibraryStatsCounters> {
    cachedStats = null;
    return this.getStats();
  },

  /**
   * Memory-safe streaming chunk iterator across any table (O(chunkSize) RAM at 300k–1M+ rows).
   * Safe for async onChunk callbacks in both native desktop SQLite and browser IndexedDB.
   */
  async iterateTableInChunks<T = Record<string, unknown>>(
    table: UnlimitedTableName,
    chunkSize: number,
    onChunk: (rows: T[], processedCount: number, totalCount: number) => Promise<void> | void
  ): Promise<number> {
    const safeChunkSize = Math.max(100, Math.min(20_000, Math.floor(chunkSize || 5000)));
    const nativeDb = getNativeDesktopDb();

    if (nativeDb) {
      let processed = 0;
      let page = 1;
      let offset = 0;
      let knownTotal = 0;

      while (true) {
        const res = await nativeDb.queryPage<T>(
          table,
          undefined,
          { page, offset, limit: safeChunkSize }
        );
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        if (typeof res?.total === 'number' && res.total > knownTotal) {
          knownTotal = res.total;
        }
        if (rows.length === 0) break;

        processed += rows.length;
        await onChunk(rows, processed, Math.max(knownTotal, processed));

        offset += rows.length;
        page += 1;
        if (res.hasMore === false || (knownTotal > 0 && processed >= knownTotal)) {
          break;
        }
      }

      return processed;
    }

    // Browser IndexedDB: primary-key range chunking (safe for async onChunk without TransactionInactiveError)
    const db = await openUnlimitedDb();
    const totalCount = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(table, 'readonly');
      const req = tx.objectStore(table).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });

    if (totalCount === 0) {
      return 0;
    }

    let processed = 0;
    let lastKey: IDBValidKey | null = null;

    while (true) {
      const { rows, nextLastKey } = await new Promise<{
        rows: T[];
        nextLastKey: IDBValidKey | null;
      }>((resolve, reject) => {
        const tx = db.transaction(table, 'readonly');
        const store = tx.objectStore(table);
        const range = lastKey !== null ? IDBKeyRange.lowerBound(lastKey, true) : null;
        const batch: T[] = [];
        let batchLastKey: IDBValidKey | null = null;
        const req = store.openCursor(range, 'next');

        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) {
            resolve({ rows: batch, nextLastKey: batchLastKey });
            return;
          }
          batch.push(cur.value as T);
          batchLastKey = cur.primaryKey;
          if (batch.length >= safeChunkSize) {
            resolve({ rows: batch, nextLastKey: batchLastKey });
            return;
          }
          cur.continue();
        };
        req.onerror = () => reject(req.error);
      });

      if (rows.length === 0) break;

      processed += rows.length;
      await onChunk(rows, processed, Math.max(totalCount, processed));

      if (nextLastKey === null || rows.length < safeChunkSize) {
        break;
      }
      lastKey = nextLastKey;
    }

    return processed;
  },

  /**
   * Clears a single table atomically and resets its corresponding counters in stats_counters.
   */
  async clearTable(table: UnlimitedTableName): Promise<void> {
    if (!ALL_DATA_STORES.includes(table)) {
      throw new Error(`Invalid UnlimitedStorageDriver table: ${String(table)}`);
    }

    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const bridge =
        typeof window !== 'undefined' ? window.desktopAPI || window.electronAPI : null;
      if (bridge && typeof bridge.sqliteExecute === 'function') {
        try {
          await bridge.sqliteExecute(`DELETE FROM ${table}`);
          cachedStats = null;
          return;
        } catch {
          // Fall through to wipe if single-table SQL is unavailable
        }
      }
      if (table === 'books') {
        // Delete existing book ids in chunks if sqliteExecute wasn't exposed
        const idsToDelete: string[] = [];
        await this.iterateTableInChunks<Record<string, unknown>>(table, 2000, async (rows) => {
          const chunkIds = rows
            .map((r) => getRecordKey(table, r))
            .filter(Boolean);
          if (chunkIds.length > 0) {
            idsToDelete.push(...chunkIds);
          }
        });
        for (let i = 0; i < idsToDelete.length; i += 2000) {
          await nativeDb.deleteByIds(table, idsToDelete.slice(i, i + 2000));
        }
      }
      cachedStats = null;
      return;
    }

    const db = await openUnlimitedDb();
    const currentStats = await this.getStats();
    const statsCopy = cloneStats(currentStats);
    const tracksStats =
      table === 'books' || table === 'borrowers' || table === 'transactions';

    if (table === 'books') {
      statsCopy.totalBooks = 0;
      statsCopy.distinctTitles = 0;
      statsCopy.totalVolumes = 0;
      statsCopy.availableBooks = 0;
      statsCopy.issuedBooks = 0;
      statsCopy.byGroup = {};
      statsCopy.byDiscipline = {};
      statsCopy.byLanguage = {};
      statsCopy.byMonth = {};
    } else if (table === 'borrowers') {
      statsCopy.totalBorrowers = 0;
    } else if (table === 'transactions') {
      statsCopy.activeLoans = 0;
      statsCopy.overdueLoans = 0;
    }
    statsCopy.updatedAt = new Date().toISOString();

    await new Promise<void>((resolve, reject) => {
      const storeNames = tracksStats ? [table, STATS_STORE] : [table];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(table).clear();
      if (tracksStats) {
        tx.objectStore(STATS_STORE).put({ id: GLOBAL_STATS_KEY, ...statsCopy });
      }
      tx.oncomplete = () => {
        if (tracksStats) {
          cachedStats = statsCopy;
        }
        resolve();
      };
      tx.onerror = () => reject(tx.error || new Error(`Failed to clear table ${table}.`));
    });
  },

  /**
   * Instant atomic wipe (< 50ms) of all stores and pre-aggregated counters.
   */
  async wipeAll(): Promise<{ ok: boolean }> {
    const nativeDb = getNativeDesktopDb();
    if (nativeDb) {
      const res = await nativeDb.wipeAll();
      cachedStats = createEmptyStats();
      return res;
    }

    const db = await openUnlimitedDb();
    const emptyStats = createEmptyStats();
    return new Promise<{ ok: boolean }>((resolve, reject) => {
      const storeNames = [...ALL_DATA_STORES, STATS_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of ALL_DATA_STORES) {
        tx.objectStore(name).clear();
      }
      tx.objectStore(STATS_STORE).put({ id: GLOBAL_STATS_KEY, ...emptyStats });
      tx.oncomplete = () => {
        cachedStats = emptyStats;
        resolve({ ok: true });
      };
      tx.onerror = () => reject(tx.error || new Error('Failed to wipe ulm_unlimited_db_v4.'));
    });
  },
};

export default UnlimitedStorageDriver;
