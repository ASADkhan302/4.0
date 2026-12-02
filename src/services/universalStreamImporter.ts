import { unzipSync } from 'fflate';
import type { Book } from '../types/library';
import {
  createImportEtaTracker,
  detectImportFileType,
  formatFileSizeMB,
  getDisplayFormatLabel,
  type ImportEtaSnapshot,
  type ImportFileType,
} from '../utils/importEtaCalculator';
import type {
  ParsedUniversalRow,
  WorkerIncomingMessage,
  WorkerOutgoingMessage,
} from '../workers/bookImportWorker';
import {
  addImportedSheetLog,
  generateUniqueBookBarcode,
  getCurrentMaxSeriesNumber,
  getCurrentSystemDateTimeStamp,
  getTrueDatabaseBookCount,
  invalidateRamPageCache,
  markWorkstationSetupCompleted,
  notifyLibraryDataChanged,
  yieldToUiThread,
} from './libraryStorageAndMigration';
import { UnlimitedStorageDriver } from './unlimitedStorageDriver';
import { UsbBackupService } from './usbBackupService';

export type ImportPipelineStage = 1 | 2 | 3 | 4;

export interface UniversalImportProgressState {
  isActive: boolean;
  fileName: string;
  fileSizeBytes: number;
  fileSizeLabel: string;
  fileType: ImportFileType;
  formatLabel: string;
  stage: ImportPipelineStage;
  stageMessage: string;
  progressPercent: number;
  processedRows: number;
  estimatedTotalRows: number | null;
  rowsPerSec: number;
  formattedEta: string;
  formattedElapsed: string;
  isBackupRestore: boolean;
  isCancelling: boolean;
}

export interface UniversalImportResult {
  success: boolean;
  cancelled: boolean;
  isBackupRestore: boolean;
  batchId: string;
  fileName: string;
  fileType: ImportFileType;
  formatLabel: string;
  importedCount: number;
  skippedCount: number;
  startingSeries: number;
  endingSeries: number;
  totalBooksInDb: number;
  durationMs: number;
  detectedColumns: string[];
  bookIds: string[];
  sampleBooks: Book[];
  errorMessage?: string;
}

export interface UniversalImportHandle {
  promise: Promise<UniversalImportResult>;
  cancel: () => void;
}

const DB_COMMIT_BATCH_SIZE = 500;
const WORKER_CHUNK_SIZE = 2000;
const SAMPLE_BOOK_LIMIT = 2000;

function readMagicHeader(file: File, byteCount = 64): Promise<Uint8Array> {
  return file
    .slice(0, Math.min(file.size, byteCount))
    .arrayBuffer()
    .then((buf) => new Uint8Array(buf));
}

function inspectZipArchiveKind(bytes: Uint8Array): 'backup' | 'xlsx' | 'unknown' {
  let hasManifest = false;
  let hasWorkbook = false;
  try {
    unzipSync(bytes, {
      filter(entry) {
        const lower = entry.name.toLowerCase();
        if (lower === 'manifest.json' || lower.endsWith('/manifest.json')) {
          hasManifest = true;
        }
        if (lower === 'xl/workbook.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(lower)) {
          hasWorkbook = true;
        }
        return false;
      },
    });
  } catch {
    return 'unknown';
  }
  if (hasManifest) return 'backup';
  if (hasWorkbook) return 'xlsx';
  return 'unknown';
}

