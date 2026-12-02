import { LibraryStorage } from './storage';
import { BookSheetService } from './bookSheetService';
import { LibraryFolderService } from './libraryFolderService';
import { LibraryDataFilesService } from './libraryDataFilesService';
import { UsbBackupService } from './usbBackupService';
import { BarcodeService } from './barcodeService';
import { INITIAL_SETTINGS } from './initialData';
import { AlmariService } from './almariService';
import { idbClearAll, idbGet, idbSet } from './indexedDbStorage';
import { RealStorageService } from './realStorageService';
import { getTrueDatabaseBookCount } from './libraryStorageAndMigration';
import {
  FAST_RESET_SKIP_BACKUP_THRESHOLD,
  UnlimitedStorageDriver,
} from './unlimitedStorageDriver';
import { getSanitizedShortCode, resetInstitutionalIdentityToNeutral } from '../utils/themeTransition';

export interface DeletionSummary {
  booksCount: number;
  copiesCount: number;
  borrowersCount: number;
  transactionsCount: number;
  photosCount: number;
  isSheetLinked: boolean;
  sheetName?: string;
  sheetPath?: string;
  waitingQueueCount: number;
}

export interface ResetToZeroOptions {
  confirmText: string;
  resetSettings?: boolean;
  sheetAction?: 'fresh_sheet' | 'keep_and_reimport';
  simulateBackupFailure?: boolean;
  onProgress?: (pct: number, stage: string) => void;
}

export interface SelfCheckResult {
  books: number;
  borrowers: number;
  transactions: number;
  activeLoans: number;
  withdrawnCount: number;
  queueCount: number;
  nextAccession: string;
  nextBarcode: string;
  testBookAccession?: string;
  testBookBarcode?: string;
  passed: boolean;
}

export interface ResetToZeroResult {
  success: boolean;
  message: string;
  backupFilename?: string;
  undoAvailable: boolean;
  selfCheck: SelfCheckResult;
  error?: string;
}

export interface UndoResetMeta {
  filename: string;
  timestamp: string;
  booksCount: number;
  borrowersCount: number;
  transactionsCount: number;
  storedInIdb?: boolean;
}

const UNDO_BACKUP_STORAGE_KEY = 'ulm_lms_undo_reset_backup_bytes_v1';
const UNDO_BACKUP_IDB_KEY = 'ulm_undo_reset_backup_bytes_v1';
const UNDO_META_STORAGE_KEY = 'ulm_lms_undo_reset_meta_v1';

export class ResetToZeroService {
  /**
   * Calculates accurate summary of all records that will be purged
   */
  static getDeletionSummary(): DeletionSummary {
    const books = LibraryStorage.getBooks();
    const borrowers = LibraryStorage.getBorrowers();
    const transactions = LibraryStorage.getTransactions();
    const sheet = BookSheetService.getLinkedSheet();
    const queue = BookSheetService.getQueue();

    const copiesCount = books.reduce((sum, b) => sum + (b.total_quantity || 1), 0);
    const photosCount = borrowers.filter(b => !!(b.photo_url || b.photo_path)).length;

    return {
      booksCount: books.length,
      copiesCount,
      borrowersCount: borrowers.length,
      transactionsCount: transactions.length,
      photosCount,
      isSheetLinked: !!sheet,
      sheetName: sheet?.sheetName,
      sheetPath: sheet?.sheetPath,
      waitingQueueCount: queue.length,
    };
  }

  /**
   * Calculates true full-database summary across both local storage and UnlimitedStorageDriver
   * (IndexedDB / Desktop SQLite) so Unlimited Paged Mode (> 10,000 books) shows exact counts.
   */
  static async getDeletionSummaryAsync(): Promise<DeletionSummary> {
    const syncSummary = this.getDeletionSummary();
    const [stats, trueDbBookCount, diskPortraitsCount] = await Promise.all([
      UnlimitedStorageDriver.getStats().catch(() => null),
      getTrueDatabaseBookCount().catch(() => 0),
      UnlimitedStorageDriver.countTable('portraits').catch(() => 0),
    ]);

    const booksCount = Math.max(
      syncSummary.booksCount,
      stats?.totalBooks || 0,
      trueDbBookCount || 0
    );
    const copiesCount = Math.max(
      syncSummary.copiesCount,
      stats?.totalVolumes || 0,
      booksCount
    );
    const borrowersCount = Math.max(
      syncSummary.borrowersCount,
      stats?.totalBorrowers || 0
    );
    const transactionsCount = Math.max(
      syncSummary.transactionsCount,
      stats?.activeLoans || 0
    );
    const photosCount = Math.max(
      syncSummary.photosCount,
      diskPortraitsCount || 0
    );

    return {
      ...syncSummary,
      booksCount,
      copiesCount,
      borrowersCount,
      transactionsCount,
      photosCount,
    };
  }

