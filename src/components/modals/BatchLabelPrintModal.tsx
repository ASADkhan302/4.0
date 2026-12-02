import React, { useEffect, useState, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Printer,
  FileDown,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Info,
  Hash,
  Layers,
  CheckSquare,
  Clock,
  Archive,
} from 'lucide-react';
import { Almari, Book } from '../../types/library';
import { AlmariService } from '../../services/almariService';
import { LibraryStorage } from '../../services/storage';
import { UnlimitedStorageDriver } from '../../services/unlimitedStorageDriver';
import {
  applyMasterPlacementToBook,
  getAllKnownAlmaris,
  resolveBookLabelMetadata,
  type MasterPlacementRecord,
} from '../../utils/labelMetadata';
import {
  PdfGeneratorService,
  LABEL_SIZES,
  SHEET_TEMPLATES,
  LabelSizePreset,
  LabelSheetLayout,
} from '../../services/pdfGeneratorService';
import {
  buildBarcodeLabelsPrintHtml,
  openPrintablePdfDocument,
  printIsolatedHtml,
  saveJsPdfDocument,
} from '../../services/printAndPdfEngine';
import { getSanitizedShortCode, useInstitutionalIdentity } from '../../utils/themeTransition';
import { evaluateScanSafety } from '../../utils/code128';
import { CrispCode128BarcodeSvg } from '../shared/CrispCode128BarcodeSvg';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';
import { TwinOrbit } from '../ui/twin-orbit';

type PrintScopeMode = 'selected' | 'almari' | 'range' | 'recent' | 'all';

interface BatchLabelPrintModalProps {
  isOpen: boolean;
  bookIds?: string[];
  books?: Book[];
  onClose: () => void;
}