function buildBookRecordFromParsedRow(
  row: ParsedUniversalRow,
  serialNo: number,
  barcode: string,
  batchId: string,
  formattedSystemDateTime: string,
  isoTimestamp: string
): Record<string, unknown> {
  const seriesStr = String(serialNo);
  const pubYearNum = parseInt(row.publication_year, 10);
  const safePubYear =
    Number.isFinite(pubYearNum) && pubYearNum >= 1400 && pubYearNum <= 2100
      ? pubYearNum
      : new Date().getFullYear();
  const pagesNum = parseInt(row.pages, 10);
  const safePages = Number.isFinite(pagesNum) && pagesNum > 0 ? pagesNum : undefined;
  const isIssued = row.status.toUpperCase() === 'ISSUED';
  const copies = Math.max(1, Math.min(500, row.copies || 1));
  const avail = isIssued ? 0 : copies;
  const dateAddedIso = row.date_added || isoTimestamp.slice(0, 10);

  return {
    id: `book_${seriesStr}`,
    serial_no: serialNo,
    accession_number: seriesStr,
    accessionNumber: seriesStr,
    accession_no: seriesStr,
    original_sheet_acc: row.accession_no || seriesStr,
    barcode,
    isbn: row.isbn || '',
    book_name: row.title,
    title: row.title,
    author: row.author || 'Unknown Author',
    publisher: row.publisher || 'University Press',
    place: row.place || '',
    place_of_pub: row.place || '',
    category: row.category || 'General',
    discipline: row.discipline || row.category || 'General',
    edition: row.edition || '',
    publication_year: safePubYear,
    language: row.language || 'English',
    description: row.remarks || '',
    book_image_path: '',
    total_quantity: copies,
    available_quantity: avail,
    copies,
    total_copies: copies,
    available_copies: avail,
    quantity: copies,
    shelf: row.shelf || 'Stack-01',
    shelf_label: row.shelf || 'Stack-01',
    row: '',
    section: row.category || 'General',
    dewey_call_number: row.call_number || '',
    dewey_call_no: row.call_number || '',
    call_number: row.call_number || '',
    pages: safePages,
    total_pages: safePages,
    price: row.price || 0,
    price_pkr: row.price || 0,
    price_rs: row.price || 0,
    binding: row.binding || 'Hardbound',
    source_remarks: row.remarks || '',
    remarks: row.remarks || '',
    status: isIssued ? 'ISSUED' : 'AVAILABLE',
    copy_status: 'AVAILABLE',
    date_added: dateAddedIso,
    date_of_entry: row.date_added || formattedSystemDateTime,
    import_batch_id: batchId,
    imported_at: isoTimestamp,
    created_at: isoTimestamp,
    updated_at: isoTimestamp,
    is_active: true,
  };
}

/**
 * Starts a universal streaming import across .xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson, .zip
 * and drives the 4-stage live progress + auto-calculated ETA state.
 */
