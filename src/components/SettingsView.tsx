import React, { useState, useEffect, Suspense } from 'react';
import { 
  Settings, 
  Save, 
  RotateCcw, 
  HardDrive, 
  Volume2, 
  CheckCircle2, 
  Building2, 
  Download,
  FolderOpen,
  Check,
  Sparkles,
  Copy,
  ArrowRightLeft,
  ShieldCheck,
  Folder,
  Trash2,
  Barcode,
  FileSpreadsheet,
  Archive,
  RefreshCw,
  AlertCircle,
  Info,
  Package,
  ShieldAlert,
  Layers,
  Library,
  FileCode,
  Palette,
  PenTool,
  Upload,
  Lock
} from 'lucide-react';
import { Button } from './ui/cnippet-button';
import { TwinOrbit } from './ui/twin-orbit';
import { CoreSystemDocService } from '../services/coreSystemDocService';
import { SystemSettings, LinkedSheetInfo } from '../types/library';
import { LibraryStorage } from '../services/storage';
import { BarcodeService } from '../services/barcodeService';
import { LibraryDataFilesService } from '../services/libraryDataFilesService';
import { UsbBackupService } from '../services/usbBackupService';
import { BookSheetService } from '../services/bookSheetService';
import { LibraryFolderService } from '../services/libraryFolderService';
import { RealStorageService, StorageStatus } from '../services/realStorageService';
import { ResetToZeroService, UndoResetMeta } from '../services/resetToZeroService';
import { ResetToZeroModal } from './modals/ResetToZeroModal';
import { AdminPinModal } from './modals/AdminPinModal';
import { getLocalTodayIso, hashAdminPin, verifyAdminPin } from '../utils/circulationRules';
import { syncMasterExcelRegister, downloadMasterExcelRegister } from '../services/libraryStorageAndMigration';
import { syncAppDesktopAndFaviconIcon } from '../constants/ulmOfficialAssets';
const ButtonAuditPanel = React.lazy(() =>
  import('./ui/ButtonAuditPanel').then((m) => ({ default: m.ButtonAuditPanel }))
);
import { LiquidPillOverlay } from './ui/liquid-pill-physics';
import { GroupsSettingsTab } from './settings/GroupsSettingsTab';
import { AlmarisSettingsTab } from './settings/AlmarisSettingsTab';
import { AppearanceSettingsTab } from './settings/AppearanceSettingsTab';
import { UniversityProfileTab } from './settings/UniversityProfileTab';
import {
  DEFAULT_UNIVERSITY_EMBLEM_DATA_URI,
  getSanitizedShortCode,
  normalizeUniversityLogoFile,
  sanitizeShortCode,
  saveInstitutionalIdentity,
} from '../utils/themeTransition';
import {
  processSignatureToBlackAndWhite,
  readSignatureFileAsDataUrl,
} from '../utils/signatureProcessor';
import { AlmariService } from '../services/almariService';
import { syncMasterExcelToDisk } from '../services/masterExcelSync';
import {
  isDesktopRuntime,
  getRepoPath,
  openRepoFolder,
  checkDiskFile,
  saveRepoDirHandle,
  changeLibraryLocationDetailed,
} from '../services/desktopBridge';
import { idbDelete, idbSet } from '../services/indexedDbStorage';
import { notifyGlassToast } from './ui/LiquidGlassToast';
import { GradientOperationOverlay } from './ui/GradientOperationOverlay';
import {
  UnlimitedStorageDriver,
  MAX_IN_MEMORY_RECORDS_THRESHOLD,
  UNLIMITED_PAGE_SIZE,
} from '../services/unlimitedStorageDriver';
import { reconcileBooksWithLoans } from '../services/storage';
import type { Book } from '../types/library';