function extractNumericAccession(book: Book): number | null {
  const serialNo = (book as Book & { serial_number?: number }).serial_number;
  if (typeof serialNo === 'number' && Number.isFinite(serialNo) && serialNo > 0) {
    return serialNo;
  }
  const raw = String(book.accession_no || book.barcode || '');
  const match = raw.match(/(\d+)/g);
  if (!match || match.length === 0) return null;
  const parsed = parseInt(match[match.length - 1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export const BatchLabelPrintModal: React.FC<BatchLabelPrintModalProps> = ({
  isOpen,
  bookIds,
  books: passedBooks,
  onClose,
}) => {
  const identity = useInstitutionalIdentity();

  const [allActiveBooks, setAllActiveBooks] = useState<Book[]>([]);
  const [almaris, setAlmaris] = useState<Almari[]>([]);
  const [masterPlacements, setMasterPlacements] = useState<Record<string, MasterPlacementRecord>>({});
  const [selectedAlmariId, setSelectedAlmariId] = useState<string>('');
  const [almariBookCounts, setAlmariBookCounts] = useState<Record<string, number>>({});
  const [almariScopeBooks, setAlmariScopeBooks] = useState<Book[]>([]);
  const [totalDbBooksCount, setTotalDbBooksCount] = useState<number>(0);
  const [hydratedSelectedBooks, setHydratedSelectedBooks] = useState<Book[]>([]);
  const [hydratedRecentBooks, setHydratedRecentBooks] = useState<Book[]>([]);
  const [hydratedRangeBooks, setHydratedRangeBooks] = useState<Book[]>([]);
  const [diskRecentBooks, setDiskRecentBooks] = useState<Book[]>([]);
  const [diskRangeBooks, setDiskRangeBooks] = useState<Book[]>([]);
  const [diskRangeTotalMatched, setDiskRangeTotalMatched] = useState<number>(0);
  const [diskRangeTruncated, setDiskRangeTruncated] = useState<boolean>(false);
  const [diskAllSampleBooks, setDiskAllSampleBooks] = useState<Book[]>([]);
  const [isLoadingScope, setIsLoadingScope] = useState<boolean>(false);

  const [sizePreset, setSizePreset] = useState<LabelSizePreset>('standard');
  const [sheetLayout, setSheetLayout] = useState<LabelSheetLayout>('avery_l7160');
  const [startPosition, setStartPosition] = useState<number>(1);
  const [showCutLines, setShowCutLines] = useState<boolean>(true);
  const [autoThinSpine, setAutoThinSpine] = useState<boolean>(true);
  const [thinPageThreshold] = useState<number>(80);
  const [customWidth, setCustomWidth] = useState<number>(60);
  const [customHeight, setCustomHeight] = useState<number>(35);

  const [printScope, setPrintScope] = useState<PrintScopeMode>('selected');
  const [rangeFrom, setRangeFrom] = useState<number>(1);
  const [rangeTo, setRangeTo] = useState<number>(21);

  const [previewPage, setPreviewPage] = useState<number>(1);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfProgress, setPdfProgress] = useState<{ current: number; total: number; page: number } | null>(null);
  const [statusNotification, setStatusNotification] = useState<{
    type: 'info' | 'success' | 'warn';
    message: string;
  } | null>(null);
  const cancelGenerationRef = useRef<boolean>(false);

  const MAX_UNLIMITED_PRINT_BATCH = 500;

  // Hydrate catalog snapshot, Almaris, fresh UnlimitedStorageDriver records & Unlimited scopes on open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const liveAlmaris = getAllKnownAlmaris();
    setAlmaris(liveAlmaris);
    const initialPlacements = AlmariService.getMasterPlacements();
    setMasterPlacements(initialPlacements);

    const catalog = LibraryStorage.getBooks()
      .filter((b) => b.is_active !== false)
      .map((b) => applyMasterPlacementToBook(b, initialPlacements, liveAlmaris));
    setAllActiveBooks(catalog);
    setHydratedRecentBooks([]);
    setHydratedRangeBooks([]);
    setAlmariScopeBooks([]);

    const hasExplicitSelection = Boolean(
      (bookIds && bookIds.length > 0) || (passedBooks && passedBooks.length > 0)
    );
    setPrintScope(hasExplicitSelection ? 'selected' : 'recent');

    // Immediate baseline selected books before async re-hydration completes
    const targetSelectionIds: string[] =
      bookIds && bookIds.length > 0
        ? bookIds
        : passedBooks && passedBooks.length > 0
        ? passedBooks.map((b) => b.id).filter(Boolean)
        : [];

    if (bookIds && bookIds.length > 0) {
      const idSet = new Set(bookIds);
      const fromPassed = (passedBooks || []).filter((b) => idSet.has(b.id));
      const baseSel = fromPassed.length > 0 ? fromPassed : catalog.filter((b) => idSet.has(b.id));
      setHydratedSelectedBooks(
        baseSel.map((b) => applyMasterPlacementToBook(b, initialPlacements, liveAlmaris))
      );
    } else if (passedBooks && passedBooks.length > 0) {
      setHydratedSelectedBooks(
        passedBooks.map((b) => applyMasterPlacementToBook(b, initialPlacements, liveAlmaris))
      );
    } else {
      setHydratedSelectedBooks([]);
    }

    // Compute smart default accession range from in-memory catalog if available
    const accNumbers = catalog
      .map(extractNumericAccession)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b);
    if (accNumbers.length > 0) {
      const minAcc = accNumbers[0];
      const maxAcc = accNumbers[Math.min(accNumbers.length - 1, 20)];
      setRangeFrom(minAcc);
      setRangeTo(Math.max(minAcc, maxAcc));
    } else {
      setRangeFrom(1);
      setRangeTo(21);
    }

    setPreviewPage(1);
    setStatusNotification(null);

    const hydrateRowsWithPlacements = async (
      rows: Book[],
      placementsMap: Record<string, MasterPlacementRecord>,
      knownAlmaris: Almari[]
    ): Promise<Book[]> => {
      if (!rows.length) return [];
      const ids = rows.map((r) => r.id).filter(Boolean);
      const [freshRows, idbPlacements] = await Promise.all([
        ids.length > 0
          ? UnlimitedStorageDriver.getByIds<Book>('books', ids).catch(() => [])
          : Promise.resolve([]),
        ids.length > 0
          ? UnlimitedStorageDriver.getByIds<MasterPlacementRecord & { book_id?: string }>(
              'placements',
              ids
            ).catch(() => [])
          : Promise.resolve([]),
      ]);
      const freshById = new Map<string, Book>();
      for (const fr of freshRows) {
        if (fr && fr.id) freshById.set(fr.id, fr);
      }
      const mergedMap: Record<string, MasterPlacementRecord> = { ...placementsMap };
      for (const p of idbPlacements) {
        const key = String(p?.book_id || '').trim();
        if (key && !mergedMap[key]) {
          mergedMap[key] = p;
        }
      }
      const hydrated: Book[] = [];
      for (const item of rows) {
        let fresh = item.id ? freshById.get(item.id) : undefined;
        if (!fresh && (item.id || item.barcode)) {
          fresh =
            (await UnlimitedStorageDriver.findBookByCodeOrId<Book>(
              item.id || item.barcode
            ).catch(() => null)) || undefined;
        }
        const resolved = applyMasterPlacementToBook(fresh || item, mergedMap, knownAlmaris);
        if (resolved.is_active !== false) {
          hydrated.push(resolved);
        }
      }
      return hydrated;
    };

    // Async live re-hydration from UnlimitedStorageDriver + IndexedDB master placements
    const hydrateFromDriver = async () => {
      setIsLoadingScope(true);
      try {
        const [hydratedPlacements, stats] = await Promise.all([
          AlmariService.hydratePlacementsFromIndexedDb().catch(() =>
            AlmariService.getMasterPlacements()
          ),
          UnlimitedStorageDriver.refreshStats().catch(() =>
            UnlimitedStorageDriver.getStats().catch(() => null)
          ),
        ]);
        if (cancelled) return;

        const freshAlmaris = getAllKnownAlmaris();
        setAlmaris(freshAlmaris);
        const activePlacements: Record<string, MasterPlacementRecord> = {
          ...(hydratedPlacements || {}),
        };
        setMasterPlacements(activePlacements);

        const dbTotal = Math.max(catalog.length, stats?.totalBooks || 0);
        setTotalDbBooksCount(dbTotal);

        // Compute live book counts per Almari for the "By Almari" dropdown
        if (freshAlmaris.length > 0) {
          const placementCountsByAlmari: Record<string, Set<string>> = {};
          for (const [bookKey, entry] of Object.entries(activePlacements)) {
            const aid = String(entry?.almari_id || '').trim();
            if (!aid) continue;
            if (!placementCountsByAlmari[aid]) placementCountsByAlmari[aid] = new Set();
            placementCountsByAlmari[aid].add(bookKey);
          }

          const countEntries = await Promise.all(
            freshAlmaris.map(async (alm) => {
              const dbCountRes = await UnlimitedStorageDriver.queryPage<Book>(
                'books',
                { almariId: alm.id },
                { page: 1, offset: 0, limit: 1 }
              ).catch(() => ({ total: 0 }));
              const placementCount = placementCountsByAlmari[alm.id]?.size || 0;
              const ramCount = catalog.filter((b) => b.almari_id === alm.id).length;
              return [alm.id, Math.max(dbCountRes.total || 0, placementCount, ramCount)] as const;
            })
          );
          if (!cancelled) {
            const nextCounts: Record<string, number> = {};
            for (const [aid, cnt] of countEntries) {
              nextCounts[aid] = cnt;
            }
            setAlmariBookCounts(nextCounts);
            setSelectedAlmariId((prev) => {
              if (prev && freshAlmaris.some((a) => a.id === prev)) return prev;
              const firstWithBooks = freshAlmaris.find((a) => (nextCounts[a.id] || 0) > 0);
              return (firstWithBooks || freshAlmaris[0])?.id || '';
            });
          }
        }

        // 1. Re-fetch latest saved copies of explicitly selected books directly from UnlimitedStorageDriver + placements
        if (targetSelectionIds.length > 0) {
          const fallbackMap = new Map<string, Book>();
          for (const b of passedBooks || []) fallbackMap.set(b.id, b);
          for (const b of catalog) {
            if (!fallbackMap.has(b.id)) fallbackMap.set(b.id, b);
          }
          const baselineSelected = targetSelectionIds
            .map((id) => fallbackMap.get(id))
            .filter((b): b is Book => Boolean(b));
          const freshSelected = await hydrateRowsWithPlacements(
            baselineSelected,
            activePlacements,
            freshAlmaris
          );
          if (!cancelled && freshSelected.length > 0) {
            setHydratedSelectedBooks(freshSelected);
          }
        }

        // 2. Always re-hydrate Recent Batch (latest 21 volumes) from UnlimitedStorageDriver + placements
        if (catalog.length === 0 && dbTotal > 0) {
          const recentPage = await UnlimitedStorageDriver.queryPage<Book>(
            'books',
            { sortBy: 'newest' },
            { page: 1, offset: 0, limit: 21 }
          ).catch(() => null);
          if (!cancelled && recentPage?.rows) {
            const activeRecent = recentPage.rows
              .filter((b) => b.is_active !== false)
              .map((b) => applyMasterPlacementToBook(b, activePlacements, freshAlmaris));
            setDiskRecentBooks(activeRecent);
            if (activeRecent.length > 0) {
              const recentAccs = activeRecent
                .map(extractNumericAccession)
                .filter((n): n is number => n !== null)
                .sort((a, b) => a - b);
              if (recentAccs.length > 0) {
                setRangeFrom(recentAccs[0]);
                setRangeTo(recentAccs[recentAccs.length - 1]);
              }
            }
          }
        } else {
          setDiskRecentBooks([]);
          const sortedByDate = [...catalog].sort((a, b) => {
            const ta = new Date(a.created_at || a.date_added || 0).getTime() || 0;
            const tb = new Date(b.created_at || b.date_added || 0).getTime() || 0;
            if (tb !== ta) return tb - ta;
            return (extractNumericAccession(b) || 0) - (extractNumericAccession(a) || 0);
          });
          const latestBatchId = sortedByDate[0]?.import_batch_id;
          const candidateRecent =
            latestBatchId &&
            sortedByDate.filter((b) => b.import_batch_id === latestBatchId).length > 0 &&
            sortedByDate.filter((b) => b.import_batch_id === latestBatchId).length <= 210
              ? sortedByDate.filter((b) => b.import_batch_id === latestBatchId)
              : sortedByDate.slice(0, 21);
          const freshRecent = await hydrateRowsWithPlacements(
            candidateRecent,
            activePlacements,
            freshAlmaris
          );
          if (!cancelled) {
            setHydratedRecentBooks(freshRecent);
          }
        }
      } finally {
        if (!cancelled) setIsLoadingScope(false);
      }
    };

    void hydrateFromDriver();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, bookIds, passedBooks, onClose]);

  const isDiskPagedCatalog = allActiveBooks.length === 0 && totalDbBooksCount > 0;

  // Query UnlimitedStorageDriver + master placements directly when user switches to "By Almari"
  useEffect(() => {
    if (!isOpen || printScope !== 'almari' || !selectedAlmariId) return;
    let cancelled = false;

    const loadAlmariBooks = async () => {
      setIsLoadingScope(true);
      try {
        const [dbPage, dbPlacementsPage, freshPlacements] = await Promise.all([
          UnlimitedStorageDriver.queryPage<Book>(
            'books',
            { almariId: selectedAlmariId },
            { page: 1, offset: 0, limit: 200 }
          ).catch(() => ({ rows: [] as Book[], total: 0 })),
          UnlimitedStorageDriver.queryPage<MasterPlacementRecord & { book_id?: string }>(
            'placements',
            { almariId: selectedAlmariId },
            { page: 1, offset: 0, limit: 200 }
          ).catch(() => ({ rows: [] as Array<MasterPlacementRecord & { book_id?: string }>, total: 0 })),
          AlmariService.hydratePlacementsFromIndexedDb().catch(() =>
            AlmariService.getMasterPlacements()
          ),
        ]);
        if (cancelled) return;

        const mergedPlacements: Record<string, MasterPlacementRecord> = {
          ...(freshPlacements || {}),
        };
        const placementTargetKeys = new Set<string>();
        for (const p of dbPlacementsPage.rows || []) {
          const bkId = String(p?.book_id || '').trim();
          if (bkId) {
            mergedPlacements[bkId] = p;
            placementTargetKeys.add(bkId);
          }
        }
        for (const [bkKey, entry] of Object.entries(mergedPlacements)) {
          if (String(entry?.almari_id || '').trim() === selectedAlmariId) {
            placementTargetKeys.add(bkKey);
          }
        }

        const byId = new Map<string, Book>();
        for (const row of dbPage.rows || []) {
          if (row && row.id && row.is_active !== false) {
            byId.set(row.id, applyMasterPlacementToBook(row, mergedPlacements, almaris));
          }
        }

        // Also include any books referenced by masterPlacements / RAM catalog that were not yet in the index page
        const missingIds: string[] = [];
        for (const key of placementTargetKeys) {
          if (!byId.has(key) && missingIds.length < 200) {
            missingIds.push(key);
          }
        }
        if (missingIds.length > 0) {
          const extraRows = await UnlimitedStorageDriver.getByIds<Book>('books', missingIds).catch(
            () => []
          );
          if (cancelled) return;
          for (const row of extraRows) {
            if (row && row.id && row.is_active !== false && !byId.has(row.id)) {
              byId.set(row.id, applyMasterPlacementToBook(row, mergedPlacements, almaris));
            }
          }
        }

        for (const b of allActiveBooks) {
          if (b.is_active === false || byId.has(b.id)) continue;
          const withPlacement = applyMasterPlacementToBook(b, mergedPlacements, almaris);
          if (withPlacement.almari_id === selectedAlmariId) {
            byId.set(b.id, withPlacement);
          }
        }

        const sorted = Array.from(byId.values())
          .sort((a, b) => {
            const sa = Number(a.shelf_no) || 9999;
            const sb = Number(b.shelf_no) || 9999;
            if (sa !== sb) return sa - sb;
            return (extractNumericAccession(a) || 0) - (extractNumericAccession(b) || 0);
          })
          .slice(0, 200);

        setMasterPlacements(mergedPlacements);
        setAlmariScopeBooks(sorted);
        setAlmariBookCounts((prev) => ({
          ...prev,
          [selectedAlmariId]: Math.max(dbPage.total || 0, sorted.length),
        }));
      } finally {
        if (!cancelled) setIsLoadingScope(false);
      }
    };

    void loadAlmariBooks();
    return () => {
      cancelled = true;
    };
  }, [isOpen, printScope, selectedAlmariId, almaris, allActiveBooks]);

  // Query UnlimitedStorageDriver directly when user switches to Range (Acc #) — works for BOTH disk-paged and RAM catalogs
  useEffect(() => {
    if (!isOpen || printScope !== 'range') return;
    let cancelled = false;
    const low = Math.min(rangeFrom || 1, rangeTo || 1);
    const high = Math.max(rangeFrom || 1, rangeTo || 1);

    const timer = setTimeout(async () => {
      setIsLoadingScope(true);
      try {
        if (isDiskPagedCatalog) {
          const res = await UnlimitedStorageDriver.queryBooksByAccessionRange<Book>(
            low,
            high,
            MAX_UNLIMITED_PRINT_BATCH
          );
          if (cancelled) return;
          setDiskRangeBooks(
            res.rows.map((r) => applyMasterPlacementToBook(r, masterPlacements, almaris))
          );
          setDiskRangeTotalMatched(res.totalMatched);
          setDiskRangeTruncated(res.truncated);
          if (res.truncated) {
            setStatusNotification({
              type: 'info',
              message: `Range matched ${res.totalMatched.toLocaleString()} volumes. Showing the first ${MAX_UNLIMITED_PRINT_BATCH} labels for this print job — narrow your Acc # range to print additional batches.`,
            });
          }
        } else {
          const matchedIds = allActiveBooks
            .filter((b) => {
              const acc = extractNumericAccession(b);
              return acc !== null && acc >= low && acc <= high;
            })
            .sort((a, b) => (extractNumericAccession(a) || 0) - (extractNumericAccession(b) || 0))
            .slice(0, MAX_UNLIMITED_PRINT_BATCH)
            .map((b) => b.id);
          if (matchedIds.length > 0) {
            const freshRows = await UnlimitedStorageDriver.getByIds<Book>('books', matchedIds).catch(
              () => []
            );
            if (!cancelled && freshRows.length > 0) {
              const byId = new Map(freshRows.map((r) => [r.id, r]));
              const merged = matchedIds
                .map((id) => byId.get(id) || allActiveBooks.find((b) => b.id === id))
                .filter((b): b is Book => Boolean(b && b.is_active !== false))
                .map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
              setHydratedRangeBooks(merged);
            } else if (!cancelled) {
              setHydratedRangeBooks([]);
            }
          } else if (!cancelled) {
            setHydratedRangeBooks([]);
          }
        }
      } catch {
        if (!cancelled) {
          if (isDiskPagedCatalog) {
            setDiskRangeBooks([]);
            setDiskRangeTotalMatched(0);
            setDiskRangeTruncated(false);
          } else {
            setHydratedRangeBooks([]);
          }
        }
      } finally {
        if (!cancelled) setIsLoadingScope(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, isDiskPagedCatalog, printScope, rangeFrom, rangeTo, allActiveBooks, masterPlacements, almaris]);

  // Query UnlimitedStorageDriver safely when user switches to All Catalog in Unlimited Paged Mode
  useEffect(() => {
    if (!isOpen || !isDiskPagedCatalog || printScope !== 'all') return;
    let cancelled = false;

    const loadAllBatch = async () => {
      setIsLoadingScope(true);
      try {
        const collected: Book[] = [];
        const targetCap = Math.min(totalDbBooksCount, MAX_UNLIMITED_PRINT_BATCH);
        let offset = 0;
        while (collected.length < targetCap) {
          const page = await UnlimitedStorageDriver.queryPage<Book>(
            'books',
            { sortBy: 'newest' },
            { offset, limit: Math.min(100, targetCap - collected.length) }
          );
          if (cancelled || !page.rows || page.rows.length === 0) break;
          for (const row of page.rows) {
            if (row && row.is_active !== false) {
              collected.push(applyMasterPlacementToBook(row, masterPlacements, almaris));
            }
          }
          offset += page.rows.length;
          if (!page.hasMore) break;
        }
        if (cancelled) return;
        setDiskAllSampleBooks(collected);
        if (totalDbBooksCount > MAX_UNLIMITED_PRINT_BATCH) {
          setStatusNotification({
            type: 'info',
            message: `Catalog has ${totalDbBooksCount.toLocaleString()} volumes. Loaded the latest ${collected.length.toLocaleString()} labels for safe browser printing — use Range (Acc #) or By Almari to print specific batches.`,
          });
        }
      } finally {
        if (!cancelled) setIsLoadingScope(false);
      }
    };

    void loadAllBatch();
    return () => {
      cancelled = true;
    };
  }, [isOpen, isDiskPagedCatalog, printScope, totalDbBooksCount, masterPlacements, almaris]);

  // Precompute the 5 scoped slices cleanly with live master placements applied
  const selectedBooks = useMemo(() => {
    const base =
      hydratedSelectedBooks.length > 0
        ? hydratedSelectedBooks
        : bookIds && bookIds.length > 0
        ? (() => {
            const idSet = new Set(bookIds);
            const fromPassed = (passedBooks || []).filter((b) => idSet.has(b.id));
            return fromPassed.length > 0 ? fromPassed : allActiveBooks.filter((b) => idSet.has(b.id));
          })()
        : passedBooks && passedBooks.length > 0
        ? passedBooks
        : [];
    return base.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
  }, [hydratedSelectedBooks, allActiveBooks, bookIds, passedBooks, masterPlacements, almaris]);

  const recentBatchBooks = useMemo(() => {
    if (allActiveBooks.length === 0) {
      return diskRecentBooks.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
    }
    if (hydratedRecentBooks.length > 0) {
      return hydratedRecentBooks.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
    }
    // Prefer latest import_batch_id if present, otherwise most recently added 21 volumes (1 full Avery L7160 sheet)
    const sortedByDate = [...allActiveBooks].sort((a, b) => {
      const ta = new Date(a.created_at || a.date_added || 0).getTime() || 0;
      const tb = new Date(b.created_at || b.date_added || 0).getTime() || 0;
      if (tb !== ta) return tb - ta;
      return (extractNumericAccession(b) || 0) - (extractNumericAccession(a) || 0);
    });
    const latestBatchId = sortedByDate[0]?.import_batch_id;
    if (latestBatchId) {
      const batch = sortedByDate.filter((b) => b.import_batch_id === latestBatchId);
      if (batch.length > 0 && batch.length <= 210) {
        return batch.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
      }
    }
    return sortedByDate
      .slice(0, 21)
      .map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
  }, [allActiveBooks, diskRecentBooks, hydratedRecentBooks, masterPlacements, almaris]);

  const rangeBooks = useMemo(() => {
    if (isDiskPagedCatalog) {
      return diskRangeBooks.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
    }
    if (hydratedRangeBooks.length > 0) {
      return hydratedRangeBooks.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
    }
    const low = Math.min(rangeFrom || 1, rangeTo || 1);
    const high = Math.max(rangeFrom || 1, rangeTo || 1);
    return allActiveBooks
      .filter((b) => {
        const acc = extractNumericAccession(b);
        return acc !== null && acc >= low && acc <= high;
      })
      .sort((a, b) => (extractNumericAccession(a) || 0) - (extractNumericAccession(b) || 0))
      .map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
  }, [
    isDiskPagedCatalog,
    diskRangeBooks,
    hydratedRangeBooks,
    allActiveBooks,
    rangeFrom,
    rangeTo,
    masterPlacements,
    almaris,
  ]);

  const booksToPrint = useMemo(() => {
    if (printScope === 'selected') {
      return selectedBooks;
    }
    if (printScope === 'almari') {
      return almariScopeBooks;
    }
    if (printScope === 'range') {
      return rangeBooks;
    }
    if (printScope === 'recent') {
      return recentBatchBooks;
    }
    return isDiskPagedCatalog
      ? diskAllSampleBooks
      : allActiveBooks.map((b) => applyMasterPlacementToBook(b, masterPlacements, almaris));
  }, [
    printScope,
    selectedBooks,
    almariScopeBooks,
    rangeBooks,
    recentBatchBooks,
    isDiskPagedCatalog,
    diskAllSampleBooks,
    allActiveBooks,
    masterPlacements,
    almaris,
  ]);

  const displayAllCatalogCount = Math.max(allActiveBooks.length, totalDbBooksCount);

  // Reset preview page whenever scope or range changes
  useEffect(() => {
    setPreviewPage(1);
  }, [printScope, selectedAlmariId, rangeFrom, rangeTo, sheetLayout, sizePreset, startPosition]);

  // Adjust sheet template recommendation based on size preset
  const handleSizeChange = (preset: LabelSizePreset) => {
    setSizePreset(preset);
    if (preset === 'small') {
      setSheetLayout('avery_l7651');
    } else if (preset === 'thin') {
      setSheetLayout('plain_a4_grid');
    } else if (preset === 'standard') {
      setSheetLayout('avery_l7160');
    }
  };

  if (!isOpen) return null;

  const currentTemplate = SHEET_TEMPLATES[sheetLayout];
  const currentSize = LABEL_SIZES[sizePreset];
  const targetW = sizePreset === 'custom' ? customWidth : currentSize.widthMm;
  const targetH = sizePreset === 'custom' ? customHeight : currentSize.heightMm;

  const sampleScanSafety = evaluateScanSafety(134, Math.max(10, targetW - 6));

  const labelsPerPage = Math.max(1, currentTemplate.labelsPerPage);
  const effectiveOffset = sheetLayout === 'thermal_roll' ? 0 : Math.max(0, startPosition - 1);
  const totalPreviewPages = Math.max(
    1,
    Math.ceil((booksToPrint.length + effectiveOffset) / labelsPerPage)
  );
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const pageStartIdx =
    safePreviewPage === 1
      ? 0
      : (safePreviewPage - 1) * labelsPerPage - effectiveOffset;
  const pageCountLimit =
    safePreviewPage === 1 ? Math.max(1, labelsPerPage - effectiveOffset) : labelsPerPage;
  const pageBooks = booksToPrint.slice(
    Math.max(0, pageStartIdx),
    Math.max(0, pageStartIdx) + pageCountLimit
  );

  // Handle Save as PDF (Scoped ONLY to booksToPrint)
  const handleSaveAsPdf = async () => {
    if (booksToPrint.length === 0) {
      setStatusNotification({
        type: 'warn',
        message: 'No volumes match the current print scope. Adjust your scope or accession range first.',
      });
      return;
    }
    setIsGeneratingPdf(true);
    cancelGenerationRef.current = false;
    setPdfProgress({ current: 0, total: booksToPrint.length, page: 1 });
    setStatusNotification({
      type: 'info',
      message: `Generating exact physical PDF for ${booksToPrint.length} volume(s)...`,
    });

    try {
      const result = await PdfGeneratorService.generateLabelsPdf(booksToPrint, {
        sizePreset,
        customWidthMm: customWidth,
        customHeightMm: customHeight,
        sheetLayout,
        startPosition,
        showCutLines,
        autoThinSpineThreshold: autoThinSpine ? thinPageThreshold : undefined,
        universityName: identity.universityName,
        libraryName: identity.libraryDepartmentName,
        almaris,
        onProgress: (current, total, page) => {
          setPdfProgress({ current, total, page });
        },
        shouldCancel: () => cancelGenerationRef.current,
      });

      if (!cancelGenerationRef.current) {
        await saveJsPdfDocument(result.doc, result.filename);
        setStatusNotification({
          type: 'success',
          message: `Saved ${result.labelCount} label(s) across ${result.pageCount} page(s) to ${result.filename}`,
        });
        notifyGlassToast({
          type: 'success',
          title: 'Barcode Labels PDF Saved',
          message: `Exported ${result.labelCount} label(s) across ${result.pageCount} page(s).`,
          meta: result.filename,
        });
      } else {
        setStatusNotification({ type: 'warn', message: 'PDF export was cancelled.' });
      }
    } catch (err: any) {
      setStatusNotification({
        type: 'warn',
        message: `Export error: ${err?.message || 'Failed to generate PDF'}`,
      });
      notifyGlassToast({
        type: 'danger',
        title: 'PDF Export Failed',
        message: err?.message || 'Failed to generate barcode labels PDF.',
      });
    } finally {
      setIsGeneratingPdf(false);
      setPdfProgress(null);
    }
  };

  // Handle Direct Isolated Print (Scoped ONLY to booksToPrint — never prints dark app shell or full catalog!)
  const handlePrint = async () => {
    if (booksToPrint.length === 0) {
      setStatusNotification({
        type: 'warn',
        message: 'No volumes match the current print scope. Select books or adjust the accession range.',
      });
      return;
    }
    setIsGeneratingPdf(true);
    setStatusNotification({
      type: 'info',
      message: `Preparing clean white-background print sheet for ${booksToPrint.length} label(s)...`,
    });

    try {
      const { html, pageCss } = buildBarcodeLabelsPrintHtml(booksToPrint, {
        sizePreset,
        customWidthMm: customWidth,
        customHeightMm: customHeight,
        sheetLayout,
        startPosition,
        showCutLines,
        autoThinSpineThreshold: autoThinSpine ? thinPageThreshold : undefined,
        universityName: identity.universityName,
        libraryName: identity.libraryDepartmentName,
        almaris,
      });

      const printRes = await printIsolatedHtml(
        `${identity.universityName} — Barcode Labels (${booksToPrint.length} Volumes)`,
        html,
        pageCss,
        async () => {
          const result = await PdfGeneratorService.generateLabelsPdf(booksToPrint, {
            sizePreset,
            customWidthMm: customWidth,
            customHeightMm: customHeight,
            sheetLayout,
            startPosition,
            showCutLines,
            autoThinSpineThreshold: autoThinSpine ? thinPageThreshold : undefined,
            universityName: identity.universityName,
            libraryName: identity.libraryDepartmentName,
            almaris,
          });
          await openPrintablePdfDocument(result.doc, result.filename);
        }
      );

      if (printRes.usedPdfFallback) {
        setStatusNotification({
          type: 'success',
          message: `Opened printable PDF for ${booksToPrint.length} label(s) (${totalPreviewPages} page${
            totalPreviewPages === 1 ? '' : 's'
          }) — press Ctrl+P to print.`,
        });
      } else if (!printRes.success && printRes.blocked) {
        setStatusNotification({
          type: 'warn',
          message:
            'Direct printing is blocked in this preview frame. Click "Save as PDF" to download and print cleanly.',
        });
        notifyGlassToast({
          type: 'warning',
          title: 'Print Unavailable',
          message: 'Use "Save as PDF" to download and print your barcode labels.',
        });
      } else {
        setStatusNotification({
          type: 'success',
          message: `Print dialog dispatched for ${booksToPrint.length} label(s) (${totalPreviewPages} page${
            totalPreviewPages === 1 ? '' : 's'
          }).`,
        });
        notifyGlassToast({
          type: 'info',
          title: 'Barcode Print Ready',
          message: `Dispatched ${booksToPrint.length} label(s) (${totalPreviewPages} page${
            totalPreviewPages === 1 ? '' : 's'
          }) to print dialog.`,
        });
      }
    } catch {
      setStatusNotification({
        type: 'warn',
        message: 'Direct printing is unavailable here. Use "Save as PDF" to download and print.',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="ulm-glass-backdrop fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-5xl max-h-[92vh] rounded-[26px] overflow-hidden flex flex-col relative text-slate-900 dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Single-Row Studio Header */}
        <div className="px-5 py-3.5 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Printer className="w-4 h-4" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight truncate">
                  Barcode &amp; Spine Label Studio
                </h2>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-violet-600/12 text-violet-800 dark:bg-amber-400/15 dark:text-amber-300 border border-violet-600/20 dark:border-amber-400/30 shrink-0">
                  {booksToPrint.length.toLocaleString()} {booksToPrint.length === 1 ? 'Volume' : 'Volumes'}
                </span>
                <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md font-mono text-[10.5px] font-semibold bg-white/70 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-white/10 shrink-0">
                  {totalPreviewPages} {totalPreviewPages === 1 ? 'Page' : 'Pages'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                Exact physical millimetre dimensions · Avery die-cut sheets · Thermal roll · Vector Code-128 barcodes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isGeneratingPdf ? (
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                onClick={() => {
                  cancelGenerationRef.current = true;
                }}
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Cancel</span>
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={booksToPrint.length === 0}
                  onClick={handleSaveAsPdf}
                  title="Generate high-resolution 300 DPI vector PDF for scoped volumes"
                >
                  <FileDown className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Save as PDF</span>
                </Button>

                <Button
                  type="button"
                  variant="light-white"
                  size="sm"
                  disabled={booksToPrint.length === 0}
                  onClick={handlePrint}
                  title="Print ONLY the scoped barcode labels on clean white paper"
                >
                  <Printer className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Print ({booksToPrint.length})</span>
                </Button>
              </>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close Barcode Label Studio"
            >
              <X className="w-4 h-4" strokeWidth={2} />
            </Button>
          </div>
        </div>

        {/* Dedicated 4-Tab Print Scope Bar */}
        <div className="px-5 py-2.5 bg-white/45 dark:bg-white/[0.03] border-b border-slate-300/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mr-1">
              Print Scope:
            </span>

            <button
              type="button"
              disabled={selectedBooks.length === 0}
              onClick={() => setPrintScope('selected')}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                printScope === 'selected'
                  ? 'bg-violet-700 text-white border-violet-700 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 font-bold shadow-xs'
                  : 'bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-slate-300/80 dark:border-white/10 hover:bg-white dark:hover:bg-white/10'
              }`}
              title="Print labels ONLY for the currently selected book(s)"
            >
              <CheckSquare className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Selected ({selectedBooks.length})</span>
            </button>

            <button
              type="button"
              disabled={almaris.length === 0}
              onClick={() => setPrintScope('almari')}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                printScope === 'almari'
                  ? 'bg-violet-700 text-white border-violet-700 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 font-bold shadow-xs'
                  : 'bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-slate-300/80 dark:border-white/10 hover:bg-white dark:hover:bg-white/10'
              }`}
              title="Print barcode labels for all books placed in a specific Almari"
            >
              <Archive className="w-3.5 h-3.5" strokeWidth={2} />
              <span>By Almari ({almaris.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setPrintScope('range')}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
                printScope === 'range'
                  ? 'bg-violet-700 text-white border-violet-700 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 font-bold shadow-xs'
                  : 'bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-slate-300/80 dark:border-white/10 hover:bg-white dark:hover:bg-white/10'
              }`}
              title="Print labels for a specific Accession Number range"
            >
              <Hash className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Range (Acc #)</span>
            </button>

            <button
              type="button"
              onClick={() => setPrintScope('recent')}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
                printScope === 'recent'
                  ? 'bg-violet-700 text-white border-violet-700 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 font-bold shadow-xs'
                  : 'bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-slate-300/80 dark:border-white/10 hover:bg-white dark:hover:bg-white/10'
              }`}
              title="Print labels for the most recent import batch or latest 21 additions"
            >
              <Clock className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Recent Batch ({recentBatchBooks.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setPrintScope('all')}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
                printScope === 'all'
                  ? 'bg-violet-700 text-white border-violet-700 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 font-bold shadow-xs'
                  : 'bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-slate-300/80 dark:border-white/10 hover:bg-white dark:hover:bg-white/10'
              }`}
              title="Print labels for all active volumes in catalog"
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={2} />
              <span>All Catalog ({displayAllCatalogCount.toLocaleString()})</span>
            </button>
          </div>

          {/* Inline Almari Selector when By Almari tab is active */}
          {printScope === 'almari' && almaris.length > 0 && (
            <div className="flex items-center gap-2 bg-white/70 dark:bg-white/[0.05] border border-slate-300/80 dark:border-amber-400/30 rounded-lg px-2.5 py-1">
              <span className="text-[11px] font-mono text-violet-800 dark:text-amber-300 font-semibold">
                Almari:
              </span>
              <select
                value={selectedAlmariId}
                onChange={(e) => setSelectedAlmariId(e.target.value)}
                className="h-6 bg-white dark:bg-black/30 border border-slate-300 dark:border-white/15 rounded-md px-2 text-xs font-mono text-slate-900 dark:text-white outline-hidden cursor-pointer max-w-[230px]"
                aria-label="Filter barcode labels by Almari"
              >
                {almaris.map((alm) => {
                  const almName = alm.name_en?.trim() || alm.code || alm.id;
                  const count = almariBookCounts[alm.id] ?? 0;
                  return (
                    <option key={alm.id} value={alm.id}>
                      {almName} ({count.toLocaleString()} {count === 1 ? 'book' : 'books'})
                    </option>
                  );
                })}
              </select>
              <span className="text-[10.5px] font-mono text-slate-600 dark:text-slate-300">
                {isLoadingScope ? '(loading...)' : `(${almariScopeBooks.length} loaded)`}
              </span>
            </div>
          )}

          {/* Inline Accession Range Controls when Range tab is active */}
          {printScope === 'range' && (
            <div className="flex items-center gap-2 bg-white/70 dark:bg-white/[0.05] border border-slate-300/80 dark:border-amber-400/30 rounded-lg px-2.5 py-1">
              <span className="text-[11px] font-mono text-violet-800 dark:text-amber-300 font-semibold">Acc # From:</span>
              <input
                type="number"
                min={1}
                value={rangeFrom}
                onChange={(e) => setRangeFrom(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-20 h-6 bg-white dark:bg-black/30 border border-slate-300 dark:border-white/15 rounded-md px-2 text-xs font-mono text-slate-900 dark:text-white text-center outline-hidden"
              />
              <span className="text-[11px] font-mono text-violet-800 dark:text-amber-300 font-semibold">To:</span>
              <input
                type="number"
                min={1}
                value={rangeTo}
                onChange={(e) => setRangeTo(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-20 h-6 bg-white dark:bg-black/30 border border-slate-300 dark:border-white/15 rounded-md px-2 text-xs font-mono text-slate-900 dark:text-white text-center outline-hidden"
              />
              <span className="text-[10.5px] font-mono text-slate-600 dark:text-slate-300">
                {isLoadingScope
                  ? '(querying...)'
                  : diskRangeTruncated && isDiskPagedCatalog
                  ? `(${rangeBooks.length} of ${diskRangeTotalMatched.toLocaleString()} matched)`
                  : `(${rangeBooks.length} matched)`}
              </span>
            </div>
          )}
        </div>

        {/* Progress Notification Bar */}
        {pdfProgress && (
          <div className="px-5 py-2.5 bg-violet-500/10 dark:bg-amber-500/15 border-b border-violet-500/20 dark:border-amber-500/30 flex items-center justify-between gap-4 text-xs shrink-0">
            <div className="flex items-center gap-2 text-violet-800 dark:text-amber-300 font-medium">
              <TwinOrbit size="xs" aria-hidden="true" />
              <span>
                Generating labels: {pdfProgress.current} / {pdfProgress.total} (Page {pdfProgress.page})...
              </span>
            </div>
            <div className="w-48 bg-slate-200 dark:bg-black/40 h-2 rounded-full overflow-hidden border border-slate-300 dark:border-amber-500/30">
              <div
                className="bg-violet-700 dark:bg-amber-400 h-full transition-all duration-150"
                style={{ width: `${Math.round((pdfProgress.current / Math.max(1, pdfProgress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {statusNotification && !pdfProgress && (
          <div
            className={`px-5 py-2 border-b flex items-center justify-between text-xs shrink-0 ${
              statusNotification.type === 'warn'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-600/30 text-amber-900 dark:text-amber-200'
                : statusNotification.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-600/30 text-emerald-900 dark:text-emerald-200'
                : 'bg-sky-50 dark:bg-blue-950/40 border-sky-300 dark:border-blue-600/30 text-sky-900 dark:text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusNotification.type === 'warn' ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" strokeWidth={2} />
              ) : (
                <Info className="w-4 h-4 shrink-0" strokeWidth={2} />
              )}
              <span>{statusNotification.message}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => setStatusNotification(null)}
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" strokeWidth={2} />
            </Button>
          </div>
        )}

        {/* Configuration Controls Bar */}
        <div className="px-5 py-2.5 bg-white/35 dark:bg-white/[0.02] border-b border-slate-300/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            {/* Label Size */}
            <div className="flex items-center gap-1.5">
              <span className="text-slate-700 dark:text-slate-300 font-medium">Size:</span>
              <select
                value={sizePreset}
                onChange={(e) => handleSizeChange(e.target.value as LabelSizePreset)}
                className="bg-white dark:bg-black/30 border border-slate-300/90 dark:border-white/15 rounded-lg px-2.5 py-1 text-xs text-slate-900 dark:text-white outline-hidden cursor-pointer"
              >
                {Object.values(LABEL_SIZES).map((sz) => (
                  <option key={sz.id} value={sz.id}>
                    {sz.name}
                  </option>
                ))}
              </select>
            </div>

            {sizePreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={20}
                  max={120}
                  value={customWidth}
                  onChange={(e) => setCustomWidth(Math.max(20, parseFloat(e.target.value) || 60))}
                  className="w-14 bg-white dark:bg-black/30 border border-slate-300/90 dark:border-white/15 rounded-lg px-1.5 py-1 text-xs text-center text-slate-900 dark:text-white font-mono"
                  title="Custom width (mm)"
                />
                <span className="text-slate-500 dark:text-slate-400">×</span>
                <input
                  type="number"
                  min={15}
                  max={100}
                  value={customHeight}
                  onChange={(e) => setCustomHeight(Math.max(15, parseFloat(e.target.value) || 35))}
                  className="w-14 bg-white dark:bg-black/30 border border-slate-300/90 dark:border-white/15 rounded-lg px-1.5 py-1 text-xs text-center text-slate-900 dark:text-white font-mono"
                  title="Custom height (mm)"
                />
                <span className="text-slate-500 dark:text-slate-400">mm</span>
              </div>
            )}

            {/* Sheet Template */}
            <div className="flex items-center gap-1.5">
              <span className="text-slate-700 dark:text-slate-300 font-medium">Layout:</span>
              <select
                value={sheetLayout}
                onChange={(e) => setSheetLayout(e.target.value as LabelSheetLayout)}
                className="bg-white dark:bg-black/30 border border-slate-300/90 dark:border-white/15 rounded-lg px-2.5 py-1 text-xs text-slate-900 dark:text-white outline-hidden cursor-pointer"
              >
                {Object.values(SHEET_TEMPLATES).map((tmpl) => (
                  <option key={tmpl.id} value={tmpl.id}>
                    {tmpl.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Start at Position N */}
            {sheetLayout !== 'thermal_roll' && (
              <div className="flex items-center gap-1.5">
                <span className="text-slate-700 dark:text-slate-300 font-medium">Start #:</span>
                <input
                  type="number"
                  min={1}
                  max={currentTemplate.labelsPerPage}
                  value={startPosition}
                  onChange={(e) => setStartPosition(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-14 bg-white dark:bg-black/30 border border-slate-300/90 dark:border-white/15 rounded-lg px-2 py-1 text-xs text-center text-slate-900 dark:text-white outline-hidden"
                  title="Skip used sticker slots on partially used sheets"
                />
              </div>
            )}

            {/* Cut Lines toggle */}
            {sheetLayout !== 'thermal_roll' && (
              <label className="!flex !mb-0 items-center gap-1.5 text-slate-800 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showCutLines}
                  onChange={(e) => setShowCutLines(e.target.checked)}
                  className="rounded border-slate-400 text-violet-700 dark:text-amber-400 focus:ring-0"
                />
                <span>Cut Guidelines</span>
              </label>
            )}

            {/* Auto thin spine for books < 80 pages */}
            <label className="!flex !mb-0 items-center gap-1.5 text-slate-800 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoThinSpine}
                onChange={(e) => setAutoThinSpine(e.target.checked)}
                className="rounded border-slate-400 text-violet-700 dark:text-amber-400 focus:ring-0"
              />
              <span>Thin spine (&lt; {thinPageThreshold} pp)</span>
            </label>
          </div>

          {/* Scannability Indicator */}
          <div className="flex items-center gap-2 text-[11px] font-mono">
            {!sampleScanSafety.isSafe ? (
              <span className="flex items-center gap-1 text-amber-800 dark:text-amber-300 bg-amber-500/12 px-2 py-0.5 rounded-md border border-amber-500/30">
                <AlertTriangle className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Module: {sampleScanSafety.moduleWidthMm.toFixed(2)}mm (tight)</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-emerald-800 dark:text-emerald-300 bg-emerald-500/12 px-2 py-0.5 rounded-md border border-emerald-500/30">
                <Check className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Module: {sampleScanSafety.moduleWidthMm.toFixed(2)}mm (Scan Safe)</span>
              </span>
            )}
          </div>
        </div>

        {/* Labels Scroll Preview Area */}
        <div className="flex-1 overflow-y-auto p-5 bg-slate-900/[0.03] dark:bg-black/20">
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 font-mono">
              <span>
                Previewing Page {safePreviewPage} of {totalPreviewPages} ({pageBooks.length} label
                {pageBooks.length === 1 ? '' : 's'} on this sheet)
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="light-white"
                  size="icon-xs"
                  disabled={safePreviewPage <= 1}
                  onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous preview page"
                >
                  <ChevronLeft className="w-4 h-4" strokeWidth={2} />
                </Button>
                <span className="px-2">
                  {safePreviewPage} / {totalPreviewPages}
                </span>
                <Button
                  type="button"
                  variant="light-white"
                  size="icon-xs"
                  disabled={safePreviewPage >= totalPreviewPages}
                  onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                  aria-label="Next preview page"
                >
                  <ChevronRight className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>
            </div>

            {pageBooks.length === 0 ? (
              <div className="py-12 px-6 rounded-2xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 text-center space-y-2">
                <p className="text-sm font-bold text-slate-900 dark:text-white">No volumes match this print scope</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Switch to Recent Batch, All Catalog, or broaden your Accession Number range above.
                </p>
              </div>
            ) : (
              <div
                className={`grid gap-3.5 p-4 rounded-xl bg-slate-200/60 dark:bg-black/35 border border-slate-300/70 dark:border-white/10 shadow-inner ${
                  sizePreset === 'thin'
                    ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-6'
                    : sizePreset === 'small'
                    ? 'grid-cols-1 sm:grid-cols-3 md:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {pageBooks.map((b, idx) => {
                  const isThin =
                    (autoThinSpine && b.pages && b.pages < thinPageThreshold) || sizePreset === 'thin';
                  const shortCode = getSanitizedShortCode(identity) || 'LIB';
                  const meta = resolveBookLabelMetadata(b, almaris, shortCode);
                  const barcode = meta.barcode;
                  const acc = meta.accessionNo;

                  if (isThin) {
                    return (
                      <div
                        key={b.id || idx}
                        className="bg-white text-black p-2 rounded-[6px] border border-dashed border-gray-400 flex flex-col justify-between items-center text-center shadow-xs"
                        style={{ width: '100%', minHeight: '130px' }}
                      >
                        <div className="font-bold text-[8px] truncate max-w-full font-mono text-slate-800">
                          {meta.almariDisplayName}
                        </div>

                        <div className="my-1.5 flex flex-col items-center justify-center">
                          <div className="w-16 h-4 bg-slate-100 flex items-center justify-center p-0.5 border border-slate-300 transform rotate-90 my-3">
                            <div className="w-full h-full bg-black flex items-center justify-between px-0.5">
                              <span className="text-[5px] text-white font-mono">|||||||||</span>
                            </div>
                          </div>
                        </div>

                        <div className="w-full space-y-0.5">
                          {meta.isAssigned && (
                            <div className="font-mono text-[7px] font-bold text-indigo-900 truncate w-full">
                              {meta.shelfDisplayFooter}
                            </div>
                          )}
                          <div className="font-mono text-[7.5px] font-bold text-slate-800 pt-0.5 border-t border-slate-200 w-full truncate">
                            {barcode}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const footerLocLabel = meta.shelfDisplayFooter;

                  return (
                    <div
                      key={b.id || idx}
                      className="bg-white text-black p-3 rounded-[8px] border border-dashed border-gray-400 flex flex-col justify-between space-y-1.5 shadow-sm"
                      style={{ minHeight: targetH < 26 ? '90px' : '140px' }}
                    >
                      {targetH >= 26 && (
                        <div className="text-center border-b border-gray-300 pb-1">
                          <p className="text-[8.5px] font-bold tracking-wider uppercase text-gray-800 leading-tight truncate">
                            {identity.universityName}
                          </p>
                          <p className="text-[7.5px] text-gray-600 font-semibold leading-tight truncate">
                            {identity.libraryDepartmentName}
                          </p>
                        </div>
                      )}

                      <div className="space-y-0.5 text-center">
                        <p className="text-[11px] font-bold leading-tight line-clamp-1">
                          {b.book_name}
                        </p>
                        {targetH >= 26 && (
                          <p className="text-[9.5px] text-gray-700 italic truncate">
                            {b.author || 'Author Unknown'}
                          </p>
                        )}
                        <p className="text-[9px] font-mono font-bold text-blue-900 truncate">
                          {meta.almariDisplayLine}
                        </p>
                      </div>

                      <div className="w-full py-0.5 flex flex-col items-center justify-center">
                        <CrispCode128BarcodeSvg
                          value={barcode}
                          height={26}
                          showValue={true}
                          className="w-full max-w-[140px] drop-shadow-2xs"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[8.5px] font-mono font-bold text-gray-800 pt-0.5 border-t border-gray-200">
                        <span className="shrink-0">ACC: {acc}</span>
                        <span
                          className={
                            meta.isAssigned
                              ? 'text-[8.5px] text-indigo-950 font-bold truncate max-w-[58%] text-right'
                              : 'text-[8px] text-slate-400 font-normal truncate max-w-[58%] text-right'
                          }
                          title={meta.almariShelfLabelLong}
                        >
                          {footerLocLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer info */}
        <div className="px-5 py-3.5 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-2.5 text-xs text-slate-600 dark:text-slate-300 shrink-0">
          <span className="font-mono truncate">
            Spec: {currentTemplate.name} • {targetW} × {targetH} mm • {booksToPrint.length} label
            {booksToPrint.length === 1 ? '' : 's'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="light-white"
              size="sm"
              onClick={onClose}
            >
              Close
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={booksToPrint.length === 0 || isGeneratingPdf}
              onClick={handlePrint}
            >
              <Printer className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Print</span>
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={booksToPrint.length === 0 || isGeneratingPdf}
              onClick={handleSaveAsPdf}
            >
              <FileDown className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Save as PDF</span>
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default BatchLabelPrintModal;