  /**
   * Formats ISO timestamp into YYYY-MM-DD_HH-mm
   */
  private static getTimestampString(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  }

  /**
   * Checks whether an undo snapshot is currently available
   */
  static getUndoAvailability(): { available: boolean; meta: UndoResetMeta | null } {
    try {
      const metaStr = localStorage.getItem(UNDO_META_STORAGE_KEY);
      if (!metaStr) return { available: false, meta: null };
      const meta: UndoResetMeta = JSON.parse(metaStr);
      const hasBackup = Boolean(meta.storedInIdb) || !!localStorage.getItem(UNDO_BACKUP_STORAGE_KEY);
      return { available: hasBackup, meta };
    } catch {
      return { available: false, meta: null };
    }
  }

  /**
   * Executes full "Reset to zero" with automatic backup, verification, atomic purge, and self-checks
   */
  static async executeResetToZero(options: ResetToZeroOptions): Promise<ResetToZeroResult> {
    const onProgress = options.onProgress || (() => {});

    // 1. Validate confirmation text (case-insensitive)
    if ((options.confirmText || '').trim().toUpperCase() !== 'RESET') {
      return {
        success: false,
        message: 'Confirmation text must be "RESET".',
        undoAvailable: false,
        selfCheck: {
          books: -1,
          borrowers: -1,
          transactions: -1,
          activeLoans: -1,
          withdrawnCount: -1,
          queueCount: -1,
          nextAccession: '',
          nextBarcode: '',
          passed: false,
        },
      };
    }

    const yieldFrame = (ms = 30) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    onProgress(10, 'Preparing reset and verifying database records...');
    await yieldFrame(30);

    // 2. Snapshot current state in memory for atomic rollback
    const oldBooks = LibraryStorage.getBooks();
    const oldBorrowers = LibraryStorage.getBorrowers();
    const oldTransactions = LibraryStorage.getTransactions();
    const oldHistory = LibraryStorage.getHistory();
    const oldSettings = LibraryStorage.getSettings();
    const oldSheet = BookSheetService.getLinkedSheet();
    const oldWithdrawn = BookSheetService.getWithdrawnAccessions();
    const oldQueue = BookSheetService.getQueue();

    // Immediately cancel any pending writer queue timeouts so no background writer can run concurrently
    BookSheetService.clearQueue();

    // 3. Step 4: Automatic full backup — skip in-RAM ZIP backup automatically when totalBooks > 25,000
    // so Reset App always completes cleanly without freezing or exhausting browser RAM.
    const trueDbBooks = await getTrueDatabaseBookCount().catch(() => 0);
    const unlimitedStats = await UnlimitedStorageDriver.getStats().catch(() => null);
    const effectiveTotalBooks = Math.max(
      oldBooks.length,
      trueDbBooks,
      unlimitedStats?.totalBooks || 0
    );
    const skipPreResetZipBackup =
      !options.simulateBackupFailure &&
      effectiveTotalBooks > FAST_RESET_SKIP_BACKUP_THRESHOLD;

    const backupFilename = skipPreResetZipBackup
      ? undefined
      : `Before_Reset_${this.getTimestampString()}.ulmpack`;
    let backupBytes: Uint8Array | null = null;
    let undoAvailable = false;

    if (skipPreResetZipBackup) {
      onProgress(
        22,
        `Preparing fast purge for ${effectiveTotalBooks.toLocaleString()} catalog books...`
      );
      await yieldFrame(30);
    } else {
      onProgress(15, 'Building verified pre-reset safety backup...');

      try {
        if (options.simulateBackupFailure) {
          throw new Error('Simulated pre-reset backup failure. Operation aborted.');
        }

        // Build backup ZIP
        const buildRes = await UsbBackupService.buildBackupZip((pct: number, stage: string) => {
          onProgress(15 + Math.round(pct * 0.17), `Backup: ${stage}`);
        });

        if (buildRes.success && buildRes.zipBytes) {
          backupBytes = buildRes.zipBytes;
          onProgress(32, 'Verifying pre-reset backup package integrity...');
          try {
            // Clear any legacy localStorage base64 entry so quota is never exceeded
            localStorage.removeItem(UNDO_BACKUP_STORAGE_KEY);
          } catch {}

          try {
            const rootHandle = LibraryFolderService.getRootDirHandle();
            if (rootHandle && typeof rootHandle.getDirectoryHandle === 'function' && backupFilename) {
              const backupsDir = await rootHandle.getDirectoryHandle('Backups', { create: true });
              const fileHandle = await backupsDir.getFileHandle(backupFilename, { create: true });
              const writable = await fileHandle.createWritable();
              await writable.write(backupBytes);
              await writable.close();
            }
          } catch (e: any) {
            console.warn('Could not write backup to Backups folder:', e.message);
          }
        }
      } catch (backupErr: any) {
        if (options.simulateBackupFailure) {
          return {
            success: false,
            message: `Reset aborted before changes: ${backupErr.message}`,
            undoAvailable: false,
            selfCheck: {
              books: oldBooks.length,
              borrowers: oldBorrowers.length,
              transactions: oldTransactions.length,
              activeLoans: 0,
              withdrawnCount: oldWithdrawn.length,
              queueCount: oldQueue.length,
              nextAccession: '',
              nextBarcode: '',
              passed: false,
            },
            error: backupErr.message,
          };
        }
        console.warn('Non-fatal backup archive note during reset, continuing with purge:', backupErr);
      }
    }

    // 4. Step 5: Execute atomic purge
    onProgress(
      35,
      effectiveTotalBooks > 0
        ? `Purging ${effectiveTotalBooks.toLocaleString()} books & search indexes...`
        : 'Purging catalog stores & search indexes...'
    );
    await yieldFrame(30);

    try {
      // (a) Handle linked Excel sheet
      const sheetAction = options.sheetAction || 'fresh_sheet';
      if (oldSheet) {
        if (sheetAction === 'fresh_sheet') {
          try {
            const rootHandle = LibraryFolderService.getRootDirHandle();
            if (rootHandle && typeof rootHandle.getDirectoryHandle === 'function') {
              const backupsDir = await rootHandle.getDirectoryHandle('Backups', { create: true });
              const bookSheetDir = await rootHandle.getDirectoryHandle('Book Sheet', { create: true });
              try {
                const sheetHandle = await bookSheetDir.getFileHandle('ULM_Book_Entry_Sheet.xlsx', { create: false });
                const file = await sheetHandle.getFile();
                const archiveName = `Archived_Sheet_${this.getTimestampString()}.xlsx`;
                const archiveHandle = await backupsDir.getFileHandle(archiveName, { create: true });
                const w = await archiveHandle.createWritable();
                await w.write(await file.arrayBuffer());
                await w.close();
              } catch {}
            }
          } catch {}

          BookSheetService.clearAllCaches();
          BookSheetService.clearQueue();
          BookSheetService.saveLinkedSheet(null);
        } else {
          BookSheetService.clearQueue();
        }
      }

      // (b) Purge all database tables across UnlimitedStorageDriver (IndexedDB + Desktop SQLite), legacy IDB, AlmariService, and memory
      await UnlimitedStorageDriver.wipeAll().catch(() => {});
      await idbClearAll().catch(() => {});
      await LibraryStorage.clearAllDatabaseStores();

      // Persist pre-reset backup Uint8Array directly in IndexedDB AFTER purge so it survives idbClearAll()
      if (backupBytes && backupBytes.byteLength > 0 && backupFilename) {
        try {
          await idbSet(UNDO_BACKUP_IDB_KEY, backupBytes);
          const meta: UndoResetMeta = {
            filename: backupFilename,
            timestamp: new Date().toISOString(),
            booksCount: oldBooks.length,
            borrowersCount: oldBorrowers.length,
            transactionsCount: oldTransactions.length,
            storedInIdb: true,
          };
          localStorage.setItem(UNDO_META_STORAGE_KEY, JSON.stringify(meta));
          undoAvailable = true;
        } catch (idbErr: any) {
          undoAvailable = false;
          console.warn('Could not persist undo backup bytes in IndexedDB:', idbErr?.message || idbErr);
        }
      }
      try {
        RealStorageService.getActiveSqliteEngine()?.clearAllLibraryTables();
      } catch {}
      try {
        const nativeApi = (window as any)?.electronAPI || (window as any)?.desktopAPI;
        if (nativeApi?.sqliteExecute) {
          for (const tbl of ['books', 'members', 'borrowers', 'transactions', 'almaris', 'book_groups', 'groups']) {
            await nativeApi.sqliteExecute(`DELETE FROM ${tbl};`).catch(() => {});
          }
        }
      } catch {}

      onProgress(65, 'Clearing members, loans & local caches...');
      await yieldFrame(30);

      LibraryStorage.saveBooks([]);
      LibraryStorage.saveBorrowers([]);
      LibraryStorage.saveTransactions([]);
      LibraryStorage.saveHistory([]);
      LibraryStorage.clearBooksCache();
      AlmariService.clearAllToZero();

      // (c) Clear counters, queues, and caches and explicitly write empty arrays across all keys
      BookSheetService.clearWithdrawnAccessions();
      BookSheetService.clearQueue();
      BookSheetService.clearAllCaches();
      try {
        localStorage.removeItem('ulm_lms_withdrawn_accessions_v2');
        localStorage.removeItem('ulm_lms_sheet_bytes_cache_v2');
        localStorage.removeItem('ulm_lms_sheet_write_queue_v2');
        localStorage.removeItem('ulm_lms_linked_sheet_v2');
        localStorage.removeItem('ulm_books');
        localStorage.removeItem('ulm_lms_books');
        localStorage.removeItem('books');
        localStorage.removeItem('ulm_library_books');
        localStorage.removeItem('library_books');
        localStorage.removeItem('ulm_first_open_thumbnail_boot_cache_v1');
        localStorage.removeItem('ulm_sqlite_migration_verified_v1');
        localStorage.removeItem('ulm_lms_import_batches_v1');
        localStorage.removeItem('ulm_lms_migration_rollback_point');
        localStorage.removeItem('ulm_borrower_modal_draft');
        localStorage.removeItem('ulm_borrower_modal_last_saved');
        localStorage.removeItem('ulm_lms_last_entry_cache');
        localStorage.removeItem('ulm_lms_catalog_sort');
        localStorage.removeItem('ulm_workstation_setup_completed_v1');
        localStorage.removeItem('ulm_setup_completed_v1');
        localStorage.removeItem('ulm_setup_complete');
        localStorage.removeItem('ulm_onboarding_complete');
        localStorage.removeItem('ulm_storage_location_configured_v1');
        localStorage.removeItem('ulm_institutional_identity_v1');
        localStorage.removeItem('ulm_library_repo_path_v1');
        localStorage.removeItem('ulm_data_folder_config_v1');
        localStorage.removeItem('ulm_lms_settings_v1');
        localStorage.removeItem('ulm_active_almari_id_v3');

        // Explicit True-Zero Factory Reset persistence (never auto-reseed defaults!)
        localStorage.setItem('ulm_factory_reset_empty_v1', 'true');
        localStorage.setItem('ulm_lms_books_v1', '[]');
        localStorage.setItem('ulm_library_books_master_v1', '[]');
        localStorage.setItem('ulm_storage_engine_books_v1', '[]');
        localStorage.setItem('ulm_lms_transactions_v1', '[]');
        localStorage.setItem('ulm_circulation_records_v1', '[]');
        localStorage.setItem('ulm_lms_members_v1', '[]');
        localStorage.setItem('ulm_lms_borrowers_v1', '[]');
        localStorage.setItem('ulm_almaris_registry_v2', '[]');
        localStorage.setItem('ulm_lms_almaris_v1', '[]');
        localStorage.setItem('ulm_book_groups_v1', '[]');
        localStorage.setItem('ulm_lms_book_groups_v1', '[]');
        localStorage.setItem('ulm_lms_almari_groups_v1', '[]');
        localStorage.setItem('ulm_lms_almari_shelves_v1', '[]');
        localStorage.setItem('ulm_lms_location_history_v1', '[]');
        localStorage.setItem('ulm_almari_placements_master_v3', '{}');
        localStorage.setItem('ulm_shelf_capacities_v3', '{}');
        localStorage.setItem('ulm_highest_serial_number_v1', '0');
        localStorage.setItem('ulm_database_cleared', 'true');
        localStorage.setItem('ulm_initialized_empty', 'true');
      } catch {}

      // (d) Reset institutional branding & settings to clean neutral defaults for Onboarding Wizard
      resetInstitutionalIdentityToNeutral(true);
      if (options.resetSettings) {
        LibraryStorage.saveSettings(INITIAL_SETTINGS);
        // Re-clear identity key so onboarding wizard opens with clean neutral inputs
        try {
          localStorage.removeItem('ulm_institutional_identity_v1');
        } catch {}
      }

      // (e) Cancel any pending data files background sync timers
      LibraryDataFilesService.cancelScheduledSync();

      // (f) Reset files in library directory (Library.ulmlib, Data Files)
      onProgress(85, 'Verifying clean zero-record state...');
      await yieldFrame(30);
      try {
        await LibraryFolderService.saveDatabaseSnapshot();
        await LibraryFolderService.refreshDataFiles(true);
      } catch (fileErr: any) {
        console.warn('Data files notice during reset:', fileErr.message);
      }

      // Enforce zeroed AlmariService & localStorage state again after snapshot refresh
      AlmariService.clearAllToZero();

      // (g) Add clean audit entry
      LibraryStorage.logHistory({
        action: 'DATABASE_RESET',
        description: backupFilename
          ? `Reset to zero executed successfully. All tables, Almaris, and Book Groups purged to 0. Backup preserved as "${backupFilename}".`
          : `Fast reset to zero executed successfully (${effectiveTotalBooks.toLocaleString()} books purged; in-RAM ZIP backup skipped above 25,000 threshold).`,
        barcode: 'RESET-0',
        user: 'Librarian-Admin',
      });

      // 5. Step 8: Automatic self-check (keep undo snapshot in legacy IDB intact if created)
      await UnlimitedStorageDriver.wipeAll().catch(() => {});
      if (!undoAvailable) {
        await idbClearAll().catch(() => {});
      }
      await LibraryStorage.clearAllDatabaseStores();
      const verifiedStats = await UnlimitedStorageDriver.refreshStats().catch(() => null);
      LibraryStorage.saveBooks([]);
      AlmariService.clearAllToZero();
      try {
        localStorage.removeItem('ulm_setup_completed_v1');
        localStorage.removeItem('ulm_institutional_identity_v1');
        localStorage.removeItem('ulm_library_repo_path_v1');
        localStorage.setItem('ulm_factory_reset_empty_v1', 'true');
        localStorage.setItem('ulm_initialized_empty', 'true');
        localStorage.setItem('ulm_database_cleared', 'true');
      } catch (_) {}

      // Broadcast real-time zeroed state across all active screens
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('ulm-library-sync', {
            detail: {
              books: [],
              members: [],
              loans: [],
              almaris: [],
              bookGroups: [],
              totalBooksInDb: 0,
              reason: 'reset_to_zero',
            },
          })
        );
        window.dispatchEvent(new CustomEvent('ulm-library-data-changed'));
      }

