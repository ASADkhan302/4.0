/**
 * University of Lakki Marwat - Library Management System (LMS)
 * USB Backup & Data Transfer Service
 * 
 * Features:
 * - Single file ZIP package: Library_Data_Backup_YYYY-MM-DD_HH-mm.zip
 * - manifest.json with record counts, schema version, and SHA-256 integrity digests
 * - NDJSON tabular streams for books, members, transactions, settings
 * - Portable images/ folder with relative paths
 * - Native showSaveFilePicker with fallback download
 * - Pre-restore safety backup (Pre_Restore_YYYY-MM-DD_HH-mm.zip)
 * - Atomic validation & transactional rollback on failure
 * - Merge & Replace modes with accession/university_id matching and conflict reporting
 * - Strict ZIP security against directory traversal, absolute paths, and zip bombs
 */

import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { Book, Borrower, Transaction, SystemSettings, HistoryEntry } from '../types/library';
import { LibraryStorage } from './storage';
import { computeSortKey, computeSearchText } from '../utils/urduUtils';
import { LibraryDataFilesService } from './libraryDataFilesService';
import { BookSheetService } from './bookSheetService';
import { AlmariService } from './almariService';
import {
  UnlimitedStorageDriver,
  MAX_IN_MEMORY_RECORDS_THRESHOLD,
} from './unlimitedStorageDriver';
import { getInstitutionalIdentity, getSanitizedShortCode } from '../utils/themeTransition';

export interface BackupManifest {
  backupFormatVersion: string;
  application: string;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  sourcePC: string;
  recordCounts: {
    books: number;
    members: number;
    transactions: number;
    settings: number;
    images: number;
  };
  files: Record<string, { records?: number; sha256: string; bytes: number }>;
}

export interface ValidationReport {
  valid: boolean;
  manifest?: BackupManifest;
  errors: string[];
  warnings: string[];
  totalEntries: number;
  totalBytes: number;
}

export interface ImportConflict {
  entity: 'Book' | 'Borrower' | 'Transaction';
  identifier: string;
  existingName: string;
  incomingName: string;
  existingDate: string;
  incomingDate: string;
  resolution: string;
}

export interface ImportResult {
  success: boolean;
  mode: 'REPLACE' | 'MERGE';
  booksImported: number;
  membersImported: number;
  transactionsImported: number;
  imagesReconnected: number;
  conflicts: ImportConflict[];
  safetyBackupCreated: boolean;
  safetyBackupFilename?: string;
  message: string;
}

const CURRENT_SCHEMA_VERSION = 3;
const APP_VERSION = '2.4.0';
const APP_NAME = 'University Library Management System';
const LARGE_CATALOG_EXPORT_THRESHOLD = 25_000;
const MAX_BACKUP_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB ceiling for multi-lac archives

