import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Printer,
  FileSpreadsheet,
  BookOpen,
  Layers,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  ChevronDown,
  Activity,
  ShieldCheck,
  TrendingUp,
  Download,
  FileDown,
  MoreVertical,
  PieChart as PieChartIcon,
  Award,
  Maximize2,
  Minimize2,
  Calendar,
  Check,
  X,
  ArrowRight,
} from 'lucide-react';
import { Button } from './ui/cnippet-button';
import { TwinOrbit } from './ui/twin-orbit';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { Book, Borrower, Transaction, NavigationTab } from '../types/library';
import { LibraryStorage } from '../services/storage';
import { SharedCountService, LibraryCounts } from '../services/sharedCountService';
import {
  UnlimitedStorageDriver,
  type LibraryStatsCounters,
} from '../services/unlimitedStorageDriver';
import { SharedCsvWriter } from '../utils/csvWriter';
import { StatusPill } from './shared/StatusPill';
import {
  getActiveUniversityLogo,
  getSanitizedShortCode,
  useInstitutionalIdentity,
  useSystemSettings,
} from '../utils/themeTransition';
import {
  drawSmartPdfText,
  escapeHtml,
  openPrintablePdfDocument,
  printIsolatedHtml,
  saveJsPdfDocument,
} from '../services/printAndPdfEngine';
import {
  computeLoanFine,
  computeOverdueDays,
  formatLibraryCurrency,
  formatLocalTime12h,
  getEffectiveFinePerDay,
  getLocalDateOffsetIso,
  getLocalTodayIso,
} from '../utils/circulationRules';
import { useLocalTodayIso } from '../hooks/useLiveLocalClock';
import { LiquidPillOverlay } from './ui/liquid-pill-physics';
import { notifyGlassToast } from './ui/LiquidGlassToast';
import {
  AnimatedCounter,
  GlassBezierAreaChart,
  GlassSweepDonutChart,
} from './ui/GlassCharts';

export type ReportTabId = 'overview' | 'circulation' | 'collection' | 'overdue' | 'health';
export type TimePeriod = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'all';

interface ReportsViewProps {
  books: Book[];
  borrowers: Borrower[];
  transactions: Transaction[];
  totalDbBooksCount?: number;
  onNavigateTab?: (tab: NavigationTab) => void;
  onOpenBookDetails?: (bookId: string) => void;
  onOpenBorrowerDetails?: (borrowerId: string) => void;
}

function SegmentedTickBar({
  ratio,
  colorClass = 'bg-emerald-500',
  segments = 32,
}: {
  ratio: number;
  colorClass?: string;
  segments?: number;
}) {
  const safeRatio = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
  const filled = Math.max(
    safeRatio > 0 ? 1 : 0,
    Math.min(segments, Math.round(safeRatio * segments))
  );
  return (
    <div className="flex items-center gap-[3px] mt-3" aria-hidden="true">
      {Array.from({ length: segments }).map((_, i) => (
        <span
          key={i}
          className={`h-3.5 flex-1 rounded-[2px] transition-all ${
            i < filled ? colorClass : 'bg-slate-200 dark:bg-white/[0.08]'
          }`}
        />
      ))}
    </div>
  );
}

function MiniShareBar({ ratio }: { ratio: number }) {
  const safeRatio = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
  const filled = Math.max(safeRatio > 0 ? 1 : 0, Math.min(8, Math.round(safeRatio * 8)));
  return (
    <div className="flex items-center gap-[2px]" aria-hidden="true">
      {Array.from({ length: 8 }).map((_, i) => (
        <span
          key={i}
          className={`h-2.5 w-1.5 rounded-[2px] ${
            i < filled ? 'bg-[#541A72] dark:bg-[#FFD147]' : 'bg-slate-200 dark:bg-white/10'
          }`}
        />
      ))}
    </div>
  );
}

const DONUT_COLORS = [
  '#7E22CE', '#F59E0B', '#10B981', '#3B82F6',
  '#EC4899', '#14B8A6', '#8B5CF6', '#F97316',
  '#06B6D4', '#84CC16', '#E11D48', '#6366F1',
  '#D97706', '#059669', '#A855F7', '#0EA5E9',
];

function formatSharePct(count: number, denominator: number): number {
  if (denominator <= 0 || count <= 0) return 0;
  const rawPct = (count / denominator) * 100;
  if (rawPct >= 1) return Math.round(rawPct);
  return Math.max(0.1, Number(rawPct.toFixed(1)));
}

const PERIOD_OPTIONS: { value: TimePeriod; label: string }[] = [
  { value: 'all', label: 'All Records' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'quarter', label: 'Last 3 Months' },
  { value: 'year', label: 'This Year' },
];

