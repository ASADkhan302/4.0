import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Building2,
  Upload,
  RotateCcw,
  PenTool,
  Trash2,
  SlidersHorizontal,
  Coins,
  Plus,
  X,
  FolderOpen,
  FolderCheck,
  Database,
  FileSpreadsheet,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Sparkles,
  Languages,
  ShieldCheck,
  AlertCircle,
  AlertTriangle,
  Lock,
  HardDrive,
  FileArchive,
  BookOpen,
} from 'lucide-react';
import {
  DEFAULT_UNIVERSITY_EMBLEM_DATA_URI,
  normalizeUniversityLogoFile,
  sanitizeShortCode,
  saveInstitutionalIdentity,
} from '../../utils/themeTransition';
import {
  processSignatureToBlackAndWhite,
  readSignatureFileAsDataUrl,
} from '../../utils/signatureProcessor';
import { DEFAULT_UNIVERSAL_CONFIG, INITIAL_SETTINGS } from '../../services/initialData';
import { LibraryStorage, reconcileBooksWithLoans } from '../../services/storage';
import { AlmariService } from '../../services/almariService';
import { UsbBackupService } from '../../services/usbBackupService';
import {
  markWorkstationSetupCompleted,
  syncMasterExcelRegister,
} from '../../services/libraryStorageAndMigration';
import {
  changeLibraryLocationDetailed,
  saveRepoDirHandle,
} from '../../services/desktopBridge';
import { syncMasterExcelToDisk } from '../../services/masterExcelSync';
import { syncAppDesktopAndFaviconIcon } from '../../constants/ulmOfficialAssets';
import { idbSet } from '../../services/indexedDbStorage';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';
import { BackgroundGradientAnimation } from '../ui/background-gradient-animation';
import { GradientOperationOverlay } from '../ui/GradientOperationOverlay';
import {
  UnlimitedStorageDriver,
  MAX_IN_MEMORY_RECORDS_THRESHOLD,
  UNLIMITED_PAGE_SIZE,
} from '../../services/unlimitedStorageDriver';
import type { Book, SystemSettings } from '../../types/library';

export interface WorkstationSetupModalProps {
  isOpen: boolean;
  isResetMode?: boolean;
  isFirstRunRequired?: boolean;
  onClose?: () => void;
  onNavigateToCatalog?: () => void;
  onCompleteMessage?: (message: string) => void;
  onConfigured?: (
    folderPath: string,
    action?: 'add_manual' | 'import_excel' | 'restore_package' | 'new_library'
  ) => void;
}

type SetupMode = 'welcome' | 'new' | 'restore';
type NewWizardStep = 1 | 2 | 3 | 4;
type RestoreWizardStep = 1 | 2;
type StorageUnitTerm = 'Almari' | 'Cupboard' | 'Stack' | 'Rack';

const CURRENCY_OPTIONS = [
  { code: 'PKR', symbol: 'Rs.', label: 'PKR (Rs.)' },
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'AED', symbol: 'AED', label: 'AED' },
  { code: 'SAR', symbol: 'SAR', label: 'SAR' },
];

const SIGNATORY_PRESETS = [
  'Chief Librarian',
  'Head of Library',
  'Director of Libraries',
  'Assistant Librarian',
  'Deputy Librarian',
];

const SHELF_UNIT_TERMS: StorageUnitTerm[] = ['Almari', 'Cupboard', 'Stack', 'Rack'];

const STARTER_DEPARTMENTS = [
  'Computer Science',
  'Mathematics',
  'English',
  'Economics',
  'Physics',
];

const DEFAULT_STORAGE_PATH = 'Documents\\Digital Library Data';

function deriveInitialsShortCode(universityName: string): string {
  const words = universityName
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length > 0 &&
        !['OF', 'THE', 'AND', 'FOR', 'IN', 'AT', 'ON', 'TO'].includes(w.toUpperCase())
    );
  if (words.length >= 2) {
    return words
      .map((w) => w[0].toUpperCase())
      .join('')
      .slice(0, 8);
  }
  if (words.length === 1) {
    return words[0].slice(0, 4).toUpperCase();
  }
  return '';
}