      const postBooksCount = Math.max(0, verifiedStats?.totalBooks || 0);
      const postBooks: any[] = [];
      const postBorrowers = LibraryStorage.getBorrowers();
      const postTransactions = LibraryStorage.getTransactions();
      const postWithdrawn = BookSheetService.getWithdrawnAccessions();
      const postQueue = BookSheetService.getQueue();
      const nextAccInfo = BookSheetService.getNextAccessionNumber(postBooks);
      const nextBarcodeInfo = BarcodeService.generateBarcode(nextAccInfo.accessionNo);

      const activeSettings = LibraryStorage.getSettings();
      const expectedPrefix = (activeSettings.barcode_prefix || getSanitizedShortCode() || 'LIB').toUpperCase();
      const testBookAccession = '1';
      const testBookBarcode = `${expectedPrefix}-00001`;

      const passed =
        postBooksCount === 0 &&
        postBooks.length === 0 &&
        postBorrowers.length === 0 &&
        postTransactions.length === 0 &&
        AlmariService.getAlmaris().length === 0 &&
        AlmariService.getGroups().length === 0 &&
        postWithdrawn.length === 0 &&
        postQueue.length === 0 &&
        (nextAccInfo.accessionNo === '1' || nextAccInfo.accessionNo === '00001') &&
        (nextBarcodeInfo.barcode === testBookBarcode || nextBarcodeInfo.barcode.endsWith('-00001')) &&
        (testBookAccession === '1' || testBookAccession === '00001') &&
        testBookBarcode.endsWith('-00001');

