export interface DesktopFileInfo {
  exists: boolean;
  sizeBytes: number;
  lastModified: string | null;
  fullPath?: string;
}

export interface DesktopWriteResult {
  ok: boolean;
  fullPath?: string;
}

export type DesktopWindowControlAction = 'minimize' | 'maximize' | 'close';

export interface DesktopFolderResult {
  ok?: boolean;
  cancelled?: boolean;
  canceled?: boolean;
  path?: string | null;
  error?: string;
}

export interface DesktopDbPageCursor {
  offset?: number;
  limit?: number;
  page?: number;
  lastKey?: string | number | null;
}

export interface DesktopDbPageResult<T = Record<string, unknown>> {
  rows: T[];
  total: number;
  nextCursor: number | null;
  hasMore: boolean;
}

export interface DesktopDbStatsCounters {
  totalBooks: number;
  distinctTitles?: number;
  totalVolumes?: number;
  availableBooks: number;
  issuedBooks: number;
  totalBorrowers: number;
  activeLoans: number;
  overdueLoans: number;
  byGroup: Record<string, number>;
  byDiscipline: Record<string, number>;
  byLanguage: Record<string, number>;
  byMonth: Record<string, number>;
  updatedAt?: string;
}

export interface DesktopSqlDbAPI {
  queryPage: <T = Record<string, unknown>>(
    table: string,
    filters?: Record<string, unknown>,
    cursor?: DesktopDbPageCursor
  ) => Promise<DesktopDbPageResult<T>>;
  getByIndex: <T = Record<string, unknown>>(
    table: string,
    indexName: string,
    value: string | number
  ) => Promise<T | null>;
  upsertBatch: (
    table: string,
    records: Array<Record<string, unknown>>
  ) => Promise<{ inserted: number; updated: number }>;
  deleteByIds: (
    table: string,
    ids: string[]
  ) => Promise<{ deleted: number }>;
  getStats: () => Promise<DesktopDbStatsCounters>;
  wipeAll: () => Promise<{ ok: boolean }>;
}

export interface DesktopBridgeAPI {
  isDesktop: true;
  platform: 'win32' | 'darwin' | 'linux';
  getDefaultRepoPath: () => Promise<string>;
  changeLibraryLocation?: () => Promise<string | DesktopFolderResult | null>;
  chooseLibraryFolder?: () => Promise<string | DesktopFolderResult | null>;
  selectFolder: () => Promise<string | DesktopFolderResult | null>;
  openFolderInExplorer: (folderPath: string) => Promise<boolean>;
  writeLibraryFile: (filename: string, content: string) => Promise<DesktopWriteResult>;
  writeLocalFile?: (
    filename: string,
    content: string,
    options?: { encoding?: 'utf8' | 'base64' }
  ) => Promise<DesktopWriteResult>;
  readLibraryFile: (filename: string) => Promise<string | null>;
  checkLibraryFile: (filename: string) => Promise<DesktopFileInfo>;
  saveBinaryFile: (defaultName: string, base64Data: string) => Promise<boolean>;
  printCurrentView: () => Promise<void>;
  windowControl?: (action: DesktopWindowControlAction) => void;

  // Native Disk SQLite (WAL + FTS5) Bridge for Windows .exe (Library.ulmlib)
  db?: DesktopSqlDbAPI;

  // Optional legacy desktop bridge compatibility hooks
  selectLibraryFolder?: () => Promise<string | DesktopFolderResult | null>;
  sendWindowAction?: (action: string) => void;
  isWindowMaximized?: () => Promise<boolean>;
  onWindowMaximizeChange?: (cb: (isMax: boolean) => void) => () => void;
  setAppIcon?: (iconUrl: string) => void;
  sqliteQuery?: <T = unknown>(sql: string, params?: unknown[]) => Promise<T[]>;
  sqliteExecute?: (
    sql: string,
    params?: unknown[]
  ) => Promise<{ changes: number; lastInsertRowid?: number | string }>;
}

declare global {
  interface Window {
    desktopAPI?: DesktopBridgeAPI;
    electronAPI?: DesktopBridgeAPI;
  }
}

export {};