export const WorkstationSetupModal: React.FC<WorkstationSetupModalProps> = ({
  isOpen,
  isResetMode = false,
  isFirstRunRequired,
  onClose,
  onNavigateToCatalog,
  onCompleteMessage,
  onConfigured,
}) => {
  const requiredMode = useMemo(() => {
    if (typeof isFirstRunRequired === 'boolean') return isFirstRunRequired;
    if (isResetMode) return true;
    try {
      return typeof window !== 'undefined' && localStorage.getItem('ulm_setup_completed_v1') !== 'true';
    } catch {
      return true;
    }
  }, [isFirstRunRequired, isResetMode, isOpen]);

  // Screen & Step Navigation State
  const [mode, setMode] = useState<SetupMode>('welcome');
  const [step, setStep] = useState<NewWizardStep>(1);
  const [restoreStep, setRestoreStep] = useState<RestoreWizardStep>(1);

  // Mandatory Storage-First Gate State (shared across Path A Step 1 & Path B Step 1)
  const [storageFolder, setStorageFolder] = useState(DEFAULT_STORAGE_PATH);
  const [isLocationConfirmed, setIsLocationConfirmed] = useState(false);
  const [isSelectingFolder, setIsSelectingFolder] = useState(false);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);

  // Path A Step 2 — Institution Identity
  const [universityName, setUniversityName] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [shortCodeManuallyEdited, setShortCodeManuallyEdited] = useState(false);
  const [libraryDepartmentName, setLibraryDepartmentName] = useState('Central Campus Library');
  const [email, setEmail] = useState('');
  const [campusAddress, setCampusAddress] = useState('');
  const [phone, setPhone] = useState('');

  // Path A Step 3 — Logo & B&W Signature
  const [logoDataUri, setLogoDataUri] = useState<string | undefined>(undefined);
  const [isProcessingLogo, setIsProcessingLogo] = useState(false);
  const [signatoryTitle, setSignatoryTitle] = useState('Chief Librarian');
  const [signatureDataUri, setSignatureDataUri] = useState<string | undefined>(undefined);
  const [rawSigUpload, setRawSigUpload] = useState<string | null>(null);
  const [sigThreshold, setSigThreshold] = useState<number>(185);
  const [isProcessingSig, setIsProcessingSig] = useState(false);

  // Path A Step 4 — Currency, Rules & Departments
  const [currencyCode, setCurrencyCode] = useState('PKR');
  const [currencySymbol, setCurrencySymbol] = useState('Rs.');
  const [finePerDay, setFinePerDay] = useState<number>(10);
  const [barcodePrefix, setBarcodePrefix] = useState('0092');
  const [storageUnitLabel, setStorageUnitLabel] = useState<StorageUnitTerm>('Almari');
  const [enableRtlFields, setEnableRtlFields] = useState<boolean>(true);
  const [departments, setDepartments] = useState<string[]>([...STARTER_DEPARTMENTS]);
  const [newDeptInput, setNewDeptInput] = useState('');

  // Path B Step 2 — Drag & Drop + Restore Overlay
  const [isDraggingZip, setIsDraggingZip] = useState(false);
  const [restoreOverlay, setRestoreOverlay] = useState<{
    visible: boolean;
    pct: number;
    stage: string;
    startedAt: number;
    filename: string;
    recordCounterText?: string;
  } | null>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Refs (never nested inside <label>)
  const uniNameInputRef = useRef<HTMLInputElement>(null);
  const shortCodeInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const sigInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const sigProcessSeqRef = useRef(0);

  // Initialize clean neutral fields on open (fresh install / post-reset) or hydrate if re-opened later
  useEffect(() => {
    if (!isOpen) return;

    setMode('welcome');
    setStep(1);
    setRestoreStep(1);
    setIsLocationConfirmed(false);
    setErrorMsg(null);
    setFolderNotice(null);
    setIsBusy(false);
    setIsDraggingZip(false);
    setRawSigUpload(null);
    setSigThreshold(185);
    setNewDeptInput('');

    const isFreshOrReset =
      isResetMode ||
      (typeof window !== 'undefined' && localStorage.getItem('ulm_setup_completed_v1') !== 'true');

    if (isFreshOrReset) {
      setUniversityName('');
      setShortCode('');
      setShortCodeManuallyEdited(false);
      setLibraryDepartmentName('Central Campus Library');
      setEmail('');
      setCampusAddress('');
      setPhone('');
      setLogoDataUri(undefined);
      setSignatoryTitle('Chief Librarian');
      setSignatureDataUri(undefined);
      setCurrencyCode('PKR');
      setCurrencySymbol('Rs.');
      setFinePerDay(10);
      setBarcodePrefix('0092');
      setStorageUnitLabel('Almari');
      setEnableRtlFields(true);
      setDepartments([...STARTER_DEPARTMENTS]);
      setStorageFolder(DEFAULT_STORAGE_PATH);
    } else {
      const existing = LibraryStorage.getSettings();
      const savedUni =
        existing.university_name &&
        existing.university_name !== 'University Library Management System'
          ? existing.university_name
          : '';
      setUniversityName(savedUni);
      setShortCode(existing.short_code || '');
      setShortCodeManuallyEdited(Boolean(existing.short_code));
      setLibraryDepartmentName(
        existing.library_department_name || existing.library_name || 'Central Campus Library'
      );
      setEmail(existing.email || '');
      setCampusAddress(existing.campus_address || '');
      setPhone(existing.phone || '');
      setLogoDataUri(existing.custom_logo_data_uri || existing.customLogoDataUri || undefined);
      setSignatoryTitle(existing.signatory_title || 'Chief Librarian');
      setSignatureDataUri(existing.signatory_signature_data_uri || undefined);
      setCurrencyCode(existing.currency_code || 'PKR');
      setCurrencySymbol(existing.currency_symbol || 'Rs.');
      setFinePerDay(Number(existing.fine_per_day ?? 10));
      setBarcodePrefix(existing.barcode_prefix || '0092');
      setStorageUnitLabel((existing.storage_unit_label as StorageUnitTerm) || 'Almari');
      setEnableRtlFields(existing.enable_rtl_secondary_fields !== false);
      setDepartments(
        Array.isArray(existing.departments) && existing.departments.length > 0
          ? [...existing.departments]
          : [...STARTER_DEPARTMENTS]
      );
      try {
        const savedPath = localStorage.getItem('ulm_library_repo_path_v1');
        setStorageFolder(savedPath && savedPath.trim() ? savedPath : DEFAULT_STORAGE_PATH);
      } catch {
        setStorageFolder(DEFAULT_STORAGE_PATH);
      }
    }

    // Query native desktop .exe default repo path if available
    const win = window as any;
    const nativeDefaultGetter =
      win?.desktopAPI?.getDefaultRepoPath || win?.electronAPI?.getDefaultRepoPath;
    if (typeof nativeDefaultGetter === 'function') {
      Promise.resolve(nativeDefaultGetter())
        .then((nativePath: unknown) => {
          if (typeof nativePath === 'string' && nativePath.trim()) {
            setStorageFolder((prev) =>
              prev === DEFAULT_STORAGE_PATH || !prev.trim() ? nativePath.trim() : prev
            );
          }
        })
        .catch(() => {});
    }
  }, [isOpen, isResetMode]);

  // Attach webkitdirectory & directory attributes directly to real DOM input
  useEffect(() => {
    const el = folderInputRef.current;
    if (el) {
      (el as any).webkitdirectory = true;
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, [isOpen, mode, step, restoreStep]);

  if (!isOpen || typeof document === 'undefined') return null;

  const activeHeaderLogo = logoDataUri || DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
  const resolvedShortCode = sanitizeShortCode(shortCode, universityName || 'LIB');
  const registerPrefix = shortCode.trim()
    ? sanitizeShortCode(shortCode, universityName || 'Library')
    : 'Library';
  const displayUniName = universityName.trim() || 'your institution';
  const trimmedStoragePath = storageFolder.trim();

  // --- Cursor-tracking spotlight helper for Welcome Choice Cards ---
  const handleChoiceCardMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  // --- Screen 0 Choice Handlers ---
  const handleChooseNewLibrary = () => {
    setErrorMsg(null);
    setFolderNotice(null);
    setIsLocationConfirmed(false);
    setStep(1);
    setMode('new');
  };

  const handleChooseRestoreBackup = () => {
    setErrorMsg(null);
    setFolderNotice(null);
    setIsLocationConfirmed(false);
    setRestoreStep(1);
    setMode('restore');
  };

  // --- Storage Folder Confirmation & Browse Handlers (Mandatory Step 1 Gate) ---
  const handleStoragePathInputChange = (value: string) => {
    setStorageFolder(value);
    setIsLocationConfirmed(false);
    setFolderNotice(null);
    setErrorMsg(null);
  };

  const handleConfirmCurrentFolder = () => {
    const clean = storageFolder.trim();
    if (!clean) {
      setErrorMsg('Please enter or select a valid local folder path before confirming.');
      return;
    }
    setStorageFolder(clean);
    setIsLocationConfirmed(true);
    setFolderNotice(`Storage & Sync Location Confirmed: ${clean}`);
    setErrorMsg(null);
  };

  const handleBrowseFolder = () => {
    setErrorMsg(null);
    setFolderNotice(null);

    const win = window as any;

    // 1. Desktop .exe direct selectFolder() or detailed bridge IPC
    if (win.desktopAPI || win.electronAPI || win.chrome?.webview) {
      setIsSelectingFolder(true);
      const desktopPromise: Promise<{
        ok?: boolean;
        path?: string | null;
        cancelled?: boolean;
        canceled?: boolean;
        error?: string | null;
      }> =
        typeof win.desktopAPI?.selectFolder === 'function'
          ? Promise.resolve(win.desktopAPI.selectFolder()).then(
              async (
                raw: any
              ): Promise<{
                ok?: boolean;
                path?: string | null;
                cancelled?: boolean;
                canceled?: boolean;
                error?: string | null;
              }> => {
                if (typeof raw === 'string' && raw.trim()) {
                  return { ok: true, path: raw.trim() };
                }
                if (raw && (raw.cancelled || raw.canceled)) {
                  return { ok: false, cancelled: true, canceled: true };
                }
                if (raw && (raw.path || raw.folderPath || raw.activeDataDir)) {
                  return {
                    ok: true,
                    path: String(raw.path || raw.folderPath || raw.activeDataDir),
                  };
                }
                return changeLibraryLocationDetailed();
              }
            )
          : changeLibraryLocationDetailed();

      desktopPromise
        .then((res: any) => {
          if (res?.cancelled || res?.canceled) return;
          if (res?.ok && res?.path) {
            setStorageFolder(res.path);
            setIsLocationConfirmed(true);
            setFolderNotice(`Storage & Sync Location Confirmed: ${res.path}`);
          } else if (res?.error) {
            setErrorMsg(res.error);
          }
        })
        .catch((err: any) => {
          setErrorMsg(err?.message || 'Could not select storage folder.');
        })
        .finally(() => setIsSelectingFolder(false));
      return;
    }

    if (win.ulmLibraryApi?.selectCustomDataFolder) {
      setIsSelectingFolder(true);
      Promise.resolve(win.ulmLibraryApi.selectCustomDataFolder())
        .then((res: any) => {
          if (res && !res.canceled && !res.cancelled && res.activeDataDir) {
            setStorageFolder(res.activeDataDir);
            setIsLocationConfirmed(true);
            setFolderNotice(`Storage & Sync Location Confirmed: ${res.activeDataDir}`);
          }
        })
        .catch(() => {})
        .finally(() => setIsSelectingFolder(false));
      return;
    }

    // 2. Chrome / Edge File System Access API (when not blocked by cross-origin iframe)
    let isInIframe = true;
    try {
      isInIframe = window.self !== window.top;
    } catch {
      isInIframe = true;
    }
    if (!isInIframe && typeof win.showDirectoryPicker === 'function') {
      setIsSelectingFolder(true);
      win
        .showDirectoryPicker({ mode: 'readwrite' })
        .then(async (dirHandle: any) => {
          if (dirHandle?.name) {
            await idbSet('ulm_repo_dir_handle', dirHandle).catch(() => {});
            await saveRepoDirHandle(dirHandle).catch(() => {});
            const nextPath = `Documents\\${dirHandle.name}`;
            setStorageFolder(nextPath);
            setIsLocationConfirmed(true);
            setFolderNotice(`Storage & Sync Location Confirmed: ${nextPath}`);
          }
        })
        .catch(() => {})
        .finally(() => setIsSelectingFolder(false));
      return;
    }

    // 3. Browser directory picker fallback
    const el = folderInputRef.current;
    if (el) {
      (el as any).webkitdirectory = true;
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
      el.value = '';
      el.click();
    }
  };

  // --- Path A Step 2 Handlers (Institution Identity) ---
  const handleUniversityNameChange = (value: string) => {
    setUniversityName(value);
    if (!shortCodeManuallyEdited) {
      setShortCode(deriveInitialsShortCode(value));
    }
  };

  const handleShortCodeChange = (value: string) => {
    const cleaned = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    setShortCode(cleaned);
    setShortCodeManuallyEdited(cleaned.length > 0);
  };

  // --- Path A Step 3 Handlers (Logo & B&W Signature) ---
  const handleLogoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsProcessingLogo(true);
    setErrorMsg(null);
    try {
      const normalizedPng = await normalizeUniversityLogoFile(file);
      setLogoDataUri(normalizedPng);
      notifyGlassToast({
        type: 'success',
        title: 'University Logo Ready',
        message: 'Normalized to crisp 512×512 transparent PNG.',
        meta: file.name,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process selected logo file.';
      setErrorMsg(msg);
      notifyGlassToast({
        type: 'danger',
        title: 'Logo Processing Error',
        message: msg,
      });
    } finally {
      setIsProcessingLogo(false);
    }
  };

  const handleSignatureFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const seq = ++sigProcessSeqRef.current;
    setIsProcessingSig(true);
    setErrorMsg(null);
    try {
      const rawDataUrl = await readSignatureFileAsDataUrl(file);
      const processedPng = await processSignatureToBlackAndWhite(rawDataUrl, sigThreshold);
      if (seq !== sigProcessSeqRef.current) return;
      setRawSigUpload(rawDataUrl);
      setSignatureDataUri(processedPng);
      notifyGlassToast({
        type: 'success',
        title: 'B&W Transparent Signature Ready',
        message: 'Background removed and ink sharpened for CR80 ID cards & PDFs.',
        meta: file.name,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process signature image.';
      setErrorMsg(msg);
      notifyGlassToast({
        type: 'danger',
        title: 'Signature Processing Error',
        message: msg,
      });
    } finally {
      if (seq === sigProcessSeqRef.current) {
        setIsProcessingSig(false);
      }
    }
  };

  const handleThresholdChange = async (nextThreshold: number) => {
    setSigThreshold(nextThreshold);
    const source = rawSigUpload || signatureDataUri;
    if (!source) return;

    const seq = ++sigProcessSeqRef.current;
    setIsProcessingSig(true);
    try {
      const processedPng = await processSignatureToBlackAndWhite(source, nextThreshold);
      if (seq !== sigProcessSeqRef.current) return;
      setSignatureDataUri(processedPng);
    } catch {
      // ignore transient drag error
    } finally {
      if (seq === sigProcessSeqRef.current) {
        setIsProcessingSig(false);
      }
    }
  };

  const handleClearSignature = () => {
    sigProcessSeqRef.current += 1;
    setRawSigUpload(null);
    setSignatureDataUri(undefined);
  };

  // --- Path A Step 4 Handlers (Currency, Rules & Departments) ---
  const handleCurrencyChange = (code: string) => {
    const found = CURRENCY_OPTIONS.find((c) => c.code === code);
    if (found) {
      setCurrencyCode(found.code);
      setCurrencySymbol(found.symbol);
    }
  };

  const handleAddDepartment = () => {
    const clean = newDeptInput.trim();
    if (!clean) return;
    if (departments.some((d) => d.toLowerCase() === clean.toLowerCase())) {
      notifyGlassToast({
        type: 'warning',
        title: 'Department Exists',
        message: `"${clean}" is already in the department list.`,
      });
      return;
    }
    setDepartments((prev) => [...prev, clean]);
    setNewDeptInput('');
  };

  const handleRemoveDepartment = (dept: string) => {
    if (departments.length <= 1) {
      notifyGlassToast({
        type: 'warning',
        title: 'Keep At Least One Department',
        message: 'At least one academic department is required.',
      });
      return;
    }
    setDepartments((prev) => prev.filter((item) => item !== dept));
  };

  // --- Path B Step 2: Process Backup Archive (.zip / .ulmpack / .json) ---
  const processRestoreBackupFile = async (file: File) => {
    if (!file || isBusy) return;
    if (!isLocationConfirmed) {
      setErrorMsg('Please confirm your Storage & Sync Location before restoring a backup.');
      setRestoreStep(1);
      return;
    }

    const cleanPath = storageFolder.trim() || DEFAULT_STORAGE_PATH;
    const startedAt = Date.now();
    const displayFilename = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`;

    // Save confirmed storage location path immediately before restore begins
    try {
      localStorage.setItem('ulm_library_repo_path_v1', cleanPath);
      localStorage.setItem(
        'ulm_data_folder_config_v1',
        JSON.stringify({
          mode: 'restore_confirmed',
          folderPath: cleanPath,
          configuredAt: new Date().toISOString(),
          isConfigured: true,
        })
      );
      const loc = LibraryStorage.getStorageLocation();
      LibraryStorage.saveStorageLocation({
        ...loc,
        folderPath: cleanPath,
        isConfigured: true,
      });
      window.dispatchEvent(new CustomEvent('ulm-repo-path-sync', { detail: { path: cleanPath } }));
    } catch {}

    setIsBusy(true);
    setErrorMsg(null);
    setRestoreOverlay({
      visible: true,
      pct: 3,
      stage: 'Reading backup archive from disk...',
      startedAt,
      filename: displayFilename,
    });

    // Yield one animation frame + 50ms so the animated gradient overlay paints BEFORE heavy ZIP/SHA-256 work
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 50));
    });

    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const isZipArchive =
        bytes.length >= 4 &&
        bytes[0] === 0x50 &&
        bytes[1] === 0x4b &&
        bytes[2] === 0x03 &&
        bytes[3] === 0x04;

      try {
        localStorage.removeItem('ulm_database_cleared');
        localStorage.removeItem('ulm_initialized_empty');
        localStorage.removeItem('ulm_factory_reset_empty_v1');
      } catch {}

      if (isZipArchive) {
        const restoreRes = await UsbBackupService.importFromUsb(
          bytes,
          'REPLACE',
          (pct, stage) => {
            const countMatch = stage.match(/\(([0-9,]+(?:\s*\/\s*[0-9,]+)?)\)/);
            setRestoreOverlay((prev) =>
              prev
                ? {
                    ...prev,
                    pct: Math.max(prev.pct, Math.min(98, pct)),
                    stage,
                    recordCounterText: countMatch ? `${countMatch[1]} books` : prev.recordCounterText,
                  }
                : prev
            );
          }
        );
        if (!restoreRes.success) {
          throw new Error(restoreRes.message || 'Invalid or corrupted .zip / .ulmpack archive.');
        }

        setRestoreOverlay((prev) =>
          prev
            ? {
                ...prev,
                pct: 96,
                stage: 'Hydrating Page 1 catalog view...',
              }
            : prev
        );

        const freshStats = await UnlimitedStorageDriver.refreshStats().catch(() =>
          UnlimitedStorageDriver.getStats().catch(() => null)
        );
        const freshTotal = Math.max(freshStats?.totalBooks || 0, restoreRes.booksImported || 0);
        const activeLoans = LibraryStorage.getTransactions();

        let syncBooks: Book[] = [];
        if (freshTotal > MAX_IN_MEMORY_RECORDS_THRESHOLD) {
          const page1 = await UnlimitedStorageDriver.queryPage<Book>(
            'books',
            { sortBy: 'newest' },
            { offset: 0, limit: UNLIMITED_PAGE_SIZE }
          ).catch(() => null);
          syncBooks = reconcileBooksWithLoans(page1?.rows || [], activeLoans);
        } else {
          let restoredBooks = await LibraryStorage.loadAllBooksFromDb();
          if (restoredBooks.length === 0 && freshTotal > 0) {
            const loadedFromDriver: Book[] = [];
            await UnlimitedStorageDriver.iterateTableInChunks<Book>('books', 2000, async (chunk) => {
              loadedFromDriver.push(...chunk);
            });
            restoredBooks = loadedFromDriver;
          }
          syncBooks = reconcileBooksWithLoans(restoredBooks, activeLoans);
        }

        try {
          localStorage.setItem('ulm_library_repo_path_v1', cleanPath);
          localStorage.setItem('ulm_setup_completed_v1', 'true');
          markWorkstationSetupCompleted('restore_package');
        } catch {}

        const verifiedTotal = Math.max(freshTotal, syncBooks.length);
        window.dispatchEvent(new CustomEvent('ulm-repo-path-sync', { detail: { path: cleanPath } }));
        window.dispatchEvent(new CustomEvent('ulm-branding-sync'));
        window.dispatchEvent(
          new CustomEvent('ulm-library-sync', {
            detail: {
              books: syncBooks,
              loans: activeLoans,
              totalBooksInDb: verifiedTotal,
              totalDbBooksCount: verifiedTotal,
              reason: 'backup_restore',
              timestamp: Date.now(),
            },
          })
        );
        window.dispatchEvent(new CustomEvent('ulm-library-data-changed'));

        setRestoreOverlay((prev) =>
          prev
            ? {
                ...prev,
                pct: 100,
                stage: `Restored ${verifiedTotal.toLocaleString()} books & ${restoreRes.membersImported.toLocaleString()} members`,
                recordCounterText: `${verifiedTotal.toLocaleString()} books`,
              }
            : prev
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 400));

        onCompleteMessage?.(restoreRes.message || `Restored library backup from "${file.name}".`);
        onConfigured?.(cleanPath, 'restore_package');
        onNavigateToCatalog?.();
        onClose?.();
        return;
      }

      // JSON backup fallback
      const text = new TextDecoder('utf-8').decode(bytes);
      let payload: any;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error('Selected file is neither a valid ZIP (.zip/.ulmpack) nor a valid JSON backup.');
      }

      const rawBooks =
        payload.books || payload.catalog || payload.data?.books || (Array.isArray(payload) ? payload : null);
      if (!Array.isArray(rawBooks)) {
        throw new Error('Invalid backup format: No catalog books found inside the file.');
      }

      const rawBorrowers = payload.borrowers || payload.members || payload.data?.borrowers || [];
      const rawLoans =
        payload.transactions || payload.loans || payload.circulation || payload.data?.transactions || [];
      const rawAlmaris = payload.almaris || payload.data?.almaris || null;
      const rawPlacements = payload.placements || payload.almari_placements || payload.data?.placements || null;
      const rawIdentity = payload.institutional_identity || payload.identity || null;

      setRestoreOverlay((prev) =>
        prev
          ? {
              ...prev,
              pct: 50,
              stage: `Restoring ${rawBooks.length.toLocaleString()} books...`,
              recordCounterText: `${rawBooks.length.toLocaleString()} books`,
            }
          : prev
      );

      if (Array.isArray(rawAlmaris) && rawAlmaris.length > 0) {
        AlmariService.saveAlmaris(rawAlmaris);
      }
      if (rawPlacements && typeof rawPlacements === 'object') {
        try {
          localStorage.setItem('ulm_almari_placements_master_v3', JSON.stringify(rawPlacements));
        } catch {}
      }
      if (rawIdentity && typeof rawIdentity === 'object') {
        saveInstitutionalIdentity(rawIdentity);
      }
      if (Array.isArray(rawBorrowers) && rawBorrowers.length > 0) {
        LibraryStorage.saveBorrowers(rawBorrowers);
      }
      if (Array.isArray(rawLoans)) {
        LibraryStorage.saveTransactions(rawLoans);
      }

      const reconciled = reconcileBooksWithLoans(rawBooks, rawLoans);
      await LibraryStorage.saveBooksAsync(reconciled);

      try {
        localStorage.setItem('ulm_library_repo_path_v1', cleanPath);
        localStorage.setItem('ulm_setup_completed_v1', 'true');
        markWorkstationSetupCompleted('restore_package');
      } catch {}

      window.dispatchEvent(new CustomEvent('ulm-repo-path-sync', { detail: { path: cleanPath } }));
      window.dispatchEvent(new CustomEvent('ulm-branding-sync'));
      window.dispatchEvent(
        new CustomEvent('ulm-library-sync', {
          detail: {
            books: reconciled,
            loans: LibraryStorage.getTransactions(),
            totalBooksInDb: reconciled.length,
            totalDbBooksCount: reconciled.length,
            reason: 'backup_restore',
            timestamp: Date.now(),
          },
        })
      );
      window.dispatchEvent(new CustomEvent('ulm-library-data-changed'));

      setRestoreOverlay((prev) =>
        prev
          ? {
              ...prev,
              pct: 100,
              stage: `Restored ${reconciled.length.toLocaleString()} books & ${rawBorrowers.length.toLocaleString()} members`,
              recordCounterText: `${reconciled.length.toLocaleString()} books`,
            }
          : prev
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 400));

      onCompleteMessage?.(
        `Restored ${reconciled.length.toLocaleString()} books and ${rawBorrowers.length.toLocaleString()} members from "${file.name}".`
      );
      onConfigured?.(cleanPath, 'restore_package');
      onNavigateToCatalog?.();
      onClose?.();
    } catch (err: any) {
      const msg = err?.message || 'Failed to restore backup package.';
      setErrorMsg(msg);
      notifyGlassToast({
        type: 'danger',
        title: 'Backup Restore Failed',
        message: msg,
        meta: file.name,
      });
    } finally {
      setRestoreOverlay(null);
      setIsBusy(false);
    }
  };

  const handleRestoreFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void processRestoreBackupFile(file);
    }
  };

  const handleRestoreDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingZip(false);
    if (isBusy) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processRestoreBackupFile(file);
    }
  };

  // --- Navigation Validation ---
  const validateUniversityStep = (): boolean => {
    if (!universityName.trim()) {
      notifyGlassToast({
        type: 'warning',
        title: 'University Name Required',
        message: 'Please enter your University or Institution Name to continue.',
      });
      uniNameInputRef.current?.focus();
      return false;
    }
    const cleanCode = shortCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 2 || cleanCode.length > 8) {
      notifyGlassToast({
        type: 'warning',
        title: 'Short Code Required',
        message: 'Enter a 2 to 8 character uppercase Short Code (e.g., UCC, NUST, MIT).',
      });
      shortCodeInputRef.current?.focus();
      return false;
    }
    return true;
  };

  const handleNextNewStep = () => {
    setErrorMsg(null);
    if (step === 1) {
      if (!isLocationConfirmed) return;
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!validateUniversityStep()) return;
      setStep(3);
      return;
    }
    if (step === 3) {
      setStep(4);
    }
  };

  const handlePrevNewStep = () => {
    setErrorMsg(null);
    if (step === 1) {
      setMode('welcome');
    } else {
      setStep((prev) => (prev - 1) as NewWizardStep);
    }
  };

  const handleNextRestoreStep = () => {
    setErrorMsg(null);
    if (restoreStep === 1 && isLocationConfirmed) {
      setRestoreStep(2);
    }
  };

  const handlePrevRestoreStep = () => {
    setErrorMsg(null);
    if (restoreStep === 1) {
      setMode('welcome');
    } else {
      setRestoreStep(1);
    }
  };

  // --- Atomic Final Save & Launch (Path A Step 4) ---
  const handleCompleteSetup = async () => {
    if (isBusy) return;
    if (!isLocationConfirmed) {
      setStep(1);
      return;
    }
    if (!validateUniversityStep()) {
      setStep(2);
      return;
    }

    setIsBusy(true);
    setErrorMsg(null);

    try {
      const cleanUniName = universityName.trim();
      const cleanShortCode = sanitizeShortCode(shortCode, cleanUniName);
      const cleanDeptName = libraryDepartmentName.trim() || 'Central Campus Library';
      const cleanEmail = email.trim() || 'library@university.edu';
      const cleanAddress = campusAddress.trim() || 'Main Campus';
      const cleanPhone = phone.trim();
      const cleanSignatory = signatoryTitle.trim() || 'Chief Librarian';
      const cleanBarcodePrefix = barcodePrefix.trim() || '0092';
      const cleanFine = Math.max(0, Number.isFinite(finePerDay) ? finePerDay : 10);
      const cleanDepts = departments.length > 0 ? departments : [...STARTER_DEPARTMENTS];
      const cleanPath = storageFolder.trim() || DEFAULT_STORAGE_PATH;

      // 1. Keep Zero-Record Clean Start when fresh install or post-reset (never inject demo records)
      const existingBooksCount = LibraryStorage.getBooks().length;
      if (requiredMode || existingBooksCount === 0) {
        await LibraryStorage.clearAllDatabaseStores();
        const emptyKeys = [
          'ulm_lms_books_v1',
          'ulm_library_books_master_v1',
          'ulm_storage_engine_books_v1',
          'ulm_lms_transactions_v1',
          'ulm_circulation_records_v1',
          'ulm_lms_members_v1',
          'ulm_lms_borrowers_v1',
        ];
        for (const key of emptyKeys) {
          try {
            localStorage.setItem(key, '[]');
          } catch {}
        }
        try {
          localStorage.setItem('ulm_almari_placements_master_v3', '{}');
          localStorage.setItem('ulm_highest_serial_number_v1', '0');
          localStorage.setItem('ulm_factory_reset_empty_v1', 'true');
          localStorage.setItem('ulm_database_cleared', 'true');
          localStorage.setItem('ulm_initialized_empty', 'true');
        } catch {}
        LibraryStorage.saveBooks([]);
        LibraryStorage.saveBorrowers([]);
        LibraryStorage.saveTransactions([]);
        AlmariService.clearAllToZero();
      } else {
        try {
          localStorage.setItem('ulm_factory_reset_empty_v1', 'true');
        } catch {}
      }

      // 2. Persist Universal Campus Settings
      const baseSettings = LibraryStorage.getSettings();
      const nextSettings: SystemSettings = {
        ...INITIAL_SETTINGS,
        ...baseSettings,
        university_name: cleanUniName,
        short_code: cleanShortCode,
        library_name: cleanDeptName,
        library_department_name: cleanDeptName,
        campus_address: cleanAddress,
        phone: cleanPhone,
        email: cleanEmail,
        signatory_title: cleanSignatory,
        signatory_signature_data_uri: signatureDataUri,
        custom_logo_data_uri: logoDataUri,
        customLogoDataUri: logoDataUri,
        currency_code: currencyCode,
        currency_symbol: currencySymbol,
        fine_per_day: cleanFine,
        fine_per_day_pkr: cleanFine,
        barcode_prefix: cleanBarcodePrefix,
        storage_unit_label: storageUnitLabel,
        enable_rtl_secondary_fields: enableRtlFields,
        departments: cleanDepts,
        degree_levels:
          Array.isArray(baseSettings.degree_levels) && baseSettings.degree_levels.length > 0
            ? baseSettings.degree_levels
            : [...DEFAULT_UNIVERSAL_CONFIG.degree_levels],
        academic_sessions:
          Array.isArray(baseSettings.academic_sessions) && baseSettings.academic_sessions.length > 0
            ? baseSettings.academic_sessions
            : [...DEFAULT_UNIVERSAL_CONFIG.academic_sessions],
        id_card_terms:
          Array.isArray(baseSettings.id_card_terms) && baseSettings.id_card_terms.length > 0
            ? baseSettings.id_card_terms
            : [...DEFAULT_UNIVERSAL_CONFIG.id_card_terms],
      };

      LibraryStorage.saveSettings(nextSettings);

      if (rawSigUpload) {
        await idbSet('ulm_raw_signature_upload_v1', rawSigUpload).catch(() => {});
      }

      // 3. Persist Institutional Identity & broadcast 'ulm-branding-sync'
      const syncedIdentity = saveInstitutionalIdentity(
        {
          universityName: cleanUniName,
          shortCode: cleanShortCode,
          short_code: cleanShortCode,
          libraryDepartmentName: cleanDeptName,
          campusAddress: cleanAddress,
          phone: cleanPhone,
          email: cleanEmail,
          signatoryTitle: cleanSignatory,
          signatory_title: cleanSignatory,
          signatory_signature_data_uri: signatureDataUri,
          contactPhone: cleanPhone,
          circulationEmail: cleanEmail,
          customLogoDataUri: logoDataUri,
          customCrestUrl: logoDataUri || null,
        },
        true
      );

      // 4. Persist Storage Location Path & Mark Setup Completed
      try {
        localStorage.setItem('ulm_library_repo_path_v1', cleanPath);
        localStorage.setItem(
          'ulm_data_folder_config_v1',
          JSON.stringify({
            mode: 'wizard_completed',
            folderPath: cleanPath,
            configuredAt: new Date().toISOString(),
            isConfigured: true,
          })
        );
        const loc = LibraryStorage.getStorageLocation();
        LibraryStorage.saveStorageLocation({
          ...loc,
          folderPath: cleanPath,
          isConfigured: true,
        });
        localStorage.setItem('ulm_setup_completed_v1', 'true');
        markWorkstationSetupCompleted('new_library');
      } catch {}

      // 5. Desktop .exe icon sync & favicon update
      const finalLogo = logoDataUri || DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
      try {
        const win = window as any;
        if (typeof win?.desktopAPI?.setAppIcon === 'function') {
          await Promise.resolve(win.desktopAPI.setAppIcon(finalLogo));
        } else if (typeof win?.electronAPI?.setAppIcon === 'function') {
          await Promise.resolve(win.electronAPI.setAppIcon(finalLogo));
        }
      } catch {}
      syncAppDesktopAndFaviconIcon(
        finalLogo,
        `${syncedIdentity.universityName} — ${syncedIdentity.libraryDepartmentName}`
      );

      // 6. Broadcast live sync events across all screens
      window.dispatchEvent(new CustomEvent('ulm-branding-sync', { detail: syncedIdentity }));
      window.dispatchEvent(new CustomEvent('ulm-repo-path-sync', { detail: { path: cleanPath } }));
      window.dispatchEvent(
        new CustomEvent('ulm-library-sync', {
          detail: {
            books: LibraryStorage.getBooks(),
            members: LibraryStorage.getBorrowers(),
            loans: LibraryStorage.getTransactions(),
            almaris: AlmariService.getAlmaris(),
            bookGroups: AlmariService.getGroups(),
            timestamp: Date.now(),
          },
        })
      );
      window.dispatchEvent(new CustomEvent('ulm-library-data-changed'));

      // 7. Best-effort background Master Register disk sync
      try {
        await syncMasterExcelRegister(LibraryStorage.getBooks() as any);
      } catch {}
      void syncMasterExcelToDisk(
        LibraryStorage.getBooks(),
        LibraryStorage.getBorrowers(),
        LibraryStorage.getTransactions(),
        AlmariService.getAlmaris()
      );

      notifyGlassToast({
        type: 'success',
        title: `Welcome to ${cleanUniName} Digital Library System!`,
        message: `Workspace ready with 0 demo records · Repository: ${cleanPath}`,
      });

      onConfigured?.(cleanPath, 'new_library');
      onNavigateToCatalog?.();
      onClose?.();
    } catch (err: any) {
      const msg = err?.message || 'Could not complete workstation setup.';
      setErrorMsg(msg);
      notifyGlassToast({
        type: 'danger',
        title: 'Setup Error',
        message: msg,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const NEW_STEPS: Array<{ num: NewWizardStep; label: string }> = [
    { num: 1, label: 'Storage' },
    { num: 2, label: 'University' },
    { num: 3, label: 'Logo & Sign' },
    { num: 4, label: 'Rules & Depts' },
  ];

  const RESTORE_STEPS: Array<{ num: RestoreWizardStep; label: string }> = [
    { num: 1, label: 'Storage & Sync Location' },
    { num: 2, label: 'Upload Backup (.zip)' },
  ];

  const fieldInputClass =
    'ulm-compact-control w-full h-10 px-3.5 !rounded-xl bg-white/88 border border-slate-300/90 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15 text-[13px] font-medium transition-all select-text';

  const fieldLabelClass =
    'block text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5';

  // Reusable Mandatory Storage-First Step Panel (Path A Step 1 & Path B Step 1)
  const renderStorageConfirmationPanel = (context: 'new' | 'restore') => (
    <div key={`storage-gate-${context}`} className="ulm-anim-enter space-y-4">
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
          <HardDrive className="w-4 h-4" strokeWidth={2} />
        </div>
        <div>
          <h2 className="text-[15px] font-extrabold text-slate-900 dark:text-white">
            1. Confirm Library Storage &amp; Sync Location
          </h2>
          <p className="text-[12px] text-slate-600 dark:text-slate-300/80">
            {context === 'restore'
              ? 'Choose and confirm the local folder where your restored database, Master Register, and rolling backups will live'
              : 'Select and confirm the local folder where your offline database, live Master Register, and rolling backups are saved'}
          </p>
        </div>
      </div>

      {/* Folder Path Input + Browse + Confirm Buttons (Unified 40px Height & Vertical Centering) */}
      <div className="p-4 rounded-2xl bg-white/65 dark:bg-white/[0.045] border border-slate-300/80 dark:border-white/[0.11] space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className={fieldLabelClass + ' !mb-0'}>Local Repository Folder Path</span>
          <span className="ulm-kpi-label font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Required Before Proceeding
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <input
              type="text"
              value={storageFolder}
              onChange={(e) => handleStoragePathInputChange(e.target.value)}
              placeholder={DEFAULT_STORAGE_PATH}
              aria-label="Local Repository Folder Path"
              className="w-full !h-[40px] min-h-[40px] px-3.5 !py-0 !leading-normal !rounded-xl bg-white/90 border border-slate-300/90 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/85 dark:border-white/16 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15 font-mono text-[12.5px] font-medium transition-all select-text"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="light-white"
              size="lg"
              className="!h-[40px] px-3.5 !rounded-xl text-[12.5px] font-bold"
              disabled={isSelectingFolder || isBusy}
              loading={isSelectingFolder}
              onClick={handleBrowseFolder}
            >
              <FolderOpen className="w-4 h-4 shrink-0" strokeWidth={2} />
              <span>{isSelectingFolder ? 'Opening...' : 'Browse Folder…'}</span>
            </Button>

            <Button
              type="button"
              variant={isLocationConfirmed ? 'outline' : 'default'}
              size="lg"
              disabled={!trimmedStoragePath || isBusy}
              onClick={handleConfirmCurrentFolder}
              className={
                isLocationConfirmed
                  ? '!h-[40px] px-4 !rounded-xl text-[12.5px] font-bold !bg-emerald-600 hover:!bg-emerald-500 !border-emerald-500 !text-white dark:!bg-emerald-500 dark:hover:!bg-emerald-400 dark:!border-emerald-400 dark:!text-slate-950 shadow-sm'
                  : '!h-[40px] px-4 !rounded-xl text-[12.5px] font-bold'
              }
            >
              <FolderCheck className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>{isLocationConfirmed ? 'Confirmed' : 'Confirm Folder'}</span>
            </Button>
          </div>
        </div>

        {/* Quick Standard Folder Presets */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="ulm-kpi-label text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
            Quick locations:
          </span>
          {[
            { label: 'Documents (Default)', path: DEFAULT_STORAGE_PATH },
            { label: 'Desktop Folder', path: 'Desktop\\Digital Library Data' },
            { label: 'D: Drive', path: 'D:\\Digital Library Data' },
          ].map((preset) => {
            const isSelected = trimmedStoragePath === preset.path;
            return (
              <button
                key={preset.path}
                type="button"
                onClick={() => {
                  setStorageFolder(preset.path);
                  setIsLocationConfirmed(true);
                  setFolderNotice(`Storage & Sync Location Confirmed: ${preset.path}`);
                  setErrorMsg(null);
                }}
                className={`ulm-kpi-label px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected && isLocationConfirmed
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-300'
                    : 'bg-white/65 border-slate-300/75 text-slate-600 hover:border-[#4c1d95]/50 hover:text-[#4c1d95] dark:bg-white/[0.05] dark:border-white/[0.12] dark:text-slate-300 dark:hover:border-amber-400/50 dark:hover:text-amber-300'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Dynamic 3-Tile Folder Contents Preview */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="p-3 rounded-xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] space-y-1">
          <div className="flex items-center gap-2 text-[#4c1d95] dark:text-amber-300">
            <Database className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span className="font-mono text-[12px] font-bold text-slate-900 dark:text-white truncate">
              Library.ulmlib
            </span>
          </div>
          <p className="text-[12px] text-slate-600 dark:text-slate-400">
            Offline SQLite &amp; IndexedDB snapshot
          </p>
        </div>

        <div className="p-3 rounded-xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] space-y-1">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
            <FileSpreadsheet className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span className="font-mono text-[12px] font-bold text-slate-900 dark:text-white truncate">
              {registerPrefix}_Master_Register.xlsx
            </span>
          </div>
          <p className="text-[12px] text-slate-600 dark:text-slate-400">
            Auto-synced Excel master book register
          </p>
        </div>

        <div className="p-3 rounded-xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] space-y-1">
          <div className="flex items-center gap-2 text-indigo-700 dark:text-sky-300">
            <Archive className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span className="font-mono text-[12px] font-bold text-slate-900 dark:text-white truncate">
              Backups &amp; Exports/
            </span>
          </div>
          <p className="text-[12px] text-slate-600 dark:text-slate-400">
            Rolling archive packages &amp; PDF exports
          </p>
        </div>
      </div>

      {/* Mandatory Hard-Gate Status Banner (Amber until confirmed -> Emerald Verified) */}
      {!isLocationConfirmed ? (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-amber-500/14 border border-amber-500/40 dark:bg-amber-400/12 dark:border-amber-400/35 flex items-start gap-3"
        >
          <AlertTriangle
            className="w-5 h-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5"
            strokeWidth={2}
          />
          <p className="text-[12.5px] text-amber-950 dark:text-amber-100 leading-relaxed">
            <strong className="font-bold">Action Required:</strong> Click{' '}
            <strong>Browse Folder…</strong> to pick a custom directory or click{' '}
            <strong>Confirm Folder</strong> to verify{' '}
            <span className="font-mono font-semibold break-words">
              {trimmedStoragePath || DEFAULT_STORAGE_PATH}
            </span>{' '}
            before continuing. Subsequent steps remain locked until confirmed.
          </p>
        </div>
      ) : (
        <div
          role="status"
          className="p-3.5 rounded-2xl bg-emerald-500/14 border border-emerald-500/40 dark:bg-emerald-500/15 dark:border-emerald-400/40 flex items-start gap-3"
        >
          <CheckCircle2
            className="w-5 h-5 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5"
            strokeWidth={2.2}
          />
          <p className="text-[12.5px] text-emerald-950 dark:text-emerald-100 leading-relaxed break-words">
            <strong className="font-bold">✓ Storage &amp; Sync Location Confirmed:</strong>{' '}
            <span className="font-mono font-semibold">{trimmedStoragePath}</span>
            {folderNotice && !folderNotice.includes(trimmedStoragePath) ? ` (${folderNotice})` : ''}
          </p>
        </div>
      )}
    </div>
  );

  return createPortal(
    <BackgroundGradientAnimation
      theme="auto"
      interactive={false}
      containerClassName="fixed inset-0 z-[100000] w-screen h-screen select-none"
      className="p-3 sm:p-5"
    >
      {/* Click-outside close layer when optional */}
      <div
        className="w-full h-full flex items-center justify-center"
        onClick={() => {
          if (!requiredMode && !isBusy && onClose) {
            onClose();
          }
        }}
      >
        {/* Centered 65% Frosted Crystal Glass Shell */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="ulm-glass-modal-65 w-full max-w-[760px] rounded-[26px] max-h-[92dvh] flex flex-col overflow-hidden text-slate-900 dark:text-white shadow-2xl"
        >
          {/* Hidden File Inputs — Inside modal shell with stopPropagation so programmatic .click() never hits backdrop */}
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            onClick={(e) => e.stopPropagation()}
            onChange={handleLogoFileSelected}
          />
          <input
            ref={sigInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onClick={(e) => e.stopPropagation()}
            onChange={handleSignatureFileSelected}
          />
          <input
            ref={backupInputRef}
            type="file"
            accept=".zip,.ulmpack,.json,.ulmlib"
            className="hidden"
            onClick={(e) => e.stopPropagation()}
            onChange={handleRestoreFileInputChange}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            tabIndex={-1}
            aria-hidden="true"
            style={{
              position: 'fixed',
              left: '-9999px',
              top: 0,
              width: '1px',
              height: '1px',
              opacity: 0,
              pointerEvents: 'none',
            }}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                const relPath = (files[0] as any).webkitRelativePath || '';
                const folderName = relPath.split('/')[0] || 'Digital Library Data';
                const nextPath = `Documents\\${folderName}`;
                setStorageFolder(nextPath);
                setIsLocationConfirmed(true);
                setFolderNotice(`Storage & Sync Location Confirmed: ${nextPath}`);
                setErrorMsg(null);
                notifyGlassToast({
                  type: 'success',
                  title: 'Storage Folder Linked',
                  message: `Confirmed storage path: ${nextPath}`,
                });
              } else {
                setErrorMsg(
                  'Empty folder selected in browser preview. Choose a Quick Location below or type your path above and click Confirm Folder (native Explorer supports empty folders in the Windows desktop app).'
                );
              }
              e.target.value = '';
            }}
          />
          {/* =========================================================================
              SCREEN 0: PREMIUM WELCOME GATE (TWO ANIMATED PATH CARDS)
             ========================================================================= */}
          {mode === 'welcome' && (
            <div className="relative px-6 sm:px-8 py-7 sm:py-8 overflow-y-auto custom-scrollbar space-y-6">
              {!requiredMode && onClose && (
                <div className="absolute top-4 right-4 z-10">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={isBusy}
                    onClick={onClose}
                    aria-label="Close setup wizard"
                  >
                    <X className="w-4 h-4" strokeWidth={2} />
                  </Button>
                </div>
              )}

              {/* Hero Section */}
              <div className="ulm-anim-enter flex flex-col items-center text-center space-y-3.5">
                <div className="w-14 h-14 rounded-2xl p-2 bg-[#4c1d95]/10 border border-[#4c1d95]/25 dark:bg-amber-400/15 dark:border-amber-400/35 shadow-sm flex items-center justify-center ulm-welcome-crest-float">
                  <img
                    src={activeHeaderLogo}
                    alt="Digital Library System Emblem"
                    className="w-full h-full object-contain drop-shadow-xs select-none"
                    draggable={false}
                  />
                </div>

                <div className="space-y-1.5 max-w-[540px]">
                  <h1 className="font-['Playfair_Display'] text-[24px] sm:text-[29px] font-extrabold text-slate-900 dark:text-white leading-tight text-balance">
                    Welcome to Digital Library System
                  </h1>
                  <p className="text-[13px] sm:text-[13.5px] text-slate-600 dark:text-slate-300/90 leading-relaxed">
                    Universal offline-first campus library workstation. Choose how you would like to
                    initialize your library workspace below.
                  </p>
                </div>

                {/* Capability Pills (staggered 70ms) */}
                <div
                  className="ulm-anim-enter flex flex-wrap items-center justify-center gap-2 pt-0.5"
                  style={{ animationDelay: '70ms' }}
                >
                  {[
                    'Unlimited 1M+ Catalog Engine',
                    'Offline SQLite & IndexedDB',
                    'CR80 ID & Barcode Studio',
                  ].map((label) => (
                    <span
                      key={label}
                      className="ulm-kpi-label inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold tracking-tight bg-white/75 text-slate-700 border border-slate-300/80 dark:bg-white/[0.07] dark:text-slate-200 dark:border-white/[0.14]"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </div>

              {/* Two Animated Choice Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                {/* CARD 1: START AS NEW LIBRARY */}
                <button
                  type="button"
                  onMouseMove={handleChoiceCardMouseMove}
                  onClick={handleChooseNewLibrary}
                  style={{ animationDelay: '150ms' }}
                  className="group ulm-welcome-choice-card ulm-anim-enter text-left rounded-2xl p-5 bg-white/72 hover:bg-white/88 border border-slate-300/85 hover:border-[#4c1d95]/55 dark:bg-white/[0.055] dark:hover:bg-white/[0.09] dark:border-white/[0.13] dark:hover:border-amber-400/55 shadow-sm hover:shadow-xl flex flex-col justify-between gap-5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4c1d95] dark:focus-visible:ring-amber-400"
                >
                  <div className="relative z-10 w-full space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="w-10 h-10 rounded-xl bg-[#4c1d95]/10 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/14 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0 group-hover:scale-[1.08] group-hover:-translate-y-0.5 group-hover:bg-[#4c1d95] group-hover:text-white group-hover:border-[#4c1d95] dark:group-hover:bg-amber-400 dark:group-hover:text-slate-950 dark:group-hover:border-amber-300 transition-all duration-300">
                        <BookOpen className="w-5 h-5" strokeWidth={2} />
                      </div>
                      <span className="ulm-kpi-label font-mono text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-900/[0.05] text-slate-600 border border-slate-300/70 dark:bg-white/[0.07] dark:text-slate-300 dark:border-white/[0.12] whitespace-nowrap">
                        4-Step Setup
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <h2 className="text-[16px] font-extrabold text-slate-900 dark:text-white tracking-tight whitespace-normal">
                        Start as New Library
                      </h2>
                      <p className="text-[12.5px] text-slate-600 dark:text-slate-300/85 leading-relaxed whitespace-normal break-words">
                        Configure a fresh zero-record campus workspace tailored with your institution
                        identity, official crest, signature, and circulation rules.
                      </p>
                    </div>

                    <ul className="space-y-1.5 text-[12px] text-slate-600 dark:text-slate-300/80">
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.5} />
                        <span>Confirm storage &amp; auto-sync folder first</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.5} />
                        <span>Upload crest &amp; B&amp;W authorized signature</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.5} />
                        <span>Zero demo books — clean institutional start</span>
                      </li>
                    </ul>
                  </div>

                  <div className="relative z-10 flex items-center justify-between w-full px-3 py-2.5 rounded-xl font-bold text-xs bg-[#4c1d95]/10 text-[#4c1d95] border border-[#4c1d95]/20 dark:bg-amber-400/14 dark:text-amber-200 dark:border-amber-400/25 transition-all duration-250 group-hover:bg-[#4c1d95] group-hover:text-white group-hover:border-[#4c1d95] dark:group-hover:bg-amber-400 dark:group-hover:text-slate-950 dark:group-hover:border-amber-300">
                    <span>Configure New Workspace</span>
                    <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1.5" strokeWidth={2.2} />
                  </div>
                </button>

                {/* CARD 2: RESTORE EXISTING BACKUP (.ZIP) */}
                <button
                  type="button"
                  onMouseMove={handleChoiceCardMouseMove}
                  onClick={handleChooseRestoreBackup}
                  style={{ animationDelay: '230ms' }}
                  className="group ulm-welcome-choice-card ulm-anim-enter text-left rounded-2xl p-5 bg-white/72 hover:bg-white/88 border border-slate-300/85 hover:border-[#4c1d95]/55 dark:bg-white/[0.055] dark:hover:bg-white/[0.09] dark:border-white/[0.13] dark:hover:border-amber-400/55 shadow-sm hover:shadow-xl flex flex-col justify-between gap-5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4c1d95] dark:focus-visible:ring-amber-400"
                >
                  <div className="relative z-10 w-full space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="w-10 h-10 rounded-xl bg-[#4c1d95]/10 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/14 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0 group-hover:scale-[1.08] group-hover:-translate-y-0.5 group-hover:bg-[#4c1d95] group-hover:text-white group-hover:border-[#4c1d95] dark:group-hover:bg-amber-400 dark:group-hover:text-slate-950 dark:group-hover:border-amber-300 transition-all duration-300">
                        <ArchiveRestore className="w-5 h-5" strokeWidth={2} />
                      </div>
                      <span className="ulm-kpi-label font-mono text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-900/[0.05] text-slate-600 border border-slate-300/70 dark:bg-white/[0.07] dark:text-slate-300 dark:border-white/[0.12] whitespace-nowrap">
                        2-Step Restore
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <h2 className="text-[16px] font-extrabold text-slate-900 dark:text-white tracking-tight whitespace-normal">
                        Restore Existing Backup (.zip)
                      </h2>
                      <p className="text-[12.5px] text-slate-600 dark:text-slate-300/85 leading-relaxed whitespace-normal break-words">
                        Transfer or recover an existing campus library package with SHA-256 checksum
                        verification, books, members, loans, and branding intact.
                      </p>
                    </div>

                    <ul className="space-y-1.5 text-[12px] text-slate-600 dark:text-slate-300/80">
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.5} />
                        <span>Confirm destination storage location first</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.5} />
                        <span>Supports .zip &amp; .ulmpack transfer archives</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.5} />
                        <span>Streams 100k–1M+ catalog records cleanly</span>
                      </li>
                    </ul>
                  </div>

                  <div className="relative z-10 flex items-center justify-between w-full px-3 py-2.5 rounded-xl font-bold text-xs bg-[#4c1d95]/10 text-[#4c1d95] border border-[#4c1d95]/20 dark:bg-amber-400/14 dark:text-amber-200 dark:border-amber-400/25 transition-all duration-250 group-hover:bg-[#4c1d95] group-hover:text-white group-hover:border-[#4c1d95] dark:group-hover:bg-amber-400 dark:group-hover:text-slate-950 dark:group-hover:border-amber-300">
                    <span>Restore Backup Archive</span>
                    <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1.5" strokeWidth={2.2} />
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* =========================================================================
              PATH A: START AS NEW LIBRARY (4 STEPS — STORAGE FIRST & MANDATORY)
             ========================================================================= */}
          {mode === 'new' && (
            <>
              {/* TOP HEADER (NO Top-Right Restore Shortcut) */}
              <div className="px-6 pt-5 pb-4 border-b border-slate-300/65 dark:border-white/10 shrink-0 space-y-4">
                <div className="flex items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-2xl p-1.5 bg-[#4c1d95]/10 border border-[#4c1d95]/20 dark:bg-amber-400/12 dark:border-amber-400/30 shadow-inner flex items-center justify-center shrink-0">
                      <img
                        src={activeHeaderLogo}
                        alt={universityName.trim() || 'Digital Library Emblem'}
                        className="w-full h-full object-contain drop-shadow-sm select-none"
                        draggable={false}
                      />
                    </div>
                    <div className="min-w-0">
                      <h1 className="font-['Playfair_Display'] text-[19px] sm:text-[22px] font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                        New Campus Library Setup
                      </h1>
                      <p className="text-[12px] text-slate-600 dark:text-slate-300/85 mt-0.5 leading-snug">
                        Confirm storage location first, then configure identity, branding &amp; rules
                      </p>
                    </div>
                  </div>

                  {!requiredMode && onClose && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isBusy}
                      onClick={onClose}
                      aria-label="Close setup wizard"
                    >
                      <X className="w-4 h-4" strokeWidth={2} />
                    </Button>
                  )}
                </div>

                {/* 4-STEP STEPPER (Steps 2, 3, 4 HARD-LOCKED until isLocationConfirmed) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {NEW_STEPS.map((item) => {
                    const isActive = step === item.num;
                    const isCompleted = step > item.num;
                    const isLockedByStorage = item.num > 1 && !isLocationConfirmed;
                    const isDisabled = isLockedByStorage || item.num > step;
                    return (
                      <button
                        key={item.num}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          if (!isDisabled && item.num < step) {
                            setErrorMsg(null);
                            setStep(item.num);
                          }
                        }}
                        className={`px-2.5 py-2 rounded-xl border text-left transition-all flex items-center gap-1.5 ${
                          isActive
                            ? 'border-[#4c1d95]/55 bg-[#4c1d95]/12 text-[#4c1d95] dark:border-amber-400/70 dark:bg-amber-400/15 dark:text-amber-200 shadow-xs'
                            : isCompleted
                            ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200 cursor-pointer hover:bg-emerald-500/20'
                            : 'border-slate-300/75 bg-white/55 text-slate-500 dark:border-white/[0.10] dark:bg-white/[0.035] dark:text-slate-400 cursor-not-allowed opacity-75'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                            isActive
                              ? 'bg-[#4c1d95] text-white dark:bg-amber-400 dark:text-slate-950'
                              : isCompleted
                              ? 'bg-emerald-600 text-white dark:bg-emerald-400 dark:text-slate-950'
                              : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-400'
                          }`}
                        >
                          {isCompleted ? (
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          ) : isLockedByStorage ? (
                            <Lock className="w-2.5 h-2.5" strokeWidth={2.5} />
                          ) : (
                            item.num
                          )}
                        </span>
                        <span className="text-[12px] font-bold tracking-tight truncate">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* SCROLLABLE STEP BODY */}
              <div className="px-6 py-5 overflow-y-auto flex-1 custom-scrollbar space-y-4">
                {errorMsg && (
                  <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-[12px] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-300 shrink-0 mt-0.5" strokeWidth={2} />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* STEP 1 OF 4: MANDATORY STORAGE CONFIRMATION */}
                {step === 1 && renderStorageConfirmationPanel('new')}

                {/* STEP 2 OF 4: INSTITUTION IDENTITY */}
                {step === 2 && (
                  <div key="new-step-2" className="ulm-anim-enter space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#4c1d95]/12 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4" strokeWidth={2} />
                      </div>
                      <div>
                        <h2 className="text-[15px] font-extrabold text-slate-900 dark:text-white">
                          2. Institution Identity
                        </h2>
                        <p className="text-[12px] text-slate-600 dark:text-slate-300/80">
                          Applied live across App Header, Splash Gate, CR80 ID Cards, Certificates &amp; Reports
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 p-4 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10]">
                      <div className="sm:col-span-8">
                        <span className={fieldLabelClass}>
                          University / Institution Name{' '}
                          <span className="text-rose-500 dark:text-amber-400">*</span>
                        </span>
                        <input
                          ref={uniNameInputRef}
                          type="text"
                          value={universityName}
                          onChange={(e) => handleUniversityNameChange(e.target.value)}
                          placeholder="e.g., University of Central Campus"
                          autoFocus
                          className={fieldInputClass}
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <span className={fieldLabelClass}>
                          Short Code <span className="text-rose-500 dark:text-amber-400">*</span>
                        </span>
                        <input
                          ref={shortCodeInputRef}
                          type="text"
                          maxLength={8}
                          value={shortCode}
                          onChange={(e) => handleShortCodeChange(e.target.value)}
                          placeholder="e.g., UCC"
                          className={fieldInputClass + ' font-mono uppercase tracking-widest font-bold'}
                        />
                      </div>

                      <div className="sm:col-span-6">
                        <span className={fieldLabelClass}>Library Department Name</span>
                        <input
                          type="text"
                          value={libraryDepartmentName}
                          onChange={(e) => setLibraryDepartmentName(e.target.value)}
                          placeholder="Central Campus Library"
                          className={fieldInputClass}
                        />
                      </div>

                      <div className="sm:col-span-6">
                        <span className={fieldLabelClass}>Official Library Email</span>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="library@university.edu"
                          className={fieldInputClass}
                        />
                      </div>

                      <div className="sm:col-span-7">
                        <span className={fieldLabelClass}>Campus Address</span>
                        <input
                          type="text"
                          value={campusAddress}
                          onChange={(e) => setCampusAddress(e.target.value)}
                          placeholder="Main Campus, Academic Block"
                          className={fieldInputClass}
                        />
                      </div>

                      <div className="sm:col-span-5">
                        <span className={fieldLabelClass}>Contact Phone</span>
                        <input
                          type="text"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+92-XXX-XXXXXXX"
                          className={fieldInputClass + ' font-mono'}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 3 OF 4: UNIVERSITY LOGO & AUTHORIZED SIGNATURE */}
                {step === 3 && (
                  <div key="new-step-3" className="ulm-anim-enter space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#4c1d95]/12 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                        <Sparkles className="w-4 h-4" strokeWidth={2} />
                      </div>
                      <div>
                        <h2 className="text-[15px] font-extrabold text-slate-900 dark:text-white">
                          3. University Logo &amp; Authorized Signature
                        </h2>
                        <p className="text-[12px] text-slate-600 dark:text-slate-300/80">
                          Upload your crest and a handwritten signature photo — both auto-process on-device
                        </p>
                      </div>
                    </div>

                    {/* Card A: University Crest / Logo */}
                    <div className="p-4 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-14 h-14 rounded-2xl bg-white p-1.5 border border-slate-300 dark:border-amber-400/50 shadow-sm flex items-center justify-center shrink-0">
                          <img
                            src={activeHeaderLogo}
                            alt="University Logo Preview"
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13.5px] font-bold text-slate-900 dark:text-white">
                              University Crest / Logo
                            </span>
                            {logoDataUri ? (
                              <span className="ulm-kpi-label px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35">
                                Custom Logo Active
                              </span>
                            ) : (
                              <span className="ulm-kpi-label px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                                Default Emblem
                              </span>
                            )}
                          </div>
                          <p className="text-[12px] text-slate-600 dark:text-slate-300/80 mt-0.5">
                            Auto-scaled onto a crisp 512×512 transparent PNG canvas
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          disabled={isProcessingLogo}
                          loading={isProcessingLogo}
                          onClick={() => logoInputRef.current?.click()}
                        >
                          <Upload className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>{isProcessingLogo ? 'Processing...' : 'Upload Logo'}</span>
                        </Button>
                        {logoDataUri && (
                          <Button
                            type="button"
                            variant="light-white"
                            size="sm"
                            onClick={() => setLogoDataUri(undefined)}
                          >
                            <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
                            <span>Default</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Card B: Authorized Signatory & Automatic B&W Signature */}
                    <div className="p-4 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] space-y-3.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-[#4c1d95]/12 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                            <PenTool className="w-4 h-4" strokeWidth={2} />
                          </div>
                          <div>
                            <span className="text-[13.5px] font-bold text-slate-900 dark:text-white block leading-tight">
                              Authorized Signatory &amp; B&amp;W Signature
                            </span>
                            <span className="text-[12px] text-slate-600 dark:text-slate-300/75">
                              Converts phone photos on paper into pure black ink with transparent background
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            disabled={isProcessingSig}
                            loading={isProcessingSig}
                            onClick={() => sigInputRef.current?.click()}
                          >
                            <Upload className="w-3.5 h-3.5" strokeWidth={2} />
                            <span>
                              {isProcessingSig
                                ? 'Converting...'
                                : signatureDataUri
                                ? 'Replace Photo'
                                : 'Upload Signature Photo'}
                            </span>
                          </Button>
                          {signatureDataUri && (
                            <Button
                              type="button"
                              variant="destructive-outline"
                              size="sm"
                              onClick={handleClearSignature}
                            >
                              <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                              <span>Clear</span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Signatory Role Selector + Custom Input */}
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {SIGNATORY_PRESETS.map((preset) => {
                            const active = signatoryTitle.trim().toLowerCase() === preset.toLowerCase();
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setSignatoryTitle(preset)}
                                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold border transition-all cursor-pointer ${
                                  active
                                    ? 'bg-[#4c1d95] text-white border-[#4c1d95] dark:bg-amber-400 dark:text-slate-950 dark:border-amber-300 shadow-xs'
                                    : 'bg-white/75 text-slate-700 border-slate-300/80 hover:border-[#4c1d95]/50 dark:bg-white/[0.06] dark:text-slate-200 dark:border-white/[0.12] dark:hover:border-amber-400/50'
                                }`}
                              >
                                {preset}
                              </button>
                            );
                          })}
                        </div>
                        <input
                          type="text"
                          value={signatoryTitle}
                          onChange={(e) => setSignatoryTitle(e.target.value)}
                          placeholder="Custom signatory title (e.g., Chief Librarian)"
                          className={fieldInputClass + ' h-9'}
                        />
                      </div>

                      {/* Live B&W Ink Clarity Slider + Live CR80 Footer Preview Strip */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-center">
                        <div className="md:col-span-6 p-3 rounded-xl bg-white/70 dark:bg-black/25 border border-slate-300/75 dark:border-white/[0.10] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <SlidersHorizontal
                                className="w-3.5 h-3.5 text-[#4c1d95] dark:text-amber-300 shrink-0"
                                strokeWidth={2}
                              />
                              <span className="text-[12px] font-bold text-slate-800 dark:text-slate-200 truncate">
                                B&amp;W Ink Clarity
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {sigThreshold !== 185 && (
                                <button
                                  type="button"
                                  onClick={() => handleThresholdChange(185)}
                                  className="text-[11px] font-semibold text-slate-500 hover:text-[#4c1d95] dark:text-slate-400 dark:hover:text-amber-300 cursor-pointer"
                                >
                                  Reset
                                </button>
                              )}
                              <span className="font-mono text-[12px] font-bold px-2 py-0.5 rounded-md bg-[#4c1d95]/12 text-[#4c1d95] border border-[#4c1d95]/20 dark:bg-amber-400/15 dark:text-amber-200 dark:border-amber-400/30 tabular-nums">
                                {sigThreshold}
                              </span>
                            </div>
                          </div>

                          <div className="py-0.5">
                            <input
                              type="range"
                              min={110}
                              max={235}
                              step={1}
                              aria-label="B&W Ink Clarity Threshold"
                              value={sigThreshold}
                              onChange={(e) => handleThresholdChange(Number(e.target.value))}
                              className="w-full h-2 rounded-full appearance-none cursor-pointer bg-slate-300 dark:bg-white/15 accent-[#4c1d95] dark:accent-amber-400 focus:outline-none"
                            />
                          </div>

                          <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                            <span>110 · Crisp</span>
                            <span>185 · Balanced</span>
                            <span>235 · Finer</span>
                          </div>
                        </div>

                        {/* White CR80 Footer Preview Strip */}
                        <div className="md:col-span-6">
                          <span className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
                            Live CR80 Card Footer Preview
                          </span>
                          <div className="cr80-card rounded-xl bg-[#F8FAFC] border border-slate-300 shadow-inner px-3 py-2.5 flex items-end justify-between gap-2 min-h-[78px]">
                            <div className="flex flex-col gap-1 opacity-60">
                              <div className="flex items-end gap-[1.5px] h-4">
                                {[2, 1, 3, 1, 2, 1, 2, 3, 1, 2, 1, 3, 1, 2, 2].map((w, idx) => (
                                  <div
                                    key={idx}
                                    className="bg-slate-800 h-full"
                                    style={{ width: `${w}px` }}
                                  />
                                ))}
                              </div>
                              <span className="font-mono text-[7.5px] font-bold tracking-[0.14em] text-slate-600">
                                *{resolvedShortCode}-FA26-042*
                              </span>
                            </div>

                            <div className="shrink-0 flex flex-col items-end justify-end text-right min-w-[104px]">
                              {signatureDataUri ? (
                                <img
                                  src={signatureDataUri}
                                  alt={`${signatoryTitle} signature`}
                                  className="h-7 max-w-[110px] object-contain object-right -mb-0.5 select-none pointer-events-none"
                                  style={{ filter: 'grayscale(100%) contrast(140%)' }}
                                />
                              ) : (
                                <span className="text-[8.5px] italic text-slate-400 mb-1">
                                  Signature preview
                                </span>
                              )}
                              <div className="w-full border-t border-slate-400/80 pt-0.5">
                                <div
                                  className="text-[9px] font-bold italic text-[#3B1054] leading-tight whitespace-nowrap"
                                  style={{ fontFamily: "'Cinzel', Georgia, serif" }}
                                >
                                  {signatoryTitle.trim() || 'Chief Librarian'}
                                </div>
                                <div className="text-[6.5px] font-bold uppercase tracking-[0.06em] text-slate-500 leading-tight whitespace-nowrap">
                                  ISSUING AUTHORITY · {resolvedShortCode}
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 4 OF 4: CURRENCY, BORROWING RULES & DEPARTMENTS + ZERO-RECORD CLEAN START */}
                {step === 4 && (
                  <div key="new-step-4" className="ulm-anim-enter space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#4c1d95]/12 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                        <Coins className="w-4 h-4" strokeWidth={2} />
                      </div>
                      <div>
                        <h2 className="text-[15px] font-extrabold text-slate-900 dark:text-white">
                          4. Currency, Borrowing Rules &amp; Departments
                        </h2>
                        <p className="text-[12px] text-slate-600 dark:text-slate-300/80">
                          Configure local currency, overdue fine rate, barcode prefix, shelf term &amp; campus departments
                        </p>
                      </div>
                    </div>

                    {/* Rules Row */}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-4 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10]">
                      <div>
                        <span className={fieldLabelClass}>Currency</span>
                        <select
                          value={currencyCode}
                          onChange={(e) => handleCurrencyChange(e.target.value)}
                          className={fieldInputClass + ' cursor-pointer'}
                        >
                          {CURRENCY_OPTIONS.map((c) => (
                            <option
                              key={c.code}
                              value={c.code}
                              className="bg-white text-slate-900 dark:bg-[#140B27] dark:text-white"
                            >
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <span className={fieldLabelClass}>Fine / Day ({currencySymbol})</span>
                        <input
                          type="number"
                          min={0}
                          value={finePerDay}
                          onChange={(e) => setFinePerDay(Math.max(0, Number(e.target.value) || 0))}
                          className={fieldInputClass + ' font-mono tabular-nums'}
                        />
                      </div>

                      <div>
                        <span className={fieldLabelClass}>Barcode Prefix</span>
                        <input
                          type="text"
                          maxLength={8}
                          value={barcodePrefix}
                          onChange={(e) => setBarcodePrefix(e.target.value.toUpperCase())}
                          placeholder="0092"
                          className={fieldInputClass + ' font-mono uppercase'}
                        />
                      </div>

                      <div>
                        <span className={fieldLabelClass}>Shelf Unit Term</span>
                        <select
                          value={storageUnitLabel}
                          onChange={(e) => setStorageUnitLabel(e.target.value as StorageUnitTerm)}
                          className={fieldInputClass + ' cursor-pointer'}
                        >
                          {SHELF_UNIT_TERMS.map((term) => (
                            <option
                              key={term}
                              value={term}
                              className="bg-white text-slate-900 dark:bg-[#140B27] dark:text-white"
                            >
                              {term}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Secondary RTL Script Toggle */}
                    <div className="p-3.5 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-[#4c1d95]/12 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-sky-400/15 dark:border-sky-400/30 dark:text-sky-300 flex items-center justify-center shrink-0">
                          <Languages className="w-4 h-4" strokeWidth={2} />
                        </div>
                        <div className="min-w-0">
                          <span className="text-[13px] font-bold text-slate-900 dark:text-white block">
                            Enable Secondary RTL Script Fields (Urdu / Arabic / Pashto)
                          </span>
                          <span className="text-[12px] text-slate-600 dark:text-slate-300/75 block">
                            Shows optional right-to-left book title &amp; author fields in catalog forms
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enableRtlFields}
                        aria-label="Enable Secondary RTL Script Fields"
                        onClick={() => setEnableRtlFields((prev) => !prev)}
                        className={`relative inline-flex w-[44px] h-[24px] shrink-0 items-center rounded-full border-0 transition-colors duration-200 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50 dark:focus-visible:ring-amber-400/50 ${
                          enableRtlFields
                            ? 'bg-emerald-500 shadow-[inset_0_1px_2px_rgba(0,0,0,0.18)]'
                            : 'bg-slate-300 dark:bg-white/20 shadow-[inset_0_1px_2px_rgba(15,23,42,0.14)]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none block w-[18px] h-[18px] rounded-full bg-white shadow-[0_1px_3px_rgba(15,23,42,0.3)] transition-transform duration-200 ease-out ${
                            enableRtlFields ? 'translate-x-[23px]' : 'translate-x-[3px]'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Campus Departments Chip Editor */}
                    <div className="p-4 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-300/75 dark:border-white/[0.10] space-y-3">
                      <div className="flex items-center justify-between">
                        <span className={fieldLabelClass + ' !mb-0'}>
                          Campus Departments ({departments.length})
                        </span>
                        <span className="text-[12px] text-slate-500 dark:text-slate-400">
                          Populates Enroll Borrower &amp; Catalog dropdowns
                        </span>
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newDeptInput}
                          onChange={(e) => setNewDeptInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddDepartment();
                            }
                          }}
                          placeholder="Type a department name (e.g., Electrical Engineering)..."
                          className={fieldInputClass.replace('h-10', 'h-9') + ' flex-1'}
                        />
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          onClick={handleAddDepartment}
                        >
                          <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
                          <span>Add</span>
                        </Button>
                      </div>

                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                        {departments.map((dept) => (
                          <span
                            key={dept}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-semibold bg-white/80 text-slate-800 border border-slate-300/80 dark:bg-white/[0.08] dark:text-slate-100 dark:border-white/[0.14]"
                          >
                            <span>{dept}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveDepartment(dept)}
                              aria-label={`Remove ${dept}`}
                              className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-300 transition-colors cursor-pointer"
                            >
                              <X className="w-3 h-3" strokeWidth={2} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Dynamic Emerald Zero-Record Clean Start Banner */}
                    <div className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/35 flex items-start gap-3">
                      <ShieldCheck
                        className="w-5 h-5 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5"
                        strokeWidth={2}
                      />
                      <p className="text-[12.5px] text-emerald-900 dark:text-emerald-100 leading-relaxed">
                        <strong className="text-emerald-950 dark:text-emerald-200">
                          Zero-Record Clean Start:
                        </strong>{' '}
                        Your workspace will launch with <strong>0 demo books</strong> and{' '}
                        <strong>0 demo borrowers</strong>, branded for{' '}
                        <strong className="text-slate-950 dark:text-white">{displayUniName}</strong>
                        . Syncing to{' '}
                        <span className="font-mono font-semibold text-slate-950 dark:text-white break-all">
                          {trimmedStoragePath || DEFAULT_STORAGE_PATH}
                        </span>
                        .
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* FIXED BOTTOM NAVIGATION BAR (Path A) */}
              <div className="px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
                <Button
                  type="button"
                  variant="light-white"
                  size="default"
                  disabled={isBusy}
                  onClick={handlePrevNewStep}
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={2} />
                  <span>{step === 1 ? 'Back' : 'Back'}</span>
                </Button>

                <span className="font-mono text-[12px] font-bold tracking-wider text-slate-600 dark:text-slate-300 tabular-nums">
                  Step {step} of 4
                </span>

                {step < 4 ? (
                  <Button
                    type="button"
                    variant="default"
                    size="default"
                    disabled={isBusy || (step === 1 && !isLocationConfirmed)}
                    onClick={handleNextNewStep}
                  >
                    <span>Next Step</span>
                    <ArrowRight className="w-4 h-4" strokeWidth={2} />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size="default"
                    disabled={isBusy}
                    loading={isBusy}
                    onClick={handleCompleteSetup}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={2} />
                    <span>{isBusy ? 'Launching...' : 'Complete Setup & Launch Library'}</span>
                  </Button>
                )}
              </div>
            </>
          )}

          {/* =========================================================================
              PATH B: RESTORE EXISTING BACKUP (.ZIP) (2 STEPS — STORAGE FIRST)
             ========================================================================= */}
          {mode === 'restore' && (
            <>
              {/* TOP HEADER */}
              <div className="px-6 pt-5 pb-4 border-b border-slate-300/65 dark:border-white/10 shrink-0 space-y-4">
                <div className="flex items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-2xl p-1.5 bg-[#4c1d95]/10 border border-[#4c1d95]/20 dark:bg-amber-400/12 dark:border-amber-400/30 shadow-inner flex items-center justify-center shrink-0">
                      <ArchiveRestore className="w-5 h-5 text-[#4c1d95] dark:text-amber-300" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <h1 className="font-['Playfair_Display'] text-[19px] sm:text-[22px] font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                        Restore Existing Library Backup
                      </h1>
                      <p className="text-[12px] text-slate-600 dark:text-slate-300/85 mt-0.5 leading-snug">
                        Confirm destination folder first, then upload your .zip or .ulmpack archive
                      </p>
                    </div>
                  </div>

                  {!requiredMode && onClose && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isBusy}
                      onClick={onClose}
                      aria-label="Close setup wizard"
                    >
                      <X className="w-4 h-4" strokeWidth={2} />
                    </Button>
                  )}
                </div>

                {/* 2-STEP STEPPER (Step 2 HARD-LOCKED until isLocationConfirmed) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {RESTORE_STEPS.map((item) => {
                    const isActive = restoreStep === item.num;
                    const isCompleted = restoreStep > item.num;
                    const isLockedByStorage = item.num === 2 && !isLocationConfirmed;
                    const isDisabled = isLockedByStorage || item.num > restoreStep;
                    return (
                      <button
                        key={item.num}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          if (!isDisabled && item.num < restoreStep) {
                            setErrorMsg(null);
                            setRestoreStep(item.num);
                          }
                        }}
                        className={`px-3 py-2 rounded-xl border text-left transition-all flex items-center gap-2 ${
                          isActive
                            ? 'border-[#4c1d95]/55 bg-[#4c1d95]/12 text-[#4c1d95] dark:border-amber-400/70 dark:bg-amber-400/15 dark:text-amber-200 shadow-xs'
                            : isCompleted
                            ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200 cursor-pointer hover:bg-emerald-500/20'
                            : 'border-slate-300/75 bg-white/55 text-slate-500 dark:border-white/[0.10] dark:bg-white/[0.035] dark:text-slate-400 cursor-not-allowed opacity-75'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                            isActive
                              ? 'bg-[#4c1d95] text-white dark:bg-amber-400 dark:text-slate-950'
                              : isCompleted
                              ? 'bg-emerald-600 text-white dark:bg-emerald-400 dark:text-slate-950'
                              : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-400'
                          }`}
                        >
                          {isCompleted ? (
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          ) : isLockedByStorage ? (
                            <Lock className="w-2.5 h-2.5" strokeWidth={2.5} />
                          ) : (
                            item.num
                          )}
                        </span>
                        <span className="text-[12px] font-bold tracking-tight truncate">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* SCROLLABLE STEP BODY (Path B) */}
              <div className="px-6 py-5 overflow-y-auto flex-1 custom-scrollbar space-y-4">
                {errorMsg && (
                  <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-[12px] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-300 shrink-0 mt-0.5" strokeWidth={2} />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* STEP 1 OF 2: MANDATORY STORAGE CONFIRMATION */}
                {restoreStep === 1 && renderStorageConfirmationPanel('restore')}

                {/* STEP 2 OF 2: UPLOAD & RESTORE BACKUP ARCHIVE (.ZIP / .ULMPACK) */}
                {restoreStep === 2 && (
                  <div key="restore-step-2" className="ulm-anim-enter space-y-4">
                    {/* Confirmed Destination Storage Banner */}
                    <div className="p-3.5 rounded-2xl bg-emerald-500/14 border border-emerald-500/40 dark:bg-emerald-500/15 dark:border-emerald-400/40 flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CheckCircle2
                          className="w-5 h-5 text-emerald-700 dark:text-emerald-300 shrink-0"
                          strokeWidth={2.2}
                        />
                        <p className="text-[12.5px] text-emerald-950 dark:text-emerald-100 leading-snug break-all">
                          <strong className="font-bold">✓ Destination Storage Confirmed:</strong>{' '}
                          <span className="font-mono font-semibold">
                            {trimmedStoragePath || DEFAULT_STORAGE_PATH}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setErrorMsg(null);
                          setRestoreStep(1);
                        }}
                        className="text-[12px] font-bold text-[#4c1d95] hover:underline dark:text-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Change
                      </button>
                    </div>

                    {/* Drag-and-Drop & Click-to-Browse Dropzone */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (!isBusy) backupInputRef.current?.click();
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
                          e.preventDefault();
                          backupInputRef.current?.click();
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!isDraggingZip) setIsDraggingZip(true);
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setIsDraggingZip(false);
                      }}
                      onDrop={handleRestoreDrop}
                      className={`rounded-2xl border-2 border-dashed p-7 sm:p-9 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4c1d95] dark:focus-visible:ring-amber-400 ${
                        isDraggingZip
                          ? 'border-[#4c1d95] bg-[#4c1d95]/12 dark:border-amber-400 dark:bg-amber-400/12 scale-[1.01]'
                          : 'border-slate-300/90 hover:border-[#4c1d95]/65 bg-white/62 hover:bg-white/80 dark:border-white/20 dark:hover:border-amber-400/65 dark:bg-white/[0.04] dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="w-14 h-14 rounded-2xl bg-[#4c1d95]/10 border border-[#4c1d95]/20 text-[#4c1d95] dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shadow-xs">
                        <FileArchive className="w-7 h-7" strokeWidth={1.8} />
                      </div>

                      <div className="space-y-1 max-w-[460px]">
                        <h3 className="text-[16px] font-extrabold text-slate-900 dark:text-white">
                          {isDraggingZip
                            ? 'Drop your Backup Archive to Start Restore'
                            : 'Drop Backup Archive (.zip / .ulmpack) Here'}
                        </h3>
                        <p className="text-[12.5px] text-slate-600 dark:text-slate-300/85">
                          Or click anywhere in this box to browse your computer or USB drive. Restore
                          launches immediately with live progress and integrity validation.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        {[
                          'SHA-256 Integrity Check',
                          'Books, Members, Loans & Branding',
                          '100k–1M+ Ready',
                        ].map((tag) => (
                          <span
                            key={tag}
                            className="ulm-kpi-label inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/80 text-slate-700 border border-slate-300/80 dark:bg-white/[0.08] dark:text-slate-200 dark:border-white/[0.14]"
                          >
                            <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.2} />
                            <span>{tag}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* FIXED BOTTOM NAVIGATION BAR (Path B) */}
              <div className="px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
                <Button
                  type="button"
                  variant="light-white"
                  size="default"
                  disabled={isBusy}
                  onClick={handlePrevRestoreStep}
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={2} />
                  <span>Back</span>
                </Button>

                <span className="font-mono text-[12px] font-bold tracking-wider text-slate-600 dark:text-slate-300 tabular-nums">
                  Step {restoreStep} of 2
                </span>

                {restoreStep === 1 ? (
                  <Button
                    type="button"
                    variant="default"
                    size="default"
                    disabled={!isLocationConfirmed || isBusy}
                    onClick={handleNextRestoreStep}
                  >
                    <span>Continue to Upload Backup (.zip)</span>
                    <ArrowRight className="w-4 h-4" strokeWidth={2} />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size="default"
                    disabled={isBusy}
                    loading={isBusy}
                    onClick={() => backupInputRef.current?.click()}
                  >
                    <Upload className="w-4 h-4 shrink-0" strokeWidth={2} />
                    <span>{isBusy ? 'Restoring...' : 'Select Backup (.zip)'}</span>
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Top-Layer z-[120000] Animated Gradient Restore Overlay */}
      <GradientOperationOverlay
        visible={Boolean(restoreOverlay?.visible)}
        variant="default"
        title="Restoring Library Backup..."
        doneTitle="Backup Restored Successfully"
        filename={restoreOverlay?.filename}
        stage={restoreOverlay?.stage}
        pct={restoreOverlay?.pct ?? 0}
        startedAt={restoreOverlay?.startedAt ?? Date.now()}
        recordCounterText={restoreOverlay?.recordCounterText}
      />
    </BackgroundGradientAnimation>,
    document.body
  );
};
