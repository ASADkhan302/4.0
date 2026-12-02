import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { 
  FileSpreadsheet, 
  Plus, 
  RotateCw, 
  Sun,
  Moon,
  Monitor,
  IdCard,
  Database
} from 'lucide-react';
import { NavigationTab } from '../types/library';
import { handleCrestFallback } from '../constants/ulmOfficialCrest';
import { syncMasterExcelRegister, downloadMasterExcelRegister } from '../services/libraryStorageAndMigration';
import { StorageEngine } from '../services/storageEngine';
import { 
  getStoredThemeConfig, 
  saveThemeConfig, 
  subscribeThemeConfig,
  getStoredResolutionConfig,
  saveResolutionConfig,
  subscribeResolutionConfig,
  calculateAutoFitScale
} from '../services/displayResolutionManager';
import {
  getActiveUniversityLogo,
  getSanitizedShortCode,
  triggerCircularThemeTransition,
  useInstitutionalIdentity,
} from '../utils/themeTransition';
import { Button } from './ui/cnippet-button';

export interface PrimaryHeaderProps {
  activeTab: NavigationTab;
  onTabChange: (tab: NavigationTab) => void;
  onOpenAddBook: () => void;
  onQuickExport: () => void;
  onReloadData?: () => void;
  onOpenStorageConfig?: () => void;
  storageLocationPath?: string;
  totalBooksCount?: number;
  activeLoansCount?: number;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenSearch?: () => void;
  universityName?: string;
  libraryName?: string;
  customLogoDataUri?: string;
  waitingBooksCount?: number;
  onRetrySheetSync?: () => void;
}