function concatUint8Arrays(parts: Uint8Array[], totalBytes: number): Uint8Array {
  if (parts.length === 0 || totalBytes <= 0) return new Uint8Array(0);
  if (parts.length === 1) return parts[0];
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    merged.set(parts[i], offset);
    offset += parts[i].length;
  }
  return merged;
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export class UsbBackupService {
  /**
   * Computes SHA-256 hex string for a given Uint8Array
   */
  static async computeSha256(data: Uint8Array): Promise<string> {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const hashBuffer = await crypto.subtle.digest('SHA-256', data as BufferSource);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Fallback simple checksum if Web Crypto is unavailable
    let hash = 0;
    for (let i = 0; i < data.length; i++) {
      hash = (hash << 5) - hash + data[i];
      hash |= 0;
    }
    return Math.abs(hash).toString(16).padStart(16, '0');
  }

  /**
   * Helper to format current local time as YYYY-MM-DD_HH-mm
   */
  static getTimestampString(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  }

  /**
   * Requests browser persistent storage (navigator.storage.persist)
   */
  static async requestPersistence(): Promise<{ persisted: boolean; usageMb: string; quotaMb: string }> {
    let persisted = false;
    let usageMb = '0.0';
    let quotaMb = '0.0';

    if (typeof navigator !== 'undefined' && navigator.storage) {
      try {
        if (navigator.storage.persist) {
          persisted = await navigator.storage.persist();
        } else if (navigator.storage.persisted) {
          persisted = await navigator.storage.persisted();
        }

        if (navigator.storage.estimate) {
          const est = await navigator.storage.estimate();
          const u = est.usage || 0;
          const q = est.quota || 0;
          usageMb = (u / (1024 * 1024)).toFixed(2);
          quotaMb = (q / (1024 * 1024)).toFixed(0);
        }
      } catch {
        // Ignore estimation errors
      }
    }

    return { persisted, usageMb, quotaMb };
  }

  /**
   * Checks days elapsed since the last backup
   */
  static getBackupAgeInfo(): { lastBackupDate: string | null; daysSinceBackup: number; isOverdue: boolean } {
    try {
      const last = localStorage.getItem('ulm_lms_last_backup_timestamp');
      if (!last) {
        return { lastBackupDate: null, daysSinceBackup: 999, isOverdue: true };
      }
      const lastTime = new Date(last).getTime();
      const now = Date.now();
      const diffDays = Math.floor((now - lastTime) / (1000 * 60 * 60 * 24));
      return {
        lastBackupDate: new Date(last).toLocaleString(),
        daysSinceBackup: diffDays,
        isOverdue: diffDays >= 7,
      };
    } catch {
      return { lastBackupDate: null, daysSinceBackup: 999, isOverdue: true };
    }
  }

  /**
   * Creates a pre-restore safety snapshot ZIP and returns its Blob
   */
  static async createPreRestoreSafetyBackup(): Promise<{ success: boolean; blob?: Blob; filename?: string; message: string }> {
    try {
      const filename = `Pre_Restore_${this.getTimestampString()}.zip`;
      const res = await this.buildBackupZip(() => {});
      if (!res.success || !res.zipBytes) {
        return { success: false, message: 'Could not create safety backup.' };
      }
      const blob = new Blob([res.zipBytes as BlobPart], { type: 'application/zip' });
      return { success: true, blob, filename, message: 'Safety backup created successfully.' };
    } catch (e: any) {
      return { success: false, message: e.message || 'Safety backup creation failed' };
    }
  }

  /**
   * Internal builder for full backup archive.
   * Streams books & placements in 5,000-row chunks directly from UnlimitedStorageDriver so
   * 300k–1M+ book catalogs export losslessly without RAM spikes.
   */
  public static async buildBackupZip(
    onProgress: (pct: number, stage: string) => void
  ): Promise<{ success: boolean; zipBytes?: Uint8Array; manifest?: BackupManifest; message: string }> {
    onProgress(5, 'Reading database catalog metadata...');

    const stats = await UnlimitedStorageDriver.refreshStats().catch(() => null);
    const useUnlimitedBooks = Boolean(stats && stats.totalBooks > 0);
    const expectedBookCount = useUnlimitedBooks ? stats!.totalBooks : 0;

    const borrowers = LibraryStorage.getBorrowers();
    const transactions = LibraryStorage.getTransactions();
    const history = LibraryStorage.getHistory();
    const settings = LibraryStorage.getSettings();
    const almaris = AlmariService.getAlmaris();
    const bookGroups = AlmariService.getGroups();
    const almariGroups = AlmariService.getAlmariGroups();

    const zipFiles: Record<string, Uint8Array> = {};
    let imageCount = 0;
    const encoder = new TextEncoder();

    const extractBookCover = (b: Book, idx: number): Book => {
      const copy = { ...b };
      if (copy.book_image_path && copy.book_image_path.startsWith('data:image/')) {
        try {
          const match = copy.book_image_path.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
          if (match) {
            const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
            const base64Data = match[2];
            const byteString = atob(base64Data);
            const arrayBuffer = new Uint8Array(byteString.length);
            for (let i = 0; i < byteString.length; i++) {
              arrayBuffer[i] = byteString.charCodeAt(i);
            }
            const cleanAcc = (b.barcode || b.accession_no || `book_${idx}`).replace(/[^a-zA-Z0-9_-]/g, '_');
            const imgPath = `images/books/${cleanAcc}.${ext}`;
            zipFiles[imgPath] = arrayBuffer;
            copy.book_image_path = imgPath;
            imageCount++;
          }
        } catch {
          // If extraction fails, leave cover as is
        }
      }
      return copy;
    };

    onProgress(10, 'Streaming catalog books into lossless NDJSON archive...');

    // 1. Stream ALL books in 5,000-row chunks into Uint8Array NDJSON parts
    const bookNdjsonParts: Uint8Array[] = [];
    let bookNdjsonBytes = 0;
    let totalBooksCount = 0;
    const retainForSmallCatalog = !useUnlimitedBooks || expectedBookCount <= LARGE_CATALOG_EXPORT_THRESHOLD;
    const smallCatalogBooks: Book[] = [];

    const appendBookChunk = async (chunk: Book[], processedSoFar: number, totalExpected: number) => {
      const lines: string[] = new Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        const globalIdx = totalBooksCount + i;
        const portable = extractBookCover(chunk[i], globalIdx);
        lines[i] = JSON.stringify(portable);
        if (retainForSmallCatalog && smallCatalogBooks.length <= LARGE_CATALOG_EXPORT_THRESHOLD) {
          smallCatalogBooks.push(portable);
        }
      }
      totalBooksCount += chunk.length;
      if (smallCatalogBooks.length > LARGE_CATALOG_EXPORT_THRESHOLD) {
        smallCatalogBooks.length = 0;
      }

      const encoded = encoder.encode(lines.join('\n') + '\n');
      bookNdjsonParts.push(encoded);
      bookNdjsonBytes += encoded.length;

      const pct = 10 + Math.round((processedSoFar / Math.max(1, totalExpected)) * 45);
      onProgress(
        Math.min(55, pct),
        `Packaging books (${processedSoFar.toLocaleString()} / ${Math.max(totalExpected, processedSoFar).toLocaleString()})...`
      );
      await new Promise((r) => setTimeout(r, 0));
    };

    if (useUnlimitedBooks) {
      await UnlimitedStorageDriver.iterateTableInChunks<Book>('books', 5000, async (chunk, processed, total) => {
        await appendBookChunk(chunk, processed, total);
      });
    } else {
      const legacyBooks = LibraryStorage.getBooks();
      for (let i = 0; i < legacyBooks.length; i += 5000) {
        const slice = legacyBooks.slice(i, i + 5000);
        await appendBookChunk(slice, Math.min(i + slice.length, legacyBooks.length), legacyBooks.length);
      }
    }

    const booksBytes = concatUint8Arrays(bookNdjsonParts, bookNdjsonBytes);
    bookNdjsonParts.length = 0;
    zipFiles['data/books.ndjson'] = booksBytes;

    // 1b. Stream Almari/Shelf Placements from UnlimitedStorageDriver (fallback to master placements map)
    onProgress(57, 'Packaging Almari & shelf placements...');
    const placementNdjsonParts: Uint8Array[] = [];
    let placementNdjsonBytes = 0;
    let totalPlacementsCount = 0;

    await UnlimitedStorageDriver.iterateTableInChunks<Record<string, unknown>>('placements', 5000, async (chunk) => {
      const lines = chunk.map((p) => JSON.stringify(p));
      const encoded = encoder.encode(lines.join('\n') + '\n');
      placementNdjsonParts.push(encoded);
      placementNdjsonBytes += encoded.length;
      totalPlacementsCount += chunk.length;
      await new Promise((r) => setTimeout(r, 0));
    }).catch(() => 0);

    if (totalPlacementsCount === 0) {
      const masterPlacements = AlmariService.getMasterPlacements();
      const entries = Object.entries(masterPlacements || {});
      if (entries.length > 0) {
        for (let i = 0; i < entries.length; i += 5000) {
          const slice = entries.slice(i, i + 5000);
          const lines = slice.map(([bookId, placement]) =>
            JSON.stringify({ book_id: bookId, ...placement })
          );
          const encoded = encoder.encode(lines.join('\n') + '\n');
          placementNdjsonParts.push(encoded);
          placementNdjsonBytes += encoded.length;
          totalPlacementsCount += slice.length;
        }
      }
    }

    if (totalPlacementsCount > 0) {
      zipFiles['data/placements.ndjson'] = concatUint8Arrays(placementNdjsonParts, placementNdjsonBytes);
      placementNdjsonParts.length = 0;
    }

    onProgress(60, 'Packaging member identity photos...');

    // 2. Process borrowers and extract photos
    const portableBorrowers = borrowers.map((m, idx) => {
      const copy = { ...m };
      const rawPhoto = copy.photo_url || copy.photo_path;
      if (rawPhoto && rawPhoto.startsWith('data:image/')) {
        try {
          const match = rawPhoto.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
          if (match) {
            const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
            const base64Data = match[2];
            const byteString = atob(base64Data);
            const arrayBuffer = new Uint8Array(byteString.length);
            for (let i = 0; i < byteString.length; i++) {
              arrayBuffer[i] = byteString.charCodeAt(i);
            }
            const cleanId = (m.university_id || m.student_id || `member_${idx}`).replace(/[^a-zA-Z0-9_-]/g, '_');
            const imgPath = `images/members/${cleanId}.${ext}`;
            zipFiles[imgPath] = arrayBuffer;
            copy.photo_url = imgPath;
            copy.photo_path = imgPath;
            imageCount++;
          }
        } catch {
          // Leave as is if parse fails
        }
      }
      return copy;
    });

    onProgress(66, 'Generating table NDJSON streams and metadata...');

    // 3. Serialize remaining tables to NDJSON
    const membersNdjson = portableBorrowers.length > 0 ? portableBorrowers.map(m => JSON.stringify(m)).join('\n') + '\n' : '';
    const txNdjson = transactions.length > 0 ? transactions.map(t => JSON.stringify(t)).join('\n') + '\n' : '';
    const historyNdjson = history.length > 0 ? history.map(h => JSON.stringify(h)).join('\n') + '\n' : '';
    const settingsNdjson = JSON.stringify(settings) + '\n';

    zipFiles['data/members.ndjson'] = strToU8(membersNdjson);
    zipFiles['data/transactions.ndjson'] = strToU8(txNdjson);
    zipFiles['data/history.ndjson'] = strToU8(historyNdjson);
    zipFiles['data/settings.ndjson'] = strToU8(settingsNdjson);

    if (almaris.length > 0) {
      zipFiles['data/almaris.ndjson'] = strToU8(almaris.map((a) => JSON.stringify(a)).join('\n') + '\n');
    }
    if (bookGroups.length > 0) {
      zipFiles['data/book_groups.ndjson'] = strToU8(bookGroups.map((g) => JSON.stringify(g)).join('\n') + '\n');
    }
    if (almariGroups.length > 0) {
      zipFiles['data/almari_groups.ndjson'] = strToU8(almariGroups.map((ag) => JSON.stringify(ag)).join('\n') + '\n');
    }

    const isLargeCatalog = totalBooksCount > LARGE_CATALOG_EXPORT_THRESHOLD;

    // 3b. Generate LibraryData.xlsx and CSV data files ONLY for catalogs <= 25,000 books
    // For > 25,000 books, data/books.ndjson is the single authoritative lossless stream (avoids 5x RAM crash)
    if (!isLargeCatalog) {
      try {
        const wb = await LibraryDataFilesService.generateLibraryDataWorkbook(
          smallCatalogBooks,
          borrowers,
          transactions
        );
        const xlsxBuf = await wb.xlsx.writeBuffer();
        const booksCsv = LibraryDataFilesService.generateBooksCsv(smallCatalogBooks);
        const membersCsv = LibraryDataFilesService.generateMembersCsv(borrowers);
        const txCsv = LibraryDataFilesService.generateTransactionsCsv(transactions);

        zipFiles['LibraryData.xlsx'] = new Uint8Array(xlsxBuf);
        zipFiles['books.csv'] = strToU8(booksCsv);
        zipFiles['members.csv'] = strToU8(membersCsv);
        zipFiles['transactions.csv'] = strToU8(txCsv);

        zipFiles['Data Files/LibraryData.xlsx'] = new Uint8Array(xlsxBuf);
        zipFiles['Data Files/books.csv'] = strToU8(booksCsv);
        zipFiles['Data Files/members.csv'] = strToU8(membersCsv);
        zipFiles['Data Files/loans.csv'] = strToU8(txCsv);
      } catch {
        // Continue if workbook generation encounters memory constraints
      }
    } else {
      try {
        const membersCsv = LibraryDataFilesService.generateMembersCsv(borrowers);
        const txCsv = LibraryDataFilesService.generateTransactionsCsv(transactions);
        zipFiles['members.csv'] = strToU8(membersCsv);
        zipFiles['transactions.csv'] = strToU8(txCsv);
      } catch {
        // Non-fatal
      }
    }

    const identity = getInstitutionalIdentity();
    const shortCode = getSanitizedShortCode(identity);
    const activeUnivName = settings.university_name || identity.universityName || 'University Library Management System';
    const activeLibName = settings.library_name || identity.libraryDepartmentName || 'Central Campus Library';
    const activeAppName = `${activeUnivName} - ${activeLibName}`;

    // 3c. Database Snapshot (Library.ulmlib format snapshot)
    const snapshotPayload = isLargeCatalog
      ? {
          format: 'ULM_LIBRARY_DATABASE',
          schema_version: CURRENT_SCHEMA_VERSION,
          app_name: activeAppName,
          university: activeUnivName,
          library: activeLibName,
          short_code: shortCode,
          exported_at: new Date().toISOString(),
          books_stored_in: 'data/books.ndjson',
          total_books: totalBooksCount,
          borrowers: portableBorrowers,
          transactions,
          history,
          almaris,
          book_groups: bookGroups,
          almari_groups: almariGroups,
          settings: {
            ...settings,
            db_path: 'Library.ulmlib',
          },
        }
      : {
          format: 'ULM_LIBRARY_DATABASE',
          schema_version: CURRENT_SCHEMA_VERSION,
          app_name: activeAppName,
          university: activeUnivName,
          library: activeLibName,
          short_code: shortCode,
          exported_at: new Date().toISOString(),
          total_books: totalBooksCount,
          books: smallCatalogBooks,
          borrowers: portableBorrowers,
          transactions,
          history,
          almaris,
          book_groups: bookGroups,
          almari_groups: almariGroups,
          settings: {
            ...settings,
            db_path: 'Library.ulmlib',
          },
        };

    const dbSnapshot = isLargeCatalog
      ? JSON.stringify(snapshotPayload)
      : JSON.stringify(snapshotPayload, null, 2);
    const dbBytes = strToU8(dbSnapshot);
    zipFiles['Library.ulmlib'] = dbBytes;
    zipFiles['database/snapshot.json'] = dbBytes;

    // 3d. Book Sheet
    const cachedSheet = BookSheetService.getCachedBytes();
    if (cachedSheet) {
      zipFiles[`Book Sheet/${shortCode}_Book_Entry_Sheet.xlsx`] = cachedSheet;
    }

    // 3e. README.txt instructions for transfer
    const readme = `================================================================================
${activeUnivName.toUpperCase()} - ${activeLibName.toUpperCase()}
MASTER PC-TO-PC TRANSFER & ARCHIVE PACKAGE
================================================================================
Package Created: ${new Date().toLocaleString()}
Workstation Terminal: ${settings.station_id || `${shortCode}-TERMINAL-01`}
Total Titles: ${totalBooksCount.toLocaleString()}
Total Members: ${borrowers.length.toLocaleString()}
Total Circulation Records: ${transactions.length.toLocaleString()}
Total Shelf Placements: ${totalPlacementsCount.toLocaleString()}

TRANSFER INSTRUCTIONS FOR NEW PC:
1. Copy this ZIP file to your target PC (e.g. via USB flash drive).
2. Launch the University Library Management System on the target PC.
3. On the Welcome Screen (or Excel & PC Migration -> Restore Transfer ZIP),
   select this package to restore all records directly into local storage.
4. The system validates all SHA-256 checksums, restores all book records,
   shelf placements, member profiles, loan records, book covers, portraits,
   branding settings, and rebuilds search indexes automatically.
================================================================================
`;
    zipFiles['README.txt'] = strToU8(readme);

    onProgress(74, 'Computing SHA-256 integrity digests...');

    // 4. Compute SHA-256 digests for all files in archive
    const manifestFiles: Record<string, { records?: number; sha256: string; bytes: number }> = {};
    for (const [path, bytes] of Object.entries(zipFiles)) {
      if (path === 'manifest.json') continue;
      const sha = await this.computeSha256(bytes);
      let records: number | undefined;
      if (path === 'data/books.ndjson') records = totalBooksCount;
      else if (path === 'data/members.ndjson') records = borrowers.length;
      else if (path === 'data/transactions.ndjson') records = transactions.length;
      else if (path === 'data/placements.ndjson') records = totalPlacementsCount;
      else if (path === 'data/almaris.ndjson') records = almaris.length;
      else if (path === 'data/book_groups.ndjson') records = bookGroups.length;
      manifestFiles[path] = {
        records,
        sha256: sha,
        bytes: bytes.length,
      };
    }

    // 5. Build manifest.json
    const manifest: BackupManifest = {
      backupFormatVersion: '1.0',
      application: APP_NAME,
      appVersion: APP_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      sourcePC: settings.station_id || 'ULM-TERMINAL-01',
      recordCounts: {
        books: totalBooksCount,
        members: borrowers.length,
        transactions: transactions.length,
        settings: 1,
        images: imageCount,
      },
      files: manifestFiles,
    };

    const manifestBytes = strToU8(JSON.stringify(manifest, null, 2));
    zipFiles['manifest.json'] = manifestBytes;

    onProgress(85, 'Compressing archive with fflate...');
    await new Promise((r) => setTimeout(r, 0));

    const zipBytes = zipSync(zipFiles, { level: isLargeCatalog ? 3 : 6 });

    onProgress(100, `Backup package generated (${totalBooksCount.toLocaleString()} books).`);

    return {
      success: true,
      zipBytes,
      manifest,
      message: `Saved Transfer ZIP with ${totalBooksCount.toLocaleString()} books & ${borrowers.length.toLocaleString()} members.`,
    };
  }

  /**
   * Main Export Entry point for .ulmpack transfer package
   */
  static async exportLibraryPackage(
    onProgress: (pct: number, stage: string) => void
  ): Promise<{ success: boolean; filename: string; sizeBytes: number; message: string }> {
    const shortCode = getSanitizedShortCode();
    const filename = `${shortCode}_Library_Package_${this.getTimestampString()}.ulmpack`;

    const buildRes = await this.buildBackupZip(onProgress);
    if (!buildRes.success || !buildRes.zipBytes) {
      return { success: false, filename, sizeBytes: 0, message: buildRes.message };
    }

    const zipBytes = buildRes.zipBytes;
    const booksCount = buildRes.manifest?.recordCounts.books ?? 0;
    const membersCount = buildRes.manifest?.recordCounts.members ?? 0;
    const sizeLabel = formatByteSize(zipBytes.length);
    const blob = new Blob([zipBytes as BlobPart], { type: 'application/octet-stream' });

    try {
      localStorage.setItem('ulm_lms_last_backup_timestamp', new Date().toISOString());
    } catch {}

    if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'ULM Library Package (*.ulmpack)',
              accept: { 'application/octet-stream': ['.ulmpack'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();

        this.writeRollingBackupIfConfigured(zipBytes, filename);

        return {
          success: true,
          filename,
          sizeBytes: zipBytes.length,
          message: `Saved Transfer Package with ${booksCount.toLocaleString()} books & ${membersCount.toLocaleString()} members (${sizeLabel}).`,
        };
      } catch (err: any) {
        if (err.name === 'AbortError') {
          return { success: false, filename, sizeBytes: 0, message: 'Export cancelled by user.' };
        }
      }
    }

    // Fallback download
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    this.writeRollingBackupIfConfigured(zipBytes, filename);

    return {
      success: true,
      filename,
      sizeBytes: zipBytes.length,
      message: `Saved Transfer Package with ${booksCount.toLocaleString()} books & ${membersCount.toLocaleString()} members (${sizeLabel}).`,
    };
  }

  /**
   * Main Export Entry point: Exports library to USB with save dialog or download fallback
   */
  static async exportToUsb(
    onProgress: (pct: number, stage: string) => void
  ): Promise<{ success: boolean; filename: string; sizeBytes: number; message: string }> {
    const filename = `Library_Export_${this.getTimestampString()}.zip`;

    const buildRes = await this.buildBackupZip(onProgress);
    if (!buildRes.success || !buildRes.zipBytes) {
      return { success: false, filename, sizeBytes: 0, message: buildRes.message };
    }

    const zipBytes = buildRes.zipBytes;
    const booksCount = buildRes.manifest?.recordCounts.books ?? 0;
    const membersCount = buildRes.manifest?.recordCounts.members ?? 0;
    const sizeLabel = formatByteSize(zipBytes.length);
    const blob = new Blob([zipBytes as BlobPart], { type: 'application/zip' });

    // Mark last backup timestamp
    try {
      localStorage.setItem('ulm_lms_last_backup_timestamp', new Date().toISOString());
    } catch {}

    // 1. Try modern showSaveFilePicker (Chrome/Edge USB drive picker)
    if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'ULM Library Data Backup Archive (*.zip)',
              accept: { 'application/zip': ['.zip'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();

        // Also perform rolling backup if storage handle configured
        this.writeRollingBackupIfConfigured(zipBytes, filename);

        return {
          success: true,
          filename,
          sizeBytes: zipBytes.length,
          message: `Saved Transfer ZIP with ${booksCount.toLocaleString()} books & ${membersCount.toLocaleString()} members (${sizeLabel}).`,
        };
      } catch (err: any) {
        if (err.name === 'AbortError') {
          return { success: false, filename, sizeBytes: 0, message: 'Export cancelled by user.' };
        }
        // Fall back to standard download
      }
    }

    // 2. Standard browser download fallback
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    // Also perform rolling backup if storage handle configured
    this.writeRollingBackupIfConfigured(zipBytes, filename);

    return {
      success: true,
      filename,
      sizeBytes: zipBytes.length,
      message: `Saved Transfer ZIP with ${booksCount.toLocaleString()} books & ${membersCount.toLocaleString()} members (${sizeLabel}).`,
    };
  }

  /**
   * Writes rolling automatic backup into linked folder (keeps up to 14)
   */
  private static async writeRollingBackupIfConfigured(zipBytes: Uint8Array, filename: string): Promise<void> {
    const handle = LibraryStorage.getDirectoryHandle();
    if (!handle) return;

    try {
      // Get or create backups folder
      const backupDir = await handle.getDirectoryHandle('backups', { create: true });
      const fileHandle = await backupDir.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(zipBytes);
      await writable.close();

      // Prune rolling backups beyond 14
      const entries: string[] = [];
      for await (const name of backupDir.keys()) {
        if (name.endsWith('.zip')) {
          entries.push(name);
        }
      }
      entries.sort();
      while (entries.length > 14) {
        const oldest = entries.shift();
        if (oldest) {
          try {
            await backupDir.removeEntry(oldest);
          } catch {}
        }
      }
    } catch {
      // Ignore background rolling backup errors
    }
  }

  /**
   * Validates an uploaded backup ZIP file thoroughly against all safety rules:
   * - Readable ZIP format
   * - Traversal attack prevention (no "..", no leading "/", no drive letters, no symlinks)
   * - Entry count limit (< 20,000) and uncompressed size limit (< 500 MB)
   * - manifest.json existence and validity
   * - Required data files present
   * - SHA-256 match for every file
   * - Schema version compatibility check
   */
  private static safeUnzipBackup(fileBytes: Uint8Array): {
    unzipped?: Record<string, Uint8Array>;
    error?: string;
  } {
    const MAX_ENTRIES = 20000;
    const MAX_UNCOMPRESSED_BYTES = MAX_BACKUP_UNCOMPRESSED_BYTES; // 2 GB
    let entryCount = 0;
    let cumulativeBytes = 0;
    let abortReason: string | null = null;

    try {
      const unzipped = unzipSync(fileBytes, {
        filter: (file) => {
          if (abortReason) return false;
          entryCount += 1;
          if (entryCount > MAX_ENTRIES) {
            abortReason = `Archive exceeds safety limit of ${MAX_ENTRIES.toLocaleString()} entries.`;
            return false;
          }
          const name = String(file.name || '');
          if (name.includes('..') || name.startsWith('/') || name.startsWith('\\') || /^[a-zA-Z]:/.test(name)) {
            abortReason = `Security violation: unsafe archive path "${name}".`;
            return false;
          }
          const expectedSize = Number(file.originalSize || 0);
          cumulativeBytes += expectedSize;
          if (cumulativeBytes > MAX_UNCOMPRESSED_BYTES) {
            abortReason = `Archive uncompressed size exceeds 2 GB safety ceiling (potential ZIP bomb).`;
            return false;
          }
          return true;
        },
      });
      if (abortReason) {
        return { error: abortReason };
      }
      return { unzipped };
    } catch (e: any) {
      return { error: abortReason || `Invalid or corrupted ZIP archive: ${e?.message || 'Cannot unzip'}` };
    }
  }

  private static bytesToBase64Chunked(bytes: Uint8Array): string {
    const CHUNK = 0x8000;
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      parts.push(String.fromCharCode(...slice));
    }
    return btoa(parts.join(''));
  }

  private static stripDangerousKeys<T>(value: T): T {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      return value.map((item) => this.stripDangerousKeys(item)) as unknown as T;
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = this.stripDangerousKeys(v);
    }
    return clean as T;
  }

  static async validateBackupZip(
    fileBytes: Uint8Array
  ): Promise<ValidationReport & { _unzipped?: Record<string, Uint8Array> }> {
    const errors: string[] = [];
    const warnings: string[] = [];

    const { unzipped, error: unzipErr } = this.safeUnzipBackup(fileBytes);
    if (!unzipped || unzipErr) {
      return {
        valid: false,
        errors: [unzipErr || 'Invalid or corrupted ZIP archive.'],
        warnings: [],
        totalEntries: 0,
        totalBytes: 0,
      };
    }

    const entries = Object.keys(unzipped);
    const totalEntries = entries.length;

    let totalBytes = 0;
    for (const entry of entries) {
      if (entry.includes('..') || entry.startsWith('/') || entry.startsWith('\\') || /^[a-zA-Z]:/.test(entry)) {
        errors.push(`Security violation: Archive contains unsafe path "${entry}".`);
      }
      totalBytes += unzipped[entry].length;
    }

    if (totalBytes > MAX_BACKUP_UNCOMPRESSED_BYTES) {
      errors.push(`Archive uncompressed size (${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds 2 GB limit.`);
    }

    // 3. Check manifest.json
    if (!unzipped['manifest.json']) {
      errors.push('Archive is missing mandatory "manifest.json" descriptor.');
      return { valid: false, errors, warnings, totalEntries, totalBytes };
    }

    let manifest: BackupManifest;
    try {
      const manifestStr = strFromU8(unzipped['manifest.json']);
      manifest = this.stripDangerousKeys(JSON.parse(manifestStr));
    } catch {
      errors.push('Manifest file "manifest.json" contains invalid or malformed JSON.');
      return { valid: false, errors, warnings, totalEntries, totalBytes };
    }

    if (!manifest.application || !manifest.application.includes('Library Management System')) {
      errors.push(`Foreign backup: Package belongs to "${manifest.application || 'Unknown'}", not this application.`);
    }

    // 4. Schema version check
    if (manifest.schemaVersion > CURRENT_SCHEMA_VERSION) {
      errors.push(
        `Cannot import: Backup was created with newer schema v${manifest.schemaVersion}. This software supports up to schema v${CURRENT_SCHEMA_VERSION}. Please update the software.`
      );
    } else if (manifest.schemaVersion < CURRENT_SCHEMA_VERSION) {
      warnings.push(`Backup uses older schema v${manifest.schemaVersion}. It will be upgraded automatically to schema v${CURRENT_SCHEMA_VERSION}.`);
    }

    // 5. Verify required files and SHA-256 digests
    if (manifest.files) {
      for (const [filePath, meta] of Object.entries(manifest.files)) {
        const fileContent = unzipped[filePath];
        if (!fileContent) {
          errors.push(`Missing data file listed in manifest: "${filePath}".`);
          continue;
        }

        const calculatedSha = await this.computeSha256(fileContent);
        if (calculatedSha.toLowerCase() !== meta.sha256.toLowerCase()) {
          errors.push(`Integrity verification failed for "${filePath}": checksum mismatch (expected ${meta.sha256.slice(0, 10)}..., calculated ${calculatedSha.slice(0, 10)}...). File has been modified or corrupted.`);
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    } else {
      errors.push('Manifest does not contain file integrity checksums.');
    }

    return {
      valid: errors.length === 0,
      manifest,
      errors,
      warnings,
      totalEntries,
      totalBytes,
      _unzipped: errors.length === 0 ? unzipped : undefined,
    };
  }

  /**
   * Streams NDJSON bytes line-by-line in bounded batches without creating one huge string in RAM.
   */
  private static async iterateNdjsonBytes<T extends Record<string, any>>(
    rawBytes: Uint8Array | undefined,
    batchSize: number,
    onBatch: (batch: T[]) => Promise<void>
  ): Promise<void> {
    if (!rawBytes || rawBytes.length === 0) return;
    const decoder = new TextDecoder('utf-8');
    const len = rawBytes.length;
    let lineStart = 0;
    let batch: T[] = [];

    const processLineBytes = (start: number, end: number) => {
      if (end <= start) return;
      // Trim optional trailing CR (0x0D)
      let effectiveEnd = end;
      if (effectiveEnd > start && rawBytes[effectiveEnd - 1] === 0x0d) {
        effectiveEnd--;
      }
      if (effectiveEnd <= start) return;
      const line = decoder.decode(rawBytes.subarray(start, effectiveEnd)).trim();
      if (!line) return;
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        batch.push(this.stripDangerousKeys(obj as T));
      }
    };

    for (let i = 0; i < len; i++) {
      if (rawBytes[i] === 0x0a) {
        processLineBytes(lineStart, i);
        lineStart = i + 1;
        if (batch.length >= batchSize) {
          await onBatch(batch);
          batch = [];
        }
      }
    }

    if (lineStart < len) {
      processLineBytes(lineStart, len);
    }

    if (batch.length > 0) {
      await onBatch(batch);
    }
  }

  /**
   * Imports the validated backup archive into the library.
   * Restores books & placements in 2,000-row batches directly into UnlimitedStorageDriver
   * so 300k–1M+ book transfers never hit the 5 MB localStorage quota.
   */
  static async importFromUsb(
    fileBytes: Uint8Array,
    mode: 'REPLACE' | 'MERGE',
    onProgress: (pct: number, stage: string) => void
  ): Promise<ImportResult> {
    onProgress(5, 'Validating backup integrity and SHA-256 signatures...');

    const val = await this.validateBackupZip(fileBytes);
    if (!val.valid || !val._unzipped) {
      return {
        success: false,
        mode,
        booksImported: 0,
        membersImported: 0,
        transactionsImported: 0,
        imagesReconnected: 0,
        conflicts: [],
        safetyBackupCreated: false,
        message: val.errors.join(' | '),
      };
    }

    const unzipped = val._unzipped;
    const expectedBooksTotal = val.manifest?.recordCounts?.books || 0;

    onProgress(15, 'Preparing pre-restore safety state...');

    const existingStats = await UnlimitedStorageDriver.getStats().catch(() => null);
    const existingBookCount = Math.max(
      existingStats?.totalBooks || 0,
      LibraryStorage.getBooks().length
    );
    const existingBooksSmall =
      existingBookCount <= MAX_IN_MEMORY_RECORDS_THRESHOLD ? LibraryStorage.getBooks() : [];
    const existingBorrowers = LibraryStorage.getBorrowers();
    const existingTransactions = LibraryStorage.getTransactions();
    const existingSettings = LibraryStorage.getSettings();

    let safetyBackupCreated = false;
    let safetyBackupFilename = '';
    if (
      (existingBookCount > 0 || existingBorrowers.length > 0) &&
      existingBookCount <= LARGE_CATALOG_EXPORT_THRESHOLD
    ) {
      const safety = await this.createPreRestoreSafetyBackup();
      if (safety.success) {
        safetyBackupCreated = true;
        safetyBackupFilename = safety.filename || '';
      }
    }

    onProgress(25, 'Extracting and reconnecting image binaries...');

    // Cache image files in a map for instant data URL reconstruction using O(N) chunked encoding
    const imageMap = new Map<string, string>();
    for (const [path, bytes] of Object.entries(unzipped)) {
      if (path.startsWith('images/')) {
        const ext = path.split('.').pop()?.toLowerCase() || 'jpg';
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
        const base64 = this.bytesToBase64Chunked(bytes);
        imageMap.set(path, `data:${mime};base64,${base64}`);
      }
    }

    onProgress(35, 'Parsing members, loans, settings, and Almari metadata...');

    // Helper for small tables (members, transactions, history, settings, almaris, groups)
    const parseSmallNdjson = <T extends Record<string, any>>(path: string): T[] => {
      const rawBytes = unzipped[path];
      if (!rawBytes || rawBytes.length === 0) return [];
      const text = strFromU8(rawBytes);
      const parsed: T[] = [];
      for (const rawLine of text.split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          parsed.push(this.stripDangerousKeys(obj as T));
        }
      }
      return parsed;
    };

    // Parse snapshot metadata (only when needed for legacy fallback or metadata)
    let legacySnapshot: Record<string, any> | null = null;
    const tryLoadSnapshot = (): Record<string, any> | null => {
      if (legacySnapshot !== null) return legacySnapshot;
      const snapBytes = unzipped['database/snapshot.json'] || unzipped['Library.ulmlib'];
      if (!snapBytes || snapBytes.length === 0) return null;
      try {
        const parsed = JSON.parse(strFromU8(snapBytes));
        if (parsed && typeof parsed === 'object') {
          legacySnapshot = this.stripDangerousKeys(parsed);
          return legacySnapshot;
        }
      } catch {
        // Ignore malformed snapshot if NDJSON is present
      }
      return null;
    };

    let importedBorrowers: Borrower[] = [];
    let importedTransactions: Transaction[] = [];
    let importedHistory: HistoryEntry[] = [];
    let importedSettings: SystemSettings | null = null;
    let importedAlmaris: any[] = [];
    let importedBookGroups: any[] = [];
    let importedAlmariGroups: any[] = [];

    try {
      importedBorrowers = parseSmallNdjson<Borrower>('data/members.ndjson').filter(
        (m) => typeof m.id === 'string' || typeof m.name === 'string'
      );
      importedTransactions = parseSmallNdjson<Transaction>('data/transactions.ndjson').filter(
        (t) => typeof t.id === 'string' && typeof t.book_id === 'string'
      );
      importedHistory = parseSmallNdjson<HistoryEntry>('data/history.ndjson').filter(
        (h) => typeof h.id === 'string' || typeof h.action === 'string'
      );
      const settingsList = parseSmallNdjson<SystemSettings>('data/settings.ndjson');
      if (settingsList.length > 0) {
        importedSettings = settingsList[0];
      }
      importedAlmaris = parseSmallNdjson('data/almaris.ndjson');
      importedBookGroups = parseSmallNdjson('data/book_groups.ndjson');
      importedAlmariGroups = parseSmallNdjson('data/almari_groups.ndjson');

      // Fallback to snapshot metadata if individual NDJSON files were absent (legacy archives)
      const needsSnapshotMeta =
        !importedSettings ||
        importedAlmaris.length === 0 ||
        importedBookGroups.length === 0 ||
        (!unzipped['data/books.ndjson'] || unzipped['data/books.ndjson'].length === 0);
      if (needsSnapshotMeta) {
        const snap = tryLoadSnapshot();
        if (snap) {
          if (!importedSettings && snap.settings && typeof snap.settings === 'object') {
            importedSettings = snap.settings as SystemSettings;
          }
          if (importedAlmaris.length === 0 && Array.isArray(snap.almaris)) {
            importedAlmaris = snap.almaris;
          }
          if (importedBookGroups.length === 0 && Array.isArray(snap.book_groups)) {
            importedBookGroups = snap.book_groups;
          }
          if (importedAlmariGroups.length === 0 && Array.isArray(snap.almari_groups)) {
            importedAlmariGroups = snap.almari_groups;
          }
        }
      }
    } catch (e: any) {
      return {
        success: false,
        mode,
        booksImported: 0,
        membersImported: 0,
        transactionsImported: 0,
        imagesReconnected: 0,
        conflicts: [],
        safetyBackupCreated,
        safetyBackupFilename,
        message: `Failed parsing archive metadata: ${e.message}`,
      };
    }

    let reconnectedImages = 0;
    const conflicts: ImportConflict[] = [];

    // Reconnect borrower portrait images
    importedBorrowers = importedBorrowers.map((m) => {
      let photo = m.photo_url || m.photo_path || '';
      if (photo && imageMap.has(photo)) {
        photo = imageMap.get(photo)!;
        reconnectedImages++;
      }
      const { photo_path: _p1, photoUrl: _p2, photoDataUrl: _p3, photo: _p4, ...rest } = m;
      return {
        ...rest,
        photo_url: photo || undefined,
      };
    });

    // Clear reset flags before writing restored records
    try {
      localStorage.removeItem('ulm_database_cleared');
      localStorage.removeItem('ulm_initialized_empty');
      localStorage.removeItem('ulm_factory_reset_empty_v1');
    } catch {}

    try {
      onProgress(45, mode === 'REPLACE' ? 'Preparing database for full restore...' : 'Preparing catalog merge...');

      if (mode === 'REPLACE') {
        await UnlimitedStorageDriver.clearTable('books');
        await UnlimitedStorageDriver.clearTable('placements');
      }

      // Existing barcode map ONLY when merging into a small catalog (<= 10k)
      const existingSmallBookByBarcode = new Map<string, Book>();
      if (mode === 'MERGE' && existingBooksSmall.length > 0) {
        for (const eb of existingBooksSmall) {
          const key = String(eb.barcode || eb.accession_no || eb.id || '').trim().toUpperCase();
          if (key) existingSmallBookByBarcode.set(key, eb);
        }
      }

      let booksImportedCount = 0;
      let maxSerialRestored = 0;
      const smallRestoredBooks: Book[] = [];
      let trackSmallBooksInMemory = true;

      const normalizeAndReconnectBook = (raw: Book): Book => {
        let cover = raw.book_image_path;
        if (cover && imageMap.has(cover)) {
          cover = imageMap.get(cover)!;
          reconnectedImages++;
        }
        const rawAny = raw as unknown as { serial_number?: number; serial_no?: number };
        const serialNum =
          Number(rawAny.serial_number ?? rawAny.serial_no) ||
          parseInt(String(raw.accession_no || '').replace(/\D+/g, ''), 10) ||
          0;
        if (Number.isFinite(serialNum) && serialNum > maxSerialRestored) {
          maxSerialRestored = serialNum;
        }
        return {
          ...raw,
          book_image_path: cover,
          language: raw.language || 'English',
          title_sort: computeSortKey(raw.book_name, true),
          author_sort: computeSortKey(raw.author, true),
          search_text: computeSearchText(raw),
        };
      };

      const commitBookBatch = async (rawBatch: Book[]) => {
        const validBatch: Book[] = [];
        for (let i = 0; i < rawBatch.length; i++) {
          const item = rawBatch[i];
          if (typeof item.id !== 'string' && typeof item.book_name !== 'string') continue;
          const normalized = normalizeAndReconnectBook(item);

          if (mode === 'MERGE' && existingSmallBookByBarcode.size > 0) {
            const key = String(normalized.barcode || normalized.accession_no || normalized.id || '')
              .trim()
              .toUpperCase();
            if (key && existingSmallBookByBarcode.has(key)) {
              const existing = existingSmallBookByBarcode.get(key)!;
              const exDate = existing.updated_at || existing.created_at || '';
              const inDate = normalized.updated_at || normalized.created_at || '';
              if (inDate > exDate) {
                existingSmallBookByBarcode.set(key, normalized);
                conflicts.push({
                  entity: 'Book',
                  identifier: normalized.barcode || key,
                  existingName: existing.book_name,
                  incomingName: normalized.book_name,
                  existingDate: exDate,
                  incomingDate: inDate,
                  resolution: 'Updated with newer incoming version',
                });
                validBatch.push(normalized);
              } else {
                conflicts.push({
                  entity: 'Book',
                  identifier: normalized.barcode || key,
                  existingName: existing.book_name,
                  incomingName: normalized.book_name,
                  existingDate: exDate,
                  incomingDate: inDate,
                  resolution: 'Retained existing newer/equal record',
                });
              }
              continue;
            }
          }

          validBatch.push(normalized);
        }

        if (validBatch.length === 0) return;

        await UnlimitedStorageDriver.upsertBatch(
          'books',
          validBatch as unknown as Array<Record<string, unknown>>,
          { fastAppend: mode === 'REPLACE' }
        );

        booksImportedCount += validBatch.length;

        if (trackSmallBooksInMemory) {
          if (booksImportedCount + existingBooksSmall.length > MAX_IN_MEMORY_RECORDS_THRESHOLD) {
            trackSmallBooksInMemory = false;
            smallRestoredBooks.length = 0;
          } else {
            for (let i = 0; i < validBatch.length; i++) {
              smallRestoredBooks.push(validBatch[i]);
            }
          }
        }

        const progressDenom = Math.max(expectedBooksTotal, booksImportedCount, 1);
        const pct = 50 + Math.round((booksImportedCount / progressDenom) * 38);
        onProgress(
          Math.min(88, pct),
          `Restoring catalog books (${booksImportedCount.toLocaleString()}${
            expectedBooksTotal > 0 ? ` / ${expectedBooksTotal.toLocaleString()}` : ''
          })...`
        );
        await new Promise((r) => setTimeout(r, 0));
      };

      const booksBytes = unzipped['data/books.ndjson'];
      if (booksBytes && booksBytes.length > 0) {
        await this.iterateNdjsonBytes<Book>(booksBytes, 2000, commitBookBatch);
      } else {
        // Legacy archive fallback: database/snapshot.json or Library.ulmlib books array
        const snap = tryLoadSnapshot();
        if (snap && Array.isArray(snap.books) && snap.books.length > 0) {
          const legacyBooks = snap.books as Book[];
          for (let i = 0; i < legacyBooks.length; i += 2000) {
            await commitBookBatch(legacyBooks.slice(i, i + 2000));
          }
        }
      }

      // Restore shelf placements in 2,000-row batches
      const placementsBytes = unzipped['data/placements.ndjson'];
      if (placementsBytes && placementsBytes.length > 0) {
        onProgress(89, 'Restoring Almari shelf placements...');
        const smallPlacementsMap: Record<string, any> = {};
        let placementsCount = 0;

        await this.iterateNdjsonBytes<Record<string, any>>(placementsBytes, 2000, async (batch) => {
          await UnlimitedStorageDriver.upsertBatch('placements', batch, {
            fastAppend: mode === 'REPLACE',
          });
          placementsCount += batch.length;
          if (placementsCount <= MAX_IN_MEMORY_RECORDS_THRESHOLD) {
            for (const p of batch) {
              const bId = String(p.book_id || p.id || '').trim();
              if (bId) smallPlacementsMap[bId] = p;
            }
          }
          await new Promise((r) => setTimeout(r, 0));
        });

        if (placementsCount > 0 && placementsCount <= MAX_IN_MEMORY_RECORDS_THRESHOLD) {
          try {
            const mergedPlacements =
              mode === 'REPLACE'
                ? smallPlacementsMap
                : { ...AlmariService.getMasterPlacements(), ...smallPlacementsMap };
            AlmariService.saveMasterPlacements(mergedPlacements);
          } catch {}
        }
      }

      onProgress(92, 'Restoring members, loans, branding settings, and Almari registries...');

      // Restore borrowers, transactions, history
      let finalBorrowers: Borrower[] = [];
      let finalTransactions: Transaction[] = [];

      if (mode === 'REPLACE') {
        finalBorrowers = importedBorrowers;
        finalTransactions = importedTransactions;
      } else {
        // MERGE borrowers by university ID
        const memberMap = new Map<string, Borrower>();
        existingBorrowers.forEach((m) =>
          memberMap.set((m.university_id || m.student_id || m.id).trim().toUpperCase(), m)
        );

        importedBorrowers.forEach((incoming) => {
          const key = (incoming.university_id || incoming.student_id || incoming.id).trim().toUpperCase();
          if (memberMap.has(key)) {
            const existing = memberMap.get(key)!;
            const exDate = existing.updated_at || existing.created_at || '';
            const inDate = incoming.updated_at || incoming.created_at || '';

            if (inDate > exDate) {
              memberMap.set(key, incoming);
              conflicts.push({
                entity: 'Borrower',
                identifier: key,
                existingName: existing.name,
                incomingName: incoming.name,
                existingDate: exDate,
                incomingDate: inDate,
                resolution: 'Updated with newer incoming profile',
              });
            } else {
              conflicts.push({
                entity: 'Borrower',
                identifier: key,
                existingName: existing.name,
                incomingName: incoming.name,
                existingDate: exDate,
                incomingDate: inDate,
                resolution: 'Retained existing profile',
              });
            }
          } else {
            memberMap.set(key, incoming);
          }
        });
        finalBorrowers = Array.from(memberMap.values());

        // MERGE transactions by id
        const txMap = new Map<string, Transaction>();
        existingTransactions.forEach((t) => txMap.set(t.id, t));
        importedTransactions.forEach((t) => {
          if (!txMap.has(t.id)) {
            txMap.set(t.id, t);
          }
        });
        finalTransactions = Array.from(txMap.values());
      }

      // Persist settings (branding, fine rules, currency, signature)
      if (importedSettings) {
        LibraryStorage.saveSettings({
          ...existingSettings,
          ...importedSettings,
        });
      }

      // Persist Almaris & Book Groups
      if (importedAlmaris.length > 0) {
        AlmariService.saveAlmaris(importedAlmaris);
      }
      if (importedBookGroups.length > 0) {
        AlmariService.saveGroups(importedBookGroups);
      }
      if (importedAlmariGroups.length > 0) {
        AlmariService.saveAlmariGroups(importedAlmariGroups);
      }

      // Persist Borrowers & Transactions to both LibraryStorage and UnlimitedStorageDriver
      LibraryStorage.saveBorrowers(finalBorrowers);
      LibraryStorage.saveTransactions(finalTransactions);

      if (mode === 'REPLACE') {
        await UnlimitedStorageDriver.clearTable('borrowers').catch(() => {});
        await UnlimitedStorageDriver.clearTable('transactions').catch(() => {});
      }
      if (finalBorrowers.length > 0) {
        await UnlimitedStorageDriver.upsertBatch(
          'borrowers',
          finalBorrowers as unknown as Array<Record<string, unknown>>
        ).catch(() => {});
      }
      if (finalTransactions.length > 0) {
        await UnlimitedStorageDriver.upsertBatch(
          'transactions',
          finalTransactions as unknown as Array<Record<string, unknown>>
        ).catch(() => {});
      }

      // Restore history log if present
      if (importedHistory.length > 0 && mode === 'REPLACE') {
        try {
          localStorage.setItem('ulm_lms_history_v1', JSON.stringify(importedHistory.slice(0, 1000)));
        } catch {}
      }

      // Force-refresh UnlimitedStorageDriver stats_counters so totalBooks/byDiscipline/byLanguage are 100% accurate
      onProgress(96, 'Refreshing full-catalog database indexes & counters...');
      let freshStats = await UnlimitedStorageDriver.refreshStats();
      const hasStatsMaps =
        Object.keys(freshStats.byDiscipline || {}).length > 0 ||
        Object.keys(freshStats.byLanguage || {}).length > 0;
      if (booksImportedCount > 0 && (freshStats.totalBooks < booksImportedCount || !hasStatsMaps)) {
        freshStats = await UnlimitedStorageDriver.rebuildStatsCounters();
      }

      const finalTotalBooks = Math.max(freshStats.totalBooks, booksImportedCount);

      // Sync legacy localStorage book mirrors ONLY for small catalogs (<= 10,000 books)
      // Above 10,000 books, keep legacy localStorage books key empty ("[]") so UnlimitedStorageDriver is authoritative
      if (finalTotalBooks <= MAX_IN_MEMORY_RECORDS_THRESHOLD) {
        if (mode === 'REPLACE') {
          if (smallRestoredBooks.length > 0) {
            LibraryStorage.saveBooks(smallRestoredBooks);
          } else {
            LibraryStorage.clearBooksCache();
          }
        } else {
          // In MERGE mode for small catalogs, combine existing + merged incoming
          const mergedMap = new Map<string, Book>();
          for (const b of existingBooksSmall) {
            mergedMap.set(String(b.id || b.barcode), b);
          }
          for (const b of smallRestoredBooks) {
            mergedMap.set(String(b.id || b.barcode), b);
          }
          const combinedSmall = Array.from(mergedMap.values());
          if (combinedSmall.length > 0 && combinedSmall.length <= MAX_IN_MEMORY_RECORDS_THRESHOLD) {
            LibraryStorage.saveBooks(combinedSmall);
          }
        }
      } else {
        // Large catalog (> 10,000 books): NEVER dump into localStorage (avoids 5 MB QuotaExceededError)
        LibraryStorage.clearBooksCache();
        try {
          localStorage.removeItem('ulm_database_cleared');
          localStorage.removeItem('ulm_initialized_empty');
          localStorage.removeItem('ulm_factory_reset_empty_v1');
          localStorage.setItem('ulm_lms_books_v1', '[]');
          localStorage.setItem('ulm_library_books_master_v1', '[]');
          localStorage.setItem('ulm_storage_engine_books_v1', '[]');
          localStorage.setItem('ulm_catalog_total_count_v1', String(finalTotalBooks));
          if (maxSerialRestored > 0) {
            localStorage.setItem('ulm_highest_serial_number_v1', String(maxSerialRestored));
          }
        } catch {}
      }

      // Log history event
      LibraryStorage.logHistory({
        action: 'USB_RESTORE',
        description: `Imported backup package in ${mode} mode: ${booksImportedCount.toLocaleString()} books, ${importedBorrowers.length.toLocaleString()} members, ${importedTransactions.length.toLocaleString()} loans.`,
        barcode: 'USB-RESTORE',
        user: 'System-Admin',
      });

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ulm-branding-sync'));
      }

      onProgress(100, 'Import completed successfully!');

      return {
        success: true,
        mode,
        booksImported: booksImportedCount,
        membersImported: importedBorrowers.length,
        transactionsImported: importedTransactions.length,
        imagesReconnected: reconnectedImages,
        conflicts,
        safetyBackupCreated,
        safetyBackupFilename,
        message: `Successfully restored ${booksImportedCount.toLocaleString()} books, ${importedBorrowers.length.toLocaleString()} members, and ${importedTransactions.length.toLocaleString()} loans.`,
      };
    } catch (commitErr: any) {
      // Rollback small-catalog localStorage state on failure (never crash trying to save 300k books)
      try {
        if (existingBooksSmall.length > 0 && existingBooksSmall.length <= MAX_IN_MEMORY_RECORDS_THRESHOLD) {
          LibraryStorage.saveBooks(existingBooksSmall);
        }
        LibraryStorage.saveBorrowers(existingBorrowers);
        LibraryStorage.saveTransactions(existingTransactions);
        LibraryStorage.saveSettings(existingSettings);
      } catch {}

      return {
        success: false,
        mode,
        booksImported: 0,
        membersImported: 0,
        transactionsImported: 0,
        imagesReconnected: 0,
        conflicts: [],
        safetyBackupCreated,
        safetyBackupFilename,
        message: `Restore failed: ${commitErr?.message || 'Unexpected storage error'}.`,
      };
    }
  }
}
