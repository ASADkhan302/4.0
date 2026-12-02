export type ImportFileType = 'xlsx' | 'csv' | 'tsv' | 'json' | 'zip';

export const ACCEPTED_UNIVERSAL_IMPORT_EXTENSIONS =
  '.xlsx,.xlsm,.csv,.tsv,.txt,.json,.ndjson,.zip';

export const SUPPORTED_IMPORT_EXTENSIONS_LIST = [
  '.xlsx',
  '.xlsm',
  '.csv',
  '.tsv',
  '.txt',
  '.json',
  '.ndjson',
  '.zip',
] as const;

/**
 * Initial throughput baselines (bytes/sec) calibrated per format before
 * chunk 1 finishes and live hardware EMA takes over.
 */
export const BASELINE_BYTES_PER_SEC: Record<ImportFileType, number> = {
  xlsx: 2_200_000, // ~2.2 MB/s (~18,000 rows/s)
  csv: 12_000_000, // ~12.0 MB/s (~90,000 rows/s)
  tsv: 12_000_000, // ~12.0 MB/s (~90,000 rows/s)
  json: 10_000_000, // ~10.0 MB/s (~65,000 rows/s)
  zip: 4_000_000, // ~4.0 MB/s (unzip + SHA-256 + restore)
};

export const ESTIMATED_BYTES_PER_ROW: Record<ImportFileType, number> = {
  xlsx: 125,
  csv: 145,
  tsv: 145,
  json: 220,
  zip: 165,
};

export interface ImportEtaUpdateInput {
  bytesProcessed: number;
  rowsProcessed: number;
  estimatedTotalRows?: number | null;
  progressOverride?: number | null;
}

export interface ImportEtaSnapshot {
  fileType: ImportFileType;
  fileSizeBytes: number;
  bytesProcessed: number;
  rowsProcessed: number;
  estimatedTotalRows: number | null;
  progressPercent: number;
  bytesPerSec: number;
  rowsPerSec: number;
  remainingSeconds: number;
  formattedEta: string;
  elapsedMs: number;
  formattedElapsed: string;
  isCalibrated: boolean;
}

export function isSupportedImportFileName(fileName: string): boolean {
  const lower = (fileName || '').trim().toLowerCase();
  return SUPPORTED_IMPORT_EXTENSIONS_LIST.some((ext) => lower.endsWith(ext));
}

export function getDisplayFormatLabel(fileName: string, fileType: ImportFileType): string {
  const lower = (fileName || '').trim().toLowerCase();
  if (lower.endsWith('.xlsm')) return 'XLSM';
  if (lower.endsWith('.xlsx')) return 'XLSX';
  if (lower.endsWith('.ndjson')) return 'NDJSON';
  if (lower.endsWith('.json')) return 'JSON';
  if (lower.endsWith('.tsv')) return 'TSV';
  if (lower.endsWith('.txt')) return 'TXT';
  if (lower.endsWith('.csv')) return 'CSV';
  if (lower.endsWith('.zip')) return 'ZIP';
  return fileType.toUpperCase();
}