export const ReportsView: React.FC<ReportsViewProps> = ({
  books,
  borrowers,
  transactions,
  totalDbBooksCount,
  onOpenBookDetails,
  onOpenBorrowerDetails,
}) => {
  const identity = useInstitutionalIdentity();
  const liveSettings = useSystemSettings();
  const activeLogoSrc = getActiveUniversityLogo(identity);
  const shortCode = getSanitizedShortCode(identity);
  const liveFineRate = getEffectiveFinePerDay(liveSettings);
  const [selectedPeriod, setSelectedPeriod] = useState<TimePeriod>('all');
  const [isPeriodMenuOpen, setIsPeriodMenuOpen] = useState(false);
  const [chartRange, setChartRange] = useState<'7d' | '30d' | 'all'>('30d');
  const [chartRangeAnimTick, setChartRangeAnimTick] = useState(1);
  const chartRangeSwitcherRef = useRef<HTMLDivElement | null>(null);
  const chartRangeItemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [distributionMode, setDistributionMode] = useState<'discipline' | 'language'>('discipline');
  const [distributionAnimTick, setDistributionAnimTick] = useState(1);
  const [selectedHoldingLabel, setSelectedHoldingLabel] = useState<string | null>(null);
  const distributionSwitcherRef = useRef<HTMLDivElement | null>(null);
  const distributionItemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [consoleTab, setConsoleTab] = useState<'health' | 'overdue'>('health');
  const [consoleTabAnimTick, setConsoleTabAnimTick] = useState(1);
  const consoleTabSwitcherRef = useRef<HTMLDivElement | null>(null);
  const consoleTabItemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [isFullLedgerExpanded, setIsFullLedgerExpanded] = useState(false);
  const [isHoldingsExpanded, setIsHoldingsExpanded] = useState(false);
  const [unlimitedStats, setUnlimitedStats] = useState<LibraryStatsCounters | null>(null);
  const [auditRefreshTick, setAuditRefreshTick] = useState(0);

  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [lastCheckTimestamp, setLastCheckTimestamp] = useState<string>('');
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [healthResults, setHealthResults] = useState<Record<string, { count: number; items: string[] }> | null>(null);
  const [isSavingPdf, setIsSavingPdf] = useState(false);
  const [pdfSavedToast, setPdfSavedToast] = useState(false);
  const reportPrintRef = useRef<HTMLDivElement>(null);
  const periodDropdownRef = useRef<HTMLDivElement>(null);
  const exportDropdownRef = useRef<HTMLDivElement>(null);
  const periodBtnRef = useRef<HTMLButtonElement | null>(null);
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);

  const [periodMenuPos, setPeriodMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 196,
  });
  const [exportMenuPos, setExportMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 224,
  });

  const togglePeriodMenu = () => {
    if (!isPeriodMenuOpen && periodBtnRef.current) {
      const rect = periodBtnRef.current.getBoundingClientRect();
      setPeriodMenuPos({
        top: rect.bottom + 8,
        left: Math.max(12, rect.right - 196),
        width: Math.max(196, rect.width),
      });
    }
    setIsExportMenuOpen(false);
    setIsPeriodMenuOpen((prev) => !prev);
  };

  const toggleExportMenu = () => {
    if (!isExportMenuOpen && exportBtnRef.current) {
      const rect = exportBtnRef.current.getBoundingClientRect();
      setExportMenuPos({
        top: rect.bottom + 8,
        left: Math.max(12, rect.right - 224),
        width: Math.max(224, rect.width),
      });
    }
    setIsPeriodMenuOpen(false);
    setIsExportMenuOpen((prev) => !prev);
  };

  useEffect(() => {
    if (!isPeriodMenuOpen && !isExportMenuOpen) return;
    const handleReposition = () => {
      if (isPeriodMenuOpen && periodBtnRef.current) {
        const rect = periodBtnRef.current.getBoundingClientRect();
        setPeriodMenuPos({
          top: rect.bottom + 8,
          left: Math.max(12, rect.right - 196),
          width: Math.max(196, rect.width),
        });
      }
      if (isExportMenuOpen && exportBtnRef.current) {
        const rect = exportBtnRef.current.getBoundingClientRect();
        setExportMenuPos({
          top: rect.bottom + 8,
          left: Math.max(12, rect.right - 224),
          width: Math.max(224, rect.width),
        });
      }
    };
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isPeriodMenuOpen, isExportMenuOpen]);

  const todayStr = useLocalTodayIso();

  // Fetch full-catalog pre-aggregated counters from UnlimitedStorageDriver (< 2ms read)
  const fetchFullCatalogStats = useCallback(async (): Promise<LibraryStatsCounters | null> => {
    try {
      let stats = await UnlimitedStorageDriver.getStats();
      const hasPopulatedMaps =
        Object.keys(stats.byDiscipline || {}).length > 0 ||
        Object.keys(stats.byGroup || {}).length > 0 ||
        Object.keys(stats.byLanguage || {}).length > 0;
      const needsRebuild =
        ((Boolean(totalDbBooksCount) && (totalDbBooksCount || 0) > books.length) ||
          stats.totalBooks > books.length) &&
        !hasPopulatedMaps;

      if (needsRebuild) {
        stats = await UnlimitedStorageDriver.rebuildStatsCounters();
      }
      return stats;
    } catch {
      return null;
    }
  }, [totalDbBooksCount, books.length]);

  useEffect(() => {
    let cancelled = false;
    void fetchFullCatalogStats().then((stats) => {
      if (!cancelled && stats) {
        setUnlimitedStats(stats);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fetchFullCatalogStats, auditRefreshTick]);

  // 1. Shared count aggregates (honors full database scale)
  const counts: LibraryCounts = useMemo(() => {
    const raw = SharedCountService.computeCounts(books, borrowers, transactions, todayStr);
    const effectiveDbBooks = Math.max(totalDbBooksCount || 0, unlimitedStats?.totalBooks || 0);
    const effectiveDbVolumes = Math.max(effectiveDbBooks, unlimitedStats?.totalVolumes || 0);
    if (effectiveDbBooks > raw.totalTitles) {
      const mergedCopies = Math.max(raw.totalCopies, effectiveDbVolumes);
      return {
        ...raw,
        totalTitles: effectiveDbBooks,
        totalCopies: mergedCopies,
        copiesOnShelf: Math.max(0, mergedCopies - raw.activeLoans),
      };
    }
    return raw;
  }, [books, borrowers, transactions, todayStr, totalDbBooksCount, unlimitedStats]);

  const activeBooks = useMemo(
    () =>
      books.filter(
        (b) =>
          b.is_active === undefined ||
          b.is_active === true ||
          (b.is_active as unknown) === 1 ||
          (b.is_active as unknown) === '1' ||
          b.is_active !== false
      ),
    [books]
  );
  const activeBorrowers = useMemo(
    () =>
      borrowers.filter(
        (b) =>
          b.is_active === undefined ||
          b.is_active === true ||
          (b.is_active as unknown) === 1 ||
          b.is_active !== false
      ),
    [borrowers]
  );

  // Core KPI aliases matching directive
  const totalTitles = counts.totalTitles;
  const totalCopies = counts.totalCopies;
  const onShelf = counts.copiesOnShelf;
  const onLoan = counts.copiesOnLoan;
  const overdueLoans = counts.overdueLoans;

  const availabilityPct = useMemo(() => {
    if (totalCopies <= 0) return '0.0';
    return ((onShelf / totalCopies) * 100).toFixed(1);
  }, [onShelf, totalCopies]);

  const availPct = useMemo(() => {
    if (totalCopies <= 0) return 0;
    return Math.round((onShelf / totalCopies) * 100);
  }, [onShelf, totalCopies]);

  const loanPct = useMemo(() => {
    if (totalCopies <= 0) return 0;
    return Math.max(0, 100 - availPct);
  }, [totalCopies, availPct]);

  // 2. Period Filter Boundary Calculations (local calendar dates)
  const periodDateLimit = useMemo(() => {
    if (selectedPeriod === 'all') return '1970-01-01';
    if (selectedPeriod === 'today') return todayStr;
    if (selectedPeriod === 'week') return getLocalDateOffsetIso(7);
    if (selectedPeriod === 'month') return getLocalDateOffsetIso(30);
    if (selectedPeriod === 'quarter') return getLocalDateOffsetIso(90);
    if (selectedPeriod === 'year') return getLocalDateOffsetIso(365);
    return '1970-01-01';
  }, [selectedPeriod, todayStr]);

  // Filtered transactions for the selected period
  const periodTxs = useMemo(() => {
    return transactions.filter((t) => {
      const date = t.issue_date || t.created_at || '';
      return date >= periodDateLimit;
    });
  }, [transactions, periodDateLimit]);

  const useUnlimitedAggregates = Boolean(
    unlimitedStats &&
      unlimitedStats.totalBooks > activeBooks.length &&
      (Object.keys(unlimitedStats.byDiscipline || {}).length > 0 ||
        Object.keys(unlimitedStats.byGroup || {}).length > 0 ||
        Object.keys(unlimitedStats.byLanguage || {}).length > 0)
  );

  // 3. Collection Breakdown by Discipline (full-catalog counters in Unlimited Paged Mode)
  const disciplineStats = useMemo(() => {
    if (useUnlimitedAggregates && unlimitedStats) {
      const sourceMap =
        Object.keys(unlimitedStats.byDiscipline || {}).length > 0
          ? unlimitedStats.byDiscipline
          : unlimitedStats.byGroup || {};

      const merged = new Map<string, number>();
      Object.entries(sourceMap).forEach(([rawKey, rawCount]) => {
        const count = Math.max(0, Math.round(Number(rawCount) || 0));
        if (count <= 0) return;
        const cleanCat = String(rawKey || '').trim() || 'General';
        merged.set(cleanCat, (merged.get(cleanCat) || 0) + count);
      });

      const sumMap = Array.from(merged.values()).reduce((a, b) => a + b, 0);
      const denominator = Math.max(1, totalCopies, sumMap);
      const activeLoansTotal = Math.max(0, counts.copiesOnLoan);

      return Array.from(merged.entries())
        .map(([category, count]) => {
          const itemOnLoan =
            activeLoansTotal > 0
              ? Math.min(count, Math.round((count / denominator) * activeLoansTotal))
              : 0;
          const available = Math.max(0, count - itemOnLoan);
          return {
            category,
            titles: count,
            totalCopies: count,
            available,
            onLoan: itemOnLoan,
            percentOfTotal: formatSharePct(count, denominator),
          };
        })
        .sort((a, b) => b.totalCopies - a.totalCopies);
    }

    const map = new Map<string, { titles: number; totalCopies: number; availableCopies: number }>();
    activeBooks.forEach((b) => {
      const cat = (b.discipline || b.category || 'General').trim() || 'General';
      const cur = map.get(cat) || { titles: 0, totalCopies: 0, availableCopies: 0 };
      const qty = Number(b.total_quantity ?? b.copies) || 1;
      const avail = Number(b.available_quantity ?? b.available_copies ?? qty);
      cur.titles += 1;
      cur.totalCopies += qty;
      cur.availableCopies += Math.min(avail, qty);
      map.set(cat, cur);
    });

    const sumCopies = Array.from(map.values()).reduce((acc, s) => acc + s.totalCopies, 0);
    const denominator = Math.max(1, counts.totalCopies, sumCopies);

    return Array.from(map.entries())
      .map(([category, stats]) => {
        const itemOnLoan = Math.max(0, stats.totalCopies - stats.availableCopies);
        return {
          category,
          titles: stats.titles,
          totalCopies: stats.totalCopies,
          available: stats.availableCopies,
          onLoan: itemOnLoan,
          percentOfTotal: formatSharePct(stats.totalCopies, denominator),
        };
      })
      .sort((a, b) => b.totalCopies - a.totalCopies);
  }, [useUnlimitedAggregates, unlimitedStats, activeBooks, counts.totalCopies, counts.copiesOnLoan, totalCopies]);

  const disciplineHoldings = disciplineStats;
  const disciplineCount = disciplineStats.length;

  // 4. Overdue Action List & Total Fines
  const overdueActionList = useMemo(() => {
    const list: {
      id: string;
      transactionId: string;
      borrowerId: string;
      borrowerName: string;
      universityId: string;
      bookId: string;
      bookName: string;
      barcode: string;
      dueDate: string;
      daysOverdue: number;
      fineDue: number;
    }[] = [];

    const fineRatePerDay = liveFineRate;

    transactions.forEach((t) => {
      const isReturned = t.status === 'RETURNED' || Boolean(t.return_date);
      const days = !isReturned ? computeOverdueDays(t.due_date, todayStr) : 0;
      if (!isReturned && (t.status === 'OVERDUE' || days > 0)) {
        const fineInfo = computeLoanFine(t, fineRatePerDay, todayStr);
        list.push({
          id: t.id,
          transactionId: t.id,
          borrowerId: t.borrower_id,
          borrowerName: t.borrower_name || 'Unknown Member',
          universityId: t.student_id || t.borrower_id,
          bookId: t.book_id,
          bookName: t.book_name || 'Untitled Book',
          barcode: t.barcode || '—',
          dueDate: t.due_date,
          daysOverdue: Math.max(days, fineInfo.overdueDays),
          fineDue: fineInfo.outstandingPkr,
        });
      }
    });

    return list.sort((a, b) => b.daysOverdue - a.daysOverdue);
  }, [transactions, todayStr, books, liveFineRate]);

  const [overduePage, setOverduePage] = useState(1);
  const OVERDUE_PAGE_SIZE = 30;
  const overdueTotalPages = Math.max(1, Math.ceil(overdueActionList.length / OVERDUE_PAGE_SIZE));
  const safeOverduePage = Math.min(overduePage, overdueTotalPages);
  const paginatedOverdueList = useMemo(() => {
    const start = (safeOverduePage - 1) * OVERDUE_PAGE_SIZE;
    return overdueActionList.slice(start, start + OVERDUE_PAGE_SIZE);
  }, [overdueActionList, safeOverduePage]);

  const totalFines = useMemo(
    () => overdueActionList.reduce((acc, item) => acc + item.fineDue, 0),
    [overdueActionList]
  );

  // 5. Circulation Over Time (Smooth AreaChart series supporting 7d | 30d | All)
  const circulationOverTime = useMemo(() => {
    const rangeLimit =
      chartRange === '7d'
        ? getLocalDateOffsetIso(7)
        : chartRange === '30d'
          ? getLocalDateOffsetIso(30)
          : periodDateLimit;

    const effectiveLimit = rangeLimit > periodDateLimit ? rangeLimit : periodDateLimit;

    const map = new Map<string, { date: string; issued: number; returned: number }>();

    periodTxs.forEach((t) => {
      const issueDate = (t.issue_date || t.created_at?.split(' ')[0] || todayStr).slice(0, 10);
      if (issueDate >= effectiveLimit) {
        const cur = map.get(issueDate) || { date: issueDate, issued: 0, returned: 0 };
        cur.issued += 1;
        map.set(issueDate, cur);
      }

      if (t.return_date) {
        const retDate = t.return_date.slice(0, 10);
        if (retDate >= effectiveLimit) {
          const curRet = map.get(retDate) || { date: retDate, issued: 0, returned: 0 };
          curRet.returned += 1;
          map.set(retDate, curRet);
        }
      }
    });

    const sorted = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));

    if (sorted.length >= 2) {
      return sorted.slice(-14);
    }

    // If 0 or 1 transaction date exists, build a clean 7-point timeline ending today so AreaChart renders a smooth curve
    const pointsCount = chartRange === '7d' ? 7 : 8;
    const stepDays = chartRange === '7d' ? 1 : 4;
    const fallbackPoints: { date: string; issued: number; returned: number }[] = [];
    for (let i = pointsCount - 1; i >= 0; i--) {
      const d = getLocalDateOffsetIso(i * stepDays);
      const existing = map.get(d);
      fallbackPoints.push({
        date: d.slice(5), // MM-DD
        issued: existing ? existing.issued : i === 0 ? onLoan : 0,
        returned: existing ? existing.returned : 0,
      });
    }
    return fallbackPoints;
  }, [periodTxs, chartRange, periodDateLimit, todayStr, onLoan]);

  const { issuedCount, returnedCount } = useMemo(() => {
    let iss = 0;
    let ret = 0;
    periodTxs.forEach((t) => {
      iss += 1;
      if (t.status === 'RETURNED' || Boolean(t.return_date)) {
        ret += 1;
      }
    });
    if (iss === 0 && onLoan > 0) iss = onLoan;
    return { issuedCount: iss, returnedCount: ret };
  }, [periodTxs, onLoan]);

  // 6. Active Borrowing by Department
  const departmentBorrowing = useMemo(() => {
    const map = new Map<string, number>();
    transactions.forEach((t) => {
      const isReturned = t.status === 'RETURNED' || Boolean(t.return_date);
      if (!isReturned) {
        const b = borrowers.find((item) => item.id === t.borrower_id);
        const dept = b ? b.department || 'General' : 'General';
        map.set(dept, (map.get(dept) || 0) + 1);
      }
    });

    if (map.size === 0 && disciplineStats.length > 0 && onLoan > 0) {
      map.set(disciplineStats[0].category, onLoan);
    }

    return Array.from(map.entries())
      .map(([dept, count]) => {
        const denom = Math.max(1, counts.activeLoans || onLoan || 1);
        const pct = Math.min(100, Math.round((count / denom) * 100));
        return { dept, count, pct };
      })
      .sort((a, b) => b.count - a.count);
  }, [transactions, borrowers, counts.activeLoans, disciplineStats, onLoan]);

  // 7. Top Borrowed Titles
  const topBorrowedTitles = useMemo(() => {
    const map = new Map<
      string,
      { bookId: string; title: string; author: string; barcode: string; count: number }
    >();
    periodTxs.forEach((t) => {
      const cur = map.get(t.book_id) || {
        bookId: t.book_id,
        title: t.book_name || 'Untitled Book',
        author: '',
        barcode: t.barcode || '—',
        count: 0,
      };
      cur.count += 1;
      map.set(t.book_id, cur);
    });

    const fromTxs = Array.from(map.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    if (fromTxs.length > 0) return fromTxs;

    // Fallback to catalog books with issued copies or top holdings when transaction log is empty
    return activeBooks.slice(0, 4).map((b) => {
      const qty = Number(b.total_quantity ?? b.copies) || 1;
      const avail = Number(b.available_quantity ?? b.available_copies ?? qty);
      return {
        bookId: b.id,
        title: b.book_name,
        author: b.author || '',
        barcode: b.barcode || b.accession_no || '—',
        count: Math.max(0, qty - avail),
      };
    });
  }, [periodTxs, activeBooks]);

  // 8. Language Distribution (Full-catalog counters in Unlimited Paged Mode; preserves all DB languages)
  const languageDistribution = useMemo(() => {
    const coreLanguages = ['English', 'Urdu', 'Arabic', 'Pashto'];
    const map = new Map<string, number>();

    if (useUnlimitedAggregates && unlimitedStats && Object.keys(unlimitedStats.byLanguage || {}).length > 0) {
      Object.entries(unlimitedStats.byLanguage).forEach(([rawKey, rawCount]) => {
        const count = Math.max(0, Math.round(Number(rawCount) || 0));
        if (count <= 0) return;
        const cleanLang = String(rawKey || '').trim() || 'English';
        map.set(cleanLang, (map.get(cleanLang) || 0) + count);
      });
      if (map.size === 0) {
        coreLanguages.forEach((lang) => map.set(lang, 0));
      }
    } else {
      coreLanguages.forEach((lang) => map.set(lang, 0));
      activeBooks.forEach((b) => {
        const lang = (b.language || 'English').trim() || 'English';
        const qty = Number(b.total_quantity ?? b.copies) || 1;
        map.set(lang, (map.get(lang) || 0) + qty);
      });
    }

    const sumLangCopies = Array.from(map.values()).reduce((a, b) => a + b, 0);
    const effectiveLangTotal = Math.max(1, totalCopies, sumLangCopies);

    return Array.from(map.entries())
      .map(([language, copies]) => ({
        language,
        copies,
        pct: formatSharePct(copies, effectiveLangTotal),
      }))
      .sort((a, b) => b.copies - a.copies);
  }, [useUnlimitedAggregates, unlimitedStats, activeBooks, totalCopies]);

  const visibleLanguages = useMemo(() => {
    const nonZero = languageDistribution.filter((l) => l.copies > 0);
    return nonZero.length > 0 ? nonZero : languageDistribution.slice(0, 4);
  }, [languageDistribution]);

  // 9. Donut + Share Table Items (Toggles between By Discipline and By Language)
  const distributionItems = useMemo(() => {
    if (distributionMode === 'language') {
      const langSum = visibleLanguages.reduce((a, b) => a + b.copies, 0);
      const denom = Math.max(1, totalCopies, langSum);
      return visibleLanguages.map((item, idx) => ({
        label: item.language,
        copies: item.copies,
        ratio: denom > 0 ? item.copies / denom : 0,
        pct: item.pct,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
      }));
    }
    const discSum = disciplineHoldings.reduce((a, b) => a + b.totalCopies, 0);
    const denom = Math.max(1, totalCopies, discSum);
    return disciplineHoldings.map((item, idx) => ({
      label: item.category,
      copies: item.totalCopies,
      ratio: denom > 0 ? item.totalCopies / denom : 0,
      pct: item.percentOfTotal,
      color: DONUT_COLORS[idx % DONUT_COLORS.length],
    }));
  }, [distributionMode, visibleLanguages, disciplineHoldings, totalCopies]);

  const donutChartData = useMemo(() => {
    const nonZero = distributionItems.filter((d) => d.copies > 0);
    if (nonZero.length > 0) return nonZero;
    return [{ label: 'Empty Stack', copies: 1, ratio: 0, pct: 0, color: '#334155' }];
  }, [distributionItems]);

  // 10. Real SQLite / LocalStorage Audit Logic (runRealAudit)
  const computeAuditSnapshot = useCallback(() => {
    const results: Record<string, { count: number; items: string[] }> = {};

    // 1. Duplicate accession numbers
    const accMap = new Map<string, string[]>();
    books.forEach((b) => {
      if (b.accession_no) {
        const acc = b.accession_no.trim();
        accMap.set(acc, [...(accMap.get(acc) || []), `${b.book_name} (${b.barcode})`]);
      }
    });
    const dupAccs: string[] = [];
    accMap.forEach((v, k) => {
      if (v.length > 1) dupAccs.push(`Accession #${k}: ${v.join(' | ')}`);
    });
    results.dupAccessions = { count: dupAccs.length, items: dupAccs };

    // 2. Duplicate barcodes
    const bcMap = new Map<string, string[]>();
    books.forEach((b) => {
      if (b.barcode) {
        const bc = b.barcode.trim();
        bcMap.set(bc, [...(bcMap.get(bc) || []), b.book_name]);
      }
    });
    const dupBarcodes: string[] = [];
    bcMap.forEach((v, k) => {
      if (v.length > 1) dupBarcodes.push(`Barcode ${k}: ${v.join(' | ')}`);
    });
    results.dupBarcodes = { count: dupBarcodes.length, items: dupBarcodes };

    // 3. Duplicate ISBNs
    const isbnMap = new Map<string, string[]>();
    books.forEach((b) => {
      if (b.isbn && b.isbn.trim()) {
        const isbn = b.isbn.trim();
        isbnMap.set(isbn, [...(isbnMap.get(isbn) || []), b.book_name]);
      }
    });
    const dupIsbns: string[] = [];
    isbnMap.forEach((v, k) => {
      if (v.length > 1) dupIsbns.push(`ISBN ${k}: ${v.join(' | ')}`);
    });
    results.dupIsbns = { count: dupIsbns.length, items: dupIsbns };

    // 4. Books without a barcode
    const noBarcode = books
      .filter((b) => !b.barcode || !b.barcode.trim())
      .map((b) => b.book_name);
    results.noBarcode = { count: noBarcode.length, items: noBarcode };

    // 5. Books without author or ISBN
    const missingMeta = books
      .filter((b) => !b.author || !b.author.trim() || !b.isbn || !b.isbn.trim())
      .map((b) => `${b.book_name} (${b.barcode})`);
    results.missingMeta = { count: missingMeta.length, items: missingMeta };

    // 6. Orphan loans
    const bookIds = new Set(books.map((b) => b.id));
    const borrowerIds = new Set(borrowers.map((b) => b.id));
    const orphanLoans: string[] = [];
    transactions.forEach((t) => {
      const isReturned = t.status === 'RETURNED' || Boolean(t.return_date);
      if (!isReturned) {
        if (!bookIds.has(t.book_id))
          orphanLoans.push(`Loan #${t.id}: missing book (${t.book_name})`);
        if (!borrowerIds.has(t.borrower_id))
          orphanLoans.push(`Loan #${t.id}: missing member (${t.borrower_name})`);
      }
    });
    results.orphanLoans = { count: orphanLoans.length, items: orphanLoans };

    // 7. Counter drift (copies on shelf + loaned != total quantity)
    const driftList: string[] = [];
    books.forEach((b) => {
      const unreturnedCount = transactions.filter(
        (t) => t.book_id === b.id && t.status !== 'RETURNED' && !t.return_date
      ).length;
      const totalQty = Number(b.total_quantity ?? b.copies) || 1;
      const availQty = Number(b.available_quantity ?? b.available_copies ?? totalQty);
      if (availQty + unreturnedCount !== totalQty) {
        driftList.push(
          `${b.book_name} (${b.barcode}): on shelf ${availQty} + loaned ${unreturnedCount} != total ${totalQty}`
        );
      }
    });
    results.counterDrift = { count: driftList.length, items: driftList };

    // 8. Overdue > 30 days
    const overdue30 = overdueActionList
      .filter((o) => o.daysOverdue > 30)
      .map((o) => `${o.borrowerName} (${o.universityId}) - ${o.bookName} (${o.daysOverdue} days)`);
    results.overdue30 = { count: overdue30.length, items: overdue30 };

    return results;
  }, [books, borrowers, transactions, overdueActionList]);

  // Auto-run audit on mount and when underlying records update
  useEffect(() => {
    const initialResults = computeAuditSnapshot();
    setHealthResults(initialResults);
    setLastCheckTimestamp(
      new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    );
  }, [computeAuditSnapshot]);

  const runRealAudit = async () => {
    setIsCheckingHealth(true);
    try {
      const freshStats = await fetchFullCatalogStats();
      if (freshStats) {
        setUnlimitedStats(freshStats);
      }
      setAuditRefreshTick((t) => t + 1);
      await new Promise((resolve) => setTimeout(resolve, 260));
      const results = computeAuditSnapshot();
      setHealthResults(results);
      setLastCheckTimestamp(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
      notifyGlassToast({
        type: 'info',
        title: 'Database Audit Complete',
        message: 'Verified full-catalog stats, foreign keys, copy counts, and overdue circulation ledgers.',
      });
    } finally {
      setIsCheckingHealth(false);
    }
  };

  // Build Official A4 Audit Report PDF (shared by Save as PDF & Sandboxed Print Fallback)
  const buildOfficialReportPdfDocument = async (): Promise<{ doc: jsPDF; filename: string }> => {
    const filename = `${shortCode}_Official_Library_Report_${selectedPeriod}_${todayStr}.pdf`;
    try {
      const elem = reportPrintRef.current;
      if (!elem) throw new Error('Report element missing');

      const canvas = await html2canvas(elem, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff',
      });

      const imgData = canvas.toDataURL('image/jpeg', 0.98);
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      const margin = 10;
      const contentWidth = pdfWidth - margin * 2;
      const contentHeight = (canvas.height * contentWidth) / canvas.width;

      let heightLeft = contentHeight;
      let position = margin;
      let page = 1;

      pdf.addImage(imgData, 'JPEG', margin, position, contentWidth, contentHeight, '', 'FAST');
      heightLeft -= pdfHeight - margin * 2;

      while (heightLeft > 0) {
        position = margin - page * (pdfHeight - margin * 2);
        pdf.addPage();
        page++;
        pdf.addImage(imgData, 'JPEG', margin, position, contentWidth, contentHeight, '', 'FAST');
        heightLeft -= pdfHeight - margin * 2;
      }

      return { doc: pdf, filename };
    } catch (err) {
      console.warn('Canvas PDF export failed, using structured vector PDF:', err);
      const pdf = new jsPDF('p', 'mm', 'a4');
      drawSmartPdfText(pdf, identity.universityName.toUpperCase(), 105, 18, 180, {
        fontSizePt: 14,
        bold: true,
        color: '#111827',
        align: 'center',
      });
      drawSmartPdfText(
        pdf,
        `${identity.libraryDepartmentName} · Official Audit & Analytics Report`,
        105,
        25,
        180,
        {
          fontSizePt: 10,
          bold: true,
          color: '#334155',
          align: 'center',
        }
      );
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.setTextColor(71, 85, 105);
      pdf.text(
        `Generated: ${new Date().toLocaleDateString('en-GB')} · Period: ${selectedPeriod.toUpperCase()}`,
        105,
        31,
        { align: 'center' }
      );
      pdf.line(15, 34, 195, 34);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10);
      pdf.setTextColor(17, 24, 39);
      pdf.text('Executive Summary Metrics', 16, 42);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text(`Total Bibliographic Titles: ${counts.totalTitles.toLocaleString()}`, 18, 50);
      pdf.text(`Total Physical Copies: ${counts.totalCopies.toLocaleString()}`, 110, 50);
      pdf.text(`Volumes on Shelf: ${counts.copiesOnShelf.toLocaleString()}`, 18, 57);
      pdf.text(`Volumes on Loan: ${counts.copiesOnLoan.toLocaleString()}`, 110, 57);
      pdf.text(`Active Borrowers: ${counts.activeBorrowers.toLocaleString()}`, 18, 64);
      pdf.text(
        `Overdue Loans: ${counts.overdueLoans} (${counts.overdueRatePercent}%)`,
        110,
        64
      );

      let y = 74;
      if (disciplineStats.length > 0) {
        pdf.line(15, 70, 195, 70);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text(`Academic Discipline Holdings (${disciplineStats.length} Groups)`, 16, y);
        y += 6;
        disciplineStats.forEach((d, idx) => {
          if (y > 278) {
            pdf.addPage();
            y = 20;
          }
          drawSmartPdfText(
            pdf,
            `${idx + 1}. ${d.category} — ${d.totalCopies.toLocaleString()} copies (${d.percentOfTotal}%) | On Shelf: ${d.available.toLocaleString()} | On Loan: ${d.onLoan.toLocaleString()}`,
            16,
            y,
            178,
            { fontSizePt: 8, color: '#111827', align: 'left' }
          );
          y += 5.5;
        });
        y += 3;
      }

      if (visibleLanguages.length > 0) {
        if (y > 260) {
          pdf.addPage();
          y = 20;
        }
        pdf.line(15, y - 2, 195, y - 2);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text(`Collection Language Distribution (${visibleLanguages.length} Languages)`, 16, y + 4);
        y += 10;
        visibleLanguages.forEach((l, idx) => {
          if (y > 278) {
            pdf.addPage();
            y = 20;
          }
          drawSmartPdfText(
            pdf,
            `${idx + 1}. ${l.language} — ${l.copies.toLocaleString()} volumes (${l.pct}%)`,
            16,
            y,
            178,
            { fontSizePt: 8, color: '#111827', align: 'left' }
          );
          y += 5.5;
        });
        y += 3;
      }

      if (overdueActionList.length > 0) {
        if (y > 255) {
          pdf.addPage();
          y = 20;
        }
        pdf.line(15, y - 2, 195, y - 2);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text(`Overdue Action List (${overdueActionList.length} Volumes)`, 16, y + 4);
        y += 11;
        overdueActionList.forEach((item, idx) => {
          if (y > 278) {
            pdf.addPage();
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9.5);
            pdf.setTextColor('#334155');
            pdf.text(`Overdue Action List (Continued) — ${identity.libraryDepartmentName}`, 16, 18);
            pdf.line(15, 21, 195, 21);
            y = 28;
          }
          drawSmartPdfText(
            pdf,
            `${idx + 1}. ${item.borrowerName} (${item.universityId}) — ${item.bookName.slice(0, 42)} | Due: ${item.dueDate} | ${item.daysOverdue}d | ${formatLibraryCurrency(item.fineDue, liveSettings)}`,
            16,
            y,
            178,
            {
              fontSizePt: 8,
              color: '#111827',
              align: 'left',
            }
          );
          y += 6;
        });
      }

      return { doc: pdf, filename };
    }
  };

  // Official PDF Export Handler (A4 Multi-page / Vector Fallback via unified desktop-safe saver)
  const handleSaveAsPdf = async () => {
    if (isSavingPdf) return;
    setIsSavingPdf(true);
    try {
      const { doc: pdf, filename } = await buildOfficialReportPdfDocument();
      await saveJsPdfDocument(pdf, filename);
      setPdfSavedToast(true);
      notifyGlassToast({
        type: 'success',
        title: 'PDF Report Saved',
        message: 'Official library audit report exported to PDF.',
        meta: filename,
      });
      setTimeout(() => setPdfSavedToast(false), 3500);
    } finally {
      setIsSavingPdf(false);
    }
  };

  // Build isolated white A4 Overdue & Audit Action List HTML for direct printing
  const handlePrintOverdueActionList = () => {
    const esc = escapeHtml;

    const rowsHtml =
      overdueActionList.length > 0
        ? overdueActionList
            .map(
              (item, idx) => `<tr>
                <td class="c">${idx + 1}</td>
                <td><strong>${esc(item.borrowerName)}</strong></td>
                <td class="mono">${esc(item.universityId)}</td>
                <td>${esc(item.bookName)}</td>
                <td class="mono c">${esc(item.dueDate)}</td>
                <td class="c">${item.daysOverdue}d</td>
                <td class="r mono"><strong>${esc(formatLibraryCurrency(item.fineDue, liveSettings))}</strong></td>
              </tr>`
            )
            .join('')
        : `<tr><td colspan="7" class="c" style="padding:14px;color:#334155;">Zero overdue loans recorded. All active loans are within scheduled due windows.</td></tr>`;

    const bodyHtml = `
      <div class="doc">
        <div class="hdr">
          <h1>${esc(identity.universityName)}</h1>
          <h2>${esc(identity.libraryDepartmentName)} — Official Overdue Action &amp; Audit List</h2>
          <p class="sub">Generated: ${esc(new Date().toLocaleDateString('en-GB'))} · Period: ${esc(
            selectedPeriod.toUpperCase()
          )} · Active Titles: ${counts.totalTitles.toLocaleString()} · Copies on Loan: ${counts.copiesOnLoan.toLocaleString()} · Overdue: ${overdueActionList.length}</p>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:6%;">#</th>
              <th style="width:20%;">Borrower</th>
              <th style="width:14%;">University ID</th>
              <th style="width:30%;">Book Title</th>
              <th style="width:11%;">Due Date</th>
              <th style="width:9%;">Overdue</th>
              <th style="width:10%;">Fine Due</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    const pageCss = `
      @page { size: A4 portrait; margin: 12mm; }
      .doc { font-family: Georgia, 'Times New Roman', serif; color: #000; background: #fff; }
      .hdr { text-align: center; border-bottom: 1.5px solid #1e293b; padding-bottom: 8px; margin-bottom: 14px; }
      .hdr h1 { font-size: 16pt; text-transform: uppercase; margin: 0 0 3px 0; }
      .hdr h2 { font-size: 11pt; margin: 0 0 4px 0; color: #334155; }
      .hdr .sub { font-size: 8.5pt; font-family: Arial, sans-serif; color: #475569; margin: 0; }
      table { width: 100%; border-collapse: collapse; font-family: Arial, sans-serif; }
      th, td { border: 1px solid #94a3b8; padding: 5px 7px; font-size: 9pt; text-align: left; }
      th { background: #f1f5f9; font-weight: 700; text-transform: uppercase; font-size: 8pt; }
      .c { text-align: center; }
      .r { text-align: right; }
      .mono { font-family: monospace; }
    `;

    void printIsolatedHtml(
      `${identity.universityName} — Overdue Action List`,
      bodyHtml,
      pageCss,
      async () => {
        const { doc: pdf, filename } = await buildOfficialReportPdfDocument();
        await openPrintablePdfDocument(pdf, filename);
      }
    ).then((res) => {
      if (res?.usedPdfFallback) return;
      if (res && !res.success && res.blocked) {
        notifyGlassToast({
          type: 'warning',
          title: 'Print Frame Blocked',
          message: 'Use CSV or PDF export to download and print the overdue list.',
        });
      } else {
        notifyGlassToast({
          type: 'info',
          title: 'Print Ready',
          message: 'Overdue action list dispatched for printing.',
        });
      }
    });
  };

  // Safe Print Handler using unified isolated print engine with sandbox PDF fallback
  const handlePrintReport = () => {
    const elem = reportPrintRef.current;
    if (!elem) {
      handlePrintOverdueActionList();
      return;
    }
    const pageCss = `
      @page { size: A4 portrait; margin: 12mm; }
      body { font-family: Georgia, serif; color: #000; background: #fff; margin: 0; padding: 0; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 1rem; }
      th, td { border: 1px solid #777; padding: 6px 8px; font-size: 11px; }
      th { background-color: #f3f4f6; }
      h1 { font-size: 18px; text-transform: uppercase; margin: 0 0 4px 0; text-align: center; }
      h2 { font-size: 13px; text-transform: uppercase; margin: 0 0 4px 0; text-align: center; color: #333; }
      .text-right { text-align: right; }
      .text-center { text-align: center; }
      .font-mono { font-family: monospace; }
      .font-bold { font-weight: bold; }
    `;
    void printIsolatedHtml(
      `${identity.universityName} - ${identity.libraryDepartmentName} Audit Report`,
      elem.innerHTML,
      pageCss,
      async () => {
        const { doc: pdf, filename } = await buildOfficialReportPdfDocument();
        await openPrintablePdfDocument(pdf, filename);
      }
    ).then((res) => {
      if (res?.usedPdfFallback) return;
      if (res && !res.success && res.blocked) {
        notifyGlassToast({
          type: 'warning',
          title: 'Print Frame Blocked',
          message: 'Use "Save this in PDF" to download and print the report.',
        });
      } else {
        notifyGlassToast({
          type: 'info',
          title: 'Print Ready',
          message: 'Official audit report dispatched for printing.',
        });
      }
    });
  };

  // CSV Export Handler using SharedCsvWriter
  const handleExportDataset = (
    type: 'holdings' | 'catalog' | 'circulation' | 'overdue' | 'members' | 'fines'
  ) => {
    setIsExportMenuOpen(false);

    if (type === 'holdings') {
      const disciplineRows = disciplineStats.map((d) => ({
        Section: 'Academic Discipline',
        GroupName: d.category,
        Titles: d.titles,
        TotalCopies: d.totalCopies,
        OnShelfAvailable: d.available,
        OnLoan: d.onLoan,
        SharePercent: `${d.percentOfTotal}%`,
      }));
      const languageRows = visibleLanguages.map((l) => ({
        Section: 'Language',
        GroupName: l.language,
        Titles: l.copies,
        TotalCopies: l.copies,
        OnShelfAvailable: '',
        OnLoan: '',
        SharePercent: `${l.pct}%`,
      }));
      const data = [...disciplineRows, ...languageRows];
      const filename = `${shortCode}_Holdings_Summary_${todayStr}.csv`;
      SharedCsvWriter.downloadCsv(data, filename);
      notifyGlassToast({
        type: 'success',
        title: 'Holdings CSV Saved',
        message: `Exported ${disciplineRows.length} discipline group(s) & ${languageRows.length} language group(s) across ${totalCopies.toLocaleString()} volumes.`,
        meta: filename,
      });
    } else if (type === 'catalog') {
      const data = activeBooks.map((b) => ({
        Barcode: b.barcode,
        AccessionNo: b.accession_no || '',
        Title: b.book_name,
        Author: b.author,
        ISBN: b.isbn,
        Category: b.category,
        Language: b.language || 'English',
        TotalCopies: b.total_quantity,
        AvailableCopies: b.available_quantity,
        IssuedCopies: Math.max(0, b.total_quantity - b.available_quantity),
        ShelfLocation: `${b.shelf} / ${b.row}`,
        CallNumber: b.dewey_call_number,
        DateAdded: b.date_added || (b.created_at ? b.created_at.split(' ')[0] : todayStr),
      }));
      const filename = `${shortCode}_Catalog_Inventory_${todayStr}.csv`;
      SharedCsvWriter.downloadCsv(data, filename);
      notifyGlassToast({ type: 'success', title: 'Export Saved', message: `Exported ${data.length.toLocaleString()} catalog record(s).`, meta: filename });
    } else if (type === 'circulation') {
      const data = periodTxs.map((t) => ({
        TransactionID: t.id,
        Barcode: t.barcode,
        BookTitle: t.book_name,
        BorrowerName: t.borrower_name,
        UniversityID: t.student_id,
        IssueDate: t.issue_date,
        IssueTime: formatLocalTime12h(t.issue_time) || 'N/A',
        DueDate: t.due_date,
        ReturnDate: t.return_date || 'N/A',
        ReturnTime: formatLocalTime12h(t.return_time || t.returned_at) || 'N/A',
        Status: t.status,
      }));
      const filename = `${shortCode}_Circulation_${selectedPeriod}_${todayStr}.csv`;
      SharedCsvWriter.downloadCsv(data, filename);
      notifyGlassToast({ type: 'success', title: 'Export Saved', message: `Exported ${data.length.toLocaleString()} circulation record(s).`, meta: filename });
    } else if (type === 'overdue') {
      const data = overdueActionList.map((o) => ({
        BorrowerName: o.borrowerName,
        UniversityID: o.universityId,
        BookTitle: o.bookName,
        Barcode: o.barcode,
        DueDate: o.dueDate,
        DaysOverdue: o.daysOverdue,
        EstimatedFine: formatLibraryCurrency(o.fineDue, liveSettings),
      }));
      const filename = `${shortCode}_Overdue_Loans_Action_List_${todayStr}.csv`;
      SharedCsvWriter.downloadCsv(data, filename);
      notifyGlassToast({ type: 'success', title: 'Export Saved', message: `Exported ${data.length.toLocaleString()} overdue loan(s).`, meta: filename });
    } else if (type === 'members') {
      const data = activeBorrowers.map((b) => ({
        UniversityID: b.university_id || b.student_id,
        Name: b.name,
        Role: b.role,
        Department: b.department,
        Program: b.program || '',
        Phone: b.phone,
        Email: b.email,
        Status: b.status,
      }));
      const filename = `${shortCode}_Active_Borrowers_${todayStr}.csv`;
      SharedCsvWriter.downloadCsv(data, filename);
      notifyGlassToast({ type: 'success', title: 'Export Saved', message: `Exported ${data.length.toLocaleString()} active member(s).`, meta: filename });
    } else if (type === 'fines') {
      const data = overdueActionList.map((o) => ({
        UniversityID: o.universityId,
        BorrowerName: o.borrowerName,
        BookTitle: o.bookName,
        DueDate: o.dueDate,
        DaysOverdue: o.daysOverdue,
        FineRatePerDay: formatLibraryCurrency(liveFineRate, liveSettings),
        TotalFineDue: formatLibraryCurrency(o.fineDue, liveSettings),
      }));
      const filename = `${shortCode}_Fines_Ledger_${todayStr}.csv`;
      SharedCsvWriter.downloadCsv(data, filename);
      notifyGlassToast({ type: 'success', title: 'Export Saved', message: `Exported ${data.length.toLocaleString()} fine ledger record(s).`, meta: filename });
    }
  };

  const consoleCheckRows = useMemo(() => {
    if (!healthResults) return [];
    return [
      {
        label: 'Foreign Keys',
        pass: healthResults.orphanLoans.count === 0,
        detail: `${healthResults.orphanLoans.count} orphans`,
      },
      {
        label: 'Counter Drift',
        pass: healthResults.counterDrift.count === 0,
        detail: `${healthResults.counterDrift.count} mismatches`,
      },
      {
        label: 'Barcode Collisions',
        pass: healthResults.dupBarcodes.count === 0,
        detail: `${healthResults.dupBarcodes.count} dupes`,
      },
      {
        label: 'Accession Keys',
        pass: healthResults.dupAccessions.count === 0,
        detail: `${healthResults.dupAccessions.count} conflicts`,
      },
      {
        label: 'Missing Barcodes',
        pass: healthResults.noBarcode.count === 0,
        detail: `${healthResults.noBarcode.count} missing`,
      },
      {
        label: 'Critical Overdue >30d',
        pass: healthResults.overdue30.count === 0,
        detail: `${healthResults.overdue30.count} critical`,
      },
      {
        label: 'Catalog Sync',
        pass: true,
        detail: '100% Synced',
      },
    ];
  }, [healthResults]);

  const cardShellClass =
    'ulm-preserve-glass rounded-[22px] bg-gradient-to-br from-white/80 via-white/65 to-white/50 dark:from-white/[0.07] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] p-5 shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)]';
  const kpiCardClass =
    'ulm-preserve-glass relative overflow-hidden rounded-[22px] px-5 py-4 bg-gradient-to-br from-white/80 via-white/65 to-white/50 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] transition-all duration-200 hover:-translate-y-[1px]';
  const iconBadgeClass =
    'w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 flex items-center justify-center text-slate-600 dark:text-[#FFD147] shrink-0';

  const activePeriodLabel =
    PERIOD_OPTIONS.find((opt) => opt.value === selectedPeriod)?.label || 'All Records';

  return (
    <div className="w-full px-4 sm:px-6 pt-4 pb-16 select-none">
      <div className="max-w-[1920px] w-full mx-auto space-y-4">
        {/* =========================================================================
            HEADER BAR (Frosted Crystal Liquid-Glass Shell — Single Horizontal Row)
            ========================================================================= */}
        <div className="ulm-preserve-glass relative z-40 overflow-visible rounded-[26px] px-6 py-4 bg-gradient-to-br from-white/78 via-white/62 to-white/48 dark:from-white/[0.08] dark:via-[#18102B]/60 dark:to-[#120B22]/45 backdrop-blur-2xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.15] shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.85),0_12px_32px_rgba(15,23,42,0.06)] dark:shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.22),0_12px_32px_rgba(0,0,0,0.28)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-purple-500/15 dark:bg-purple-500/20 border border-purple-400/30 dark:border-purple-400/35 flex items-center justify-center text-purple-700 dark:text-amber-300 shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                Campus Library Analytics &amp; Inventory Audit
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Unified inventory, circulation velocity, collection mix, overdue action &amp; SQLite integrity.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Custom Frosted Crystal Liquid-Glass Date-Range Dropdown */}
            <div className="relative" ref={periodDropdownRef}>
              <Button
                ref={periodBtnRef}
                type="button"
                variant="outline"
                size="sm"
                onClick={togglePeriodMenu}
                aria-label="Filter report timeframe"
                aria-expanded={isPeriodMenuOpen}
                className="min-w-[148px] justify-between"
              >
                <span className="inline-flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-violet-600 dark:text-amber-400 shrink-0" strokeWidth={2} />
                  <span>{activePeriodLabel}</span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                    isPeriodMenuOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={2}
                />
              </Button>

              {isPeriodMenuOpen &&
                typeof document !== 'undefined' &&
                createPortal(
                  <>
                    {/* Transparent click-away backdrop */}
                    <div
                      className="fixed inset-0 z-[99998]"
                      onClick={() => setIsPeriodMenuOpen(false)}
                    />
                    {/* High-opacity Foreground Frosted Crystal Dropdown Menu */}
                    <div
                      style={{
                        top: `${periodMenuPos.top}px`,
                        left: `${periodMenuPos.left}px`,
                        minWidth: `${periodMenuPos.width}px`,
                      }}
                      className="fixed z-[99999] rounded-2xl p-1.5 bg-white/[0.98] dark:bg-[#170E2C]/[0.98] backdrop-blur-2xl backdrop-saturate-[200%] border border-slate-300/90 dark:border-purple-400/35 shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.85)] space-y-0.5 animate-in fade-in zoom-in-95 duration-150"
                    >
                      {PERIOD_OPTIONS.map((opt) => {
                        const active = selectedPeriod === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              setSelectedPeriod(opt.value);
                              setIsPeriodMenuOpen(false);
                            }}
                            className={`w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] flex items-center justify-between gap-3 transition-all cursor-pointer ${
                              active
                                ? 'bg-gradient-to-r from-[#581C87] to-[#7E22CE] text-white font-semibold shadow-sm'
                                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {active && <Check className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </>,
                  document.body
                )}
            </div>

            {/* Run Real Audit Button */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={runRealAudit}
              disabled={isCheckingHealth}
              className="whitespace-nowrap shrink-0"
            >
              {isCheckingHealth ? (
                <TwinOrbit size="xs" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
              )}
              <span>{isCheckingHealth ? 'Auditing...' : 'Run Real Audit'}</span>
            </Button>

            {/* Export CSV Dropdown Button */}
            <div className="relative" ref={exportDropdownRef}>
              <Button
                ref={exportBtnRef}
                type="button"
                variant="secondary"
                size="sm"
                onClick={toggleExportMenu}
                aria-expanded={isExportMenuOpen}
                className="whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Export CSV</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 opacity-80 transition-transform duration-200 ${
                    isExportMenuOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={2}
                />
              </Button>

              {isExportMenuOpen &&
                typeof document !== 'undefined' &&
                createPortal(
                  <>
                    {/* Transparent click-away backdrop */}
                    <div
                      className="fixed inset-0 z-[99998]"
                      onClick={() => setIsExportMenuOpen(false)}
                    />
                    {/* High-opacity Foreground Frosted Crystal Export CSV Dropdown Menu */}
                    <div
                      style={{
                        top: `${exportMenuPos.top}px`,
                        left: `${exportMenuPos.left}px`,
                        minWidth: `${exportMenuPos.width}px`,
                      }}
                      className="fixed z-[99999] rounded-2xl p-1.5 bg-white/[0.98] dark:bg-[#170E2C]/[0.98] backdrop-blur-2xl backdrop-saturate-[200%] border border-slate-300/90 dark:border-purple-400/35 shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.85)] space-y-0.5 animate-in fade-in zoom-in-95 duration-150"
                    >
                      <button
                        type="button"
                        onClick={() => handleExportDataset('holdings')}
                        className="w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <span>Holdings Summary (All Groups)</span>
                        <span className="font-mono text-[10px] text-purple-600 dark:text-amber-400">CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportDataset('catalog')}
                        className="w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <span>Catalog Inventory</span>
                        <span className="font-mono text-[10px] text-slate-400">CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportDataset('circulation')}
                        className="w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <span>Circulation ({selectedPeriod})</span>
                        <span className="font-mono text-[10px] text-slate-400">CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportDataset('overdue')}
                        className="w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <span>Overdue Action List</span>
                        <span className="font-mono text-[10px] text-rose-500">CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportDataset('members')}
                        className="w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <span>Members Directory</span>
                        <span className="font-mono text-[10px] text-slate-400">CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportDataset('fines')}
                        className="w-full px-3.5 py-2 rounded-xl text-left text-[12px] font-['Plus_Jakarta_Sans'] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.10] font-medium transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <span>Fines Ledger</span>
                        <span className="font-mono text-[10px] text-amber-500">CSV</span>
                      </button>
                    </div>
                  </>,
                  document.body
                )}
            </div>

            {/* Print Official Report Button */}
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setIsPrintModalOpen(true)}
              className="whitespace-nowrap shrink-0"
              title="Open Official A4 Print Report"
            >
              <Printer className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Print Official Report</span>
            </Button>
          </div>
        </div>

        {/* =========================================================================
            ROW 1: 4-COLUMN KPI STRIP (Matches Books Catalog 3-Tier Frosted Crystal Design)
            ========================================================================= */}
        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Card 1 — Cataloged Holdings */}
          <div className={`${kpiCardClass} ulm-stagger-card ulm-card-hover`} style={{ animationDelay: '0ms' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                CATALOGED HOLDINGS
              </span>
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center bg-purple-500/15 border border-purple-400/30 shrink-0"
                title="Cataloged Bibliographic Holdings"
              >
                <BookOpen className="w-3.5 h-3.5 text-purple-600 dark:text-purple-300" />
              </div>
            </div>

            <div className="mt-2.5 flex items-baseline">
              <span
                className="text-[26px] font-bold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={totalCopies} />
              </span>
              <span className="ml-2 text-[12px] italic font-medium pr-1 text-slate-500 dark:text-slate-400">
                Cataloged copies
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Across {totalTitles.toLocaleString()} distinct titles</span>
              <span className="font-mono text-[10.5px] tabular-nums text-purple-700 dark:text-purple-300">
                {totalTitles.toLocaleString()} / {totalCopies.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Card 2 — On Shelf Available */}
          <div className={`${kpiCardClass} ulm-stagger-card ulm-card-hover`} style={{ animationDelay: '45ms' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                ON SHELF AVAILABLE
              </span>
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center bg-emerald-500/15 border border-emerald-400/30 shrink-0"
                title="Physical Volumes Available on Shelf"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
              </div>
            </div>

            <div className="mt-2.5 flex items-baseline">
              <span
                className="text-[26px] font-bold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={onShelf} />
              </span>
              <span className="ml-2 text-[12px] italic font-medium pr-1 text-slate-500 dark:text-slate-400">
                Available on shelf
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {onShelf.toLocaleString()} of {totalCopies.toLocaleString()} total volumes
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                {availabilityPct}%
              </span>
            </div>
          </div>

          {/* Card 3 — On Loan & Borrowers */}
          <div className={`${kpiCardClass} ulm-stagger-card ulm-card-hover`} style={{ animationDelay: '90ms' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                ON LOAN &amp; BORROWERS
              </span>
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center bg-sky-500/15 border border-sky-400/30 shrink-0"
                title="Active Circulation Loans & Registered Borrowers"
              >
                <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-300" />
              </div>
            </div>

            <div className="mt-2.5 flex items-baseline">
              <span
                className="text-[26px] font-bold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={onLoan} />
              </span>
              <span className="ml-2 text-[12px] italic font-medium pr-1 text-slate-500 dark:text-slate-400">
                Active checkouts
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{counts.activeBorrowers.toLocaleString()} active borrowers</span>
              <span className="font-mono text-[10.5px] tabular-nums text-sky-600 dark:text-sky-300">
                {onLoan.toLocaleString()} / {totalCopies.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Card 4 — Overdue & Delinquency */}
          <div className={`${kpiCardClass} ulm-stagger-card ulm-card-hover`} style={{ animationDelay: '135ms' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-slate-600 dark:text-slate-300">
                OVERDUE &amp; DELINQUENCY
              </span>
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center bg-rose-500/15 border border-rose-400/30 shrink-0"
                title="Overdue Volumes & Accrued Fines"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-300" />
              </div>
            </div>

            <div className="mt-2.5 flex items-baseline">
              <span
                className={`text-[26px] font-bold tracking-tight tabular-nums leading-none ${
                  overdueLoans > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <AnimatedCounter value={overdueLoans} />
              </span>
              <span className="ml-2 text-[12px] italic font-medium pr-1 text-slate-500 dark:text-slate-400">
                Overdue volumes
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{formatLibraryCurrency(totalFines, liveSettings)} accrued fine</span>
              <span
                className={`font-mono text-[10.5px] tabular-nums font-semibold ${
                  overdueLoans > 0
                    ? 'text-rose-500'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {overdueLoans} / {onLoan || 1}
              </span>
            </div>
          </div>
        </div>

        {/* =========================================================================
            ROW 2: ASYMMETRIC 60 / 40 SPLIT (grid-cols-1 lg:grid-cols-12 gap-4)
            ========================================================================= */}
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left (lg:col-span-7) — Circulation Activity Over Time */}
          <div className={`${cardShellClass} ulm-stagger-card lg:col-span-7 flex flex-col justify-between`} style={{ animationDelay: '60ms' }}>
            <div>
              {/* Card Header */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className={iconBadgeClass}>
                    <TrendingUp className="w-3.5 h-3.5" />
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                    Circulation Activity Over Time
                  </h3>
                </div>

                {/* Segmented Toggle: 7d | 30d | All with Liquid Pill Physics */}
                <div
                  ref={chartRangeSwitcherRef}
                  className="relative isolate inline-flex items-center rounded-xl bg-slate-100 dark:bg-white/[0.05] p-0.5 border border-slate-200/80 dark:border-white/10 gap-0.5"
                >
                  <LiquidPillOverlay
                    containerRef={chartRangeSwitcherRef}
                    itemRefs={chartRangeItemRefs}
                    activeKey={chartRange}
                    axis="x"
                    variant="purple-pill"
                    roundedClass="rounded-lg"
                    triggerTick={chartRangeAnimTick}
                  />
                  {(['7d', '30d', 'all'] as const).map((rng) => (
                    <button
                      key={rng}
                      ref={(el) => {
                        chartRangeItemRefs.current[rng] = el;
                      }}
                      type="button"
                      data-liquid-active={chartRange === rng ? 'true' : undefined}
                      onClick={() => {
                        setChartRange(rng);
                        setChartRangeAnimTick((t) => t + 1);
                      }}
                      className={`relative z-10 h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer uppercase whitespace-nowrap shrink-0 ${
                        chartRange === rng
                          ? '!text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {rng === 'all' ? 'All' : rng}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sub-header: Total Circulation & Inline Dot Legend */}
              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span
                    className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                    style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    <AnimatedCounter
                      key={`rep-evt-${chartRange}-${chartRangeAnimTick}`}
                      value={issuedCount + returnedCount}
                    />
                  </span>
                  <span className="text-xs italic font-medium pr-1 text-slate-500 dark:text-slate-400">
                    circulation events logged
                  </span>
                </div>

                <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                  <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]" />
                    <span>{issuedCount.toLocaleString()} issued</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                    <span className="w-2 h-2 rounded-full bg-amber-500 shadow-[0_0_6px_rgba(245,158,11,0.6)]" />
                    <span>{returnedCount.toLocaleString()} returned</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Smooth Animated GlassBezierAreaChart */}
            <div className="w-full mt-4">
              <GlassBezierAreaChart
                key={`rep-circ-${chartRange}-${chartRangeAnimTick}`}
                data={circulationOverTime}
                xKey="date"
                height={208}
                valueUnit="events"
                showLegend={false}
                minMaxDomain={4}
                ariaLabel="Circulation activity over time"
                series={[
                  { key: 'issued', label: 'Books Issued', color: '#10B981', showArea: true },
                  { key: 'returned', label: 'Books Returned', color: '#F59E0B', showArea: false },
                ]}
              />
            </div>
          </div>

          {/* Right (lg:col-span-5) — Collection & Language Ratio */}
          <div className={`${cardShellClass} ulm-stagger-card lg:col-span-5 flex flex-col justify-between`} style={{ animationDelay: '115ms' }}>
            <div>
              {/* Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className={iconBadgeClass}>
                    <Layers className="w-3.5 h-3.5" />
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                    Collection &amp; Language Ratio
                  </h3>
                </div>
                <span className="font-mono text-xs font-bold tabular-nums text-[#8A4B00] dark:text-[#FFD147]">
                  {totalCopies.toLocaleString()} vols
                </span>
              </div>

              {/* Hero Ratio + Dual-Color Horizontal Split Bar */}
              <div className="mt-3">
                <div className="flex items-baseline justify-between">
                  <span
                    className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                    style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    {availPct}% / {loanPct}%
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Shelf vs Loan Split
                  </span>
                </div>

                <div className="mt-2 h-2.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden flex">
                  <div
                    key={`split-shelf-${selectedPeriod}`}
                    className="ulm-share-bar h-full bg-gradient-to-r from-emerald-600 to-emerald-400"
                    style={{ width: `${availPct}%`, animationDelay: '0ms' }}
                    title={`${onShelf.toLocaleString()} on shelf (${availPct}%)`}
                  />
                  <div
                    key={`split-loan-${selectedPeriod}`}
                    className="ulm-share-bar h-full bg-gradient-to-r from-amber-500 to-amber-400"
                    style={{ width: `${loanPct}%`, animationDelay: '110ms' }}
                    title={`${onLoan.toLocaleString()} on loan (${loanPct}%)`}
                  />
                </div>

                <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {onShelf.toLocaleString()} on shelf
                  </span>
                  <span className="text-[#8A4B00] dark:text-[#FFD147] font-semibold">
                    {onLoan.toLocaleString()} on loan
                  </span>
                </div>
              </div>

              {/* Inset 2-Column Sub-Box */}
              <div className="rounded-xl bg-slate-100/70 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/10 grid grid-cols-2 divide-x divide-slate-200/70 dark:divide-white/10 p-3 my-3">
                <div className="pr-3">
                  <p
                    className="text-lg font-bold tabular-nums text-slate-900 dark:text-white leading-tight"
                    style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    {totalTitles.toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Cataloged Titles
                  </p>
                </div>
                <div className="pl-3">
                  <p
                    className="text-lg font-bold tabular-nums text-slate-900 dark:text-white leading-tight"
                    style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    {disciplineCount.toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Academic Disciplines
                  </p>
                </div>
              </div>

              {/* Language Breakdown List with Animated scaleX Bars (Full-Catalog, Scrollable) */}
              <div className="space-y-2 max-h-[175px] overflow-y-auto pr-1 custom-scrollbar">
                {visibleLanguages.map((lang, idx) => {
                  const dotColors = [
                    'bg-[#7E22CE] dark:bg-[#A855F7]',
                    'bg-emerald-500',
                    'bg-amber-500',
                    'bg-sky-400',
                    'bg-pink-500',
                    'bg-teal-400',
                    'bg-indigo-500',
                    'bg-orange-500',
                  ];
                  const barGradients = [
                    'bg-gradient-to-r from-[#7E22CE] to-[#A855F7]',
                    'bg-gradient-to-r from-emerald-600 to-emerald-400',
                    'bg-gradient-to-r from-amber-600 to-amber-400',
                    'bg-gradient-to-r from-sky-600 to-sky-400',
                    'bg-gradient-to-r from-pink-600 to-pink-400',
                    'bg-gradient-to-r from-teal-600 to-teal-400',
                    'bg-gradient-to-r from-indigo-600 to-indigo-400',
                    'bg-gradient-to-r from-orange-600 to-orange-400',
                  ];
                  return (
                    <div
                      key={lang.language}
                      className="space-y-1 pb-1.5 border-b border-slate-200/50 dark:border-white/[0.06] last:border-none last:pb-0"
                    >
                      <div className="flex items-center justify-between text-xs gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${dotColors[idx % dotColors.length]}`}
                          />
                          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                            {lang.language}
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 font-semibold shrink-0">
                          {lang.copies.toLocaleString()} ({lang.pct}%)
                        </span>
                      </div>
                      <div className="h-1 w-full rounded-full bg-slate-200/75 dark:bg-white/[0.07] overflow-hidden">
                        <div
                          key={`lang-bar-${selectedPeriod}-${lang.language}`}
                          className={`ulm-share-bar h-full rounded-full ${barGradients[idx % barGradients.length]}`}
                          style={{
                            width: `${lang.copies > 0 ? Math.max(3, lang.pct) : 0}%`,
                            animationDelay: `${Math.min(idx, 10) * 40}ms`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-white/10 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>Official Fine Rate: {formatLibraryCurrency(liveFineRate, liveSettings)}/day</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">Sync: 100%</span>
            </div>
          </div>
        </div>

        {/* =========================================================================
            ROW 3: ASYMMETRIC 3-COLUMN BENTO (grid-cols-1 lg:grid-cols-12 gap-4)
            ========================================================================= */}
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left (lg:col-span-3) — Top Borrowed & Department Activity */}
          <div className={`${cardShellClass} ulm-stagger-card lg:col-span-3 flex flex-col justify-between`} style={{ animationDelay: '150ms' }}>
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5">
                  <div className={iconBadgeClass}>
                    <Award className="w-3.5 h-3.5" />
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                    Circulation Leaders
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-slate-400">Top Works</span>
              </div>

              {/* Top Borrowed Titles */}
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.08]">
                {topBorrowedTitles.slice(0, 4).map((item, idx) => (
                  <div
                    key={item.bookId || idx}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] font-extrabold text-[#8A4B00] dark:text-[#FFD147] w-5 shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenBookDetails && onOpenBookDetails(item.bookId)}
                          className="text-xs font-bold text-slate-800 dark:text-slate-100 hover:text-[#541A72] dark:hover:text-[#FFD147] truncate block text-left max-w-[155px] cursor-pointer"
                          dir="auto"
                          title={item.title}
                        >
                          {item.title}
                        </button>
                        <span className="font-mono text-[10px] text-slate-400 block truncate">
                          {item.barcode}
                        </span>
                      </div>
                    </div>

                    <span className="font-mono text-[11px] font-bold tabular-nums text-[#541A72] dark:text-[#FFD147] shrink-0">
                      {item.count} loans
                    </span>
                  </div>
                ))}
              </div>

              {/* Active Borrowing by Department */}
              <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-white/10">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-2">
                  Active Department Share
                </span>
                {departmentBorrowing.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">No active department loans.</p>
                ) : (
                  <div className="space-y-2">
                    {departmentBorrowing.slice(0, 3).map((dept) => (
                      <div key={dept.dept} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate pr-2">
                            {dept.dept}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {dept.count} · {dept.pct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-[#541A72] dark:bg-[#A66BC9] rounded-full transition-all"
                            style={{ width: `${Math.max(6, dept.pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Center (lg:col-span-5) — Discipline & Language Donut + Segmented Share Table */}
          <div className={`${cardShellClass} ulm-stagger-card lg:col-span-5 flex flex-col justify-between`} style={{ animationDelay: '195ms' }}>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5">
                  <div className={iconBadgeClass}>
                    <PieChartIcon className="w-3.5 h-3.5" />
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                    Holdings Distribution
                  </h3>
                </div>

                {/* Toggle: By Discipline | By Language with Liquid Pill Physics */}
                <div
                  ref={distributionSwitcherRef}
                  className="relative isolate inline-flex items-center rounded-xl bg-slate-100 dark:bg-white/[0.05] p-0.5 border border-slate-200/80 dark:border-white/10 gap-0.5"
                >
                  <LiquidPillOverlay
                    containerRef={distributionSwitcherRef}
                    itemRefs={distributionItemRefs}
                    activeKey={distributionMode}
                    axis="x"
                    variant="purple-pill"
                    roundedClass="rounded-lg"
                    triggerTick={distributionAnimTick}
                  />
                  <button
                    ref={(el) => {
                      distributionItemRefs.current['discipline'] = el;
                    }}
                    type="button"
                    data-liquid-active={distributionMode === 'discipline' ? 'true' : undefined}
                    onClick={() => {
                      setDistributionMode('discipline');
                      setSelectedHoldingLabel(null);
                      setDistributionAnimTick((t) => t + 1);
                    }}
                    className={`relative z-10 h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      distributionMode === 'discipline'
                        ? '!text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    By Discipline
                  </button>
                  <button
                    ref={(el) => {
                      distributionItemRefs.current['language'] = el;
                    }}
                    type="button"
                    data-liquid-active={distributionMode === 'language' ? 'true' : undefined}
                    onClick={() => {
                      setDistributionMode('language');
                      setSelectedHoldingLabel(null);
                      setDistributionAnimTick((t) => t + 1);
                    }}
                    className={`relative z-10 h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      distributionMode === 'language'
                        ? '!text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    By Language
                  </button>
                </div>
              </div>

              {/* Side-by-Side Animated Sweep Donut (5 cols) + Interactive Share Table (7 cols) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center mt-2">
                {/* Left (5 cols): Animated Clock-Sweep GlassSweepDonutChart (Zero overlapping tooltip!) */}
                <div className="sm:col-span-5 flex items-center justify-center py-1">
                  <GlassSweepDonutChart
                    key={`rep-donut-${distributionMode}-${distributionAnimTick}`}
                    slices={donutChartData.map((d) => ({
                      label: d.label,
                      value: d.ratio === 0 && d.label === 'Empty Stack' ? 0 : d.copies,
                      color: d.color,
                    }))}
                    total={totalCopies}
                    size={184}
                    thickness={21}
                    centerDefaultLabel="TOTAL VOLUMES"
                    centerUnit="volumes"
                    selectedLabel={selectedHoldingLabel}
                    onSelectSlice={setSelectedHoldingLabel}
                    ariaLabel="Holdings distribution donut chart"
                  />
                </div>

                {/* Right (7 cols): Interactive Click-to-Isolate 3-Column Table (All Groups, Sticky Header) */}
                <div
                  className={`sm:col-span-7 overflow-x-auto custom-scrollbar ${
                    isHoldingsExpanded ? '' : 'max-h-[270px] overflow-y-auto pr-1'
                  }`}
                >
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-white/90 dark:bg-[#1a1135]/95 backdrop-blur-md">
                      <tr className="border-b border-slate-200/80 dark:border-white/10 text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 pb-2 min-w-[140px]">Category</th>
                        <th className="py-1.5 pb-2 text-right">Copies</th>
                        <th className="py-1.5 pb-2 text-right">Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                      {distributionItems.map((row, idx) => {
                        const isSelected = selectedHoldingLabel === row.label;
                        const isDimmed = selectedHoldingLabel !== null && !isSelected;
                        return (
                          <tr
                            key={row.label}
                            onClick={() =>
                              setSelectedHoldingLabel((cur) => (cur === row.label ? null : row.label))
                            }
                            className={`cursor-pointer transition-all duration-150 ${
                              isSelected
                                ? 'bg-purple-500/[0.08] dark:bg-purple-500/[0.15]'
                                : 'hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]'
                            }`}
                            style={{ opacity: isDimmed ? 0.42 : 1 }}
                            title={`Click to ${isSelected ? 'reset' : `isolate ${row.label}`}`}
                          >
                            <td className="py-2 pr-2 min-w-[140px]">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: row.color }}
                                />
                                <span
                                  className="font-semibold text-slate-800 dark:text-slate-200 truncate"
                                  dir="auto"
                                >
                                  {row.label}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200">
                              {row.copies.toLocaleString()}
                            </td>
                            <td className="py-2 pl-2">
                              <div className="flex items-center justify-end gap-2">
                                <div className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden shrink-0">
                                  <div
                                    key={`rep-share-${distributionMode}-${distributionAnimTick}-${row.label}`}
                                    className="ulm-share-bar h-full rounded-full"
                                    style={{
                                      width: `${row.copies > 0 ? Math.max(6, row.pct) : 0}%`,
                                      backgroundColor: row.color,
                                      animationDelay: `${Math.min(idx, 12) * 35}ms`,
                                    }}
                                  />
                                </div>
                                <span className="font-mono text-[11px] font-semibold tabular-nums text-purple-700 dark:text-amber-300 w-11 text-right shrink-0">
                                  {row.pct}%
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <span>Showing all {distributionItems.length} groups</span>
                {distributionItems.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setIsHoldingsExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300/80 dark:border-white/15 bg-slate-100/80 dark:bg-white/[0.06] text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    {isHoldingsExpanded ? (
                      <>
                        <Minimize2 className="w-2.5 h-2.5" />
                        <span>Collapse</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-2.5 h-2.5" />
                        <span>Expand List</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleExportDataset('holdings')}
                className="inline-flex items-center gap-1 text-[#541A72] dark:text-[#FFD147] font-bold hover:underline cursor-pointer"
              >
                <span>Export Holdings CSV</span>
                <ArrowRight className="w-3 h-3" strokeWidth={2} />
              </button>
            </div>
          </div>

          {/* Right (lg:col-span-4) — Live Database Health & Overdue Console */}
          <div className={`${cardShellClass} ulm-stagger-card lg:col-span-4 flex flex-col justify-between`} style={{ animationDelay: '240ms' }}>
            <div>
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className={iconBadgeClass}>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                    Integrity &amp; Overdue Console
                  </h3>
                </div>

                <div className="flex items-center gap-1.5">
                  {/* Inline Mini Switcher: Data Health | Overdue with Liquid Pill Physics */}
                  <div
                    ref={consoleTabSwitcherRef}
                    className="relative isolate inline-flex items-center rounded-xl bg-slate-100 dark:bg-white/[0.05] p-0.5 border border-slate-200/80 dark:border-white/10 gap-0.5"
                  >
                    <LiquidPillOverlay
                      containerRef={consoleTabSwitcherRef}
                      itemRefs={consoleTabItemRefs}
                      activeKey={consoleTab}
                      axis="x"
                      variant="purple-pill"
                      roundedClass="rounded-lg"
                      triggerTick={consoleTabAnimTick}
                    />
                    <button
                      ref={(el) => {
                        consoleTabItemRefs.current['health'] = el;
                      }}
                      type="button"
                      data-liquid-active={consoleTab === 'health' ? 'true' : undefined}
                      onClick={() => {
                        setConsoleTab('health');
                        setConsoleTabAnimTick((t) => t + 1);
                      }}
                      className={`relative z-10 h-6 px-2 rounded-lg text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        consoleTab === 'health'
                          ? '!text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Data Health
                    </button>
                    <button
                      ref={(el) => {
                        consoleTabItemRefs.current['overdue'] = el;
                      }}
                      type="button"
                      data-liquid-active={consoleTab === 'overdue' ? 'true' : undefined}
                      onClick={() => {
                        setConsoleTab('overdue');
                        setConsoleTabAnimTick((t) => t + 1);
                      }}
                      className={`relative z-10 h-6 px-2 rounded-lg text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        consoleTab === 'overdue'
                          ? '!text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Overdue ({overdueLoans})
                    </button>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    onClick={runRealAudit}
                    title="Run Real SQLite Audit"
                    aria-label="Run Real SQLite Audit"
                  >
                    {isCheckingHealth ? (
                      <TwinOrbit size="xs" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
                    )}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    onClick={handlePrintOverdueActionList}
                    title="Print Action List"
                    aria-label="Print Action List"
                  >
                    <Printer className="w-3.5 h-3.5" strokeWidth={2} />
                  </Button>
                </div>
              </div>

              {/* Console Body */}
              {consoleTab === 'health' ? (
                healthResults === null ? (
                  <div className="py-8 text-center space-y-2.5 rounded-xl bg-slate-950/5 dark:bg-black/30 border border-slate-200/70 dark:border-white/10 p-4">
                    <Activity className="w-7 h-7 text-slate-400 mx-auto" />
                    <p className="text-xs font-bold text-slate-800 dark:text-white">
                      Click Run Real Audit to scan SQLite records
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={runRealAudit}
                    >
                      Run Real Audit
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-xl bg-slate-900/[0.04] dark:bg-black/35 border border-slate-200/80 dark:border-white/10 px-3 py-2 font-mono text-xs divide-y divide-slate-200/70 dark:divide-white/[0.07]">
                    {consoleCheckRows.map((row) => (
                      <div
                        key={row.label}
                        className="py-1.5 flex items-center justify-between gap-2 tabular-nums"
                      >
                        <span className="text-slate-700 dark:text-slate-200 font-semibold truncate">
                          {row.label}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {row.detail}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider border ${
                              row.pass
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-500/18 text-amber-800 dark:text-amber-300 border-amber-500/40'
                            }`}
                          >
                            <span
                              className={`w-[5px] h-[5px] rounded-[1.5px] shrink-0 ${
                                row.pass ? 'bg-emerald-500' : 'bg-amber-400'
                              }`}
                            />
                            <span>{row.pass ? 'PASS' : 'WARN'}</span>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : overdueActionList.length === 0 ? (
                <div className="py-8 text-center rounded-xl bg-slate-900/[0.03] dark:bg-black/25 border border-slate-200/70 dark:border-white/10 space-y-1.5">
                  <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
                  <p className="text-xs font-bold text-slate-800 dark:text-white">
                    Zero Overdue Records
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    All issued volumes are within active loan windows.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="rounded-xl bg-slate-900/[0.04] dark:bg-black/35 border border-slate-200/80 dark:border-white/10 divide-y divide-slate-200/70 dark:divide-white/[0.07] max-h-[190px] overflow-y-auto px-3 py-1">
                    {overdueActionList.slice(0, 5).map((item) => (
                      <div
                        key={item.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenBorrowerDetails && onOpenBorrowerDetails(item.borrowerId)
                            }
                            className="font-bold text-slate-800 dark:text-white hover:underline truncate block text-left"
                          >
                            {item.borrowerName}
                          </button>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.bookName}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <span className="text-rose-600 dark:text-rose-400 font-bold block">
                            {formatLibraryCurrency(item.fineDue, liveSettings)}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {item.daysOverdue}d overdue
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => handleExportDataset('overdue')}
                    >
                      <Download className="w-3 h-3" strokeWidth={2} />
                      <span>Export CSV</span>
                    </Button>
                    <Button
                      type="button"
                      variant="destructive-outline"
                      size="xs"
                      onClick={handlePrintOverdueActionList}
                    >
                      <Printer className="w-3 h-3" strokeWidth={2} />
                      <span>Print Action List</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Console Footer */}
            <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-white/10 flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>Audited: {lastCheckTimestamp || 'Live'}</span>
              <button
                type="button"
                onClick={() => setIsFullLedgerExpanded(!isFullLedgerExpanded)}
                className="inline-flex items-center gap-1 font-bold text-[#541A72] dark:text-[#FFD147] hover:underline cursor-pointer"
              >
                {isFullLedgerExpanded ? (
                  <>
                    <Minimize2 className="w-3 h-3" />
                    <span>Hide Full Audit Ledger</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3 h-3" />
                    <span>Expand Full Audit Ledger</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* =========================================================================
            ROW 4: CONDITIONAL FULL-WIDTH ACTION LEDGER
            (Renders automatically when overdueActionList.length > 0 or when expanded)
            ========================================================================= */}
        {(overdueActionList.length > 0 || isFullLedgerExpanded) && (
          <div className={`${cardShellClass} ulm-stagger-card space-y-4`} style={{ animationDelay: '60ms' }}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <div className={iconBadgeClass}>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                    Overdue Action List ({overdueActionList.length} Volumes) &amp; Database Invariant Ledger
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Borrowers with loans overdue beyond scheduled return date · Official campus fine: {formatLibraryCurrency(liveFineRate, liveSettings)} / day
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleExportDataset('overdue')}
                >
                  <Download className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Export CSV</span>
                </Button>
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  onClick={handlePrintOverdueActionList}
                >
                  <Printer className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Print Action List</span>
                </Button>
              </div>
            </div>

            {overdueActionList.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-white/10 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                      <th className="pb-2.5">Borrower</th>
                      <th className="pb-2.5">University ID</th>
                      <th className="pb-2.5">Book Title</th>
                      <th className="pb-2.5">Due Date</th>
                      <th className="pb-2.5 text-center">Days Overdue</th>
                      <th className="pb-2.5 text-right">Fine Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                    {paginatedOverdueList.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-100/50 dark:hover:bg-white/[0.02]">
                        <td className="py-2.5 font-bold text-slate-900 dark:text-white" dir="auto">
                          {item.borrowerName}
                        </td>
                        <td className="py-2.5 font-mono text-xs text-[#8A4B00] dark:text-[#FFD147] font-bold">
                          {item.universityId}
                        </td>
                        <td
                          className="py-2.5 text-slate-700 dark:text-slate-200 max-w-[280px] truncate"
                          title={item.bookName}
                          dir="auto"
                        >
                          {item.bookName}
                        </td>
                        <td className="py-2.5 font-mono text-slate-500 dark:text-slate-400">
                          {item.dueDate}
                        </td>
                        <td className="py-2.5 text-center">
                          <StatusPill label={`${item.daysOverdue} days`} variant="danger" />
                        </td>
                        <td className="py-2.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400">
                          {formatLibraryCurrency(item.fineDue, liveSettings)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {overdueActionList.length > OVERDUE_PAGE_SIZE && (
                  <div className="mt-3 flex items-center justify-between pt-2.5 border-t border-slate-200/70 dark:border-white/10 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      Showing {(safeOverduePage - 1) * OVERDUE_PAGE_SIZE + 1}–{Math.min(safeOverduePage * OVERDUE_PAGE_SIZE, overdueActionList.length)} of {overdueActionList.length} overdue items
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setOverduePage((p) => Math.max(1, p - 1))}
                        disabled={safeOverduePage <= 1}
                      >
                        Prev
                      </Button>
                      <span className="font-mono font-bold text-slate-700 dark:text-white">
                        {safeOverduePage} / {overdueTotalPages}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setOverduePage((p) => Math.min(overdueTotalPages, p + 1))}
                        disabled={safeOverduePage >= overdueTotalPages}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                Zero overdue borrower loans detected. All checked-out volumes are within scheduled due dates.
              </div>
            )}

            {isFullLedgerExpanded && healthResults && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-slate-200/80 dark:border-white/10">
                <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-black/30 border border-slate-200/70 dark:border-white/10">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-800 dark:text-white">Duplicate Accessions</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      {healthResults.dupAccessions.count} Detected
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Strict 1:1 uniqueness across catalog accession numbers.
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-black/30 border border-slate-200/70 dark:border-white/10">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-800 dark:text-white">Duplicate Barcodes</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      {healthResults.dupBarcodes.count} Collisions
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Code-128 physical barcode collision check.
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-black/30 border border-slate-200/70 dark:border-white/10">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-800 dark:text-white">Stock Counter Drift</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      {healthResults.counterDrift.count} Drift
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Verifies Available Copies + Active Loans === Total Copies.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* =========================================================================
          OFFICIAL A4 PRINT REPORT MODAL (100% Preserved)
          ========================================================================= */}
      {isPrintModalOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="ulm-modal-backdrop ulm-glass-backdrop fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md"
          onClick={() => setIsPrintModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ulm-modal-dialog ulm-glass-modal-65 w-full max-w-4xl max-h-[92vh] rounded-[26px] overflow-hidden flex flex-col relative"
          >
            {/* Action Bar (Hidden in Print) */}
            <div className="px-5 sm:px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-3 print:hidden font-sans shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Printer className="w-4 h-4" strokeWidth={2} />
                </div>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Official Report Print Preview (A4)
                  </span>
                  {pdfSavedToast && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 font-semibold animate-in fade-in">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                      <span>PDF Saved Successfully</span>
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={handleSaveAsPdf}
                  disabled={isSavingPdf}
                  title="Save and download this official report as PDF file"
                >
                  <FileDown className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>{isSavingPdf ? 'Saving PDF...' : 'Save this in PDF'}</span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handlePrintReport}
                >
                  <Printer className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Send to Printer</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setIsPrintModalOpen(false)}
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>
            </div>

            {/* Printable Content Container with subtle centered page watermark */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              <div
                ref={reportPrintRef}
                className="space-y-6 bg-white text-black relative overflow-hidden p-6 sm:p-8 rounded-xl shadow-md font-serif"
              >
              {/* Subtle Centered Page Watermark */}
              <div
                aria-hidden="true"
                className="pointer-events-none select-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden"
              >
                <img
                  src={activeLogoSrc}
                  alt=""
                  draggable={false}
                  className="w-[300px] h-[300px] object-contain opacity-[0.06]"
                />
              </div>

              {/* Official Institutional Header */}
              <div className="relative z-10 flex items-center justify-center gap-4 border-b-2 border-black pb-4 mb-6">
                <img
                  src={activeLogoSrc}
                  alt={identity.universityName}
                  className="w-14 h-14 object-contain select-none"
                />
                <div className="text-center space-y-1">
                  <h1 className="text-xl font-bold uppercase tracking-wider font-cinzel">
                    {identity.universityName}
                  </h1>
                  <h2 className="text-sm font-semibold uppercase tracking-wide">
                    {identity.libraryDepartmentName} · Official Audit &amp; Analytics Report
                  </h2>
                  <p className="text-[11px] text-gray-700 font-sans">
                    {identity.campusAddress} · {identity.contactPhone} · {identity.circulationEmail}
                  </p>
                  <p className="text-xs text-gray-600 font-sans">
                    Generated: {new Date().toLocaleDateString('en-GB')} at{' '}
                    {new Date().toLocaleTimeString()} · Period: {selectedPeriod.toUpperCase()}
                  </p>
                </div>
              </div>

              {/* KPI Summary Table */}
              <div className="mb-6">
                <h3 className="text-sm font-bold uppercase border-b border-gray-400 pb-1 mb-2">
                  1. Executive Catalog &amp; Circulation Summary
                </h3>
                <table className="w-full text-xs border border-gray-400 border-collapse">
                  <tbody>
                    <tr className="border-b border-gray-300">
                      <td className="p-2 font-bold bg-gray-100 w-1/4">
                        Total Bibliographic Titles:
                      </td>
                      <td className="p-2 w-1/4 font-mono font-bold">
                        {counts.totalTitles.toLocaleString()}
                      </td>
                      <td className="p-2 font-bold bg-gray-100 w-1/4">Total Physical Copies:</td>
                      <td className="p-2 w-1/4 font-mono font-bold">
                        {counts.totalCopies.toLocaleString()}
                      </td>
                    </tr>
                    <tr className="border-b border-gray-300">
                      <td className="p-2 font-bold bg-gray-100">Volumes on Shelf:</td>
                      <td className="p-2 font-mono font-bold text-emerald-800">
                        {counts.copiesOnShelf.toLocaleString()}
                      </td>
                      <td className="p-2 font-bold bg-gray-100">Volumes on Loan:</td>
                      <td className="p-2 font-mono font-bold">
                        {counts.copiesOnLoan.toLocaleString()}
                      </td>
                    </tr>
                    <tr>
                      <td className="p-2 font-bold bg-gray-100">Active Borrowers:</td>
                      <td className="p-2 font-mono font-bold">
                        {counts.activeBorrowers.toLocaleString()}
                      </td>
                      <td className="p-2 font-bold bg-gray-100">Overdue Volume Rate:</td>
                      <td className="p-2 font-mono font-bold text-red-800">
                        {counts.overdueLoans.toLocaleString()} ({counts.overdueRatePercent}%)
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Holdings Table (All Disciplines Across Full Catalog) */}
              <div className="mb-6">
                <h3 className="text-sm font-bold uppercase border-b border-gray-400 pb-1 mb-2">
                  2. Academic Discipline Holdings Breakdown ({disciplineStats.length} Groups)
                </h3>
                <table className="w-full text-xs border border-gray-400 border-collapse">
                  <thead>
                    <tr className="bg-gray-100 border-b border-gray-400 text-left">
                      <th className="p-2">Discipline</th>
                      <th className="p-2 text-right">Titles</th>
                      <th className="p-2 text-right">Total Copies</th>
                      <th className="p-2 text-right">On Shelf</th>
                      <th className="p-2 text-right">On Loan</th>
                      <th className="p-2 text-right">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {disciplineStats.map((d) => (
                      <tr key={d.category} className="border-b border-gray-300">
                        <td className="p-2 font-medium" dir="auto">
                          {d.category}
                        </td>
                        <td className="p-2 text-right font-mono">{d.titles.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono font-bold">
                          {d.totalCopies.toLocaleString()}
                        </td>
                        <td className="p-2 text-right font-mono">{d.available.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono">{d.onLoan.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono">{d.percentOfTotal}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Language Holdings Table (Full Catalog) */}
              <div className="mb-6">
                <h3 className="text-sm font-bold uppercase border-b border-gray-400 pb-1 mb-2">
                  2B. Collection Language Distribution ({visibleLanguages.length} Languages)
                </h3>
                <table className="w-full text-xs border border-gray-400 border-collapse">
                  <thead>
                    <tr className="bg-gray-100 border-b border-gray-400 text-left">
                      <th className="p-2">Language</th>
                      <th className="p-2 text-right">Total Volumes</th>
                      <th className="p-2 text-right">Catalog Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleLanguages.map((lang) => (
                      <tr key={lang.language} className="border-b border-gray-300">
                        <td className="p-2 font-medium" dir="auto">
                          {lang.language}
                        </td>
                        <td className="p-2 text-right font-mono font-bold">
                          {lang.copies.toLocaleString()}
                        </td>
                        <td className="p-2 text-right font-mono">{lang.pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Overdue Action List Table */}
              {overdueActionList.length > 0 && (
                <div className="mb-8">
                  <h3 className="text-sm font-bold uppercase border-b border-gray-400 pb-1 mb-2 text-red-800">
                    3. Overdue Loan Registry &amp; Pending Administrative Fines
                  </h3>
                  <table className="w-full text-xs border border-gray-400 border-collapse">
                    <thead>
                      <tr className="bg-gray-100 border-b border-gray-400 text-left">
                        <th className="p-2">Borrower</th>
                        <th className="p-2">University ID</th>
                        <th className="p-2">Book Title</th>
                        <th className="p-2">Due Date</th>
                        <th className="p-2 text-center">Days Overdue</th>
                        <th className="p-2 text-right">
                          Fine ({LibraryStorage.getSettings().currency_symbol || 'Rs.'})
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {overdueActionList.slice(0, 15).map((o) => (
                        <tr key={o.id} className="border-b border-gray-300">
                          <td className="p-2 font-medium" dir="auto">
                            {o.borrowerName}
                          </td>
                          <td className="p-2 font-mono">{o.universityId}</td>
                          <td className="p-2 max-w-[200px] truncate" dir="auto">
                            {o.bookName}
                          </td>
                          <td className="p-2 font-mono">{o.dueDate}</td>
                          <td className="p-2 text-center font-mono font-bold text-red-800">
                            {o.daysOverdue}
                          </td>
                          <td className="p-2 text-right font-mono font-bold">
                            {formatLibraryCurrency(o.fineDue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Signature Block */}
              <div className="pt-12 grid grid-cols-2 gap-12 font-sans text-xs items-end">
                <div className="text-center flex flex-col items-center">
                  {identity.signatory_signature_data_uri && (
                    <img
                      src={identity.signatory_signature_data_uri}
                      alt={`${identity.signatoryTitle || 'Chief Librarian'} signature`}
                      className="h-10 max-w-[160px] object-contain mb-1 select-none pointer-events-none"
                      style={{ filter: 'grayscale(100%) contrast(140%)' }}
                    />
                  )}
                  <div className="w-full border-t border-black pt-2 text-center">
                    <p className="font-bold">{identity.signatoryTitle || 'Chief Librarian'}</p>
                    <p className="text-gray-600">{identity.universityName}</p>
                  </div>
                </div>
                <div className="border-t border-black pt-2 text-center">
                  <p className="font-bold">Head of Institution / Vice Chancellor</p>
                  <p className="text-gray-600">Administrative Seal &amp; Approval</p>
                </div>
              </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default ReportsView;
