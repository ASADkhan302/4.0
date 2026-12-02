"use client";

import * as React from "react";
import {
  ChartCard,
  KpiCard,
  DonutSlice,
} from "@/components/ui/library-charts-kpi";
import { BookOpen, Layers, CheckCircle2, Clock, MapPin } from "lucide-react";
import { Book, Almari, Transaction } from "../../types/library";
import { AlmariService } from "../../services/almariService";
import { LibraryStorage } from "../../services/storage";
import { LiquidPillOverlay } from "../ui/liquid-pill-physics";
import {
  formatLibraryCurrency,
  getEffectiveFinePerDay,
  getLocalTodayIso,
} from "../../utils/circulationRules";
import { useSystemSettings } from "../../utils/themeTransition";
import {
  GlassBezierAreaChart,
  GlassHatchedStackChart,
  GlassSweepDonutChart,
} from "../ui/GlassCharts";
import {
  UnlimitedStorageDriver,
  MAX_IN_MEMORY_RECORDS_THRESHOLD,
} from "../../services/unlimitedStorageDriver";
import type { DesktopDbStatsCounters } from "../../types/desktop";

function formatCounterLabel(key: string): string {
  return key
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export interface CatalogVisualAnalyticsProps {
  books?: Book[];
  transactions?: Transaction[];
  onSelectCategory?: (category: string) => void;
  onSwitchView?: (mode: "grid" | "list") => void;
}

type TimeframeKey = "7d" | "30d" | "semester" | "year";
type VelocityTab = "circulation" | "acquisitions";

const TIMEFRAME_PILL_LABELS: Record<TimeframeKey, string> = {
  "7d": "Past 7 Days",
  "30d": "Past 30 Days",
  "semester": "Current Semester",
  "year": "Academic Year",
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseIsoDateLocal(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "").trim());
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatDateIsoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatYearMonthShort(ym: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(ym);
  if (!m) return ym;
  const monIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${SHORT_MONTHS[monIdx]} '${m[1].slice(-2)}`;
}

function extractTxIsoDate(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : "";
}

function getDynamicTimeframeCaption(tf: TimeframeKey, todayIso: string): string {
  const now = parseIsoDateLocal(todayIso);
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  if (tf === "7d") return "past 7 days";
  if (tf === "30d") return "past 30 days";
  if (tf === "semester") {
    const termName = month >= 8 ? "Fall" : month <= 5 ? "Spring" : "Summer";
    return `${termName} ${year} semester`;
  }
  const startYear = month >= 8 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `academic year ${startYear}–${endShort}`;
}

type ExtendedBook = Book & {
  total_copies?: number;
  quantity?: number;
  classification?: string;
  material_type?: string;
};

interface DisciplineRow {
  discipline: string;
  available: number;
  issued: number;
  total: number;
}

export function CatalogVisualAnalytics({
  books: propBooks,
  transactions: propTransactions,
}: CatalogVisualAnalyticsProps) {
  const [timeframe, setTimeframe] = React.useState<TimeframeKey>("30d");
  const [velocityTab, setVelocityTab] = React.useState<VelocityTab>("circulation");
  const [showAllDisciplines, setShowAllDisciplines] = React.useState(false);
  const [timeframeAnimTick, setTimeframeAnimTick] = React.useState(1);
  const [capacitySyncTick, setCapacitySyncTick] = React.useState(0);
  const [selectedClassLabel, setSelectedClassLabel] = React.useState<string | null>(null);
  const [diskStats, setDiskStats] = React.useState<DesktopDbStatsCounters | null>(null);
  const timeframeSwitcherRef = React.useRef<HTMLDivElement | null>(null);
  const timeframeItemRefs = React.useRef<Record<string, HTMLElement | null>>({});

  React.useEffect(() => {
    let active = true;
    const refreshDiskStats = () => {
      void UnlimitedStorageDriver.getStats()
        .then((stats) => {
          if (active && stats) setDiskStats(stats);
        })
        .catch(() => {});
    };

    refreshDiskStats();
    const onCapSync = () => {
      setCapacitySyncTick((t) => t + 1);
      refreshDiskStats();
    };
    window.addEventListener("ulm-almari-capacity-sync", onCapSync);
    window.addEventListener("ulm-library-sync", onCapSync);
    window.addEventListener("ulm-library-data-changed", onCapSync);
    return () => {
      active = false;
      window.removeEventListener("ulm-almari-capacity-sync", onCapSync);
      window.removeEventListener("ulm-library-sync", onCapSync);
      window.removeEventListener("ulm-library-data-changed", onCapSync);
    };
  }, []);

  const todayIso = getLocalTodayIso();
  const isLargeDiskMode = Boolean(
    diskStats && diskStats.totalBooks > MAX_IN_MEMORY_RECORDS_THRESHOLD
  );

  const handleSelectTimeframe = (next: TimeframeKey) => {
    setTimeframe(next);
    setSelectedClassLabel(null);
    setTimeframeAnimTick((t) => t + 1);
  };

  // 1. Resolve Live Books (From Props or Central IndexedDB-backed Storage) + Master Placement Overrides
  const books: ExtendedBook[] = React.useMemo(() => {
    void capacitySyncTick;
    let rawBooks: ExtendedBook[] = [];
    if (propBooks && Array.isArray(propBooks)) {
      rawBooks = propBooks as ExtendedBook[];
    } else {
      rawBooks = LibraryStorage.getBooks() as ExtendedBook[];
    }

    const active = rawBooks.filter(
      (b) =>
        b.is_active === undefined ||
        b.is_active === true ||
        (b.is_active as unknown) === 1 ||
        (b.is_active as unknown) === "1" ||
        b.is_active !== false
    );

    const masterPlacements = AlmariService.getMasterPlacements();

    return active.map((b) => {
      const idKey = b.id ? String(b.id).trim() : "";
      const barcodeKey = b.barcode ? String(b.barcode).trim() : "";
      const override =
        (idKey && masterPlacements[idKey]) ||
        (barcodeKey && masterPlacements[barcodeKey]);
      if (override) {
        return {
          ...b,
          almari_id: override.almari_id,
          almari_code: override.almari_code,
          cupboard: override.almari_code,
          shelf_no: override.shelf_no,
        };
      }
      return b;
    });
  }, [propBooks, capacitySyncTick]);

  // 2. Resolve Registered Almaris & Cupboards (Always fresh from AlmariService)
  const almaris: Almari[] = React.useMemo(() => {
    void capacitySyncTick;
    try {
      return AlmariService.getAlmaris();
    } catch {
      return [];
    }
  }, [books, capacitySyncTick]);

  // 3. Resolve Live Circulation Transactions
  const circulationRecords = React.useMemo(() => {
    void capacitySyncTick;
    if (propTransactions && Array.isArray(propTransactions) && propTransactions.length > 0) {
      return propTransactions;
    }
    try {
      const fromStorage = LibraryStorage.getTransactions();
      if (Array.isArray(fromStorage) && fromStorage.length > 0) {
        return fromStorage;
      }
    } catch {}
    try {
      const raw =
        localStorage.getItem("ulm_circulation_records_v1") ||
        localStorage.getItem("ulm_lms_transactions_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  }, [propTransactions, capacitySyncTick]);

  // 4. Compute Core KPI Totals (uses < 2ms pre-aggregated disk counters above 10,000 books)
  const totalPhysicalVolumes = React.useMemo(() => {
    if (isLargeDiskMode && diskStats) {
      return Math.max(diskStats.totalVolumes || 0, diskStats.totalBooks || 0);
    }
    return books.reduce(
      (acc, b) => acc + Number(b.total_copies ?? b.total_quantity ?? b.copies ?? b.quantity ?? 1),
      0
    );
  }, [books, isLargeDiskMode, diskStats]);

  // Distinct Titles: read from diskStats in disk-paged mode (NEVER from 36-row propBooks window!)
  const distinctTitlesCount = React.useMemo(() => {
    if (isLargeDiskMode && diskStats) {
      return Math.max(0, diskStats.distinctTitles ?? diskStats.totalBooks ?? 0);
    }
    if (books.length === 0) return 0;
    const titleSet = new Set<string>();
    for (let i = 0; i < books.length; i++) {
      const b = books[i];
      const isbnClean = b.isbn ? String(b.isbn).replace(/[^0-9Xx]/g, "") : "";
      const key =
        isbnClean.length >= 6
          ? `isbn:${isbnClean}`
          : `title:${String(b.book_name || b.title || b.id || "").trim().toLowerCase()}|${String(b.author || "").trim().toLowerCase()}`;
      titleSet.add(key);
    }
    return titleSet.size;
  }, [books, isLargeDiskMode, diskStats]);

  const avgCopiesPerTitle = React.useMemo(() => {
    if (totalPhysicalVolumes === 0 || distinctTitlesCount === 0) return "0.00";
    return (totalPhysicalVolumes / Math.max(1, distinctTitlesCount)).toFixed(2);
  }, [totalPhysicalVolumes, distinctTitlesCount]);

  const activeLoansCount = React.useMemo(() => {
    if (isLargeDiskMode && diskStats) {
      return Math.max(diskStats.issuedBooks || 0, diskStats.activeLoans || 0);
    }
    const issuedBooksCount = books.reduce((acc, b) => {
      const statusLower = (b.status || "").toLowerCase();
      if (statusLower === "issued" || statusLower === "borrowed") {
        return acc + 1;
      }
      const total = Number(b.total_copies ?? b.total_quantity ?? b.copies ?? b.quantity ?? 1);
      const avail = Number(b.available_quantity ?? b.available_copies ?? total);
      return acc + Math.max(0, total - avail);
    }, 0);

    const activeCircCount = circulationRecords.filter((c: any) => {
      const st = String(c.status || "").toUpperCase();
      return st === "ACTIVE" || st === "ISSUED" || st === "OVERDUE";
    }).length;

    return Math.max(issuedBooksCount, activeCircCount);
  }, [books, circulationRecords, isLargeDiskMode, diskStats]);

  const availableVolumes =
    isLargeDiskMode && diskStats
      ? Math.max(0, diskStats.availableBooks ?? (totalPhysicalVolumes - activeLoansCount))
      : Math.max(0, totalPhysicalVolumes - activeLoansCount);

  const availabilityPercentage =
    totalPhysicalVolumes > 0
      ? ((availableVolumes / totalPhysicalVolumes) * 100).toFixed(1)
      : "0.0";

  const liveSettings = useSystemSettings();
  const liveFineRate = React.useMemo(
    () => getEffectiveFinePerDay(liveSettings),
    [liveSettings]
  );

  const overdueCount = React.useMemo(() => {
    if (isLargeDiskMode && diskStats && typeof diskStats.overdueLoans === "number") {
      return diskStats.overdueLoans;
    }
    return circulationRecords.filter((c: any) => {
      const st = String(c.status || "").toUpperCase();
      if (st === "OVERDUE") return true;
      const dueDate = c.dueDate || c.due_date;
      return (st === "ACTIVE" || st === "ISSUED") && dueDate && dueDate < todayIso;
    }).length;
  }, [circulationRecords, isLargeDiskMode, diskStats, todayIso]);

  // 5. Full Academic Discipline / Group Breakdown (Never truncated before counting!)
  const allDisciplineBreakdown: DisciplineRow[] = React.useMemo(() => {
    if (isLargeDiskMode && diskStats) {
      const sourceMap =
        Object.keys(diskStats.byDiscipline || {}).length > 0
          ? diskStats.byDiscipline
          : diskStats.byGroup || {};
      const entries = Object.entries(sourceMap)
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1]);

      if (entries.length === 0) {
        return [];
      }

      const issuedRatio =
        totalPhysicalVolumes > 0 ? Math.min(1, activeLoansCount / totalPhysicalVolumes) : 0;

      return entries.map(([key, total]) => {
        const issued = Math.round(total * issuedRatio);
        return {
          discipline: formatCounterLabel(key),
          available: Math.max(0, total - issued),
          issued,
          total,
        };
      });
    }

    if (books.length === 0) {
      return [];
    }

    const groupMap: Record<string, { available: number; issued: number; total: number }> = {};

    books.forEach((b) => {
      const disc = (b.discipline || b.category || "General Stack").trim();
      if (!groupMap[disc]) {
        groupMap[disc] = { available: 0, issued: 0, total: 0 };
      }
      const copies = Number(b.total_copies ?? b.total_quantity ?? b.copies ?? b.quantity ?? 1);
      const statusLower = (b.status || "").toLowerCase();
      const isIssued = statusLower === "issued" || statusLower === "borrowed";

      groupMap[disc].total += copies;
      if (isIssued) {
        groupMap[disc].issued += copies;
      } else {
        const avail = Number(b.available_quantity ?? b.available_copies ?? copies);
        const loaned = Math.max(0, copies - avail);
        groupMap[disc].available += Math.max(0, copies - loaned);
        groupMap[disc].issued += loaned;
      }
    });

    return Object.entries(groupMap)
      .map(([discipline, counts]) => ({
        discipline,
        available: counts.available,
        issued: counts.issued,
        total: counts.total,
      }))
      .sort((a, b) => b.total - a.total);
  }, [books, isLargeDiskMode, diskStats, activeLoansCount, totalPhysicalVolumes]);

  // Exact active discipline count (e.g., 12 ACTIVE DISCIPLINES — never capped at 5!)
  const activeDisciplinesCount = React.useMemo(() => {
    if (isLargeDiskMode && diskStats) {
      const byDisc = Object.values(diskStats.byDiscipline || {}).filter((v) => v > 0).length;
      if (byDisc > 0) return byDisc;
      const byGrp = Object.values(diskStats.byGroup || {}).filter((v) => v > 0).length;
      if (byGrp > 0) return byGrp;
    }
    return allDisciplineBreakdown.length;
  }, [isLargeDiskMode, diskStats, allDisciplineBreakdown]);

  // Visible bar chart slice: Top 7 + "Other" (8 bars max) by default, or all bars on "View All"
  const visibleDisciplineBars: DisciplineRow[] = React.useMemo(() => {
    if (allDisciplineBreakdown.length === 0) {
      return [{ discipline: "General Holdings", available: 0, issued: 0, total: 0 }];
    }
    if (showAllDisciplines || allDisciplineBreakdown.length <= 8) {
      return allDisciplineBreakdown;
    }
    const top7 = allDisciplineBreakdown.slice(0, 7);
    const rest = allDisciplineBreakdown.slice(7);
    const otherAvail = rest.reduce((sum, r) => sum + r.available, 0);
    const otherIssued = rest.reduce((sum, r) => sum + r.issued, 0);
    return [
      ...top7,
      {
        discipline: `Other (${rest.length})`,
        available: otherAvail,
        issued: otherIssued,
        total: otherAvail + otherIssued,
      },
    ];
  }, [allDisciplineBreakdown, showAllDisciplines]);

  // 6. Dynamic Collection Classification Breakdown (Donut Chart Data — sums faithfully to 100%)
  const classificationDonut: DonutSlice[] = React.useMemo(() => {
    const slots: (1 | 2 | 3 | 4 | 5)[] = [1, 2, 3, 4, 5];

    const buildDonutSlices = (entries: Array<[string, number]>): DonutSlice[] => {
      if (entries.length === 0) {
        return [{ label: "General Stack", value: 0, slot: 1 }];
      }
      if (entries.length <= 5) {
        return entries.map(([label, value], idx) => ({
          label,
          value,
          slot: slots[idx % slots.length],
        }));
      }
      const top5 = entries.slice(0, 5);
      const restSum = entries.slice(5).reduce((acc, [, v]) => acc + v, 0);
      const slices: DonutSlice[] = top5.map(([label, value], idx) => ({
        label,
        value,
        slot: slots[idx % slots.length],
      }));
      if (restSum > 0) {
        slices.push({
          label: `Other (${entries.length - 5})`,
          value: restSum,
          slot: 4,
        });
      }
      return slices;
    };

    if (isLargeDiskMode && diskStats) {
      const sourceMap =
        Object.keys(diskStats.byDiscipline || {}).length > 0
          ? diskStats.byDiscipline
          : Object.keys(diskStats.byGroup || {}).length > 0
          ? diskStats.byGroup
          : diskStats.byLanguage || {};
      const entries = Object.entries(sourceMap)
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([key, value]): [string, number] => [formatCounterLabel(key), value]);

      if (entries.length === 0) {
        return [{ label: "General Stack", value: totalPhysicalVolumes, slot: 1 }];
      }
      return buildDonutSlices(entries);
    }

    if (books.length === 0) {
      return [{ label: "General Stack", value: 0, slot: 1 }];
    }

    const categoryMap: Record<string, number> = {};

    books.forEach((b) => {
      let category = b.classification || b.material_type;
      if (!category) {
        const catLower = (b.category || b.discipline || "").toLowerCase();
        if (catLower.includes("text") || catLower.includes("course")) category = "Core Textbooks";
        else if (catLower.includes("ref") || catLower.includes("encycl")) category = "Reference & Rare";
        else if (catLower.includes("thesis") || catLower.includes("research")) category = "Theses & Dissertations";
        else if (catLower.includes("journal") || catLower.includes("periodical")) category = "Journals & Periodicals";
        else category = b.discipline || b.category || "General Stack";
      }
      const copies = Number(b.total_copies ?? b.total_quantity ?? b.copies ?? b.quantity ?? 1);
      categoryMap[category] = (categoryMap[category] || 0) + copies;
    });

    const entries = Object.entries(categoryMap)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);

    return buildDonutSlices(entries);
  }, [books, isLargeDiskMode, diskStats, totalPhysicalVolumes]);

  // 7A. Real Circulation Velocity (Strictly from real issue_date & return_date transactions!)
  const circulationFlowData = React.useMemo(() => {
    const today = parseIsoDateLocal(todayIso);
    const txDates = circulationRecords.map((c: any) => ({
      issueIso: extractTxIsoDate(c.issue_date ?? c.issueDate ?? c.created_at),
      returnIso: extractTxIsoDate(c.return_date ?? c.returnDate ?? c.returned_at),
      status: String(c.status || "").toUpperCase(),
    }));

    if (timeframe === "7d") {
      const buckets: Array<{ iso: string; period: string; issued: number; returned: number }> = [];
      for (let offset = 6; offset >= 0; offset--) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
        const iso = formatDateIsoLocal(d);
        buckets.push({
          iso,
          period: `${SHORT_DAYS[d.getDay()]} ${d.getDate()}`,
          issued: 0,
          returned: 0,
        });
      }
      const byIso = new Map(buckets.map((b) => [b.iso, b]));
      for (const tx of txDates) {
        if (tx.issueIso && byIso.has(tx.issueIso)) {
          byIso.get(tx.issueIso)!.issued += 1;
        }
        if (tx.returnIso && byIso.has(tx.returnIso)) {
          byIso.get(tx.returnIso)!.returned += 1;
        }
      }
      return buckets;
    }

    if (timeframe === "30d") {
      const buckets: Array<{ start: string; end: string; period: string; issued: number; returned: number }> = [];
      for (let w = 3; w >= 0; w--) {
        const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - w * 7);
        const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (w * 7 + 6));
        const startIso = formatDateIsoLocal(start);
        const endIso = formatDateIsoLocal(end);
        buckets.push({
          start: startIso,
          end: endIso,
          period: `${SHORT_MONTHS[start.getMonth()]} ${start.getDate()}`,
          issued: 0,
          returned: 0,
        });
      }
      for (const tx of txDates) {
        for (const b of buckets) {
          if (tx.issueIso && tx.issueIso >= b.start && tx.issueIso <= b.end) {
            b.issued += 1;
          }
          if (tx.returnIso && tx.returnIso >= b.start && tx.returnIso <= b.end) {
            b.returned += 1;
          }
        }
      }
      return buckets;
    }

    if (timeframe === "semester") {
      const curYear = today.getFullYear();
      const curMonth = today.getMonth() + 1;
      // Current semester 5-month window anchored on local today
      const monthPairs: Array<{ y: number; m: number }> = [];
      if (curMonth >= 8) {
        for (let m = 8; m <= 12; m++) monthPairs.push({ y: curYear, m });
      } else if (curMonth <= 5) {
        for (let m = 1; m <= 5; m++) monthPairs.push({ y: curYear, m });
      } else {
        for (let offset = 4; offset >= 0; offset--) {
          const d = new Date(curYear, today.getMonth() - offset, 1);
          monthPairs.push({ y: d.getFullYear(), m: d.getMonth() + 1 });
        }
      }
      const buckets = monthPairs.map(({ y, m }) => {
        const ym = `${y}-${String(m).padStart(2, "0")}`;
        return {
          ym,
          period: `${SHORT_MONTHS[m - 1]} '${String(y).slice(-2)}`,
          issued: 0,
          returned: 0,
        };
      });
      const byYm = new Map(buckets.map((b) => [b.ym, b]));
      for (const tx of txDates) {
        const iYm = tx.issueIso.slice(0, 7);
        const rYm = tx.returnIso.slice(0, 7);
        if (iYm && byYm.has(iYm)) byYm.get(iYm)!.issued += 1;
        if (rYm && byYm.has(rYm)) byYm.get(rYm)!.returned += 1;
      }
      return buckets;
    }

    // "year" — Trailing 12 months ending current local month
    const buckets: Array<{ ym: string; period: string; issued: number; returned: number }> = [];
    for (let offset = 11; offset >= 0; offset--) {
      const d = new Date(today.getFullYear(), today.getMonth() - offset, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      buckets.push({
        ym,
        period: `${SHORT_MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(-2)}`,
        issued: 0,
        returned: 0,
      });
    }
    const byYm = new Map(buckets.map((b) => [b.ym, b]));
    for (const tx of txDates) {
      const iYm = tx.issueIso.slice(0, 7);
      const rYm = tx.returnIso.slice(0, 7);
      if (iYm && byYm.has(iYm)) byYm.get(iYm)!.issued += 1;
      if (rYm && byYm.has(rYm)) byYm.get(rYm)!.returned += 1;
    }
    return buckets;
  }, [timeframe, circulationRecords, todayIso]);

  // 7B. Real Catalog Acquisitions Trend (Strictly from diskStats.byMonth or books date_added)
  const catalogAcquisitionsData = React.useMemo(() => {
    const monthWindow =
      timeframe === "7d" ? 3 : timeframe === "30d" ? 4 : timeframe === "semester" ? 6 : 12;

    if (isLargeDiskMode && diskStats && Object.keys(diskStats.byMonth || {}).length > 0) {
      const monthEntries = Object.entries(diskStats.byMonth)
        .filter(([, count]) => count > 0)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-monthWindow);

      if (monthEntries.length > 0) {
        return monthEntries.map(([ym, added]) => ({
          period: formatYearMonthShort(ym),
          added,
        }));
      }
    }

    // Standard mode: group real books by YYYY-MM date_added
    const byMonth: Record<string, number> = {};
    for (const b of books) {
      const iso = extractTxIsoDate((b as any).date_added ?? (b as any).created_at);
      if (!iso) continue;
      const ym = iso.slice(0, 7);
      const copies = Number(b.total_copies ?? b.total_quantity ?? b.copies ?? b.quantity ?? 1);
      byMonth[ym] = (byMonth[ym] || 0) + copies;
    }
    const entries = Object.entries(byMonth)
      .filter(([, count]) => count > 0)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-monthWindow);

    if (entries.length > 0) {
      return entries.map(([ym, added]) => ({
        period: formatYearMonthShort(ym),
        added,
      }));
    }

    const today = parseIsoDateLocal(todayIso);
    const fallback: Array<{ period: string; added: number }> = [];
    for (let offset = Math.min(monthWindow, 6) - 1; offset >= 0; offset--) {
      const d = new Date(today.getFullYear(), today.getMonth() - offset, 1);
      fallback.push({
        period: `${SHORT_MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(-2)}`,
        added: 0,
      });
    }
    return fallback;
  }, [timeframe, isLargeDiskMode, diskStats, books, todayIso]);

  // 8. Dynamic Physical Stacks & Density (Strictly real registered Almaris & valid placements)
  const stacksDensity = React.useMemo(() => {
    void capacitySyncTick;
    if (almaris.length === 0) {
      return [];
    }

    const capMap = AlmariService.getShelfCapacities();
    const masterPlacements = AlmariService.getMasterPlacements();

    if (isLargeDiskMode) {
      // Count valid placements from AlmariService.getMasterPlacements() strictly matching existing Almaris
      const idToCode = new Map<string, string>();
      const validCodes = new Set<string>();
      for (const a of almaris) {
        if (a.id) idToCode.set(String(a.id), a.code.toUpperCase());
        if (a.code) validCodes.add(a.code.toUpperCase());
      }

      const countsByAlmariCode = new Map<string, number>();
      for (const placement of Object.values(masterPlacements)) {
        if (!placement) continue;
        const matchedCode =
          (placement.almari_id && idToCode.get(String(placement.almari_id))) ||
          (placement.almari_code && validCodes.has(placement.almari_code.toUpperCase())
            ? placement.almari_code.toUpperCase()
            : null);
        if (matchedCode) {
          countsByAlmariCode.set(matchedCode, (countsByAlmariCode.get(matchedCode) || 0) + 1);
        }
      }

      return almaris.map((almari) => ({
        name: `${almari.code} • ${almari.name_en || almari.name_ur || "Main Stack"}`,
        code: almari.code,
        count: countsByAlmariCode.get(almari.code.toUpperCase()) || 0,
        location: almari.location || almari.location_note || "Main Hall • Ground Floor",
        capacity: AlmariService.getAlmariTotalCapacity(almari, capMap),
      }));
    }

    return almaris.map((almari) => {
      const assignedCount = books
        .filter(
          (b) =>
            b.almari_id === almari.id ||
            (b.almari_code && b.almari_code.toUpperCase() === almari.code.toUpperCase()) ||
            (b.cupboard && b.cupboard.toUpperCase() === almari.code.toUpperCase())
        )
        .reduce(
          (sum, b) => sum + Number(b.total_copies ?? b.total_quantity ?? b.copies ?? b.quantity ?? 1),
          0
        );

      return {
        name: `${almari.code} • ${almari.name_en || almari.name_ur || "Main Stack"}`,
        code: almari.code,
        count: assignedCount,
        location: almari.location || almari.location_note || "Main Hall • Ground Floor",
        capacity: AlmariService.getAlmariTotalCapacity(almari, capMap),
      };
    });
  }, [almaris, books, isLargeDiskMode, capacitySyncTick]);

  const assignedTotal = React.useMemo(() => {
    if (almaris.length === 0) return 0;
    const rawSum = stacksDensity.reduce((s, a) => s + a.count, 0);
    return Math.min(totalPhysicalVolumes, rawSum);
  }, [almaris.length, stacksDensity, totalPhysicalVolumes]);

  const unassignedCount = Math.max(0, totalPhysicalVolumes - assignedTotal);
  const assignedPct =
    totalPhysicalVolumes > 0
      ? Math.min(100, Math.round((assignedTotal / totalPhysicalVolumes) * 100))
      : 0;

  const timeframeCaption = getDynamicTimeframeCaption(timeframe, todayIso);

  return (
    <div className="space-y-6">
      {/* Institutional Header & Timeframe Switcher */}
      <div className="rounded-[22px] bg-gradient-to-br from-white/50 via-white/30 to-white/15 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[175%] p-4 border border-white/60 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.45),0_8px_24px_rgba(0,0,0,0.16)] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-['Playfair_Display',Georgia,serif] text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Campus Holdings, Circulation Velocity &amp; Stack Distribution
          </h2>
        </div>

        {/* Squircle Timeframe Switcher with Liquid Pill Physics */}
        <div
          ref={timeframeSwitcherRef}
          role="radiogroup"
          aria-label="Analytics Timeframe"
          className="relative isolate inline-flex items-center rounded-xl bg-white/45 dark:bg-white/[0.05] p-1 border border-white/60 dark:border-white/10 gap-0.5"
        >
          <LiquidPillOverlay
            containerRef={timeframeSwitcherRef}
            itemRefs={timeframeItemRefs}
            activeKey={timeframe}
            axis="x"
            variant="purple-pill"
            roundedClass="rounded-lg"
            triggerTick={timeframeAnimTick}
          />
          {(Object.keys(TIMEFRAME_PILL_LABELS) as TimeframeKey[]).map((key) => (
            <button
              key={key}
              ref={(el) => {
                timeframeItemRefs.current[key] = el;
              }}
              type="button"
              role="radio"
              aria-checked={timeframe === key}
              data-liquid-active={timeframe === key ? "true" : undefined}
              onClick={() => handleSelectTimeframe(key)}
              className={`relative z-10 h-8 rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                timeframe === key
                  ? "!text-white"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {TIMEFRAME_PILL_LABELS[key]}
            </button>
          ))}
        </div>
      </div>

      {/* Row 1: Top Institutional KPI Cards with Live Dynamic Counts */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Cataloged Volumes"
          value={totalPhysicalVolumes.toLocaleString()}
          period={`Across ${activeDisciplinesCount} active ${activeDisciplinesCount === 1 ? "discipline" : "disciplines"}`}
          icon={<BookOpen className="w-3.5 h-3.5" />}
        />
        <KpiCard
          label="Active Circulation Loans"
          value={activeLoansCount.toLocaleString()}
          period={activeLoansCount === 0 ? "All volumes currently in stack" : `${activeLoansCount.toLocaleString()} volumes checked out`}
          icon={<Layers className="w-3.5 h-3.5" />}
        />
        <KpiCard
          label="Shelf Availability Index"
          value={`${availabilityPercentage}%`}
          period={`${availableVolumes.toLocaleString()} of ${totalPhysicalVolumes.toLocaleString()} volumes on shelf`}
          icon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />}
        />
        <KpiCard
          label="Overdue / Delinquency"
          value={overdueCount.toLocaleString()}
          period={overdueCount > 0 ? `Accruing fines (${formatLibraryCurrency(liveFineRate, liveSettings)}/day)` : "Zero overdue borrower accounts"}
          icon={<Clock className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />}
        />
      </div>

      {/* Row 2: Charts Grid (GlassBezierAreaChart + GlassHatchedStackChart) */}
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          className="min-w-0 overflow-hidden"
          title={
            velocityTab === "circulation"
              ? "Circulation Velocity (Issue vs Return Flow)"
              : "Catalog Acquisitions (Books Added)"
          }
          subtitle={
            velocityTab === "circulation"
              ? `Real volumes checked out vs returned during ${timeframeCaption}`
              : `Real monthly catalog additions during ${timeframeCaption}`
          }
          actions={
            <div
              role="tablist"
              aria-label="Velocity chart mode"
              className="inline-flex items-center rounded-lg bg-slate-900/[0.05] dark:bg-white/[0.06] p-0.5 border border-slate-200/80 dark:border-white/[0.12] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={velocityTab === "circulation"}
                onClick={() => setVelocityTab("circulation")}
                className={`ulm-kpi-label px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap !min-h-0 ${
                  velocityTab === "circulation"
                    ? "bg-[#4c1d95] text-white shadow-xs dark:bg-amber-400 dark:text-slate-950"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                Circulation Flow
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={velocityTab === "acquisitions"}
                onClick={() => setVelocityTab("acquisitions")}
                className={`ulm-kpi-label px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap !min-h-0 ${
                  velocityTab === "acquisitions"
                    ? "bg-[#4c1d95] text-white shadow-xs dark:bg-amber-400 dark:text-slate-950"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                Catalog Acquisitions
              </button>
            </div>
          }
        >
          {velocityTab === "circulation" ? (
            <GlassBezierAreaChart
              key={`vel-circ-${timeframe}-${timeframeAnimTick}`}
              data={circulationFlowData}
              xKey="period"
              height={224}
              valueUnit="vols"
              emptyStateLabel="No circulation activity in selected period"
              ariaLabel="Real circulation issue and return flow over time"
              series={[
                { key: "issued", label: "Books Issued", color: "#A855F7", showArea: true },
                { key: "returned", label: "Books Returned", color: "#F59E0B", showArea: false },
              ]}
            />
          ) : (
            <GlassBezierAreaChart
              key={`vel-acq-${timeframe}-${timeframeAnimTick}`}
              data={catalogAcquisitionsData}
              xKey="period"
              height={224}
              valueUnit="vols"
              emptyStateLabel="No catalog acquisitions recorded in period"
              ariaLabel="Monthly book acquisitions added to catalog"
              series={[
                { key: "added", label: "Books Added", color: "#10B981", showArea: true },
              ]}
            />
          )}
        </ChartCard>

        <ChartCard
          className="min-w-0 overflow-hidden"
          title="Holdings by Academic Discipline (Available vs Issued)"
          subtitle={
            allDisciplineBreakdown.length > 8 && !showAllDisciplines
              ? `Top 7 + Other across ${activeDisciplinesCount} active disciplines`
              : `Real breakdown across ${activeDisciplinesCount} active ${activeDisciplinesCount === 1 ? "discipline" : "disciplines"}`
          }
          actions={
            allDisciplineBreakdown.length > 8 ? (
              <button
                type="button"
                onClick={() => setShowAllDisciplines((prev) => !prev)}
                className="ulm-kpi-label inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white/70 dark:bg-white/[0.06] hover:bg-white dark:hover:bg-white/[0.12] border border-slate-200/85 dark:border-white/[0.14] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 !min-h-0"
              >
                {showAllDisciplines
                  ? "Show Top 8"
                  : `View All (${allDisciplineBreakdown.length})`}
              </button>
            ) : undefined
          }
        >
          <GlassHatchedStackChart
            key={`disc-${timeframe}-${showAllDisciplines ? "all" : "top8"}-${timeframeAnimTick}`}
            data={visibleDisciplineBars.map((d) => ({
              label: d.discipline,
              available: d.available,
              issued: d.issued,
              total: d.available + d.issued,
            }))}
            height={224}
            availableLabel="On Shelf Available"
            issuedLabel="Currently Issued"
            ariaLabel="Holdings comparison across departments"
          />
        </ChartCard>
      </div>

      {/* Row 3: Collection Breakdown Donut + Stacks Density Info Card */}
      <div className="grid gap-6 lg:grid-cols-3 items-stretch">
        {/* Left Card — Collection Classification Breakdown (Balanced Donut + Rich Breakdown + Telemetry Footer) */}
        <section className="lg:col-span-2 min-w-0 ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-2xl backdrop-saturate-[185%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_12px_32px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.20),0_12px_36px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-5">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                Collection Classification Breakdown
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                Physical acquisition distribution across library assets
              </p>
            </div>
            <span className="inline-flex items-center gap-2 font-['JetBrains_Mono'] text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-md bg-purple-500/12 border border-purple-400/30 text-purple-700 dark:text-purple-200 shrink-0">
              <span className="w-1.5 h-1.5 rounded-[1.5px] bg-purple-500 dark:bg-purple-400" />
              <span>
                {activeDisciplinesCount} ACTIVE DISCIPLINE{activeDisciplinesCount === 1 ? "" : "S"}
              </span>
            </span>
          </div>

          {/* 2-Column Content Area */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            {/* Left — Animated Clock-Sweep Interactive Frosted Donut Chart */}
            <div className="md:col-span-5 flex items-center justify-center">
              <GlassSweepDonutChart
                key={`donut-${timeframe}-${timeframeAnimTick}`}
                slices={classificationDonut.map((d, idx) => {
                  const gradients: Array<[string, string]> = [
                    ["#7E22CE", "#F59E0B"],
                    ["#D97706", "#FBBF24"],
                    ["#059669", "#34D399"],
                    ["#0284C7", "#38BDF8"],
                    ["#DB2777", "#F472B6"],
                    ["#6366F1", "#A5B4FC"],
                  ];
                  return {
                    label: d.label,
                    value: d.value,
                    gradient: gradients[idx % gradients.length],
                  };
                })}
                total={totalPhysicalVolumes}
                size={208}
                thickness={22}
                centerDefaultLabel="TOTAL VOLUMES"
                centerUnit="volumes"
                selectedLabel={selectedClassLabel}
                onSelectSlice={setSelectedClassLabel}
                ariaLabel="Breakdown of collection by resource classification"
              />
            </div>

            {/* Right — Interactive Click-to-Isolate Discipline Rows + Summary Telemetry */}
            <div className="md:col-span-7 space-y-3 min-w-0">
              <div className="max-h-[168px] overflow-y-auto custom-scrollbar pr-1 space-y-2">
                {classificationDonut.map((d, idx) => {
                  const pct =
                    totalPhysicalVolumes > 0
                      ? Math.round((d.value / totalPhysicalVolumes) * 100)
                      : 0;
                  const isSelected = selectedClassLabel === d.label;
                  const isDimmed = selectedClassLabel !== null && !isSelected;
                  const dotClasses = [
                    "bg-gradient-to-tr from-[#7E22CE] via-[#A855F7] to-amber-400 shadow-[0_0_8px_rgba(168,85,247,0.65)]",
                    "bg-gradient-to-tr from-amber-600 to-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.55)]",
                    "bg-gradient-to-tr from-emerald-600 to-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.55)]",
                    "bg-gradient-to-tr from-blue-600 to-sky-400 shadow-[0_0_8px_rgba(96,165,250,0.55)]",
                    "bg-gradient-to-tr from-pink-600 to-rose-400 shadow-[0_0_8px_rgba(244,114,182,0.55)]",
                    "bg-gradient-to-tr from-indigo-600 to-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.55)]",
                  ];
                  const barClasses = [
                    "bg-gradient-to-r from-[#7E22CE] via-[#A855F7] to-amber-400",
                    "bg-gradient-to-r from-amber-600 to-amber-400",
                    "bg-gradient-to-r from-emerald-600 to-emerald-400",
                    "bg-gradient-to-r from-blue-600 to-sky-400",
                    "bg-gradient-to-r from-pink-600 to-rose-400",
                    "bg-gradient-to-r from-indigo-600 to-indigo-400",
                  ];
                  return (
                    <button
                      key={d.label}
                      type="button"
                      onClick={() =>
                        setSelectedClassLabel((cur) => (cur === d.label ? null : d.label))
                      }
                      className={`w-full text-left rounded-2xl px-4 py-3 border transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 ${
                        isSelected
                          ? "bg-purple-500/[0.09] dark:bg-purple-500/[0.14] border-purple-400/50 dark:border-amber-400/45 shadow-sm"
                          : "bg-white/70 dark:bg-white/[0.04] hover:bg-white/90 dark:hover:bg-white/[0.07] border-slate-200/80 dark:border-white/[0.10]"
                      }`}
                      style={{ opacity: isDimmed ? 0.45 : 1 }}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClasses[idx % dotClasses.length]}`} />
                          <span className="font-semibold text-[13px] text-slate-900 dark:text-white truncate">
                            {d.label}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="font-['JetBrains_Mono'] text-[12px] font-bold text-slate-900 dark:text-white">
                            {d.value.toLocaleString()} vols
                          </span>
                          <span className="text-purple-600 dark:text-amber-300 font-['JetBrains_Mono'] text-[11.5px] font-semibold">
                            {pct}%
                          </span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden mt-2">
                        <div
                          key={`share-${timeframe}-${timeframeAnimTick}-${d.label}`}
                          className={`ulm-share-bar h-full rounded-full ${barClasses[idx % barClasses.length]}`}
                          style={{
                            width: `${d.value > 0 ? Math.max(4, pct) : 0}%`,
                            animationDelay: `${idx * 45}ms`,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Compact 3-Metric Summary Footer */}
              <div className="grid grid-cols-3 gap-2.5 pt-2">
                <div className="rounded-2xl px-3.5 py-2.5 bg-white/65 dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.10]">
                  <p className="ulm-kpi-label text-[9px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    DISTINCT TITLES
                  </p>
                  <p className="font-['Space_Grotesk'] text-[15px] font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {distinctTitlesCount.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-2xl px-3.5 py-2.5 bg-white/65 dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.10]">
                  <p className="ulm-kpi-label text-[9px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    AVG COPIES / TITLE
                  </p>
                  <p className="font-['Space_Grotesk'] text-[15px] font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {avgCopiesPerTitle}x
                  </p>
                </div>
                <div className="rounded-2xl px-3.5 py-2.5 bg-white/65 dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.10]">
                  <p className="ulm-kpi-label text-[9px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    ON SHELF RATE
                  </p>
                  <p className="font-['Space_Grotesk'] text-[15px] font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {availabilityPercentage}%
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Card — Physical Stacks & Density (Crisp Frosted Glass Cupboard Rows + Allocation Summary) */}
        <section className="min-w-0 ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-2xl backdrop-saturate-[185%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_12px_32px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.20),0_12px_36px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-4">
          <div className="space-y-4">
            {/* Header Row */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                  Physical Stacks &amp; Density
                </h3>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Physical cupboard mapping registered in central database
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 font-['JetBrains_Mono'] text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-md bg-slate-900/[0.04] dark:bg-white/[0.05] border border-slate-300/70 dark:border-white/[0.12] text-slate-700 dark:text-slate-200 shrink-0">
                <span className="w-1.5 h-1.5 rounded-[1.5px] bg-purple-500 dark:bg-amber-400" />
                <span>
                  {almaris.length} ALMARI{almaris.length === 1 ? "" : "S"}
                </span>
              </span>
            </div>

            {/* 2-Column Stack Allocation Mini-KPI Strip */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl px-3.5 py-2.5 bg-emerald-500/[0.07] border border-emerald-400/25">
                <p className="ulm-kpi-label text-[9.5px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 truncate">
                  SHELVED IN ALMARIS
                </p>
                <p className="font-['Space_Grotesk'] text-[16px] font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {assignedTotal.toLocaleString()} vols
                </p>
              </div>
              <div className="rounded-2xl px-3.5 py-2.5 bg-amber-500/[0.07] border border-amber-400/25">
                <p className="ulm-kpi-label text-[9.5px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 truncate">
                  UNASSIGNED TO QUEUE
                </p>
                <p className="font-['Space_Grotesk'] text-[16px] font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {unassignedCount.toLocaleString()} vols
                </p>
              </div>
            </div>

            {/* Cupboard Rows List or Neutral Empty State when 0 Almaris exist */}
            {almaris.length === 0 ? (
              <div className="rounded-2xl px-4 py-6 bg-white/60 dark:bg-white/[0.03] border border-dashed border-slate-300/80 dark:border-white/[0.12] text-center flex flex-col items-center justify-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-slate-200/70 dark:bg-white/[0.06] border border-slate-300/70 dark:border-white/[0.10] flex items-center justify-center text-slate-500 dark:text-slate-400">
                  <Layers className="w-4 h-4" />
                </div>
                <p className="text-[12px] font-medium text-slate-600 dark:text-slate-300 leading-relaxed max-w-[240px]">
                  No cupboards configured yet — open Manual Almari View to add cupboards
                </p>
              </div>
            ) : (
              <div className="max-h-[155px] overflow-y-auto custom-scrollbar pr-1 space-y-2.5">
                {stacksDensity.map((stack, idx) => {
                  const cap = Math.max(1, Number(stack.capacity) || 125);
                  const fillPct = Math.min(100, Math.round((stack.count / cap) * 100));
                  const cleanName = stack.name.startsWith(`${stack.code} • `)
                    ? stack.name.slice(`${stack.code} • `.length)
                    : stack.name;
                  return (
                    <div
                      key={`${stack.code}-${idx}`}
                      className="rounded-2xl p-3.5 bg-white/75 dark:bg-white/[0.04] hover:bg-white dark:hover:bg-white/[0.07] border border-slate-200/85 dark:border-white/[0.10] transition-all"
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-400/30 font-['JetBrains_Mono'] text-[11px] font-bold text-purple-700 dark:text-purple-200 flex items-center justify-center shrink-0">
                            {stack.code}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[12.5px] font-semibold text-slate-900 dark:text-white truncate">
                              {cleanName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                              <MapPin className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" />
                              <span className="truncate">{stack.location}</span>
                            </p>
                          </div>
                        </div>
                        <span className="font-['JetBrains_Mono'] text-[11px] font-semibold tabular-nums text-amber-600 dark:text-amber-300 shrink-0 whitespace-nowrap">
                          {stack.count.toLocaleString()} / {cap.toLocaleString()} vols
                        </span>
                      </div>
                      <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#7E22CE] to-amber-400 transition-all duration-500"
                          style={{
                            width: `${stack.count > 0 ? Math.max(6, fillPct) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Clean Footer Status Strip */}
          <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.08] flex items-center justify-between text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">
              Automated shelf capacity tracking
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-['JetBrains_Mono'] text-[10.5px] font-semibold ${
                assignedPct > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-amber-600 dark:text-amber-300"
              }`}
            >
              <span
                className={`w-[5px] h-[5px] rounded-[1px] ${
                  assignedPct > 0
                    ? "bg-emerald-500 dark:bg-emerald-400"
                    : "bg-amber-500 dark:bg-amber-400"
                }`}
              />
              <span>{assignedPct}% ASSIGNED</span>
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

export default CatalogVisualAnalytics;