export function formatFileSizeMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.00 MB';
  if (bytes < 1024 * 1024) {
    const kb = Math.max(1, Math.round(bytes / 1024));
    return `${kb.toLocaleString()} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Detects file type from extension and optional leading header magic bytes.
 */
export function detectImportFileType(
  fileName: string,
  headerBytes?: Uint8Array | null
): ImportFileType {
  const lower = (fileName || '').trim().toLowerCase();

  // Check magic bytes first for ZIP / JSON resilience
  const isZipMagic =
    headerBytes &&
    headerBytes.length >= 2 &&
    headerBytes[0] === 0x50 &&
    headerBytes[1] === 0x4b;

  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    return 'xlsx';
  }
  if (lower.endsWith('.zip')) {
    return 'zip';
  }
  if (lower.endsWith('.json') || lower.endsWith('.ndjson')) {
    return 'json';
  }
  if (lower.endsWith('.tsv')) {
    return 'tsv';
  }
  if (lower.endsWith('.csv')) {
    return 'csv';
  }
  if (lower.endsWith('.txt')) {
    // Sniff JSON or TSV/CSV inside .txt files
    if (headerBytes && headerBytes.length > 0) {
      const sample = new TextDecoder('utf-8', { fatal: false })
        .decode(headerBytes)
        .replace(/^\uFEFF/, '')
        .trimStart();
      if (sample.startsWith('{') || sample.startsWith('[')) {
        return 'json';
      }
      if (sample.includes('\t')) {
        return 'tsv';
      }
    }
    return 'csv';
  }

  if (isZipMagic) {
    return 'zip';
  }

  if (headerBytes && headerBytes.length > 0) {
    const sample = new TextDecoder('utf-8', { fatal: false })
      .decode(headerBytes)
      .replace(/^\uFEFF/, '')
      .trimStart();
    if (sample.startsWith('{') || sample.startsWith('[')) {
      return 'json';
    }
    if (sample.includes('\t')) {
      return 'tsv';
    }
  }

  return 'csv';
}

/**
 * Human-readable countdown formatter:
 *  - < 5s   -> "Almost done…"
 *  - < 60s  -> "~18 sec remaining"
 *  - >= 60s -> "~1 min 14 sec remaining"
 */
export function formatDurationHuman(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 'Almost done…';
  }
  const rounded = Math.max(1, Math.round(seconds));
  if (rounded < 5) {
    return 'Almost done…';
  }
  if (rounded < 60) {
    return `~${rounded} sec remaining`;
  }
  const mins = Math.floor(rounded / 60);
  const remSec = rounded % 60;
  if (remSec === 0) {
    return `~${mins} min remaining`;
  }
  return `~${mins} min ${remSec} sec remaining`;
}

export function formatElapsedMmSs(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface ImportEtaTracker {
  getInitialSnapshot: () => ImportEtaSnapshot;
  update: (input: ImportEtaUpdateInput) => ImportEtaSnapshot;
  getSnapshot: () => ImportEtaSnapshot;
}

/**
 * Creates a self-calibrating ETA tracker with:
 * - Instant initial estimate at t = 0 based on file type & size (min 2s floor)
 * - Live Exponential Moving Average (alpha = 0.25) after chunk 1
 * - 500ms ETA display throttling so countdown never jitters
 */
export function createImportEtaTracker(
  fileSizeBytes: number,
  fileType: ImportFileType
): ImportEtaTracker {
  const safeSize = Math.max(1, Number(fileSizeBytes) || 1);
  const startTime = Date.now();
  const baselineBps = BASELINE_BYTES_PER_SEC[fileType] || BASELINE_BYTES_PER_SEC.csv;
  const initialRemainingSec = Math.max(2, Math.round(safeSize / baselineBps));
  const initialEstimatedRows =
    fileType === 'zip'
      ? null
      : Math.max(1, Math.round(safeSize / (ESTIMATED_BYTES_PER_ROW[fileType] || 150)));

  const EMA_ALPHA = 0.25;
  const DISPLAY_THROTTLE_MS = 500;

  let smoothedBytesPerSec = baselineBps;
  let smoothedRowsPerSec = Math.max(
    1,
    Math.round(baselineBps / (ESTIMATED_BYTES_PER_ROW[fileType] || 150))
  );
  let lastSampleTime = startTime;
  let lastBytesProcessed = 0;
  let lastRowsProcessed = 0;
  let lastEtaDisplayUpdate = 0;
  let displayedRemainingSec = initialRemainingSec;
  let displayedFormattedEta = formatDurationHuman(initialRemainingSec);
  let isCalibrated = false;

  let latestSnapshot: ImportEtaSnapshot = {
    fileType,
    fileSizeBytes: safeSize,
    bytesProcessed: 0,
    rowsProcessed: 0,
    estimatedTotalRows: initialEstimatedRows,
    progressPercent: 0,
    bytesPerSec: Math.round(baselineBps),
    rowsPerSec: 0,
    remainingSeconds: initialRemainingSec,
    formattedEta: displayedFormattedEta,
    elapsedMs: 0,
    formattedElapsed: '00:00',
    isCalibrated: false,
  };

  function getInitialSnapshot(): ImportEtaSnapshot {
    return { ...latestSnapshot };
  }

  function update(input: ImportEtaUpdateInput): ImportEtaSnapshot {
    const now = Date.now();
    const elapsedMs = Math.max(1, now - startTime);
    const bytesProcessed = Math.max(0, Math.min(safeSize, Number(input.bytesProcessed) || 0));
    const rowsProcessed = Math.max(0, Number(input.rowsProcessed) || 0);

    const deltaMs = Math.max(1, now - lastSampleTime);
    const deltaBytes = Math.max(0, bytesProcessed - lastBytesProcessed);
    const deltaRows = Math.max(0, rowsProcessed - lastRowsProcessed);

    // Update live EMA speeds once real data begins flowing
    if (deltaMs >= 120 && (deltaBytes > 0 || deltaRows > 0)) {
      const instantBps = (deltaBytes / deltaMs) * 1000;
      const instantRps = (deltaRows / deltaMs) * 1000;

      if (instantBps > 0) {
        smoothedBytesPerSec = isCalibrated
          ? EMA_ALPHA * instantBps + (1 - EMA_ALPHA) * smoothedBytesPerSec
          : instantBps;
      }
      if (instantRps > 0) {
        smoothedRowsPerSec = isCalibrated
          ? EMA_ALPHA * instantRps + (1 - EMA_ALPHA) * smoothedRowsPerSec
          : instantRps;
      }

      isCalibrated = true;
      lastSampleTime = now;
      lastBytesProcessed = bytesProcessed;
      lastRowsProcessed = rowsProcessed;
    }

    const overallRps =
      rowsProcessed > 0 ? Math.round((rowsProcessed / elapsedMs) * 1000) : 0;
    const effectiveRps = isCalibrated
      ? Math.max(1, Math.round(smoothedRowsPerSec))
      : overallRps;

    const providedTotalRows =
      typeof input.estimatedTotalRows === 'number' && input.estimatedTotalRows > 0
        ? Math.max(rowsProcessed, Math.round(input.estimatedTotalRows))
        : null;

    let progressPercent: number;
    if (typeof input.progressOverride === 'number' && Number.isFinite(input.progressOverride)) {
      progressPercent = Math.max(0, Math.min(100, input.progressOverride));
    } else if (providedTotalRows && providedTotalRows > 0 && rowsProcessed > 0) {
      progressPercent = Math.min(99, (rowsProcessed / providedTotalRows) * 100);
    } else {
      progressPercent = Math.min(99, (bytesProcessed / safeSize) * 100);
    }

    let rawRemainingSeconds: number;
    if (progressPercent >= 99.5) {
      rawRemainingSeconds = 1;
    } else if (providedTotalRows && effectiveRps > 0 && rowsProcessed > 0) {
      const remainingRows = Math.max(0, providedTotalRows - rowsProcessed);
      rawRemainingSeconds = Math.max(1, Math.round(remainingRows / effectiveRps));
    } else {
      const remainingBytes = Math.max(0, safeSize - bytesProcessed);
      const effectiveBps = Math.max(10_000, smoothedBytesPerSec);
      rawRemainingSeconds = Math.max(1, Math.round(remainingBytes / effectiveBps));
    }

    // Throttle ETA text updates to at most every 500ms so countdown never jitters
    if (
      lastEtaDisplayUpdate === 0 ||
      now - lastEtaDisplayUpdate >= DISPLAY_THROTTLE_MS ||
      progressPercent >= 100
    ) {
      displayedRemainingSec = rawRemainingSeconds;
      displayedFormattedEta =
        progressPercent >= 100 ? 'Almost done…' : formatDurationHuman(rawRemainingSeconds);
      lastEtaDisplayUpdate = now;
    }

    latestSnapshot = {
      fileType,
      fileSizeBytes: safeSize,
      bytesProcessed,
      rowsProcessed,
      estimatedTotalRows: providedTotalRows ?? latestSnapshot.estimatedTotalRows,
      progressPercent: Math.round(progressPercent * 10) / 10,
      bytesPerSec: Math.round(smoothedBytesPerSec),
      rowsPerSec: Math.max(0, effectiveRps),
      remainingSeconds: displayedRemainingSec,
      formattedEta: displayedFormattedEta,
      elapsedMs,
      formattedElapsed: formatElapsedMmSs(elapsedMs),
      isCalibrated,
    };

    return { ...latestSnapshot };
  }

  function getSnapshot(): ImportEtaSnapshot {
    const elapsedMs = Math.max(0, Date.now() - startTime);
    return {
      ...latestSnapshot,
      elapsedMs,
      formattedElapsed: formatElapsedMmSs(elapsedMs),
    };
  }

  return {
    getInitialSnapshot,
    update,
    getSnapshot,
  };
}