interface SettingsViewProps {
  settings: SystemSettings;
  onUpdateSettings: (newSettings: SystemSettings) => void;
  onResetDemoData: () => void;
  onClearDemoData?: () => void;
  onResetToZeroComplete?: () => void;
  onPlayBootAnimation?: () => void;
  onOpenStorageModal?: () => void;
  onOpenWelcomeModal?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onResetDemoData,
  onClearDemoData,
  onResetToZeroComplete,
  onPlayBootAnimation,
  onOpenStorageModal,
  onOpenWelcomeModal,
}) => {
  const [formData, setFormData] = useState<SystemSettings>({ ...settings });
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [institutionalSaved, setInstitutionalSaved] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'university' | 'branding' | 'hardware' | 'groups' | 'almaris'>('university');
  const [settingsNavAnimTick, setSettingsNavAnimTick] = useState(1);
  const settingsNavRef = React.useRef<HTMLElement | null>(null);
  const settingsNavItemRefs = React.useRef<Record<string, HTMLElement | null>>({});
  const [taxonomyTick, setTaxonomyTick] = useState(0);
  const folderInputRef = React.useRef<HTMLInputElement | null>(null);
  const brandingLogoInputRef = React.useRef<HTMLInputElement | null>(null);
  const brandingSigInputRef = React.useRef<HTMLInputElement | null>(null);
  const [isProcessingBrandingSig, setIsProcessingBrandingSig] = useState(false);

  // Admin PIN management & Reset-to-Zero security gate
  const [pinCurrent, setPinCurrent] = useState('');
  const [pinNew, setPinNew] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinStatusMsg, setPinStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showResetPinGate, setShowResetPinGate] = useState(false);

  // Keep formData synchronized when settings prop updates externally (e.g., backup restore or reset)
  useEffect(() => {
    setFormData({ ...settings });
  }, [settings]);

  // Restore Backup (.zip) Animated Gradient Overlay (z-[120000])
  const [restoreOverlay, setRestoreOverlay] = useState<{
    visible: boolean;
    pct: number;
    stage: string;
    startedAt: number;
    filename: string;
    recordCounterText?: string;
  } | null>(null);

  const handleSaveAdminPin = async () => {
    setPinStatusMsg(null);
    const hasExisting = Boolean(formData.admin_pin_hash);
    if (hasExisting) {
      const ok = await verifyAdminPin(pinCurrent.trim(), formData.admin_pin_hash);
      if (!ok) {
        setPinStatusMsg({ type: 'err', text: 'Current Admin PIN is incorrect.' });
        return;
      }
    }
    const cleanNew = pinNew.trim();
    if (!/^\d{4,8}$/.test(cleanNew)) {
      setPinStatusMsg({ type: 'err', text: 'New PIN must be 4 to 8 digits.' });
      return;
    }
    if (cleanNew !== pinConfirm.trim()) {
      setPinStatusMsg({ type: 'err', text: 'New PIN and confirmation do not match.' });
      return;
    }
    const hashed = await hashAdminPin(cleanNew);
    const updated: SystemSettings = { ...formData, admin_pin_hash: hashed };
    setFormData(updated);
    LibraryStorage.saveSettings(updated);
    onUpdateSettings(updated);
    setPinCurrent('');
    setPinNew('');
    setPinConfirm('');
    setPinStatusMsg({ type: 'ok', text: hasExisting ? 'Admin PIN updated successfully.' : 'Admin Security PIN enabled.' });
    notifyGlassToast({
      type: 'success',
      title: 'Admin Security PIN Active',
      message: 'Destructive actions, fine waivers, and quota overrides now require PIN verification.',
    });
  };

  const handleRemoveAdminPin = async () => {
    setPinStatusMsg(null);
    if (formData.admin_pin_hash) {
      const ok = await verifyAdminPin(pinCurrent.trim(), formData.admin_pin_hash);
      if (!ok) {
        setPinStatusMsg({ type: 'err', text: 'Enter your current Admin PIN first to disable PIN protection.' });
        return;
      }
    }
    const updated: SystemSettings = { ...formData, admin_pin_hash: undefined };
    setFormData(updated);
    LibraryStorage.saveSettings(updated);
    onUpdateSettings(updated);
    setPinCurrent('');
    setPinNew('');
    setPinConfirm('');
    setPinStatusMsg({ type: 'ok', text: 'Admin Security PIN removed.' });
    notifyGlassToast({
      type: 'info',
      title: 'Admin PIN Removed',
      message: 'Workstation PIN security gate has been disabled.',
    });
  };

  const handleSelectSettingsSection = (section: 'university' | 'branding' | 'hardware' | 'groups' | 'almaris') => {
    setSettingsSection(section);
    setSettingsNavAnimTick((t) => t + 1);
  };

  useEffect(() => {
    const syncTaxonomyCounts = () => setTaxonomyTick((t) => t + 1);
    window.addEventListener('ulm-library-sync', syncTaxonomyCounts);
    window.addEventListener('ulm-library-data-changed', syncTaxonomyCounts);
    return () => {
      window.removeEventListener('ulm-library-sync', syncTaxonomyCounts);
      window.removeEventListener('ulm-library-data-changed', syncTaxonomyCounts);
    };
  }, []);

  const bookGroups = React.useMemo(() => AlmariService.getGroups(), [taxonomyTick]);
  const almaris = React.useMemo(() => AlmariService.getAlmaris(), [taxonomyTick]);

  useEffect(() => {
    const el = folderInputRef.current;
    if (el) {
      (el as any).webkitdirectory = true;
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  // Barcode & Transfer Actions State
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [backfillMessage, setBackfillMessage] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [showButtonAudit, setShowButtonAudit] = useState(false);

  const [desktopRepoPath, setDesktopRepoPath] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem('ulm_library_repo_path_v1');
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    const loc = LibraryStorage.getStorageLocation();
    return loc.folderPath && loc.folderPath.trim() ? loc.folderPath.trim() : null;
  });
  const storageConfig = LibraryStorage.getStorageLocation();
  const effectiveFolderPath = desktopRepoPath || storageConfig.folderPath || 'Documents\\Digital Library Data';
  const currentDbPath = effectiveFolderPath
    ? `${effectiveFolderPath}\\Library.ulmlib`
    : (formData.db_path || 'Documents\\Digital Library Data\\Library.ulmlib');

  const [realStorageStatus, setRealStorageStatus] = useState<StorageStatus | null>(null);
  const [isCheckingLibraryFile, setIsCheckingLibraryFile] = useState<boolean>(false);
  const [quickCheckInfo, setQuickCheckInfo] = useState<{
    open: boolean;
    passed: boolean;
    message: string;
    journalMode: string;
    synchronous: string;
    foreignKeys: boolean;
    fileSizeBytes: number;
    lastSaved: string | null;
    booksCount: number;
    borrowersCount: number;
    loansCount: number;
  } | null>(null);
  const [isChangingLocation, setIsChangingLocation] = useState<boolean>(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  const refreshRealStorageStatus = async () => {
    try {
      const st = await RealStorageService.getStatus();
      setRealStorageStatus(st);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refreshRealStorageStatus();
    const hasSavedRepoPath = (() => {
      try {
        return Boolean(localStorage.getItem('ulm_library_repo_path_v1')?.trim());
      } catch {
        return false;
      }
    })();
    if (isDesktopRuntime() && !hasSavedRepoPath) {
      getRepoPath()
        .then((p) => {
          if (p && p.trim()) setDesktopRepoPath(p.trim());
        })
        .catch(() => {});
    }

    const onRepoPathSync = (ev: Event) => {
      const nextPath = (ev as CustomEvent<{ path?: string }>).detail?.path;
      if (typeof nextPath === 'string' && nextPath.trim()) {
        setDesktopRepoPath(nextPath.trim());
      } else {
        try {
          const saved = localStorage.getItem('ulm_library_repo_path_v1');
          if (saved && saved.trim()) setDesktopRepoPath(saved.trim());
        } catch {}
      }
    };

    const onStorageSync = (ev: StorageEvent) => {
      if (ev.key === 'ulm_library_repo_path_v1' && ev.newValue && ev.newValue.trim()) {
        setDesktopRepoPath(ev.newValue.trim());
      }
    };

    window.addEventListener('ulm-repo-path-sync', onRepoPathSync);
    window.addEventListener('storage', onStorageSync);
    return () => {
      window.removeEventListener('ulm-repo-path-sync', onRepoPathSync);
      window.removeEventListener('storage', onStorageSync);
    };
  }, []);

  const applySelectedLocationPath = async (selectedPath: string, noticeSuffix?: string) => {
    const cleanPath = (selectedPath || '').trim() || 'Documents\\Digital Library Data';
    setDesktopRepoPath(cleanPath);
    try {
      localStorage.setItem('ulm_library_repo_path_v1', cleanPath);
      const loc = LibraryStorage.getStorageLocation();
      LibraryStorage.saveStorageLocation({
        ...loc,
        folderPath: cleanPath,
        isConfigured: true,
      });
      const updatedSettings: SystemSettings = {
        ...formData,
        db_path: `${cleanPath}\\Library.ulmlib`,
      };
      setFormData(updatedSettings);
      LibraryStorage.saveSettings(updatedSettings);
      onUpdateSettings(updatedSettings);
    } catch {}
    window.dispatchEvent(new CustomEvent('ulm-repo-path-sync', { detail: { path: cleanPath } }));
    await syncMasterExcelToDisk(
      LibraryStorage.getBooks(),
      LibraryStorage.getBorrowers(),
      LibraryStorage.getTransactions(),
      AlmariService.getAlmaris()
    ).catch(() => {});
    setLocationNotice(
      noticeSuffix
        ? `Path updated · ${cleanPath} ${noticeSuffix}`
        : `Path updated · ${cleanPath}`
    );
    await refreshRealStorageStatus();
    notifyGlassToast({
      type: 'success',
      title: 'Repository Folder Updated',
      message: noticeSuffix
        ? `Library storage moved to ${cleanPath} (${noticeSuffix.replace(/^·\s*/, '')}).`
        : `Library storage moved to ${cleanPath}`,
      meta: cleanPath,
    });
    setTimeout(() => setLocationNotice(null), 5000);
  };

  // Desktop-first Change Library Location handler (WebView2 / .exe bridge first; browser fallback second)
  const handleChangeLibraryLocation = async () => {
    const win = window as any;
    const hasDesktopHost = Boolean(
      win.desktopAPI || win.electronAPI || win.chrome?.webview || isDesktopRuntime()
    );

    // 1. Windows Desktop .exe (C# WPF + WebView2 / Electron) — NEVER call showDirectoryPicker here
    if (hasDesktopHost) {
      setIsChangingLocation(true);
      try {
        const result = await changeLibraryLocationDetailed();
        if (result.cancelled || result.canceled) {
          return;
        }
        if (result.ok && result.path) {
          await applySelectedLocationPath(result.path);
          await handleCheckLibraryFile();
          return;
        }
        notifyGlassToast({
          type: 'danger',
          title: 'Change Location Failed',
          message: result.error || 'Could not change library folder location.',
        });
      } catch (err: any) {
        notifyGlassToast({
          type: 'danger',
          title: 'Change Location Failed',
          message: err?.message || 'Could not change library folder location.',
        });
      } finally {
        setIsChangingLocation(false);
      }
      return;
    }

    if (win.ulmLibraryApi?.selectCustomDataFolder) {
      setIsChangingLocation(true);
      try {
        const res = await Promise.resolve(win.ulmLibraryApi.selectCustomDataFolder());
        if (res?.canceled || res?.cancelled) return;
        if (res && res.activeDataDir) {
          await applySelectedLocationPath(res.activeDataDir);
          await handleCheckLibraryFile();
        } else {
          notifyGlassToast({
            type: 'danger',
            title: 'Change Location Failed',
            message: res?.error || 'Could not change library folder location.',
          });
        }
      } catch (err: any) {
        notifyGlassToast({
          type: 'danger',
          title: 'Change Location Failed',
          message: err?.message || 'Could not change library folder location.',
        });
      } finally {
        setIsChangingLocation(false);
      }
      return;
    }

    // 2. Normal Standalone Web Browser (NOT inside desktop WebView2 and NOT inside a cross-origin iframe)
    let isInIframe = true;
    try {
      isInIframe = window.self !== window.top;
    } catch {
      isInIframe = true;
    }
    if (!isInIframe && typeof win.showDirectoryPicker === 'function') {
      setIsChangingLocation(true);
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
        if (dirHandle?.name) {
          await idbSet('ulm_repo_dir_handle', dirHandle).catch(() => {});
          await saveRepoDirHandle(dirHandle).catch(() => {});
          await applySelectedLocationPath(`Documents\\${dirHandle.name}`, '· Master Excel synced');
          await handleCheckLibraryFile();
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          notifyGlassToast({
            type: 'danger',
            title: 'Change Location Failed',
            message: err?.message || 'Could not change library folder location.',
          });
        }
      } finally {
        setIsChangingLocation(false);
      }
      return;
    }

    // 3. Browser Preview Iframe / Fallback: trigger DOM-attached <input type="file" webkitdirectory />
    const el = folderInputRef.current;
    if (el) {
      (el as any).webkitdirectory = true;
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
      el.value = '';
      el.click();
    } else if (onOpenStorageModal) {
      onOpenStorageModal();
    }
  };

  const handleCheckLibraryFile = async () => {
    setIsCheckingLibraryFile(true);
    try {
      const st = await RealStorageService.getStatus();
      setRealStorageStatus(st);
      const bCount = LibraryStorage.getBooks().length;
      const mCount = LibraryStorage.getBorrowers().length;
      const lCount = LibraryStorage.getTransactions().length;

      let diskFileInfo: { exists: boolean; sizeBytes: number; lastModified: string | null; fullPath?: string } | null = null;
      if (isDesktopRuntime()) {
        diskFileInfo = await checkDiskFile('Library.ulmlib');
      }

      const resolvedSize = diskFileInfo?.exists ? diskFileInfo.sizeBytes : st.fileSizeBytes;
      const resolvedLastSaved = diskFileInfo?.exists ? diskFileInfo.lastModified : st.lastSavedIso;
      const resolvedMessage = diskFileInfo
        ? diskFileInfo.exists
          ? `${st.quickCheckMessage} — Verified on disk (${diskFileInfo.fullPath || currentDbPath})`
          : `${st.quickCheckMessage} — Desktop repository file ready for initial sync`
        : st.quickCheckMessage;

      setQuickCheckInfo({
        open: true,
        passed: st.quickCheckOk,
        message: resolvedMessage,
        journalMode: st.journalMode,
        synchronous: 'FULL',
        foreignKeys: true,
        fileSizeBytes: resolvedSize,
        lastSaved: resolvedLastSaved,
        booksCount: bCount,
        borrowersCount: mCount,
        loansCount: lCount,
      });
    } catch (err: any) {
      setQuickCheckInfo({
        open: true,
        passed: false,
        message: `Quick check error: ${err.message}`,
        journalMode: 'UNKNOWN',
        synchronous: 'UNKNOWN',
        foreignKeys: false,
        fileSizeBytes: 0,
        lastSaved: null,
        booksCount: 0,
        borrowersCount: 0,
        loansCount: 0,
      });
    } finally {
      setIsCheckingLibraryFile(false);
    }
  };

  const [isExportingPackage, setIsExportingPackage] = useState(false);
  const [isBackingUpNow, setIsBackingUpNow] = useState(false);
  const [isRefreshingDataFiles, setIsRefreshingDataFiles] = useState(false);
  const [packageNotice, setPackageNotice] = useState<string | null>(null);
  const packageInputRef = React.useRef<HTMLInputElement>(null);

  // Reset to Zero & Undo State
  const [isResetToZeroModalOpen, setIsResetToZeroModalOpen] = useState(false);
  const [undoAvailability, setUndoAvailability] = useState(() => ResetToZeroService.getUndoAvailability());
  const [isUndoingReset, setIsUndoingReset] = useState(false);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);

  const refreshUndoState = () => {
    setUndoAvailability(ResetToZeroService.getUndoAvailability());
  };

  const handleUndoResetFromSettings = async () => {
    setIsUndoingReset(true);
    setUndoNotice('Restoring previous catalog snapshot...');
    try {
      const res = await ResetToZeroService.undoReset((pct, stage) => {
        setUndoNotice(`${stage} (${pct}%)`);
      });
      if (res.success) {
        setUndoNotice(res.message);
        refreshUndoState();
        notifyGlassToast({
          type: 'info',
          title: 'Catalog Snapshot Restored',
          message: res.message,
        });
        setTimeout(() => {
          window.location.reload();
        }, 1200);
      } else {
        setUndoNotice(`Undo failed: ${res.message}`);
        notifyGlassToast({
          type: 'danger',
          title: 'Undo Reset Failed',
          message: res.message,
        });
      }
    } catch (err: any) {
      setUndoNotice(`Undo failed: ${err.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Undo Reset Failed',
        message: err.message,
      });
    } finally {
      setIsUndoingReset(false);
    }
  };

  const folderStatus = LibraryFolderService.getFolderStatus();

  useEffect(() => {
    setFormData({ ...settings });
  }, [settings]);

  const [copiedCoreDoc, setCopiedCoreDoc] = useState(false);

  const handleCopyPath = async () => {
    try {
      const pathToCopy = isDesktopRuntime()
        ? `${await getRepoPath()}\\Library.ulmlib`
        : currentDbPath;
      await navigator.clipboard.writeText(pathToCopy);
      setCopiedPath(true);
      notifyGlassToast({
        type: 'info',
        title: 'Database Path Copied',
        message: 'Copied storage file path to clipboard.',
        meta: pathToCopy,
      });
      setTimeout(() => setCopiedPath(false), 2000);
    } catch {
      // Fallback when clipboard permissions are unavailable
    }
  };

  const handleCopyCoreDoc = async () => {
    const ok = await CoreSystemDocService.copyToClipboard();
    if (ok) {
      setCopiedCoreDoc(true);
      notifyGlassToast({
        type: 'info',
        title: 'System Doc Copied',
        message: 'Core system documentation copied to clipboard.',
      });
      setTimeout(() => setCopiedCoreDoc(false), 2500);
    }
  };

  const handleDownloadCoreDoc = () => {
    CoreSystemDocService.downloadMarkdownFile();
    notifyGlassToast({
      type: 'info',
      title: 'Documentation Downloaded',
      message: 'Saved core system documentation markdown file.',
    });
  };

  const handleOpenFolder = async () => {
    const targetFolder = effectiveFolderPath || 'Documents\\Digital Library Data';
    if (isDesktopRuntime()) {
      const opened = await openRepoFolder(targetFolder);
      if (opened) {
        setMoveNotice(`Opened Windows Explorer at "${targetFolder}"`);
        notifyGlassToast({
          type: 'info',
          title: 'Library Folder Opened',
          message: 'Opened repository folder in Windows Explorer.',
          meta: targetFolder,
        });
        setTimeout(() => setMoveNotice(null), 4000);
        return;
      }
    }
    setMoveNotice(`Library Folder: "${targetFolder}" (contains Library.ulmlib, Book Sheet, Data Files, Backups)`);
    notifyGlassToast({
      type: 'info',
      title: 'Repository Folder Path',
      message: 'Contains Library.ulmlib, Book Sheet, Data Files, and Backups.',
      meta: targetFolder,
    });
    setTimeout(() => setMoveNotice(null), 4000);
  };

  const handleExportLibraryPackage = async () => {
    setIsExportingPackage(true);
    setPackageNotice('Building transfer package (.ulmpack) with database, book sheet, data files, and images...');
    try {
      const res = await UsbBackupService.exportLibraryPackage((pct, stage) => {
        setPackageNotice(`Exporting Package (${pct}%): ${stage}`);
      });
      if (res.success) {
        setPackageNotice(`Package exported successfully: ${res.filename}`);
        notifyGlassToast({
          type: 'success',
          title: 'Transfer Package Exported',
          message: 'Packaged database, book sheet, data files, and assets.',
          meta: res.filename,
        });
      } else {
        setPackageNotice(`Export notice: ${res.message}`);
        notifyGlassToast({
          type: 'warning',
          title: 'Package Export Notice',
          message: res.message,
        });
      }
    } catch (e: any) {
      setPackageNotice(`Export failed: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Package Export Failed',
        message: e.message,
      });
    } finally {
      setIsExportingPackage(false);
      setTimeout(() => setPackageNotice(null), 4000);
    }
  };

  const handleOpenLibraryPackage = async (file: File) => {
    const startedAt = Date.now();
    const displayFilename = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    setPackageNotice('Validating package manifest and SHA-256 signatures...');
    setRestoreOverlay({
      visible: true,
      pct: 3,
      stage: 'Reading backup archive from disk...',
      startedAt,
      filename: displayFilename,
    });

    // Yield one animation frame so the animated gradient overlay paints BEFORE heavy ZIP/SHA-256 work
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 50));
    });

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      setRestoreOverlay((prev) =>
        prev ? { ...prev, pct: 8, stage: 'Validating backup manifest and SHA-256 signatures...' } : prev
      );
      const val = await UsbBackupService.validateBackupZip(bytes);
      if (!val.valid) {
        setPackageNotice(`Invalid package: ${val.errors.join(' | ')}`);
        notifyGlassToast({
          type: 'danger',
          title: 'Invalid Backup Package',
          message: val.errors.join(' | '),
          meta: file.name,
        });
        return;
      }
      const res = await UsbBackupService.importFromUsb(bytes, 'REPLACE', (pct, stage) => {
        setPackageNotice(`${stage} (${pct}%)`);
        const countMatch = stage.match(/\(([0-9,]+(?:\s*\/\s*[0-9,]+)?)\)/);
        setRestoreOverlay((prev) =>
          prev
            ? {
                ...prev,
                pct: Math.max(prev.pct, Math.min(97, pct)),
                stage,
                recordCounterText: countMatch ? `${countMatch[1]} books` : prev.recordCounterText,
              }
            : prev
        );
      });
      if (res.success) {
        const freshStats = await UnlimitedStorageDriver.refreshStats().catch(() =>
          UnlimitedStorageDriver.getStats().catch(() => null)
        );
        const freshTotal = Math.max(freshStats?.totalBooks || 0, res.booksImported || 0);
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
          await LibraryFolderService.saveDatabaseFile();
          await LibraryFolderService.refreshDataFiles(true);
          syncBooks = reconcileBooksWithLoans(await LibraryStorage.loadAllBooksFromDb(), activeLoans);
        }

        const verifiedTotal = Math.max(freshTotal, syncBooks.length);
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
                stage: `Restored ${verifiedTotal.toLocaleString()} books & ${res.membersImported.toLocaleString()} members`,
                recordCounterText: `${verifiedTotal.toLocaleString()} books`,
              }
            : prev
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 400));

        setPackageNotice(res.message);
        notifyGlassToast({
          type: 'success',
          title: 'Backup Package Restored',
          message: res.message,
          meta: file.name,
        });
      } else {
        setPackageNotice(res.message);
        notifyGlassToast({
          type: 'danger',
          title: 'Package Restore Notice',
          message: res.message,
          meta: file.name,
        });
      }
    } catch (e: any) {
      setPackageNotice(`Package restore failed: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Package Restore Failed',
        message: e.message,
        meta: file.name,
      });
    } finally {
      setRestoreOverlay(null);
      setTimeout(() => setPackageNotice(null), 5000);
    }
  };

  const handleBackupNow = async () => {
    setIsBackingUpNow(true);
    try {
      await LibraryFolderService.createAutoBackup();
      setPackageNotice('Saved safety backup to Backups\\ subfolder (maintaining up to 14 rolling backups).');
      notifyGlassToast({
        type: 'success',
        title: 'Safety Backup Saved',
        message: 'Created rolling snapshot in Backups\\ subfolder.',
      });
    } catch (e: any) {
      setPackageNotice(`Backup notice: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Safety Backup Failed',
        message: e.message,
      });
    } finally {
      setIsBackingUpNow(false);
      setTimeout(() => setPackageNotice(null), 4000);
    }
  };

  const handleRefreshDataFilesNow = async () => {
    setIsRefreshingDataFiles(true);
    try {
      const res = await LibraryFolderService.refreshDataFiles(true);
      setPackageNotice(res.message);
      notifyGlassToast({
        type: 'info',
        title: 'Data Files Refreshed',
        message: res.message,
      });
    } catch (e: any) {
      setPackageNotice(`Data files refresh error: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Data Files Refresh Failed',
        message: e.message,
      });
    } finally {
      setIsRefreshingDataFiles(false);
      setTimeout(() => setPackageNotice(null), 4000);
    }
  };

  const handleMoveData = () => {
    if (onOpenStorageModal) {
      onOpenStorageModal();
    }
  };

  const handleSwitchDatabase = () => {
    if (onOpenStorageModal) {
      onOpenStorageModal();
    }
  };

  const handleBrandingSignatureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsProcessingBrandingSig(true);
    try {
      const rawDataUrl = await readSignatureFileAsDataUrl(file);
      const processedPng = await processSignatureToBlackAndWhite(rawDataUrl, 185);
      void idbSet('ulm_raw_signature_upload_v1', rawDataUrl).catch(() => {});
      const shortCode = sanitizeShortCode(formData.short_code, formData.university_name);
      const updated: SystemSettings = {
        ...formData,
        short_code: shortCode,
        signatory_signature_data_uri: processedPng,
      };
      setFormData(updated);
      saveInstitutionalIdentity(
        {
          universityName: updated.university_name,
          shortCode,
          libraryDepartmentName: updated.library_name || updated.library_department_name,
          campusAddress: updated.campus_address,
          phone: updated.phone,
          email: updated.email,
          signatoryTitle: updated.signatory_title || 'Chief Librarian',
          signatory_signature_data_uri: processedPng,
          customLogoDataUri: updated.custom_logo_data_uri || updated.customLogoDataUri || undefined,
          customCrestUrl: updated.custom_logo_data_uri || updated.customLogoDataUri || null,
        },
        false
      );
      LibraryStorage.saveSettings(updated);
      onUpdateSettings(updated);
      notifyGlassToast({
        type: 'success',
        title: 'B&W Signature Synced',
        message: 'Transparent Black & White signatory signature applied to CR80 ID Cards & PDFs.',
      });
    } catch (err: any) {
      notifyGlassToast({
        type: 'danger',
        title: 'Signature Upload Failed',
        message: err?.message || 'Could not process the selected signature file.',
      });
    } finally {
      setIsProcessingBrandingSig(false);
    }
  };

  const handleRemoveBrandingSignature = () => {
    void idbDelete('ulm_raw_signature_upload_v1').catch(() => {});
    const updated: SystemSettings = {
      ...formData,
      signatory_signature_data_uri: undefined,
    };
    setFormData(updated);
    saveInstitutionalIdentity(
      {
        signatory_signature_data_uri: undefined,
      },
      false
    );
    LibraryStorage.saveSettings(updated);
    onUpdateSettings(updated);
    notifyGlassToast({
      type: 'info',
      title: 'Signature Removed',
      message: 'Authorized signatory signature cleared from CR80 cards and certificates.',
    });
  };

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSaving(true);
    const shortCode = sanitizeShortCode(formData.short_code, formData.university_name);
    const updated: SystemSettings = {
      ...formData,
      short_code: shortCode,
      library_department_name: formData.library_name || formData.library_department_name,
    };
    LibraryStorage.saveSettings(updated);
    const syncedIdentity = saveInstitutionalIdentity({
      universityName: updated.university_name,
      shortCode,
      libraryDepartmentName: updated.library_name,
      campusAddress: updated.campus_address,
      phone: updated.phone,
      email: updated.email,
      signatoryTitle: updated.signatory_title || 'Chief Librarian',
      signatory_signature_data_uri: updated.signatory_signature_data_uri,
      contactPhone: updated.phone,
      circulationEmail: updated.email,
      workstationNodeId: updated.station_id,
      customLogoDataUri: updated.custom_logo_data_uri || updated.customLogoDataUri || undefined,
      customCrestUrl: updated.custom_logo_data_uri || updated.customLogoDataUri || null,
    });
    if (typeof document !== 'undefined') {
      document.title = `${syncedIdentity.universityName} — ${syncedIdentity.libraryDepartmentName}`;
    }
    onUpdateSettings(updated);
    notifyGlassToast({
      type: 'success',
      title: 'Preferences & Branding Saved',
      message: 'Workstation appearance, scaling, and institutional identity synchronized.',
      meta: `${syncedIdentity.universityName} · Node ${updated.station_id || 'LMS-WIN-01'}`,
    });
    setTimeout(() => {
      setIsSaving(false);
      setIsSaved(true);
      setSaveSuccess(true);
      setInstitutionalSaved(true);
      setTimeout(() => {
        setIsSaved(false);
        setSaveSuccess(false);
        setInstitutionalSaved(false);
      }, 2600);
    }, 150);
  };

  const handleBackupDatabase = () => {
    const backupObj = {
      timestamp: new Date().toISOString(),
      station: formData.station_id,
      books: LibraryStorage.getBooks(),
      borrowers: LibraryStorage.getBorrowers(),
      transactions: LibraryStorage.getTransactions(),
      history: LibraryStorage.getHistory(),
      settings: formData,
    };
    const jsonStr = JSON.stringify(backupObj, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const prefix = getSanitizedShortCode();
    const fileName = `${prefix}_LMS_Database_Snapshot_${getLocalTodayIso()}.json`;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    notifyGlassToast({
      type: 'success',
      title: 'Database Snapshot Saved',
      message: 'Exported complete JSON library database snapshot.',
      meta: fileName,
    });
  };

  const handleBackfillBarcodes = async () => {
    setIsBackfilling(true);
    setBackfillMessage('Starting automatic barcode backfill...');
    try {
      const res = await BarcodeService.backfillMissingBarcodes((pct, stage) => {
        setBackfillMessage(`${stage} (${pct}%)`);
      });
      if (res.success) {
        setBackfillMessage(`Backfill complete: ${res.backfilledCount} volumes assigned institutional barcodes.`);
        notifyGlassToast({
          type: 'info',
          title: 'Barcode Backfill Complete',
          message: `${res.backfilledCount} volumes assigned institutional 0092 barcodes.`,
        });
      } else {
        setBackfillMessage(`Notice: ${res.message}`);
        notifyGlassToast({
          type: 'warning',
          title: 'Barcode Backfill Notice',
          message: res.message,
        });
      }
    } catch (e: any) {
      setBackfillMessage(`Error: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Barcode Backfill Failed',
        message: e.message,
      });
    } finally {
      setIsBackfilling(false);
      setTimeout(() => setBackfillMessage(null), 5000);
    }
  };

  const handleDownloadLibraryData = async () => {
    try {
      const res = await LibraryDataFilesService.downloadLibraryDataXlsx();
      setMoveNotice(res.message);
      notifyGlassToast({
        type: res.format === 'csv_fallback' ? 'warning' : 'success',
        title: res.format === 'csv_fallback' ? 'Exported Full Lossless CSV' : 'Library Workbook Exported',
        message: res.message,
        meta: res.filename,
      });
      setTimeout(() => setMoveNotice(null), 5000);
    } catch (e: any) {
      setMoveNotice(`Failed to export LibraryData.xlsx: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'Workbook Export Failed',
        message: e.message,
      });
      setTimeout(() => setMoveNotice(null), 3500);
    }
  };

  const handleExportZipArchive = async () => {
    setIsExportingZip(true);
    try {
      const res = await UsbBackupService.exportToUsb((pct, stage) => {
        setMoveNotice(`Packaging Transfer ZIP (${pct}%): ${stage}`);
      });
      if (res.success) {
        setMoveNotice(res.message || `ZIP Transfer Archive saved successfully (${res.filename}).`);
        notifyGlassToast({
          type: 'success',
          title: 'ZIP Archive Exported',
          message: res.message || 'Saved full portable library transfer archive.',
          meta: res.filename,
        });
      } else {
        setMoveNotice(res.message);
        notifyGlassToast({
          type: 'warning',
          title: 'ZIP Export Notice',
          message: res.message,
        });
      }
    } catch (e: any) {
      setMoveNotice(`Failed: ${e.message}`);
      notifyGlassToast({
        type: 'danger',
        title: 'ZIP Export Failed',
        message: e.message,
      });
    } finally {
      setIsExportingZip(false);
      setTimeout(() => setMoveNotice(null), 4000);
    }
  };

  return (
    <div className="w-full h-auto min-h-0 flex flex-col gap-4 bg-fluent-matrix px-4 sm:px-6 lg:px-8 pt-4 pb-12 overflow-visible">
      {/* Visually-Hidden Universal Windows File Explorer Folder Picker (sr-only avoids display:none iframe blocks) */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            const relPath = (files[0] as any).webkitRelativePath || '';
            const folderName = relPath.split('/')[0] || 'ULM Library Data';
            void applySelectedLocationPath(`Documents\\${folderName}`);
          } else {
            setLocationNotice('Selected folder has no files yet. Choose a folder with files or open the desktop app to mount an empty folder.');
            setTimeout(() => setLocationNotice(null), 5000);
          }
          e.target.value = '';
        }}
      />
      <div className="max-w-[1920px] w-full mx-auto space-y-5">

        {/* 1. Clean Minimal Top Header Banner — Frosted Crystal Shell */}
        <div className="ulm-preserve-glass rounded-[26px] px-6 py-4 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.08] dark:via-white/[0.035] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_10px_28px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_10px_28px_rgba(0,0,0,0.28)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
              <Settings className="w-[18px] h-[18px] stroke-[1.9]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-['Plus_Jakarta_Sans'] text-[18px] font-bold text-slate-900 dark:text-white tracking-tight leading-tight">
                System Settings
              </h2>
              <p className="text-[12.5px] text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                Manage workstation appearance, institutional branding, storage, and catalog taxonomy.
              </p>
            </div>
          </div>

          {settingsSection !== 'university' && (
            <Button
              type="button"
              variant={isSaved ? 'secondary' : 'default'}
              size="default"
              onClick={handleSave}
              disabled={isSaving}
              className="whitespace-nowrap shrink-0"
            >
              {isSaving ? (
                <>
                  <TwinOrbit size="xs" variant="inherit" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : isSaved ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" strokeWidth={2.5} />
                  <span>Saved</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" strokeWidth={2} />
                  <span>Save Preferences</span>
                </>
              )}
            </Button>
          )}
        </div>

        {/* Developer & QA Button Audit Panel (DEV builds only, lazy-loaded) */}
        {import.meta.env.DEV && showButtonAudit && (
          <Suspense fallback={null}>
            <ButtonAuditPanel onClose={() => setShowButtonAudit(false)} />
          </Suspense>
        )}

        {/* 2. Executive 2-Column Settings Architecture */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">

          {/* A. Left Category Navigation Rail */}
          <aside className="lg:col-span-3 lg:sticky lg:top-4">
            <nav
              ref={settingsNavRef}
              aria-label="Settings Categories"
              className="relative isolate overflow-hidden ulm-preserve-glass rounded-[22px] p-3 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-1.5"
            >
              <LiquidPillOverlay
                containerRef={settingsNavRef}
                itemRefs={settingsNavItemRefs}
                activeKey={settingsSection}
                axis="y"
                variant="sidebar-pill"
                roundedClass="rounded-2xl"
                triggerTick={settingsNavAnimTick}
              />

              {/* Category 0: University Profile & Rules (Universal White-Label Config) */}
              <button
                type="button"
                ref={(el) => {
                  settingsNavItemRefs.current['university'] = el;
                }}
                onClick={() => handleSelectSettingsSection('university')}
                data-liquid-active={settingsSection === 'university' ? 'true' : undefined}
                className={`group relative z-10 w-full px-3.5 py-3 !rounded-2xl text-left flex items-center gap-3 transition-colors duration-150 cursor-pointer border border-transparent ${
                  settingsSection === 'university'
                    ? '!text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                {settingsSection === 'university' && (
                  <span className="!absolute left-0 top-2 bottom-2 w-[3px] bg-[#FFD147] rounded-r-full pointer-events-none" />
                )}
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    settingsSection === 'university'
                      ? 'bg-white/92 text-violet-800 border-white/60 shadow-2xs dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                      : 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10'
                  }`}
                >
                  <span
                    className="ulm-nv-ico"
                    key={settingsSection === 'university' ? settingsNavAnimTick : 0}
                    data-fx={settingsSection === 'university' ? 'pop' : undefined}
                  >
                    <Building2 className="w-4 h-4 stroke-[1.9]" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-['Plus_Jakarta_Sans'] text-[13px] font-bold leading-tight truncate ${
                      settingsSection === 'university' ? '!text-white' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    University Profile &amp; Rules
                  </div>
                  <div
                    className={`text-[11px] leading-snug truncate mt-0.5 ${
                      settingsSection === 'university' ? '!text-purple-100/90' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Logo, currency, fines &amp; roles
                  </div>
                </div>
              </button>

              {/* Category 1: Appearance & Branding */}
              <button
                type="button"
                ref={(el) => {
                  settingsNavItemRefs.current['branding'] = el;
                }}
                onClick={() => handleSelectSettingsSection('branding')}
                data-liquid-active={settingsSection === 'branding' ? 'true' : undefined}
                className={`group relative z-10 w-full px-3.5 py-3 !rounded-2xl text-left flex items-center gap-3 transition-colors duration-150 cursor-pointer border border-transparent ${
                  settingsSection === 'branding'
                    ? '!text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                {settingsSection === 'branding' && (
                  <span className="!absolute left-0 top-2 bottom-2 w-[3px] bg-[#FFD147] rounded-r-full pointer-events-none" />
                )}
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    settingsSection === 'branding'
                      ? 'bg-white/92 text-violet-800 border-white/60 shadow-2xs dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                      : 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10'
                  }`}
                >
                  <span
                    className="ulm-nv-ico"
                    key={settingsSection === 'branding' ? settingsNavAnimTick : 0}
                    data-fx={settingsSection === 'branding' ? 'pop' : undefined}
                  >
                    <Palette className="w-4 h-4 stroke-[1.9]" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-['Plus_Jakarta_Sans'] text-[13px] font-bold leading-tight truncate ${
                      settingsSection === 'branding' ? '!text-white' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    Appearance &amp; Branding
                  </div>
                  <div
                    className={`text-[11px] leading-snug truncate mt-0.5 ${
                      settingsSection === 'branding' ? '!text-purple-100/90' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Theme, scaling, logo &amp; header
                  </div>
                </div>
              </button>

              {/* Category 2: Scanner & Storage */}
              <button
                type="button"
                ref={(el) => {
                  settingsNavItemRefs.current['hardware'] = el;
                }}
                onClick={() => handleSelectSettingsSection('hardware')}
                data-liquid-active={settingsSection === 'hardware' ? 'true' : undefined}
                className={`group relative z-10 w-full px-3.5 py-3 !rounded-2xl text-left flex items-center gap-3 transition-colors duration-150 cursor-pointer border border-transparent ${
                  settingsSection === 'hardware'
                    ? '!text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                {settingsSection === 'hardware' && (
                  <span className="!absolute left-0 top-2 bottom-2 w-[3px] bg-[#FFD147] rounded-r-full pointer-events-none" />
                )}
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    settingsSection === 'hardware'
                      ? 'bg-white/92 text-violet-800 border-white/60 shadow-2xs dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                      : 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10'
                  }`}
                >
                  <span
                    className="ulm-nv-ico"
                    key={settingsSection === 'hardware' ? settingsNavAnimTick : 0}
                    data-fx={settingsSection === 'hardware' ? 'hop' : undefined}
                  >
                    <HardDrive className="w-4 h-4 stroke-[1.9]" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-['Plus_Jakarta_Sans'] text-[13px] font-bold leading-tight truncate ${
                      settingsSection === 'hardware' ? '!text-white' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    Scanner &amp; Storage
                  </div>
                  <div
                    className={`text-[11px] leading-snug truncate mt-0.5 ${
                      settingsSection === 'hardware' ? '!text-purple-100/90' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Barcode node, folder &amp; reset
                  </div>
                </div>
              </button>

              {/* Category 3: Book Groups (گروپس) */}
              <button
                type="button"
                ref={(el) => {
                  settingsNavItemRefs.current['groups'] = el;
                }}
                onClick={() => handleSelectSettingsSection('groups')}
                data-liquid-active={settingsSection === 'groups' ? 'true' : undefined}
                className={`group relative z-10 w-full px-3.5 py-3 !rounded-2xl text-left flex items-center gap-3 transition-colors duration-150 cursor-pointer border border-transparent ${
                  settingsSection === 'groups'
                    ? '!text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                {settingsSection === 'groups' && (
                  <span className="!absolute left-0 top-2 bottom-2 w-[3px] bg-[#FFD147] rounded-r-full pointer-events-none" />
                )}
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    settingsSection === 'groups'
                      ? 'bg-white/92 text-violet-800 border-white/60 shadow-2xs dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                      : 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10'
                  }`}
                >
                  <span
                    className="ulm-nv-ico"
                    key={settingsSection === 'groups' ? settingsNavAnimTick : 0}
                    data-fx={settingsSection === 'groups' ? 'wave' : undefined}
                  >
                    <Layers className="w-4 h-4 stroke-[1.9]" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-['Plus_Jakarta_Sans'] text-[13px] font-bold leading-tight truncate ${
                      settingsSection === 'groups' ? '!text-white' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    Book Groups (گروپس)
                  </div>
                  <div
                    className={`text-[11px] leading-snug truncate mt-0.5 tabular-nums ${
                      settingsSection === 'groups' ? '!text-purple-100/90' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {bookGroups.length} classification groups
                  </div>
                </div>
              </button>

              {/* Category 4: Almaris & Shelves (الماریاں) */}
              <button
                type="button"
                ref={(el) => {
                  settingsNavItemRefs.current['almaris'] = el;
                }}
                onClick={() => handleSelectSettingsSection('almaris')}
                data-liquid-active={settingsSection === 'almaris' ? 'true' : undefined}
                className={`group relative z-10 w-full px-3.5 py-3 !rounded-2xl text-left flex items-center gap-3 transition-colors duration-150 cursor-pointer border border-transparent ${
                  settingsSection === 'almaris'
                    ? '!text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                {settingsSection === 'almaris' && (
                  <span className="!absolute left-0 top-2 bottom-2 w-[3px] bg-[#FFD147] rounded-r-full pointer-events-none" />
                )}
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    settingsSection === 'almaris'
                      ? 'bg-white/92 text-violet-800 border-white/60 shadow-2xs dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                      : 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10'
                  }`}
                >
                  <span
                    className="ulm-nv-ico"
                    key={settingsSection === 'almaris' ? settingsNavAnimTick : 0}
                    data-fx={settingsSection === 'almaris' ? 'spin' : undefined}
                  >
                    <Archive className="w-4 h-4 stroke-[1.9]" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-['Plus_Jakarta_Sans'] text-[13px] font-bold leading-tight truncate ${
                      settingsSection === 'almaris' ? '!text-white' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    Almaris &amp; Shelves (الماریاں)
                  </div>
                  <div
                    className={`text-[11px] leading-snug truncate mt-0.5 tabular-nums ${
                      settingsSection === 'almaris' ? '!text-purple-100/90' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {almaris.length} physical cupboards
                  </div>
                </div>
              </button>
            </nav>
          </aside>

          {/* B. Right Focused Content Pane */}
          <div key={settingsSection} className="ulm-page-enter lg:col-span-9 space-y-5 min-w-0">

            {/* SECTION 0: Universal University Profile & Rules */}
            {settingsSection === 'university' && (
              <UniversityProfileTab
                settings={formData}
                onSaveSettings={(nextSettings) => {
                  setFormData(nextSettings);
                  onUpdateSettings(nextSettings);
                }}
                onToast={(message, tone) => {
                  notifyGlassToast({
                    type: tone === 'error' ? 'danger' : tone === 'info' ? 'info' : 'success',
                    title: tone === 'error' ? 'Configuration Error' : 'Universal Settings Updated',
                    message,
                  });
                }}
              />
            )}

            {/* SECTION 1: Appearance & Branding */}
            {settingsSection === 'branding' && (
              <form onSubmit={handleSave} className="space-y-5">
                {/* Panel 1 — Appearance, Display Scaling & Universal University Logo */}
                <div className="ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)]">
                  <AppearanceSettingsTab />

                  {/* Universal White-Label University Logo Row */}
                  <div className="border-t border-slate-200/70 dark:border-white/[0.09] pt-5 mt-5 flex flex-wrap items-center justify-between gap-4">
                    <input
                      ref={brandingLogoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const dataUri = await normalizeUniversityLogoFile(file);
                          const updated: SystemSettings = {
                            ...formData,
                            customLogoDataUri: dataUri,
                            custom_logo_data_uri: dataUri,
                          };
                          setFormData(updated);
                          LibraryStorage.saveSettings(updated);
                          saveInstitutionalIdentity({
                            customLogoDataUri: dataUri,
                            customCrestUrl: dataUri,
                          });
                          onUpdateSettings(updated);
                          syncAppDesktopAndFaviconIcon(dataUri);
                          notifyGlassToast({
                            type: 'success',
                            title: 'University Logo Updated',
                            message: 'Custom university logo applied live across Splash, Header, CR80 ID Cards, Watermarks, and PDFs.',
                            meta: file.name,
                          });
                          setSaveSuccess(true);
                          setInstitutionalSaved(true);
                          setTimeout(() => {
                            setSaveSuccess(false);
                            setInstitutionalSaved(false);
                          }, 2600);
                        } catch (err) {
                          notifyGlassToast({
                            type: 'danger',
                            title: 'Logo Upload Failed',
                            message: err instanceof Error ? err.message : 'Unable to load the selected image.',
                          });
                        }
                      }}
                    />

                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="relative shrink-0 w-12 h-12 rounded-xl p-1.5 bg-white/90 dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/15 flex items-center justify-center shadow-2xs">
                        <img
                          src={formData.customLogoDataUri || DEFAULT_UNIVERSITY_EMBLEM_DATA_URI}
                          alt={formData.university_name || 'University Library Management System'}
                          width={44}
                          height={44}
                          className="w-9 h-9 object-contain select-none"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-['Plus_Jakarta_Sans'] text-[13.5px] font-bold text-slate-900 dark:text-white truncate">
                            {formData.university_name || 'University Library Management System'}
                          </h4>
                          {formData.customLogoDataUri ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 font-['JetBrains_Mono'] ulm-kpi-label text-[10px] font-bold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
                              <span className="w-1.5 h-1.5 rounded-[2px] bg-emerald-500 shrink-0" />
                              CUSTOM UNIVERSITY LOGO
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-violet-600/10 border border-violet-600/20 font-['JetBrains_Mono'] ulm-kpi-label text-[10px] font-bold uppercase tracking-[0.06em] text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
                              <span className="w-1.5 h-1.5 rounded-[2px] bg-violet-600 dark:bg-amber-400 shrink-0" />
                              DEFAULT EMBLEM
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          Synced live across Splash Gate, App Header, CR80 ID Cards, Watermarks, Reports &amp; Exports.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <Button
                        type="button"
                        variant="light-white"
                        size="lg"
                        onClick={() => brandingLogoInputRef.current?.click()}
                        className="h-10 whitespace-nowrap"
                      >
                        <Upload className="w-4 h-4 shrink-0" strokeWidth={2} />
                        <span>Upload University Logo</span>
                      </Button>

                      {formData.customLogoDataUri && (
                        <Button
                          type="button"
                          variant="light-white"
                          size="lg"
                          onClick={() => {
                            const updated: SystemSettings = {
                              ...formData,
                              customLogoDataUri: undefined,
                              custom_logo_data_uri: undefined,
                            };
                            setFormData(updated);
                            LibraryStorage.saveSettings(updated);
                            saveInstitutionalIdentity({ customLogoDataUri: undefined, customCrestUrl: null });
                            onUpdateSettings(updated);
                            syncAppDesktopAndFaviconIcon(DEFAULT_UNIVERSITY_EMBLEM_DATA_URI);
                            notifyGlassToast({
                              type: 'success',
                              title: 'University Logo Reset',
                              message: 'Restored neutral default academic emblem across the application.',
                            });
                            setSaveSuccess(true);
                            setInstitutionalSaved(true);
                            setTimeout(() => {
                              setSaveSuccess(false);
                              setInstitutionalSaved(false);
                            }, 2600);
                          }}
                          className="h-10 whitespace-nowrap"
                        >
                          <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={2} />
                          <span>Reset to Default Emblem</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Panel 2 — Institutional Identity & Header Details */}
                <div className="ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-5">
                  <div className="flex items-center gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.09]">
                    <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
                      <Building2 className="w-[18px] h-[18px] stroke-[1.9]" />
                    </div>
                    <div>
                      <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                        Institutional Identity &amp; Header Details
                      </h3>
                      <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                        University name, short code, library sub-header, and live contact credentials.
                      </p>
                    </div>
                  </div>

                  {/* Spacious 2-Column Form Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="ulm-kpi-label text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        University / Institution Name <span className="text-amber-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={formData.university_name}
                        onChange={(e) => setFormData({ ...formData, university_name: e.target.value })}
                        placeholder="e.g. Central Campus University"
                        className="ulm-compact-control w-full h-10 py-0 px-3.5 !rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] leading-normal focus:border-amber-500/60 outline-none transition-colors"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="col-span-2">
                        <label className="ulm-kpi-label text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                          Library Department <span className="text-amber-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={formData.library_name}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              library_name: e.target.value,
                              library_department_name: e.target.value,
                            })
                          }
                          placeholder="e.g. Central Campus Library"
                          className="ulm-compact-control w-full h-10 py-0 px-3.5 !rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] leading-normal focus:border-amber-500/60 outline-none transition-colors"
                        />
                      </div>
                      <div>
                        <label className="ulm-kpi-label text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                          Short Code
                        </label>
                        <input
                          type="text"
                          maxLength={8}
                          value={formData.short_code || ''}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              short_code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
                            })
                          }
                          placeholder="UCL"
                          className="ulm-compact-control font-mono uppercase w-full h-10 py-0 px-3 !rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] leading-normal focus:border-amber-500/60 outline-none transition-colors"
                        />
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="ulm-kpi-label text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Campus Physical Address
                      </label>
                      <input
                        type="text"
                        value={formData.campus_address}
                        onChange={(e) => setFormData({ ...formData, campus_address: e.target.value })}
                        placeholder="e.g. Main Campus, Academic Block"
                        className="ulm-compact-control w-full h-10 py-0 px-3.5 !rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] leading-normal focus:border-amber-500/60 outline-none transition-colors"
                      />
                    </div>

                    <div>
                      <label className="ulm-kpi-label text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Official Contact Phone
                      </label>
                      <input
                        type="text"
                        value={formData.phone}
                        onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                        placeholder="e.g. +92-969-510015"
                        className="ulm-compact-control font-mono w-full h-10 py-0 px-3.5 !rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] leading-normal focus:border-amber-500/60 outline-none transition-colors"
                      />
                    </div>

                    <div>
                      <label className="ulm-kpi-label text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Official Circulation Email
                      </label>
                      <input
                        type="email"
                        value={formData.email}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        placeholder="e.g. library@university.edu"
                        className="ulm-compact-control font-mono w-full h-10 py-0 px-3.5 !rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] leading-normal focus:border-amber-500/60 outline-none transition-colors"
                      />
                    </div>

                    <div className="sm:col-span-2 p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.10] bg-white/65 dark:bg-white/[0.03] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                      <input
                        ref={brandingSigInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleBrandingSignatureUpload}
                      />
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300 mt-0.5">
                          <PenTool className="w-[18px] h-[18px] stroke-[1.9]" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                              Authorized Signatory &amp; B&amp;W Signature
                            </span>
                            {formData.signatory_signature_data_uri && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-['JetBrains_Mono'] ulm-kpi-label text-[10px] font-bold uppercase tracking-[0.06em] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                <span className="w-1.5 h-1.5 rounded-[2px] bg-emerald-500 shrink-0" />
                                B&amp;W Active
                              </span>
                            )}
                          </div>
                          <input
                            type="text"
                            value={formData.signatory_title || ''}
                            onChange={(e) => setFormData({ ...formData, signatory_title: e.target.value })}
                            placeholder="e.g. Chief Librarian / Head of Library"
                            className="mt-2 ulm-compact-control w-full max-w-sm h-10 py-0 px-3.5 !rounded-xl bg-white/90 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] focus:border-violet-600 dark:focus:border-amber-400/70 outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {formData.signatory_signature_data_uri && (
                          <div className="h-10 px-2.5 py-1 rounded-xl bg-[#F8FAFC] border border-slate-300/80 flex flex-col justify-center items-end">
                            <img
                              src={formData.signatory_signature_data_uri}
                              alt="Signatory signature"
                              className="h-6 max-w-[84px] object-contain object-right"
                              style={{ filter: 'grayscale(100%) contrast(140%)' }}
                            />
                            <div className="w-full border-t border-slate-400/70 mt-0.5" />
                          </div>
                        )}
                        <Button
                          type="button"
                          variant="light-white"
                          size="lg"
                          disabled={isProcessingBrandingSig}
                          onClick={() => brandingSigInputRef.current?.click()}
                          className="h-10 whitespace-nowrap"
                        >
                          <Upload className="w-4 h-4 shrink-0" strokeWidth={2} />
                          <span>{isProcessingBrandingSig ? 'Processing...' : formData.signatory_signature_data_uri ? 'Replace Signature' : 'Upload Signature'}</span>
                        </Button>
                        {formData.signatory_signature_data_uri && (
                          <Button
                            type="button"
                            variant="destructive-outline"
                            size="icon"
                            onClick={handleRemoveBrandingSignature}
                            className="h-10 w-10"
                            title="Remove Signature"
                            aria-label="Remove Signature"
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={2} />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Sleek Live Title Bar & Header Preview Strip */}
                  <div className="px-4 py-3 rounded-xl border border-slate-200/80 dark:border-white/[0.10] bg-white/60 dark:bg-white/[0.035] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10.5px] font-['JetBrains_Mono'] uppercase tracking-wider text-violet-800 dark:text-amber-300 font-semibold">
                      Live Title Bar &amp; Header Preview
                    </span>
                    <div className="flex items-center gap-2 text-[12.5px] text-slate-900 dark:text-white truncate">
                      <span className="font-bold font-cinzel tracking-wide text-slate-900 dark:text-white truncate">
                        {formData.university_name.trim() || 'University Library Management System'}
                      </span>
                      <span className="text-violet-500 dark:text-amber-400 font-sans">|</span>
                      <span className="text-slate-700 dark:text-amber-300 font-cinzel text-[11.5px] truncate">
                        {formData.library_name.trim() || 'Central Campus Library'}
                      </span>
                    </div>
                  </div>

                  {/* Apply Details Footer */}
                  <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.09] flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                      Synchronize headers &amp; title bars live across workstation.
                    </span>

                    <div className="flex items-center gap-2.5">
                      {institutionalSaved && (
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 px-3 py-1 rounded-lg border border-emerald-500/30">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Synchronized</span>
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="default"
                        size="lg"
                        onClick={handleSave}
                        className="h-10 whitespace-nowrap"
                      >
                        <Check className="w-4 h-4" strokeWidth={2} />
                        <span>Apply Details to App</span>
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {/* SECTION 2: Scanner & Storage */}
            {settingsSection === 'hardware' && (
              <form onSubmit={handleSave} className="space-y-5">
                {/* Panel 1 — Barcode Scanner & Peripherals */}
                <div className="ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-5">
                  <div className="flex items-center gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.09]">
                    <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
                      <Volume2 className="w-[18px] h-[18px] stroke-[1.9]" />
                    </div>
                    <div>
                      <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                        Barcode Scanner &amp; Peripherals
                      </h3>
                      <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                        Hardware audio triggers, auto-submission, and workstation node tagging.
                      </p>
                    </div>
                  </div>

                  {/* 2-Column Toggle Tiles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <label className="!flex !mb-0 items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200/80 dark:border-white/[0.10] bg-white/65 dark:bg-white/[0.035] hover:border-amber-500/40 transition-colors cursor-pointer">
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-bold text-slate-900 dark:text-white truncate">Hardware Audio Feedback</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">Chirp on barcode detection</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={formData.scanner_sound}
                        onChange={(e) => setFormData({ ...formData, scanner_sound: e.target.checked })}
                        className="w-4 h-4 rounded accent-amber-500 cursor-pointer shrink-0"
                      />
                    </label>

                    <label className="!flex !mb-0 items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200/80 dark:border-white/[0.10] bg-white/65 dark:bg-white/[0.035] hover:border-amber-500/40 transition-colors cursor-pointer">
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-bold text-slate-900 dark:text-white truncate">Auto-Submit Scan</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">Execute on 13-digit EAN</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={formData.auto_submit_scan}
                        onChange={(e) => setFormData({ ...formData, auto_submit_scan: e.target.checked })}
                        className="w-4 h-4 rounded accent-amber-500 cursor-pointer shrink-0"
                      />
                    </label>
                  </div>

                  {/* 2x2 Workstation Inputs */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Workstation Node ID
                      </label>
                      <input
                        type="text"
                        value={formData.station_id}
                        onChange={(e) => setFormData({ ...formData, station_id: e.target.value })}
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] font-['JetBrains_Mono'] text-slate-900 dark:text-white text-[12.5px] focus:border-amber-500/60 outline-none transition-colors"
                      />
                    </div>

                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Windows Title Bar Badge
                      </label>
                      <div className="px-3.5 h-10 rounded-xl border border-slate-200/85 dark:border-white/[0.12] text-[11.5px] font-['JetBrains_Mono'] bg-white/60 dark:bg-white/[0.035] text-slate-600 dark:text-slate-400 flex items-center justify-between gap-2">
                        <span className="truncate">Top bar node:</span>
                        <span className="rounded-lg px-2.5 py-1 bg-amber-500/12 border border-amber-400/35 font-['JetBrains_Mono'] ulm-kpi-label text-[11px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                          {formData.station_id}
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Institutional Barcode Prefix
                      </label>
                      <input
                        type="text"
                        maxLength={6}
                        value={formData.barcode_prefix || getSanitizedShortCode() || 'LIB'}
                        onChange={(e) => {
                          const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
                          setFormData({ ...formData, barcode_prefix: clean });
                        }}
                        placeholder={getSanitizedShortCode() || 'LIB'}
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] font-['JetBrains_Mono'] text-slate-900 dark:text-amber-300 font-bold text-[12.5px] focus:border-amber-500/60 outline-none transition-colors uppercase"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Format: <span className="font-['JetBrains_Mono'] text-slate-800 dark:text-white">{formData.barcode_prefix || getSanitizedShortCode() || 'LIB'}-00123</span>
                      </p>
                    </div>

                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        First Accession Number
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={formData.first_accession_number || 1}
                        onChange={(e) => {
                          const num = parseInt(e.target.value, 10);
                          setFormData({ ...formData, first_accession_number: isNaN(num) || num < 1 ? 1 : num });
                        }}
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] font-['JetBrains_Mono'] tabular-nums text-slate-900 dark:text-amber-300 font-bold text-[12.5px] focus:border-amber-500/60 outline-none transition-colors"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Starting catalog sequence number.
                      </p>
                    </div>
                  </div>

                  {/* Full-width Auto-Backfill Barcodes Button */}
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="default"
                      onClick={handleBackfillBarcodes}
                      disabled={isBackfilling}
                      className="w-full"
                      title="Generate institutional barcodes for any volumes missing a barcode"
                    >
                      {isBackfilling ? (
                        <TwinOrbit size="xs" variant="inherit" aria-hidden="true" />
                      ) : (
                        <Barcode className="w-4 h-4" strokeWidth={2} />
                      )}
                      <span>{isBackfilling ? 'Assigning Barcodes...' : 'Auto-Backfill Barcodes'}</span>
                    </Button>
                    {backfillMessage && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-2 font-['JetBrains_Mono'] text-center">
                        {backfillMessage}
                      </p>
                    )}
                  </div>
                </div>

                {/* Panel 1B — Circulation Policy, Desk Operator & Admin Security PIN */}
                <div className="ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-slate-200/70 dark:border-white/[0.09]">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
                        <ShieldCheck className="w-[18px] h-[18px] stroke-[1.9]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                          Circulation Policy, Operator &amp; Admin Security PIN
                        </h3>
                        <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                          Configure fine rules, renewal caps, desk operator attribution, and optional PIN gate for protected actions.
                        </p>
                      </div>
                    </div>
                    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[10px] font-['JetBrains_Mono'] font-bold uppercase tracking-wider border ${
                      formData.admin_pin_hash
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                        : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-300/60 dark:border-white/15'
                    }`}>
                      {formData.admin_pin_hash ? 'PIN PROTECTED' : 'PIN NOT SET'}
                    </span>
                  </div>

                  {/* Circulation Rules 2x2 Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Overdue Fine Rate ({formData.currency_code || 'PKR'} / Day)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        value={formData.fine_per_day ?? formData.fine_per_day_pkr ?? 10}
                        onChange={(e) => {
                          const v = Math.max(0, parseInt(e.target.value, 10) || 0);
                          setFormData({ ...formData, fine_per_day: v, fine_per_day_pkr: v });
                        }}
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] font-['JetBrains_Mono'] text-slate-900 dark:text-white text-[12.5px] focus:border-amber-500/60 outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Max Unpaid Fine Before Blocking ({formData.currency_code || 'PKR'})
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={formData.max_unpaid_fine ?? formData.max_unpaid_fine_pkr ?? 500}
                        onChange={(e) => {
                          const v = Math.max(0, parseInt(e.target.value, 10) || 0);
                          setFormData({ ...formData, max_unpaid_fine: v, max_unpaid_fine_pkr: v });
                        }}
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] font-['JetBrains_Mono'] text-slate-900 dark:text-white text-[12.5px] focus:border-amber-500/60 outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Max Loan Renewals Per Checkout
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={formData.max_renewals ?? 2}
                        onChange={(e) => {
                          const v = Math.min(10, Math.max(0, parseInt(e.target.value, 10) || 0));
                          setFormData({ ...formData, max_renewals: v });
                        }}
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] font-['JetBrains_Mono'] text-slate-900 dark:text-white text-[12.5px] focus:border-amber-500/60 outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                        Active Desk Operator / Librarian Name
                      </label>
                      <input
                        type="text"
                        maxLength={60}
                        value={formData.operator_name || ''}
                        onChange={(e) => setFormData({ ...formData, operator_name: e.target.value })}
                        placeholder="e.g. Chief Librarian / Desk Officer"
                        className="w-full h-10 px-3.5 rounded-xl bg-white/75 dark:bg-white/[0.045] border border-slate-300/85 dark:border-white/[0.14] text-slate-900 dark:text-white text-[12.5px] focus:border-amber-500/60 outline-none"
                      />
                    </div>
                  </div>

                  {/* Admin Security PIN Setup / Update */}
                  <div className="p-4 rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.10] space-y-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {formData.admin_pin_hash ? 'Update or Disable Admin Security PIN' : 'Enable Optional Librarian Admin PIN (4–8 digits)'}
                      </div>
                      <p className="text-[11.5px] text-slate-600 dark:text-slate-400 mt-0.5">
                        Protects Reset-to-Zero, Bulk Book Deletion, Fine Waivers, and Borrowing Quota Overrides. Stored locally as a salted SHA-256 hash.
                      </p>
                    </div>
                    <div
                      className={
                        formData.admin_pin_hash
                          ? 'grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end'
                          : 'grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end'
                      }
                    >
                      {formData.admin_pin_hash && (
                        <div>
                          <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 block">
                            Current PIN
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={8}
                            value={pinCurrent}
                            onChange={(e) => setPinCurrent(e.target.value)}
                            placeholder="Current PIN"
                            className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-300/85 dark:border-white/[0.14] text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-violet-600 dark:focus:border-amber-400/70"
                          />
                        </div>
                      )}
                      <div>
                        <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 block">
                          New PIN (4–8 digits)
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={8}
                          value={pinNew}
                          onChange={(e) => setPinNew(e.target.value)}
                          placeholder="New PIN (4–8 digits)"
                          className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-300/85 dark:border-white/[0.14] text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-violet-600 dark:focus:border-amber-400/70"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5 block">
                          Confirm New PIN
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={8}
                          value={pinConfirm}
                          onChange={(e) => setPinConfirm(e.target.value)}
                          placeholder="Confirm New PIN"
                          className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-300/85 dark:border-white/[0.14] text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-violet-600 dark:focus:border-amber-400/70"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="default"
                        size="lg"
                        onClick={() => void handleSaveAdminPin()}
                        className="h-10 whitespace-nowrap"
                      >
                        <Lock className="w-4 h-4" strokeWidth={2} />
                        <span>{formData.admin_pin_hash ? 'Update Admin PIN' : 'Set Admin PIN'}</span>
                      </Button>
                    </div>
                    {(formData.admin_pin_hash || pinStatusMsg) && (
                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        {formData.admin_pin_hash && (
                          <Button
                            type="button"
                            variant="destructive-outline"
                            size="sm"
                            onClick={() => void handleRemoveAdminPin()}
                          >
                            Remove PIN
                          </Button>
                        )}
                        {pinStatusMsg && (
                          <span className={`text-[11.5px] font-semibold ${pinStatusMsg.type === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {pinStatusMsg.text}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Panel 2 — Library Folder Storage & Data Maintenance */}
                <div className="ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-5 overflow-hidden">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-slate-200/70 dark:border-white/[0.09]">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
                        <HardDrive className="w-[18px] h-[18px] stroke-[1.9]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                          Library Folder Storage &amp; Data Maintenance
                        </h3>
                        <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                          Primary database file (Library.ulmlib), linked Excel book entry sheet, and reset controls.
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-300/70 dark:border-white/[0.12] font-['JetBrains_Mono'] ulm-kpi-label text-[10px] font-semibold uppercase tracking-[0.12em] text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0 max-w-full">
                      <span className="w-1.5 h-1.5 rounded-[1.5px] bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.8)] shrink-0" />
                      OFFLINE SECURE · DATABASE MOUNTED
                    </span>
                  </div>

                  {/* 3-Column Storage Telemetry */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="bg-white/60 dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.10] rounded-xl p-3.5 space-y-1">
                      <span className="text-[10px] font-['JetBrains_Mono'] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-bold">
                        Current Location
                      </span>
                      <span
                        className="text-[11.5px] font-['JetBrains_Mono'] font-semibold text-sky-700 dark:text-sky-300 truncate block"
                        title={desktopRepoPath || realStorageStatus?.folderPath || currentDbPath}
                      >
                        {desktopRepoPath || realStorageStatus?.folderPath || currentDbPath}
                      </span>
                    </div>

                    <div className="bg-white/60 dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.10] rounded-xl p-3.5 space-y-1">
                      <span className="text-[10px] font-['JetBrains_Mono'] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-bold">
                        File Size
                      </span>
                      <span className="text-[11.5px] font-['JetBrains_Mono'] tabular-nums font-bold text-slate-900 dark:text-white truncate block">
                        {realStorageStatus && realStorageStatus.fileSizeBytes > 0
                          ? `${(realStorageStatus.fileSizeBytes / 1024).toFixed(1)} KB (${realStorageStatus.fileSizeBytes.toLocaleString()} B)`
                          : 'Verified SQLite File'}
                      </span>
                    </div>

                    <div className="bg-white/60 dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.10] rounded-xl p-3.5 space-y-1">
                      <span className="text-[10px] font-['JetBrains_Mono'] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-bold">
                        Last Saved
                      </span>
                      <span className="text-[11.5px] font-['JetBrains_Mono'] tabular-nums font-semibold text-emerald-700 dark:text-emerald-300 truncate block">
                        {realStorageStatus?.lastSavedIso
                          ? new Date(realStorageStatus.lastSavedIso).toLocaleDateString() + ' ' + new Date(realStorageStatus.lastSavedIso).toLocaleTimeString()
                          : 'Active Session'}
                      </span>
                    </div>
                  </div>

                  {/* Single-Row Calm Frosted Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="light-white"
                      size="sm"
                      onClick={handleOpenFolder}
                      className="shrink-0 whitespace-nowrap"
                    >
                      <Folder className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                      <span>Open Folder</span>
                    </Button>

                    <Button
                      type="button"
                      variant="light-white"
                      size="sm"
                      onClick={() => void handleChangeLibraryLocation()}
                      disabled={isChangingLocation}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {isChangingLocation ? (
                        <TwinOrbit size="xs" aria-hidden="true" />
                      ) : (
                        <ArrowRightLeft className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300 shrink-0" strokeWidth={2} />
                      )}
                      <span>{isChangingLocation ? 'Selecting...' : 'Change Location'}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="light-white"
                      size="sm"
                      onClick={handleCheckLibraryFile}
                      disabled={isCheckingLibraryFile}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {isCheckingLibraryFile ? (
                        <TwinOrbit size="xs" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                      )}
                      <span>Check Library File</span>
                    </Button>

                    <Button
                      type="button"
                      variant="light-white"
                      size="sm"
                      onClick={handleCopyPath}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {copiedPath ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2.5} />
                          <span className="text-emerald-700 dark:text-emerald-300 font-bold">Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                          <span>Copy Path</span>
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="light-white"
                      size="sm"
                      onClick={async () => {
                        try {
                          await syncMasterExcelRegister();
                          await downloadMasterExcelRegister();
                          notifyGlassToast({
                            type: 'success',
                            title: 'Master Excel Synchronized',
                            message: 'Synced and downloaded master Excel catalog register.',
                          });
                        } catch (e: any) {
                          setLocationNotice(`Master Excel sync notice: ${e.message}`);
                          notifyGlassToast({
                            type: 'danger',
                            title: 'Master Excel Sync Failed',
                            message: e.message,
                          });
                        }
                      }}
                      className="shrink-0 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                      <span>Sync Master Excel</span>
                    </Button>
                  </div>

                  {/* Quick Check Result Banner */}
                  {quickCheckInfo?.open && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11.5px] text-slate-800 dark:text-slate-200 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-['JetBrains_Mono'] tabular-nums">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>
                          SQLite Integrity: <strong>{quickCheckInfo.passed ? 'OK' : 'WARN'}</strong> · Books: {quickCheckInfo.booksCount} · Members: {quickCheckInfo.borrowersCount} · Loans: {quickCheckInfo.loansCount}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setQuickCheckInfo(null)}
                        className="text-slate-500 hover:text-slate-900 dark:hover:text-white text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  {locationNotice && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-[11.5px] flex items-center gap-2">
                      <Info className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>{locationNotice}</span>
                    </div>
                  )}

                  {/* Danger Zone — Reset App / Clear All Data */}
                  <div className="pt-5 border-t border-slate-200/70 dark:border-white/[0.09]">
                    <div className="rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 bg-rose-50/90 border border-rose-200/90 dark:bg-rose-950/25 dark:border-rose-500/30">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400">
                          <ShieldAlert className="w-[18px] h-[18px] stroke-[1.9]" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-rose-800 dark:text-rose-200">
                            Reset App / Clear All Data
                          </div>
                          <p className="text-xs text-rose-700/80 dark:text-rose-200/75 mt-0.5 leading-relaxed">
                            Permanently clears all books, borrowers, and loans back to 0 records and launches Workstation Setup.
                          </p>
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="destructive"
                        size="lg"
                        onClick={() => {
                          if (formData.admin_pin_hash) {
                            setShowResetPinGate(true);
                          } else {
                            setIsResetToZeroModalOpen(true);
                          }
                        }}
                        className="shrink-0 whitespace-nowrap"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={2} />
                        <span>Reset App / Clear All Data</span>
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {/* SECTION 3: Book Groups (گروپس) */}
            {settingsSection === 'groups' && (
              <div>
                <GroupsSettingsTab onGroupsChanged={() => setTaxonomyTick((t) => t + 1)} />
              </div>
            )}

            {/* SECTION 4: Almaris & Shelves (الماریاں) */}
            {settingsSection === 'almaris' && (
              <div>
                <AlmarisSettingsTab onAlmarisChanged={() => setTaxonomyTick((t) => t + 1)} />
              </div>
            )}

          </div>
        </div>

        {/* Reset to Zero Danger Modal (already portals to document.body) */}
        {isResetToZeroModalOpen && (
          <ResetToZeroModal
            isOpen={isResetToZeroModalOpen}
            onClose={() => {
              setIsResetToZeroModalOpen(false);
              refreshUndoState();
            }}
            onResetComplete={() => {
              refreshUndoState();
              setIsResetToZeroModalOpen(false);
              setTaxonomyTick((t) => t + 1);
              if (onResetToZeroComplete) {
                onResetToZeroComplete();
              }
            }}
            onGoToStartScreen={() => {
              setIsResetToZeroModalOpen(false);
              if (onOpenWelcomeModal) {
                onOpenWelcomeModal();
              } else {
                window.location.reload();
              }
            }}
          />
        )}

        {/* Admin PIN Gate for Reset App / Clear All Data */}
        <AdminPinModal
          isOpen={showResetPinGate}
          title="Authorize Factory Reset"
          description="Enter your Librarian Admin PIN to open the Reset App / Clear All Data workflow."
          expectedPinHash={formData.admin_pin_hash || ''}
          confirmLabel="Continue to Reset"
          onVerified={() => {
            setShowResetPinGate(false);
            setIsResetToZeroModalOpen(true);
          }}
          onCancel={() => setShowResetPinGate(false)}
        />

        {/* Restore Backup (.zip) Animated Gradient Loading Screen */}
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

      </div>
    </div>
  );
};
export default SettingsView;