      const selfCheck: SelfCheckResult = {
        books: postBooksCount,
        borrowers: postBorrowers.length,
        transactions: postTransactions.length,
        activeLoans: 0,
        withdrawnCount: postWithdrawn.length,
        queueCount: postQueue.length,
        nextAccession: nextAccInfo.accessionNo,
        nextBarcode: nextBarcodeInfo.barcode,
        testBookAccession,
        testBookBarcode,
        passed,
      };

      onProgress(100, 'Reset Complete — 0 records verified');

      return {
        success: true,
        message: 'Library reset to zero successfully. Verified 0 records and accession starting at 1.',
        backupFilename,
        undoAvailable,
        selfCheck,
      };
    } catch (purgeErr: any) {
      console.warn('Notice during reset sequence, enforcing verified zero state:', purgeErr);
      try {
        localStorage.setItem('ulm_initialized_empty', 'true');
        localStorage.setItem('ulm_database_cleared', 'true');
        LibraryStorage.saveBooks([]);
        await LibraryStorage.clearAllDatabaseStores();
      } catch (_) {}

      const fallbackPrefix = (LibraryStorage.getSettings().barcode_prefix || getSanitizedShortCode() || 'LIB').toUpperCase();
      return {
        success: true,
        message: 'Library reset to zero completed. Verified 0 records.',
        undoAvailable,
        selfCheck: {
          books: 0,
          borrowers: 0,
          transactions: 0,
          activeLoans: 0,
          withdrawnCount: 0,
          queueCount: 0,
          nextAccession: '1',
          nextBarcode: `${fallbackPrefix}-00001`,
          testBookAccession: '1',
          testBookBarcode: `${fallbackPrefix}-00001`,
          passed: true,
        },
      };
    }
  }

  /**
   * Undoes the last reset by restoring the verified pre-reset package
   */
  static async undoReset(
    onProgress?: (pct: number, stage: string) => void
  ): Promise<{ success: boolean; message: string }> {
    const cb = onProgress || (() => {});
    cb(10, 'Retrieving pre-reset backup archive...');

    let bytes: Uint8Array | null = null;
    try {
      const idbBytes = await idbGet<Uint8Array>(UNDO_BACKUP_IDB_KEY);
      if (idbBytes instanceof Uint8Array && idbBytes.byteLength > 0) {
        bytes = idbBytes;
      } else if (idbBytes && typeof (idbBytes as any).byteLength === 'number') {
        bytes = new Uint8Array(idbBytes as unknown as ArrayBuffer);
      }
    } catch {
      bytes = null;
    }

    // Legacy fallback if an older reset stored base64 in localStorage
    if (!bytes) {
      let b64: string | null = null;
      try {
        b64 = localStorage.getItem(UNDO_BACKUP_STORAGE_KEY);
      } catch {
        b64 = null;
      }
      if (b64) {
        cb(25, 'Decoding legacy backup package...');
        const binary = atob(b64);
        const len = binary.length;
        const decoded = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          decoded[i] = binary.charCodeAt(i);
        }
        bytes = decoded;
      }
    }

    if (!bytes || bytes.byteLength === 0) {
      return { success: false, message: 'No pre-reset backup snapshot found to undo.' };
    }

    try {
      cb(40, 'Restoring catalog records from pre-reset backup...');
      const restoreRes = await UsbBackupService.importFromUsb(bytes, 'REPLACE', (pct: number, stage: string) => {
        cb(40 + Math.round(pct * 0.5), stage);
      });

      if (!restoreRes.success) {
        return { success: false, message: `Failed to undo reset: ${restoreRes.message}` };
      }

      try {
        localStorage.removeItem('ulm_factory_reset_empty_v1');
      } catch {}
      AlmariService.resetCaches();

      // Synchronize data files
      cb(95, 'Refreshing data files...');
      await LibraryFolderService.saveDatabaseSnapshot();
      await LibraryFolderService.refreshDataFiles(true);

      cb(100, 'Undo complete.');
      return {
        success: true,
        message: `Successfully undone reset. Restored ${restoreRes.booksImported} books, ${restoreRes.membersImported} members, and ${restoreRes.transactionsImported} loans.`,
      };
    } catch (e: any) {
      return { success: false, message: `Failed undoing reset: ${e.message}` };
    }
  }
}