export const PrimaryHeader: React.FC<PrimaryHeaderProps> = ({
  onTabChange,
  onOpenAddBook,
  onQuickExport,
  onReloadData,
  universityName,
  libraryName,
  customLogoDataUri,
}) => {
  const identity = useInstitutionalIdentity();
  const [isRotating, setIsRotating] = useState(false);
  const [isSyncingMasterExcel, setIsSyncingMasterExcel] = useState(false);
  const [themeConfig, setThemeConfig] = useState(getStoredThemeConfig);
  const [resolutionConfig, setResolutionConfig] = useState(getStoredResolutionConfig);
  const themeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const unsubTheme = subscribeThemeConfig(setThemeConfig);
    const unsubRes = subscribeResolutionConfig(setResolutionConfig);
    return () => {
      unsubTheme();
      unsubRes();
    };
  }, []);

  const isDarkMode = themeConfig.themeMode === 'dark';

  const handleToggleTheme = () => {
    void triggerCircularThemeTransition(themeBtnRef.current, () => {
      const nextMode: 'light' | 'dark' = themeConfig.themeMode === 'light' ? 'dark' : 'light';
      const updated = { ...themeConfig, themeMode: nextMode };
      setThemeConfig(updated);
      saveThemeConfig(updated);
    });
  };

  const handleCycleResolution = () => {
    const scales = [
      { mode: 'auto' as const, scale: calculateAutoFitScale(), label: 'Auto' },
      { mode: 'manual' as const, scale: 0.30, label: '30%' },
      { mode: 'manual' as const, scale: 0.45, label: '45%' },
      { mode: 'manual' as const, scale: 0.65, label: '65%' },
      { mode: 'manual' as const, scale: 0.85, label: '85%' },
      { mode: 'manual' as const, scale: 1.00, label: '100%' },
      { mode: 'manual' as const, scale: 1.25, label: '125%' },
    ];
    let nextIdx = 0;
    if (resolutionConfig.mode === 'auto') {
      nextIdx = 1;
    } else {
      const curIdx = scales.findIndex(s => s.mode === 'manual' && Math.abs(s.scale - resolutionConfig.scale) < 0.08);
      nextIdx = (curIdx >= 0 && curIdx < scales.length - 1) ? curIdx + 1 : 0;
    }
    const next = scales[nextIdx];
    const updated = {
      mode: next.mode,
      preset: next.mode === 'auto' ? ('auto' as const) : ('custom' as const),
      scale: next.scale,
    };
    setResolutionConfig(updated);
    saveResolutionConfig(updated);
  };

  const handleRefreshClick = () => {
    setIsRotating(true);
    if (onReloadData) onReloadData();
    setTimeout(() => setIsRotating(false), 600);
  };

  const handleSyncMasterExcel = async () => {
    setIsSyncingMasterExcel(true);
    try {
      await syncMasterExcelRegister();
      await downloadMasterExcelRegister();
    } catch (e) {
      console.warn('[PrimaryHeader] Master Excel sync note:', e);
    } finally {
      setIsSyncingMasterExcel(false);
    }
  };

  const handleDatabaseBackup = async () => {
    await StorageEngine.triggerOneClickBackupDownload();
  };

  const resolvedCrest =
    customLogoDataUri && customLogoDataUri.trim()
      ? customLogoDataUri
      : getActiveUniversityLogo(identity);
  const resolvedUniversityName =
    identity.universityName || universityName || 'University Library Management System';
  const resolvedDepartmentName =
    identity.libraryDepartmentName || libraryName || 'Central Campus Library';
  const resolvedShortCode = getSanitizedShortCode(identity);

  return (
    <header className="ulm-preserve-glass shrink-0 rounded-[26px] mx-2.5 mt-2.5 sm:mx-3.5 sm:mt-3.5 px-4 sm:px-6 py-2.5 bg-gradient-to-br from-white/55 via-white/35 to-white/20 dark:from-white/[0.08] dark:via-[#18102B]/55 dark:to-[#120B22]/40 backdrop-blur-2xl backdrop-saturate-[180%] border border-white/65 dark:border-white/[0.16] shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.52),inset_-1px_-1px_1px_rgba(255,255,255,0.16),0_12px_32px_rgba(0,0,0,0.22)] transition-all z-30 select-none no-print">
      <div className="w-full max-w-none mx-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
        
        {/* FAR-LEFT SIDE: Enlarged Crest Pedestal + Luxury Academic Serif Title */}
        <div className="flex items-center gap-4 xl:gap-5 mr-auto shrink-0">
          {/* Enlarged Crest Pedestal (60px-66px) with Gold Double-Rim */}
          <div className="w-[58px] h-[58px] xl:w-[66px] xl:h-[66px] rounded-2xl p-1 bg-white/95 dark:bg-white/10 backdrop-blur-xl border-2 border-[#C8963E] dark:border-[#FFD147]/80 ring-2 ring-[#C8963E]/30 shadow-lg flex items-center justify-center shrink-0">
            <img
              src={resolvedCrest}
              alt={resolvedUniversityName}
              draggable={false}
              onError={handleCrestFallback}
              className="w-full h-full object-contain drop-shadow-xs"
            />
          </div>

          {/* Luxury Academic Serif Title Stack */}
          <div className="flex flex-col justify-center">
            <h1
              className="font-['Playfair_Display',Georgia,serif] !text-2xl xl:!text-[28px] 2xl:!text-[32px] !font-black !tracking-tight !leading-tight !text-[#1A1027] dark:!text-white drop-shadow-[0_1px_0_rgba(255,255,255,0.8)] dark:drop-shadow-none"
            >
              {resolvedUniversityName}
            </h1>
            <div className="flex items-center gap-2.5 mt-1 flex-wrap">
              <span className="text-xs xl:text-sm font-extrabold uppercase tracking-[0.22em] text-[#8A4B00] dark:text-[#FFD147]">
                {resolvedDepartmentName.toUpperCase()}
              </span>
            </div>
          </div>
        </div>

        {/* FAR-RIGHT SIDE: Compact Single-Row Action Toolbar */}
        <div className="flex items-center justify-end gap-1.5 ml-auto shrink-0 flex-wrap">
          {/* 1. White Glass / Dark Glass Theme Toggle */}
          <Button
            ref={themeBtnRef}
            type="button"
            variant="light-white"
            size="sm"
            onClick={handleToggleTheme}
            title={themeConfig.themeMode === 'light' ? 'Switch to Dark Obsidian Mode' : 'Switch to Soft Eye-Comfort White Glass Mode'}
          >
            <AnimatePresence mode="wait" initial={false}>
              {!isDarkMode ? (
                <motion.span
                  key="sun"
                  initial={{ opacity: 0, scale: 0.55, rotate: 25 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 0.55 }}
                  transition={{ duration: 0.33 }}
                  className="inline-flex items-center justify-center shrink-0"
                >
                  <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={2} />
                </motion.span>
              ) : (
                <motion.span
                  key="moon"
                  initial={{ opacity: 0, scale: 0.55, rotate: -25 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 0.55 }}
                  transition={{ duration: 0.33 }}
                  className="inline-flex items-center justify-center shrink-0"
                >
                  <Moon className="w-3.5 h-3.5 text-blue-400 shrink-0" strokeWidth={2} />
                </motion.span>
              )}
            </AnimatePresence>
            <span className="hidden sm:inline">
              {!isDarkMode ? 'White Glass' : 'Dark Glass'}
            </span>
          </Button>

          {/* 2. Resolution & Workspace Zoom Selector */}
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={handleCycleResolution}
            title={`Current Resolution Scale: ${Math.round(resolutionConfig.scale * 100)}% (${resolutionConfig.mode === 'auto' ? 'Auto-Fit' : 'Manual'}). Click to cycle.`}
          >
            <Monitor className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" strokeWidth={2} />
            <span className="font-mono tabular-nums">
              {resolutionConfig.mode === 'auto' ? 'Auto' : `${Math.round(resolutionConfig.scale * 100)}%`}
            </span>
          </Button>

          {/* 3. Print ID Card Studio Shortcut */}
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={() => onTabChange('borrowers')}
            title="Open CR80 Smart Library ID Card Studio"
          >
            <IdCard className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300 shrink-0" strokeWidth={2} />
            <span className="hidden md:inline">ID Card</span>
          </Button>

          {/* 4. Database Backup */}
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={handleDatabaseBackup}
            title="One-Click JSON Database Backup"
          >
            <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2} />
            <span className="hidden lg:inline">Backup</span>
          </Button>

          {/* 5. Sync Sheet / Reload Catalog */}
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={handleRefreshClick}
            title="Synchronize Sheet & Refresh Catalog"
          >
            <RotateCw className={`w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 ${isRotating ? 'animate-spin' : ''}`} strokeWidth={2} />
            <span className="hidden lg:inline">Sync</span>
          </Button>

          {/* 6. Export Action */}
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={onQuickExport}
            title="Export Catalog & Transactions"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" strokeWidth={2} />
            <span className="hidden md:inline">Export</span>
          </Button>

          {/* 7. Master Excel Auto-Sync & Download */}
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={handleSyncMasterExcel}
            disabled={isSyncingMasterExcel}
            title={`Auto-Sync & Download Live Master Excel Register (${resolvedShortCode}_Master_Books_Register.xlsx)`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2} />
            <span className="hidden xl:inline">{isSyncingMasterExcel ? 'Syncing...' : 'Master Excel'}</span>
          </Button>

          {/* 8. Primary CTA Button: Add Book */}
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={onOpenAddBook}
            title="Catalog a New Book Volume"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
            <span>Add Book</span>
          </Button>
        </div>

      </div>
    </header>
  );
};

export default PrimaryHeader;