export function startUniversalStreamImport(
  file: File,
  onProgress: (state: UniversalImportProgressState) => void
): UniversalImportHandle {
  let cancelled = false;
  let activeWorker: Worker | null = null;
  let elapsedTimer: ReturnType<typeof setInterval> | null = null;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (activeWorker) {
      try {
        activeWorker.postMessage({ type: 'cancel' } satisfies WorkerIncomingMessage);
        activeWorker.terminate();
      } catch {
        // ignore termination race
      }
      activeWorker = null;
    }
  };

  const promise = (async (): Promise<UniversalImportResult> => {
    const startTime = Date.now();
    const batchId = `IMP-${Date.now().toString(36).toUpperCase()}`;
    const headerBytes = await readMagicHeader(file, 256);
    let fileType: ImportFileType = detectImportFileType(file.name, headerBytes);
    let formatLabel = getDisplayFormatLabel(file.name, fileType);
    const fileSizeLabel = formatFileSizeMB(file.size);

    let tracker = createImportEtaTracker(file.size, fileType);
    let currentStage: ImportPipelineStage = 1;
    let currentStageMessage = 'Inspecting file format & preparing stream…';
    let isBackupRestore = false;

    const emitSnapshot = (snap: ImportEtaSnapshot) => {
      onProgress({
        isActive: true,
        fileName: file.name,
        fileSizeBytes: file.size,
        fileSizeLabel,
        fileType,
        formatLabel,
        stage: currentStage,
        stageMessage: currentStageMessage,
        progressPercent: snap.progressPercent,
        processedRows: snap.rowsProcessed,
        estimatedTotalRows: snap.estimatedTotalRows,
        rowsPerSec: snap.rowsPerSec,
        formattedEta: snap.formattedEta,
        formattedElapsed: snap.formattedElapsed,
        isBackupRestore,
        isCancelling: cancelled,
      });
    };

    // Emit instant t = 0 estimate immediately so user sees ETA right away
    emitSnapshot(tracker.getInitialSnapshot());

    elapsedTimer = setInterval(() => {
      emitSnapshot(tracker.getSnapshot());
    }, 450);

    try {
      // -----------------------------------------------------------------
      // Handle .zip (Library Backup vs renamed .xlsx)
      // -----------------------------------------------------------------
      if (fileType === 'zip') {
        currentStage = 1;
        currentStageMessage = 'Verifying ZIP archive structure & integrity…';
        emitSnapshot(tracker.getSnapshot());

        const zipBytes = new Uint8Array(await file.arrayBuffer());
        if (cancelled) {
          throw new Error('__CANCELLED__');
        }

        const archiveKind = inspectZipArchiveKind(zipBytes);
        if (archiveKind === 'xlsx') {
          fileType = 'xlsx';
          formatLabel = 'XLSX';
          tracker = createImportEtaTracker(file.size, 'xlsx');
        } else {
          isBackupRestore = true;
          const validation = await UsbBackupService.validateBackupZip(zipBytes);
          if (!validation.valid) {
            throw new Error(
              validation.errors[0] ||
                'This ZIP file is not a valid Digital Library Backup (missing manifest.json) or Excel workbook.'
            );
          }

          const backupBookEstimate = validation.manifest?.recordCounts?.books || null;

          currentStage = 2;
          currentStageMessage = 'Unpacking verified backup archive & verifying SHA-256 checksums…';
          emitSnapshot(
            tracker.update({
              bytesProcessed: Math.round(file.size * 0.25),
              rowsProcessed: 0,
              estimatedTotalRows: backupBookEstimate,
              progressOverride: 20,
            })
          );

          const restoreRes = await UsbBackupService.importFromUsb(
            zipBytes,
            'MERGE',
            (pct, label) => {
              if (cancelled) return;
              if (pct >= 75) {
                currentStage = 4;
              } else if (pct >= 35) {
                currentStage = 3;
              } else {
                currentStage = 2;
              }
              currentStageMessage = label || 'Restoring library backup records…';
              const approxRows = Math.round(
                ((backupBookEstimate || 0) * Math.min(100, pct)) / 100
              );
              emitSnapshot(
                tracker.update({
                  bytesProcessed: Math.round((file.size * Math.min(98, pct)) / 100),
                  rowsProcessed: approxRows,
                  estimatedTotalRows: backupBookEstimate,
                  progressOverride: Math.min(99, pct),
                })
              );
            }
          );

          if (!restoreRes.success) {
            throw new Error(restoreRes.message || 'Backup restore failed.');
          }

          currentStage = 4;
          currentStageMessage = 'Refreshing catalog indexes & dashboard charts…';
          invalidateRamPageCache();
          markWorkstationSetupCompleted();
          notifyLibraryDataChanged('universal_zip_restore');

          const totalDbCount = await getTrueDatabaseBookCount();
          const importedBooksCount = restoreRes.booksImported || totalDbCount;

          emitSnapshot(
            tracker.update({
              bytesProcessed: file.size,
              rowsProcessed: importedBooksCount,
              estimatedTotalRows: importedBooksCount,
              progressOverride: 100,
            })
          );

          await new Promise((r) => setTimeout(r, 220));

          return {
            success: true,
            cancelled: false,
            isBackupRestore: true,
            batchId,
            fileName: file.name,
            fileType: 'zip',
            formatLabel: 'ZIP',
            importedCount: importedBooksCount,
            skippedCount: 0,
            startingSeries: 1,
            endingSeries: totalDbCount,
            totalBooksInDb: totalDbCount,
            durationMs: Date.now() - startTime,
            detectedColumns: ['Full Library Backup Archive'],
            bookIds: [],
            sampleBooks: [],
          };
        }
      }

      // -----------------------------------------------------------------
      // Streaming Web Worker Pipeline (.xlsx, .xlsm, .csv, .tsv, .txt, .json, .ndjson)
      // -----------------------------------------------------------------
      const api = typeof window !== 'undefined' ? window.ulmLibraryApi : undefined;
      const importSingleChunk =
        api && typeof api.importSingleChunk === 'function'
          ? api.importSingleChunk.bind(api)
          : null;

      const initialMaxSerial = await getCurrentMaxSeriesNumber();
      let nextSerial = initialMaxSerial;
      const startingSeries = initialMaxSerial + 1;

      const { formattedSystemDateTime, isoTimestamp } = getCurrentSystemDateTimeStamp();
      // Bounded dedupe set only for custom non-sequential barcodes on initial empty-DB import (never unbounded RAM)
      const seenCustomBarcodes = initialMaxSerial === 0 ? new Set<string>() : null;
      const MAX_CUSTOM_BARCODE_TRACK = 25_000;
      const collectedIds: string[] = [];
      const sampleBooks: Book[] = [];

      let totalCommitted = 0;
      let totalSkipped = 0;
      let detectedColumns: string[] = [];
      let latestBytesProcessed = 0;
      let latestEstimatedRows: number | null = tracker.getSnapshot().estimatedTotalRows;

      // Queue incoming worker chunks so IndexedDB/SQLite commits run strictly in order
      let writeChain: Promise<void> = Promise.resolve();
      let writeError: Error | null = null;

      const enqueueChunkCommit = (
        rows: ParsedUniversalRow[],
        chunkIndex: number,
        bytesProcessed: number,
        estimatedTotalRows: number | null,
        workerInstance: Worker
      ) => {
        writeChain = writeChain.then(async () => {
          if (cancelled || writeError) return;
          currentStage = 3;
          currentStageMessage = `Saving records to persistent database (${totalCommitted.toLocaleString()} committed)…`;

          latestBytesProcessed = Math.max(latestBytesProcessed, bytesProcessed);
          if (estimatedTotalRows && estimatedTotalRows > 0) {
            latestEstimatedRows = Math.max(estimatedTotalRows, totalCommitted + rows.length);
          }

          for (let i = 0; i < rows.length; i += DB_COMMIT_BATCH_SIZE) {
            if (cancelled) return;
            const slice = rows.slice(i, i + DB_COMMIT_BATCH_SIZE);
            const mappedBatch: Array<Record<string, unknown>> = new Array(slice.length);

            for (let j = 0; j < slice.length; j++) {
              nextSerial++;
              const row = slice[j];
              const sequentialBarcode = generateUniqueBookBarcode(nextSerial);
              let barcode: string;
              if (initialMaxSerial > 0 || !row.barcode) {
                // Multi-sheet append or empty barcode: strict continuous sequential barcode lockstep
                barcode = sequentialBarcode;
              } else if (row.barcode === sequentialBarcode) {
                barcode = sequentialBarcode;
              } else if (
                seenCustomBarcodes &&
                seenCustomBarcodes.size < MAX_CUSTOM_BARCODE_TRACK &&
                !seenCustomBarcodes.has(row.barcode)
              ) {
                seenCustomBarcodes.add(row.barcode);
                barcode = row.barcode;
              } else {
                barcode = sequentialBarcode;
              }

              const record = buildBookRecordFromParsedRow(
                row,
                nextSerial,
                barcode,
                batchId,
                formattedSystemDateTime,
                isoTimestamp
              );
              mappedBatch[j] = record;

              if (collectedIds.length < SAMPLE_BOOK_LIMIT) {
                collectedIds.push(String(record.id));
              }
              if (sampleBooks.length < SAMPLE_BOOK_LIMIT) {
                sampleBooks.push(record as unknown as Book);
              }
            }

            try {
              // Single-DB primary write with fastAppend (no swallowed errors, zero per-row store.get pre-checks)
              const res = await UnlimitedStorageDriver.upsertBatch('books', mappedBatch, {
                fastAppend: true,
              });
              // Only mirror into legacy IndexedDB store for small catalogs (<= 2,000 total books)
              const projectedTotal = initialMaxSerial + totalCommitted + mappedBatch.length;
              if (importSingleChunk && projectedTotal <= 2000) {
                await importSingleChunk(mappedBatch, {
                  onDuplicate: 'upsert',
                  rowOffset: totalCommitted,
                  isFinalChunk: false,
                });
              }
              totalCommitted += (res.inserted + res.updated) || mappedBatch.length;
            } catch (err) {
              writeError =
                err instanceof Error ? err : new Error('Failed to write batch to database.');
              throw writeError;
            }

            const snap = tracker.update({
              bytesProcessed: latestBytesProcessed,
              rowsProcessed: totalCommitted,
              estimatedTotalRows: latestEstimatedRows,
            });
            emitSnapshot(snap);
            await yieldToUiThread();
          }

          // Send ACK backpressure signal so worker streams the next 2,000-row chunk
          if (!cancelled) {
            try {
              workerInstance.postMessage({
                type: 'ack',
                chunkIndex,
              } satisfies WorkerIncomingMessage);
            } catch {
              // worker may already be closed on final chunk
            }
          }
        });
      };

      await new Promise<void>((resolve, reject) => {
        const worker = new Worker(
          new URL('../workers/bookImportWorker.ts', import.meta.url),
          { type: 'module' }
        );
        activeWorker = worker;

        worker.onmessage = (event: MessageEvent<WorkerOutgoingMessage>) => {
          const msg = event.data;
          if (!msg || cancelled) return;

          if (msg.type === 'stage') {
            if (msg.stage === 1 || (msg.stage === 2 && totalCommitted === 0)) {
              currentStage = msg.stage;
            }
            currentStageMessage = msg.message;
            if (msg.detectedColumns && msg.detectedColumns.length > 0) {
              detectedColumns = msg.detectedColumns;
            }
            if (msg.estimatedTotalRows) {
              latestEstimatedRows = msg.estimatedTotalRows;
            }
            emitSnapshot(
              tracker.update({
                bytesProcessed: latestBytesProcessed,
                rowsProcessed: totalCommitted,
                estimatedTotalRows: latestEstimatedRows,
              })
            );
          } else if (msg.type === 'chunk') {
            totalSkipped = msg.skippedRows;
            enqueueChunkCommit(
              msg.rows,
              msg.chunkIndex,
              msg.bytesProcessed,
              msg.estimatedTotalRows,
              worker
            );
          } else if (msg.type === 'done') {
            totalSkipped = msg.skippedRows;
            if (msg.detectedColumns && msg.detectedColumns.length > 0) {
              detectedColumns = msg.detectedColumns;
            }
            worker.terminate();
            activeWorker = null;
            writeChain
              .then(() => {
                if (writeError) reject(writeError);
                else resolve();
              })
              .catch(reject);
          } else if (msg.type === 'error') {
            worker.terminate();
            activeWorker = null;
            reject(new Error(msg.message));
          }
        };

        worker.onerror = (evt) => {
          worker.terminate();
          activeWorker = null;
          reject(new Error(evt.message || 'Streaming import worker crashed unexpectedly.'));
        };

        worker.postMessage({
          type: 'start',
          file,
          fileType,
          chunkSize: WORKER_CHUNK_SIZE,
        } satisfies WorkerIncomingMessage);
      });

      // Wait for any in-flight DB transaction even if cancelled mid-stream
      try {
        await writeChain;
      } catch {
        // handled below
      }

      if (cancelled) {
        invalidateRamPageCache();
        if (totalCommitted > 0) {
          notifyLibraryDataChanged('universal_import_partial_cancel');
        }
        const totalDbAfterCancel = await getTrueDatabaseBookCount();
        return {
          success: false,
          cancelled: true,
          isBackupRestore: false,
          batchId,
          fileName: file.name,
          fileType,
          formatLabel,
          importedCount: totalCommitted,
          skippedCount: totalSkipped,
          startingSeries: totalCommitted > 0 ? startingSeries : initialMaxSerial,
          endingSeries: nextSerial,
          totalBooksInDb: totalDbAfterCancel,
          durationMs: Date.now() - startTime,
          detectedColumns,
          bookIds: collectedIds,
          sampleBooks: totalCommitted <= SAMPLE_BOOK_LIMIT ? sampleBooks : [],
          errorMessage:
            totalCommitted > 0
              ? `Import cancelled safely. ${totalCommitted.toLocaleString()} already-committed record(s) remain intact.`
              : 'Import cancelled safely before records were committed.',
        };
      }

      if (totalCommitted === 0) {
        throw new Error(
          'No valid book records were found in this file. Verify that the file contains headers such as Book Title, Author, or Accession No.'
        );
      }

      // Stage 4: Updating Charts & Catalog Indexes
      currentStage = 4;
      currentStageMessage = 'Indexing catalog, updating Almari counts & refreshing charts…';
      emitSnapshot(
        tracker.update({
          bytesProcessed: file.size,
          rowsProcessed: totalCommitted,
          estimatedTotalRows: totalCommitted,
          progressOverride: 96,
        })
      );

      if (nextSerial > 0 && typeof window !== 'undefined' && window.localStorage) {
        try {
          localStorage.setItem('ulm_highest_serial_number_v1', String(nextSerial));
          localStorage.removeItem('ulm_database_cleared');
        } catch {}
      }

      invalidateRamPageCache();
      markWorkstationSetupCompleted();

      const totalBooksInDb = await getTrueDatabaseBookCount();
      addImportedSheetLog({
        filename: file.name,
        importedAt: new Date().toISOString(),
        rowsCount: totalCommitted,
        seriesStart: startingSeries,
        seriesEnd: nextSerial,
      });

      notifyLibraryDataChanged('universal_stream_import');

      emitSnapshot(
        tracker.update({
          bytesProcessed: file.size,
          rowsProcessed: totalCommitted,
          estimatedTotalRows: totalCommitted,
          progressOverride: 100,
        })
      );

      await new Promise((r) => setTimeout(r, 240));

      return {
        success: true,
        cancelled: false,
        isBackupRestore: false,
        batchId,
        fileName: file.name,
        fileType,
        formatLabel,
        importedCount: totalCommitted,
        skippedCount: totalSkipped,
        startingSeries,
        endingSeries: nextSerial,
        totalBooksInDb,
        durationMs: Date.now() - startTime,
        detectedColumns,
        bookIds: collectedIds,
        sampleBooks: totalCommitted <= SAMPLE_BOOK_LIMIT ? sampleBooks : [],
      };
    } catch (err) {
      if (cancelled || (err instanceof Error && err.message === '__CANCELLED__')) {
        invalidateRamPageCache();
        const totalDbNow = await getTrueDatabaseBookCount();
        return {
          success: false,
          cancelled: true,
          isBackupRestore,
          batchId,
          fileName: file.name,
          fileType,
          formatLabel,
          importedCount: 0,
          skippedCount: 0,
          startingSeries: 0,
          endingSeries: 0,
          totalBooksInDb: totalDbNow,
          durationMs: Date.now() - startTime,
          detectedColumns: [],
          bookIds: [],
          sampleBooks: [],
          errorMessage: 'Import cancelled safely.',
        };
      }

      const errorMessage =
        err instanceof Error ? err.message : 'Unable to import the selected file.';
      return {
        success: false,
        cancelled: false,
        isBackupRestore,
        batchId,
        fileName: file.name,
        fileType,
        formatLabel,
        importedCount: 0,
        skippedCount: 0,
        startingSeries: 0,
        endingSeries: 0,
        totalBooksInDb: await getTrueDatabaseBookCount(),
        durationMs: Date.now() - startTime,
        detectedColumns: [],
        bookIds: [],
        sampleBooks: [],
        errorMessage,
      };
    } finally {
      if (elapsedTimer) {
        clearInterval(elapsedTimer);
        elapsedTimer = null;
      }
      const workerRef = activeWorker as Worker | null;
      if (workerRef) {
        try {
          workerRef.terminate();
        } catch {
          // ignore
        }
        activeWorker = null;
      }
    }
  })();

  return { promise, cancel };
}
