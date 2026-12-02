import React, { useState, useMemo, useEffect, useRef, useCallback, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import {
  Library,
  Plus,
  MapPin,
  CheckCircle2,
  AlertCircle,
  X,
  GripVertical,
  BookMarked,
  Database,
  Edit2,
  Trash2,
  Settings2,
  AlertTriangle,
  Search,
  ArrowRightLeft,
  Undo2,
  Eye,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  Compass,
  Navigation,
  Lock,
} from 'lucide-react';
import { Book, Almari, Transaction } from '../types/library';
import { AlmariService } from '../services/almariService';
import { LibraryStorage } from '../services/storage';
import { persistManualBookShelfAssignments } from '../services/libraryStorageAndMigration';
import { UnlimitedStorageDriver } from '../services/unlimitedStorageDriver';
import { writeFileToRepoFolder } from '../services/desktopBridge';
import { notifyGlassToast } from './ui/LiquidGlassToast';
import { getCopyStatusMeta } from '../utils/circulationRules';
import { getSanitizedShortCode, useInstitutionalIdentity } from '../utils/themeTransition';
import { LibraryFloorMapPanel, LocatedBookInfo } from './almari/LibraryFloorMapPanel';
import { Button } from './ui/cnippet-button';

export interface AlmariViewProps {
  books: Book[];
  transactions?: Transaction[];
  initialLocateBookId?: string | null;
  onConsumeLocateBookId?: () => void;
  onUpdateBooks?: (updatedBooks: Book[]) => void;
  onSelectBook?: (book: Book) => void;
  onOpenBook?: (book: Book) => void;
  onEditBook?: (book: Book) => void;
  onOpenSettingsTab?: () => void;
  onNavigateToCatalogWithFilter?: (almariId: string, shelfNo?: number) => void;
  onCatalogBooksUpdated?: (books: Book[], message: string) => void;
}

const ACTIVE_ALMARI_KEY = 'ulm_active_almari_id_v3';
const UNASSIGNED_PAGE_STEP = 50;

// Academic book spine binding palettes
const SPINE_PALETTES = [
  { bg: 'from-[#2A0845] to-[#1B032E]', border: 'border-[#FFD147]/50', text: 'text-[#FFD147]' },
  { bg: 'from-[#7F1D1D] to-[#450A0A]', border: 'border-red-400/40', text: 'text-amber-200' },
  { bg: 'from-[#1E3A8A] to-[#0F172A]', border: 'border-blue-400/40', text: 'text-sky-200' },
  { bg: 'from-[#064E3B] to-[#022C22]', border: 'border-emerald-400/40', text: 'text-emerald-200' },
  { bg: 'from-[#78350F] to-[#451A03]', border: 'border-amber-400/50', text: 'text-amber-300' },
  { bg: 'from-[#1E293B] to-[#0F172A]', border: 'border-slate-400/30', text: 'text-slate-200' },
];

const isBookCheckedOut = (book: Book): boolean => {
  if (!book) return false;
  if (book.is_checked_out) return true;
  const st = String(book.status || '').toUpperCase();
  if (st === 'ISSUED' || st === 'CHECKED_OUT' || st === 'LOANED' || st === 'OVERDUE') return true;
  if (book.available_copies !== undefined && Number(book.available_copies) <= 0) return true;
  if (book.available_quantity !== undefined && Number(book.available_quantity) <= 0) return true;
  return false;
};

const getBookSearchKey = (b: Book): string => {
  if (b._searchKey) return b._searchKey;
  return `${b.book_name || ''} ${b.author || ''} ${b.barcode || ''} ${b.accession_no || ''} ${b.dewey_call_number || ''} ${b.isbn || ''} ${b.category || ''}`.toLowerCase();
};

export const AlmariView: React.FC<AlmariViewProps> = ({
  books,
  transactions,
  initialLocateBookId,
  onConsumeLocateBookId,
  onUpdateBooks,
  onSelectBook,
  onOpenBook,
  onCatalogBooksUpdated,
}) => {
  // 1. Persistent Cupboards Registry
  const [almaris, setAlmaris] = useState<Almari[]>(() => AlmariService.getAlmaris());

  // 2. Search Queries (Cupboards & High-Scale Unassigned Queue with 150ms debounce)
  const [almariSearchQuery, setAlmariSearchQuery] = useState<string>('');
  const [unassignedSearchInput, setUnassignedSearchInput] = useState<string>('');
  const [debouncedUnassignedQuery, setDebouncedUnassignedQuery] = useState<string>('');
  const [unassignedLimit, setUnassignedLimit] = useState<number>(UNASSIGNED_PAGE_STEP);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedUnassignedQuery(unassignedSearchInput.trim().toLowerCase());
      setUnassignedLimit(UNASSIGNED_PAGE_STEP);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [unassignedSearchInput]);

  // 3. Persistent Selected Almari ID (auto-recovers if selected cupboard was deleted)
  const [selectedAlmariId, setSelectedAlmariId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_ALMARI_KEY);
      const all = AlmariService.getAlmaris();
      if (saved && all.some((a) => a.id === saved)) return saved;
      return all[0]?.id || '';
    } catch {
      return '';
    }
  });

  // 4. Sync counter triggered when external views emit 'ulm-library-sync'
  const [syncRevision, setSyncRevision] = useState<number>(0);
  const identity = useInstitutionalIdentity();
  const shortCode = getSanitizedShortCode(identity);

  // 5. Persistent Shelf Capacities (1–200, keyed `${almari.id}::shelf-${shelfNo}`)
  const [shelfCapacities, setShelfCapacities] = useState<Record<string, number>>(() =>
    AlmariService.getShelfCapacities()
  );

  useEffect(() => {
    const handleSync = () => {
      const latestAlmaris = AlmariService.getAlmaris();
      setAlmaris(latestAlmaris);
      setShelfCapacities(AlmariService.getShelfCapacities());
      setSyncRevision((r) => r + 1);
    };
    window.addEventListener('ulm-library-sync', handleSync);
    window.addEventListener('ulm-library-data-changed', handleSync);
    window.addEventListener('ulm-almari-capacity-sync', handleSync);
    return () => {
      window.removeEventListener('ulm-library-sync', handleSync);
      window.removeEventListener('ulm-library-data-changed', handleSync);
      window.removeEventListener('ulm-almari-capacity-sync', handleSync);
    };
  }, []);

  // Ensure selectedAlmariId always points to an existing cupboard (or '' if 0 cupboards)
  useEffect(() => {
    if (almaris.length === 0) {
      if (selectedAlmariId !== '') {
        setSelectedAlmariId('');
        try {
          localStorage.setItem(ACTIVE_ALMARI_KEY, '');
        } catch {}
      }
      return;
    }
    if (!almaris.some((a) => a.id === selectedAlmariId)) {
      const fallbackId = almaris[0].id;
      setSelectedAlmariId(fallbackId);
      try {
        localStorage.setItem(ACTIVE_ALMARI_KEY, fallbackId);
      } catch {}
    }
  }, [almaris, selectedAlmariId]);

  // 5b. Disk-backed Live Shelf Hydration across ALL active Almaris via `almari_id` B-Tree Index (accurate at 300,000+ books)
  const [diskAlmariBooks, setDiskAlmariBooks] = useState<Book[]>([]);

  useEffect(() => {
    if (almaris.length === 0) {
      setDiskAlmariBooks([]);
      return;
    }
    let cancelled = false;
    const fetchOneAlmari = async (almariId: string, maxRows = 2000): Promise<Book[]> => {
      const collected: Book[] = [];
      let offset = 0;
      while (collected.length < maxRows) {
        const res = await UnlimitedStorageDriver.queryPage<Book>(
          'books',
          { almariId },
          { offset, limit: maxRows - collected.length }
        );
        if (cancelled) return collected;
        if (!res || !Array.isArray(res.rows) || res.rows.length === 0) break;
        collected.push(...res.rows);
        offset += res.rows.length;
        if (!res.hasMore) break;
      }
      return collected;
    };

    const loadAllAlmariBooks = async () => {
      try {
        const lists = await Promise.all(
          almaris.map((a) => fetchOneAlmari(a.id, 2000).catch(() => [] as Book[]))
        );
        if (cancelled) return;
        const byId = new Map<string, Book>();
        for (const list of lists) {
          for (let i = 0; i < list.length; i++) {
            const b = list[i];
            const key = String(b.id || b.barcode || '').trim();
            if (key) byId.set(key, b);
          }
        }
        setDiskAlmariBooks(Array.from(byId.values()));
      } catch {
        // Keep existing shelf view on transient disk read error
      }
    };
    void loadAllAlmariBooks();
    return () => {
      cancelled = true;
    };
  }, [almaris, selectedAlmariId, syncRevision]);

  const mergedSourceBooks = useMemo(() => {
    if (diskAlmariBooks.length === 0) return books;
    const byId = new Map<string, Book>();
    for (let i = 0; i < books.length; i++) {
      const b = books[i];
      const key = String(b.id || b.barcode || '').trim();
      if (key) byId.set(key, b);
    }
    for (let i = 0; i < diskAlmariBooks.length; i++) {
      const b = diskAlmariBooks[i];
      const key = String(b.id || b.barcode || '').trim();
      if (key) byId.set(key, b);
    }
    return Array.from(byId.values());
  }, [books, diskAlmariBooks]);

  // 6. IMPLICIT STATE 3: Deterministic O(N) Reconciliation on load & every book/almari change
  const reconciledState = useMemo(() => {
    void syncRevision;
    return AlmariService.reconcileAlmariPlacements(mergedSourceBooks, almaris, {
      persist: false,
      outOfBoundsMode: 'unassign',
    });
  }, [mergedSourceBooks, almaris, syncRevision]);

  const localBooks = reconciledState.books;

  // Persist initial reconciliation cleanups if orphaned or out-of-bounds books were healed on load
  const lastHealedSignatureRef = useRef<string>('');
  const shelfScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const shelfRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const spineRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const spotlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const healedTotal = reconciledState.orphanedCount + reconciledState.outOfBoundsCount;
    if (healedTotal <= 0 || localBooks.length === 0) return;
    const sig = `${almaris.map((a) => `${a.id}:${a.shelf_count}`).join('|')}#${healedTotal}`;
    if (lastHealedSignatureRef.current === sig) return;
    lastHealedSignatureRef.current = sig;
    let cancelled = false;
    void UnlimitedStorageDriver.getStats()
      .catch(() => null)
      .then((stats) => {
        if (cancelled) return;
        const isLargeDiskDb = (stats?.totalBooks || 0) > 10000;
        if (!isLargeDiskDb) {
          LibraryStorage.saveBooks(localBooks);
          if (onUpdateBooks) onUpdateBooks(localBooks);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reconciledState.orphanedCount, reconciledState.outOfBoundsCount, localBooks, almaris, onUpdateBooks]);

  // 7. Direct O(N) Placement Map with strict seenBookIds deduplication invariant
  const placementMap = useMemo(() => {
    const byAlmariShelf = new Map<string, Book[]>();
    const byAlmari = new Map<string, Book[]>();
    const unassigned: Book[] = [];
    const seenBookIds = new Set<string>();

    const almariById = new Map<string, Almari>();
    const almariByCode = new Map<string, Almari>();
    for (const a of almaris) {
      almariById.set(a.id, a);
      almariByCode.set(a.code.toUpperCase(), a);
    }

    for (let i = 0; i < localBooks.length; i++) {
      const book = localBooks[i];
      if (!book || book.is_active === false) continue;

      const idKey = book.id ? String(book.id).trim() : '';
      const bcKey = book.barcode ? String(book.barcode).trim() : '';
      const dedupeKey = idKey || (bcKey ? `bc::${bcKey}` : '');
      if (dedupeKey) {
        if (seenBookIds.has(dedupeKey)) continue;
        seenBookIds.add(dedupeKey);
      }

      const matchedAlmari =
        (book.almari_id && almariById.get(book.almari_id)) ||
        (book.almari_code && almariByCode.get(book.almari_code.toUpperCase())) ||
        (book.cupboard && almariByCode.get(book.cupboard.toUpperCase())) ||
        null;
      const shelfNum = Number(book.shelf_no) || 0;

      if (matchedAlmari && shelfNum >= 1 && shelfNum <= Math.max(1, matchedAlmari.shelf_count || 5)) {
        const shelfKey = `${matchedAlmari.id}::${shelfNum}`;
        let shelfList = byAlmariShelf.get(shelfKey);
        if (!shelfList) {
          shelfList = [];
          byAlmariShelf.set(shelfKey, shelfList);
        }
        shelfList.push(book);

        let almList = byAlmari.get(matchedAlmari.id);
        if (!almList) {
          almList = [];
          byAlmari.set(matchedAlmari.id, almList);
        }
        almList.push(book);
      } else {
        unassigned.push(book);
      }
    }

    return { byAlmariShelf, byAlmari, unassigned };
  }, [localBooks, almaris]);

  // 7B. Google-Maps-Style Indoor Book Locator & Floor Map State
  const [locatorInput, setLocatorInput] = useState<string>('');
  const deferredLocatorQuery = useDeferredValue(locatorInput.trim().toLowerCase());
  const [isLocatorDropdownOpen, setIsLocatorDropdownOpen] = useState<boolean>(false);
  const [isFloorMapOpen, setIsFloorMapOpen] = useState<boolean>(false);
  const [locatedBookId, setLocatedBookId] = useState<string | null>(null);
  const [spotlightBookId, setSpotlightBookId] = useState<string | null>(null);
  const locatorContainerRef = useRef<HTMLDivElement | null>(null);

  // Strict Single-Cupboard Relocate Confirmation Modal state (replaces any window.confirm)
  const [pendingMoveConfirm, setPendingMoveConfirm] = useState<{
    book: Book;
    fromAlmariCode: string;
    fromAlmariName: string;
    fromShelfNo: number;
    toAlmari: Almari;
    toShelfNo: number;
    closeAssignModalAfter?: boolean;
  } | null>(null);

  // Close locator dropdown on outside click
  useEffect(() => {
    if (!isLocatorDropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (locatorContainerRef.current && !locatorContainerRef.current.contains(e.target as Node)) {
        setIsLocatorDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [isLocatorDropdownOpen]);

  useEffect(() => {
    return () => {
      if (spotlightTimerRef.current) clearTimeout(spotlightTimerRef.current);
    };
  }, []);

  // 50k-safe top-12 autocomplete matches for "Locate Book on Map"
  const locatorMatches = useMemo(() => {
    if (!deferredLocatorQuery) return [] as Array<{
      book: Book;
      almari: Almari | null;
      shelfNo: number;
    }>;

    const almariById = new Map<string, Almari>();
    const almariByCode = new Map<string, Almari>();
    for (const a of almaris) {
      almariById.set(a.id, a);
      almariByCode.set(a.code.toUpperCase(), a);
    }

    const matches: Array<{ book: Book; almari: Almari | null; shelfNo: number }> = [];
    for (let i = 0; i < localBooks.length; i++) {
      const b = localBooks[i];
      if (!b || b.is_active === false) continue;
      if (getBookSearchKey(b).includes(deferredLocatorQuery)) {
        const matchedAlm =
          (b.almari_id && almariById.get(b.almari_id)) ||
          (b.almari_code && almariByCode.get(b.almari_code.toUpperCase())) ||
          null;
        const sNo = matchedAlm ? Number(b.shelf_no) || 0 : 0;
        const validShelf = matchedAlm && sNo >= 1 && sNo <= Math.max(1, matchedAlm.shelf_count || 5);
        matches.push({
          book: b,
          almari: validShelf ? matchedAlm : null,
          shelfNo: validShelf ? sNo : 0,
        });
        if (matches.length >= 12) break;
      }
    }
    return matches;
  }, [localBooks, almaris, deferredLocatorQuery]);

  // 8. O(1)-Indexed Cupboard Search (Zero O(N^2) scan on 50,000+ books!)
  const filteredAlmaris = useMemo(() => {
    const q = almariSearchQuery.trim().toLowerCase();
    if (!q) return almaris;
    return almaris.filter((a) => {
      const codeMatch = a.code.toLowerCase().includes(q);
      const nameEnMatch = a.name_en ? a.name_en.toLowerCase().includes(q) : false;
      const nameUrMatch = a.name_ur ? a.name_ur.toLowerCase().includes(q) : false;
      const locMatch = (a.location || a.location_note || '').toLowerCase().includes(q);
      if (codeMatch || nameEnMatch || nameUrMatch || locMatch) return true;

      const booksInCupboard = placementMap.byAlmari.get(a.id) || [];
      for (let i = 0; i < booksInCupboard.length; i++) {
        if (getBookSearchKey(booksInCupboard[i]).includes(q)) return true;
      }
      return false;
    });
  }, [almaris, almariSearchQuery, placementMap.byAlmari]);

  // 9. IMPLICIT STATE 7: High-Scale Unassigned Queue (Debounced Filter + 50-item Pagination)
  const filteredUnassigned = useMemo(() => {
    const list = placementMap.unassigned;
    if (!debouncedUnassignedQuery) return list;
    const matched: Book[] = [];
    for (let i = 0; i < list.length; i++) {
      if (getBookSearchKey(list[i]).includes(debouncedUnassignedQuery)) {
        matched.push(list[i]);
      }
    }
    return matched;
  }, [placementMap.unassigned, debouncedUnassignedQuery]);

  const visibleUnassigned = useMemo(
    () => filteredUnassigned.slice(0, unassignedLimit),
    [filteredUnassigned, unassignedLimit]
  );

  // 10. Drag-and-Drop State (All 4 Flows + Zero Stuck Highlights)
  const [dragOverShelfNo, setDragOverShelfNo] = useState<number | null>(null);
  const [dragOverAlmariId, setDragOverAlmariId] = useState<string | null>(null);
  const [dragOverUnassigned, setDragOverUnassigned] = useState<boolean>(false);
  const [isDraggingBook, setIsDraggingBook] = useState<boolean>(false);
  const [hoveredBook, setHoveredBook] = useState<Book | null>(null);
  const [capacityWarningBanner, setCapacityWarningBanner] = useState<string | null>(null);

  const hoverExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hoverExitTimerRef.current) clearTimeout(hoverExitTimerRef.current);
    };
  }, []);

  const handleSpineEnter = useCallback((book: Book) => {
    if (hoverExitTimerRef.current) {
      clearTimeout(hoverExitTimerRef.current);
      hoverExitTimerRef.current = null;
    }
    setHoveredBook(book);
  }, []);

  const handleSpineLeave = useCallback(() => {
    if (hoverExitTimerRef.current) clearTimeout(hoverExitTimerRef.current);
    hoverExitTimerRef.current = setTimeout(() => {
      setHoveredBook(null);
      hoverExitTimerRef.current = null;
    }, 150);
  }, []);

  const clearHoverImmediately = useCallback(() => {
    if (hoverExitTimerRef.current) {
      clearTimeout(hoverExitTimerRef.current);
      hoverExitTimerRef.current = null;
    }
    setHoveredBook(null);
  }, []);

  const draggedBookIdRef = useRef<string | null>(null);
  const sourceAlmariIdRef = useRef<string | null>(null);
  const sourceShelfRef = useRef<number | null>(null);

  const clearAllDragStates = useCallback(() => {
    setDragOverShelfNo(null);
    setDragOverAlmariId(null);
    setDragOverUnassigned(false);
    setIsDraggingBook(false);
    draggedBookIdRef.current = null;
    sourceAlmariIdRef.current = null;
    sourceShelfRef.current = null;
  }, []);

  // 11. Modals State (All rendered via createPortal at z-[9999])
  const [isAddAlmariOpen, setIsAddAlmariOpen] = useState<boolean>(false);
  const [newAlmariCode, setNewAlmariCode] = useState<string>('');
  const [newAlmariName, setNewAlmariName] = useState<string>('');
  const [newAlmariWing, setNewAlmariWing] = useState<string>('Main Hall • Ground Floor');
  const [newAlmariShelves, setNewAlmariShelves] = useState<number>(5);
  const [newAlmariShelfCap, setNewAlmariShelfCap] = useState<number>(24);

  const [isEditAlmariOpen, setIsEditAlmariOpen] = useState<boolean>(false);
  const [editingAlmari, setEditingAlmari] = useState<Almari | null>(null);
  const [editAlmariCode, setEditAlmariCode] = useState<string>('');
  const [editAlmariName, setEditAlmariName] = useState<string>('');
  const [editAlmariWing, setEditAlmariWing] = useState<string>('');
  const [editAlmariShelves, setEditAlmariShelves] = useState<number>(5);
  const [editAlmariShelfCap, setEditAlmariShelfCap] = useState<number>(24);

  const [almariToDelete, setAlmariToDelete] = useState<Almari | null>(null);

  // Quick-Move / Spine Inspection Modal State
  const [quickMoveBook, setQuickMoveBook] = useState<Book | null>(null);
  const [quickMoveAlmariId, setQuickMoveAlmariId] = useState<string>('');
  const [quickMoveShelfNo, setQuickMoveShelfNo] = useState<number>(1);

  // 50,000-Book Safe Shelf Assignment Modal State (+ Assign Book / Click Empty Shelf)
  const [assignModalTarget, setAssignModalTarget] = useState<{
    almari: Almari;
    shelfNo: number;
  } | null>(null);
  const [assignSearchInput, setAssignSearchInput] = useState<string>('');
  const [debouncedAssignQuery, setDebouncedAssignQuery] = useState<string>('');
  const [assignOnlyUnassigned, setAssignOnlyUnassigned] = useState<boolean>(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAssignQuery(assignSearchInput.trim().toLowerCase());
    }, 120);
    return () => window.clearTimeout(timer);
  }, [assignSearchInput]);

  // Escape key dismissal for all portaled Almari modals
  useEffect(() => {
    if (
      !isAddAlmariOpen &&
      !isEditAlmariOpen &&
      !almariToDelete &&
      !quickMoveBook &&
      !assignModalTarget &&
      !pendingMoveConfirm
    ) {
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingMoveConfirm) setPendingMoveConfirm(null);
      else if (assignModalTarget) setAssignModalTarget(null);
      else if (quickMoveBook) setQuickMoveBook(null);
      else if (almariToDelete) setAlmariToDelete(null);
      else if (isEditAlmariOpen) setIsEditAlmariOpen(false);
      else if (isAddAlmariOpen) setIsAddAlmariOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [
    isAddAlmariOpen,
    isEditAlmariOpen,
    almariToDelete,
    quickMoveBook,
    assignModalTarget,
    pendingMoveConfirm,
  ]);

  // Shared Add Almari modal opener (wired to both top-bar + Add Almari and sidebar + Add)
  const openAddAlmariModal = useCallback(() => {
    setNewAlmariCode('');
    setNewAlmariName('');
    setNewAlmariWing('Main Hall • Ground Floor');
    setNewAlmariShelves(5);
    setNewAlmariShelfCap(25);
    setIsAddAlmariOpen(true);
  }, []);

  // Strictly default Assign-to-Shelf modal to Unassigned books only (prevents accidental duplicate selection)
  const openAssignShelfModal = useCallback((almari: Almari, shelfNo: number) => {
    clearHoverImmediately();
    setAssignSearchInput('');
    setDebouncedAssignQuery('');
    setAssignOnlyUnassigned(true);
    setAssignModalTarget({ almari, shelfNo });
  }, [clearHoverImmediately]);

  const assignModalMatches = useMemo(() => {
    if (!assignModalTarget) return { items: [] as Book[], total: 0 };
    const sourcePool = assignOnlyUnassigned ? placementMap.unassigned : localBooks;
    const q = debouncedAssignQuery;
    const matched: Book[] = [];
    let total = 0;

    for (let i = 0; i < sourcePool.length; i++) {
      const b = sourcePool[i];
      if (!b || b.is_active === false) continue;
      if (
        b.almari_id === assignModalTarget.almari.id &&
        Number(b.shelf_no) === assignModalTarget.shelfNo
      ) {
        continue;
      }
      if (!q || getBookSearchKey(b).includes(q)) {
        total++;
        if (matched.length < 50) {
          matched.push(b);
        }
      }
    }
    return { items: matched, total };
  }, [assignModalTarget, assignOnlyUnassigned, placementMap.unassigned, localBooks, debouncedAssignQuery]);

  // Mirror almari registry & shelf capacities to desktop bridge / SQLite if present
  const persistAlmarisToDesktopBridge = useCallback(
    (latestAlmaris: Almari[], latestCaps: Record<string, number>) => {
      try {
        const bridge = (window as any).desktopAPI || (window as any).electronAPI;
        if (!bridge) return;
        void writeFileToRepoFolder(
          'ULM_Almaris_Registry.json',
          JSON.stringify(
            {
              updatedAt: new Date().toISOString(),
              almaris: latestAlmaris,
              shelfCapacities: latestCaps,
            },
            null,
            2
          ),
          false
        ).catch(() => {});
        if (typeof bridge.sqliteExecute === 'function') {
          void bridge
            .sqliteExecute(
              'CREATE TABLE IF NOT EXISTS ulm_kv_store (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)'
            )
            .then(() =>
              bridge.sqliteExecute(
                'INSERT OR REPLACE INTO ulm_kv_store (key, value, updated_at) VALUES (?, ?, ?)',
                ['ulm_almaris_registry_v2', JSON.stringify(latestAlmaris), new Date().toISOString()]
              )
            )
            .catch(() => {});
        }
      } catch {}
    },
    []
  );

  const selectedAlmari = useMemo(() => {
    return almaris.find((a) => a.id === selectedAlmariId) || almaris[0] || null;
  }, [almaris, selectedAlmariId]);

  const handleSelectAlmari = useCallback((id: string) => {
    setSelectedAlmariId(id);
    setCapacityWarningBanner(null);
    try {
      localStorage.setItem(ACTIVE_ALMARI_KEY, id);
    } catch {}
  }, []);

  const getShelfCapacity = useCallback(
    (almari: Almari, shelfNo: number): number => {
      return AlmariService.getShelfCapacity(almari, shelfNo, shelfCapacities);
    },
    [shelfCapacities]
  );

  const handleSetShelfCapacity = useCallback((almari: Almari, shelfNo: number, cap: number) => {
    const updated = AlmariService.setShelfCapacity(almari, shelfNo, cap);
    setShelfCapacities(updated);
  }, []);

  // Helper: Find exact individual copy strictly by book.id (fallback only to exact unique barcode)
  const findExactBookByDragKey = useCallback(
    (dragKey: string): Book | undefined => {
      const clean = String(dragKey || '').trim();
      if (!clean) return undefined;
      const byId = localBooks.find((b) => b.id && String(b.id).trim() === clean);
      if (byId) return byId;
      return localBooks.find((b) => b.barcode && String(b.barcode).trim() === clean);
    },
    [localBooks]
  );

  // Resolve active LocatedBookInfo for Floor Map Panel & Turn-by-Turn Wayfinder
  const locatedBookInfo = useMemo<LocatedBookInfo | null>(() => {
    if (!locatedBookId) return null;
    const target = localBooks.find(
      (b) => b.id === locatedBookId || (b.barcode && b.barcode === locatedBookId)
    );
    if (!target) return null;

    const matchedAlm =
      (target.almari_id && almaris.find((a) => a.id === target.almari_id)) ||
      (target.almari_code &&
        almaris.find((a) => a.code.toUpperCase() === String(target.almari_code).toUpperCase())) ||
      null;
    const sNo = matchedAlm ? Number(target.shelf_no) || 0 : 0;
    const validShelf =
      matchedAlm && sNo >= 1 && sNo <= Math.max(1, Number(matchedAlm.shelf_count) || 5);

    if (!validShelf || !matchedAlm) {
      return {
        book: target,
        almari: null,
        shelfNo: 0,
        slotPosition: 0,
        shelfTotalBooks: 0,
        shelfCapacity: 0,
      };
    }

    const shelfBooks = placementMap.byAlmariShelf.get(`${matchedAlm.id}::${sNo}`) || [];
    const idx = shelfBooks.findIndex(
      (b) => b.id === target.id || (b.barcode && b.barcode === target.barcode)
    );
    return {
      book: target,
      almari: matchedAlm,
      shelfNo: sNo,
      slotPosition: idx >= 0 ? idx + 1 : 1,
      shelfTotalBooks: shelfBooks.length,
      shelfCapacity: getShelfCapacity(matchedAlm, sNo),
    };
  }, [locatedBookId, localBooks, almaris, placementMap.byAlmariShelf, getShelfCapacity]);

  // Active circulation loan for located book (shows "Issued to [Borrower]" on Location Card)
  const activeLoanForLocated = useMemo<Transaction | null>(() => {
    if (!locatedBookInfo?.book) return null;
    const txList = transactions && transactions.length > 0 ? transactions : LibraryStorage.getTransactions();
    const bId = locatedBookInfo.book.id;
    return (
      txList.find((t) => t.book_id === bId && String(t.status || '').toUpperCase() !== 'RETURNED') ||
      null
    );
  }, [locatedBookInfo, transactions]);

  // Trigger smooth vertical shelf scroll + horizontal spine center scroll + 5s pulsing beacon spotlight
  const jumpToShelfAndSpotlight = useCallback(
    (info: LocatedBookInfo) => {
      if (!info.almari || info.shelfNo < 1) return;
      const targetAlmariId = info.almari.id;
      const targetShelfNo = info.shelfNo;
      const bookKey = info.book.id || info.book.barcode;

      handleSelectAlmari(targetAlmariId);
      setSpotlightBookId(bookKey);

      if (spotlightTimerRef.current) clearTimeout(spotlightTimerRef.current);
      spotlightTimerRef.current = setTimeout(() => {
        setSpotlightBookId(null);
        spotlightTimerRef.current = null;
      }, 5500);

      // Wait one paint frame for cupboard switch to render shelves before scrolling
      window.setTimeout(() => {
        const rowEl = shelfRowRefs.current[`${targetAlmariId}-row-${targetShelfNo}`];
        if (rowEl) {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        const spineEl = spineRefs.current[bookKey];
        const shelfContainer = shelfScrollRefs.current[`${targetAlmariId}-shelf-${targetShelfNo}`];
        if (spineEl && shelfContainer) {
          const targetScrollLeft =
            spineEl.offsetLeft - shelfContainer.clientWidth / 2 + spineEl.clientWidth / 2;
          shelfContainer.scrollTo({
            left: Math.max(0, targetScrollLeft),
            behavior: 'smooth',
          });
        } else if (spineEl) {
          spineEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        }
      }, 90);
    },
    [handleSelectAlmari]
  );

  // Locate a book from top search bar or cross-tab click
  const handleLocateBookOnMap = useCallback(
    (book: Book, autoJump = true) => {
      const bKey = book.id || book.barcode;
      setLocatedBookId(bKey);
      setLocatorInput(book.book_name);
      setIsLocatorDropdownOpen(false);
      setIsFloorMapOpen(true);

      const matchedAlm =
        (book.almari_id && almaris.find((a) => a.id === book.almari_id)) ||
        (book.almari_code &&
          almaris.find((a) => a.code.toUpperCase() === String(book.almari_code).toUpperCase())) ||
        null;
      const sNo = matchedAlm ? Number(book.shelf_no) || 0 : 0;
      const validShelf =
        matchedAlm && sNo >= 1 && sNo <= Math.max(1, Number(matchedAlm.shelf_count) || 5);

      if (validShelf && matchedAlm) {
        handleSelectAlmari(matchedAlm.id);
        if (autoJump) {
          const shelfBooks = placementMap.byAlmariShelf.get(`${matchedAlm.id}::${sNo}`) || [];
          const idx = shelfBooks.findIndex((b) => (b.id || b.barcode) === bKey);
          jumpToShelfAndSpotlight({
            book,
            almari: matchedAlm,
            shelfNo: sNo,
            slotPosition: idx >= 0 ? idx + 1 : 1,
            shelfTotalBooks: shelfBooks.length,
            shelfCapacity: getShelfCapacity(matchedAlm, sNo),
          });
        }
      }
    },
    [almaris, handleSelectAlmari, placementMap.byAlmariShelf, getShelfCapacity, jumpToShelfAndSpotlight]
  );

  const handleClearLocatedPin = useCallback(() => {
    setLocatedBookId(null);
    setSpotlightBookId(null);
    setLocatorInput('');
    if (spotlightTimerRef.current) {
      clearTimeout(spotlightTimerRef.current);
      spotlightTimerRef.current = null;
    }
  }, []);

  // Cross-tab integration: auto-trigger Book Location Finder when navigating from Catalog / Book Details
  const lastConsumedInitialLocateRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialLocateBookId) {
      lastConsumedInitialLocateRef.current = null;
      return;
    }
    if (lastConsumedInitialLocateRef.current === initialLocateBookId) return;
    const match = localBooks.find(
      (b) => b.id === initialLocateBookId || b.barcode === initialLocateBookId
    );
    if (match) {
      lastConsumedInitialLocateRef.current = initialLocateBookId;
      handleLocateBookOnMap(match, true);
      if (onConsumeLocateBookId) onConsumeLocateBookId();
    }
  }, [initialLocateBookId, localBooks, handleLocateBookOnMap, onConsumeLocateBookId]);

  // Single Source of Truth Reassignment with Strict Uniqueness Guard + Automatic Next-Shelf / Next-Almari Spillover
  const executeAssignBook = useCallback(
    async (
      bookOrId: Book | string,
      targetAlmari: Almari,
      targetShelf: number,
      options?: { allowMove?: boolean; closeAssignModalAfter?: boolean }
    ) => {
      const targetBook =
        typeof bookOrId === 'string' ? findExactBookByDragKey(bookOrId) : bookOrId;
      if (!targetBook || !targetAlmari) return;

      const maxShelves = Math.max(1, targetAlmari.shelf_count || 5);
      const requestedShelfNo = Math.max(1, Math.min(maxShelves, Math.round(Number(targetShelf) || 1)));
      const bookId = targetBook.id ? String(targetBook.id).trim() : '';
      const bookBarcode = targetBook.barcode ? String(targetBook.barcode).trim() : '';

      // 1. Check strict single-cupboard uniqueness BEFORE spillover so dropping onto own shelf reports cleanly
      const masterPlacements = AlmariService.getMasterPlacements();
      const existing = AlmariService.resolveExistingBookPlacement(
        targetBook,
        almaris,
        masterPlacements
      );
      if (existing) {
        if (existing.almari.id === targetAlmari.id && existing.shelfNo === requestedShelfNo) {
          notifyGlassToast({
            type: 'info',
            title: 'Already on This Shelf',
            message: `"${targetBook.book_name}" is already placed in ${existing.almari.code} · Shelf ${existing.shelfNo}.`,
            meta: `${targetAlmari.code} · Shelf ${requestedShelfNo}`,
          });
          return;
        }
        if (!options?.allowMove) {
          setPendingMoveConfirm({
            book: targetBook,
            fromAlmariCode: existing.almari.code,
            fromAlmariName: existing.almari.name_en,
            fromShelfNo: existing.shelfNo,
            toAlmari: targetAlmari,
            toShelfNo: requestedShelfNo,
            closeAssignModalAfter: options?.closeAssignModalAfter,
          });
          return;
        }
      }

      // Helper: Live count on a shelf excluding the moving book itself
      const getShelfCountExcludingBook = (almariId: string, shelfNo: number): number => {
        const list = placementMap.byAlmariShelf.get(`${almariId}::${shelfNo}`) || [];
        let count = 0;
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          const bId = b.id ? String(b.id).trim() : '';
          const bBc = b.barcode ? String(b.barcode).trim() : '';
          if ((bookId && bId === bookId) || (!bookId && bookBarcode && bBc === bookBarcode)) {
            continue;
          }
          count++;
        }
        return count;
      };

      // 2. Check requested shelf capacity & automatically spill over if FULL
      const requestedShelfUsed = getShelfCountExcludingBook(targetAlmari.id, requestedShelfNo);
      const requestedShelfCap = getShelfCapacity(targetAlmari, requestedShelfNo);

      let finalAlmari: Almari = targetAlmari;
      let finalShelfNo = requestedShelfNo;
      let spilloverType: 'none' | 'same_almari' | 'next_almari' = 'none';

      if (requestedShelfUsed >= requestedShelfCap) {
        // Search targetAlmari: requestedShelfNo + 1 .. maxShelves, then 1 .. requestedShelfNo - 1
        let foundOpen = false;
        const sameAlmariOrder: number[] = [];
        for (let s = requestedShelfNo + 1; s <= maxShelves; s++) sameAlmariOrder.push(s);
        for (let s = 1; s < requestedShelfNo; s++) sameAlmariOrder.push(s);

        for (const s of sameAlmariOrder) {
          const used = getShelfCountExcludingBook(targetAlmari.id, s);
          const cap = getShelfCapacity(targetAlmari, s);
          if (used < cap) {
            finalAlmari = targetAlmari;
            finalShelfNo = s;
            spilloverType = 'same_almari';
            foundOpen = true;
            break;
          }
        }

        // If every shelf in targetAlmari is full, search all other active Almaris
        if (!foundOpen) {
          const activeAlmaris = almaris.filter((a) => a.is_active !== false);
          const targetIdx = activeAlmaris.findIndex((a) => a.id === targetAlmari.id);
          const otherAlmaris = [
            ...activeAlmaris.slice(targetIdx + 1),
            ...activeAlmaris.slice(0, Math.max(0, targetIdx)),
          ].filter((a) => a.id !== targetAlmari.id);

          for (const otherAlm of otherAlmaris) {
            const otherMaxShelves = Math.max(1, Number(otherAlm.shelf_count) || 5);
            for (let s = 1; s <= otherMaxShelves; s++) {
              const used = getShelfCountExcludingBook(otherAlm.id, s);
              const cap = getShelfCapacity(otherAlm, s);
              if (used < cap) {
                finalAlmari = otherAlm;
                finalShelfNo = s;
                spilloverType = 'next_almari';
                foundOpen = true;
                break;
              }
            }
            if (foundOpen) break;
          }
        }

        // Every shelf in every Almari is 100% full — block with clear warning toast
        if (!foundOpen) {
          const fullMsg = 'All cupboards are full — create a new Almari cupboard to place more books.';
          setCapacityWarningBanner(fullMsg);
          notifyGlassToast({
            type: 'warning',
            title: 'All Cupboards Full',
            message: fullMsg,
          });
          return;
        }
      }

      const finalShelfUsedBefore = getShelfCountExcludingBook(finalAlmari.id, finalShelfNo);
      const finalShelfCap = getShelfCapacity(finalAlmari, finalShelfNo);
      const finalShelfUsedAfter = finalShelfUsedBefore + 1;
      const nowIso = new Date().toISOString();

      const updatedBook: Book = {
        ...targetBook,
        almari_id: finalAlmari.id,
        almari_code: finalAlmari.code,
        almari_name: finalAlmari.name_en,
        cupboard: finalAlmari.code,
        shelf_no: finalShelfNo,
        shelf: `${finalAlmari.code} · Shelf ${finalShelfNo}`,
        row: `Shelf ${finalShelfNo}`,
        section: finalAlmari.name_en,
        placement_locked: true,
        location_source: 'manual',
        updated_at: nowIso,
      };

      // 3. Atomically update master placements + move history
      const nextPlacements = { ...masterPlacements };
      if (bookId && bookId in nextPlacements) delete nextPlacements[bookId];
      if (bookBarcode && bookBarcode in nextPlacements) delete nextPlacements[bookBarcode];

      const placementEntry = {
        almari_id: finalAlmari.id,
        almari_code: finalAlmari.code,
        almari_name: finalAlmari.name_en,
        shelf_no: finalShelfNo,
        placement_locked: true,
        updated_at: nowIso,
      };
      if (bookId) nextPlacements[bookId] = placementEntry;
      if (bookBarcode) nextPlacements[bookBarcode] = placementEntry;

      AlmariService.saveMasterPlacements(nextPlacements);
      AlmariService.recordMove({
        book_id: bookId || bookBarcode,
        from: existing ? `${existing.almari.code}, Shelf ${existing.shelfNo}` : 'Unassigned',
        to: `${finalAlmari.code}, Shelf ${finalShelfNo}`,
        reason:
          spilloverType !== 'none'
            ? 'Automatic shelf overflow placement'
            : existing
            ? 'Relocated between shelves/cupboards'
            : 'Manual shelf placement',
      });

      // 4. Persist directly to UnlimitedStorageDriver (books + placements) for 300K+ disk persistence
      try {
        await Promise.all([
          UnlimitedStorageDriver.upsertBatch('books', [
            updatedBook as unknown as Record<string, unknown>,
          ]),
          UnlimitedStorageDriver.upsertBatch('placements', [
            {
              book_id: updatedBook.id,
              barcode: updatedBook.barcode || '',
              almari_id: finalAlmari.id,
              almari_code: finalAlmari.code,
              almari_name: finalAlmari.name_en,
              shelf_no: finalShelfNo,
              placement_locked: true,
              updated_at: nowIso,
            },
          ]),
        ]);
      } catch (err) {
        console.warn('[AlmariView] UnlimitedStorageDriver single placement upsert warning:', err);
      }

      try {
        persistManualBookShelfAssignments([updatedBook]);
      } catch {}

      // 5. Update legacy LibraryStorage ONLY for small catalogs (<= 10,000 books) so 300K DB is never clobbered
      const stats = await UnlimitedStorageDriver.getStats().catch(() => null);
      const isLargeDiskDb = (stats?.totalBooks || 0) > 10000;
      const updatedLocalBooks = localBooks.map((b) => {
        const bId = b.id ? String(b.id).trim() : '';
        const bBc = b.barcode ? String(b.barcode).trim() : '';
        const isMatch = bookId ? bId === bookId : bookBarcode !== '' && bBc === bookBarcode;
        return isMatch ? updatedBook : b;
      });
      if (!isLargeDiskDb && localBooks.length <= 10000) {
        LibraryStorage.saveBooks(updatedLocalBooks);
        LibraryStorage.syncBookWithStorageEngine(updatedBook);
      }

      // Immediately reflect in local diskAlmariBooks state so shelf renders without flicker
      setDiskAlmariBooks((prev) => {
        const next = prev.filter((b) => String(b.id || b.barcode || '').trim() !== (bookId || bookBarcode));
        next.push(updatedBook);
        return next;
      });

      window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync'));
      window.dispatchEvent(
        new CustomEvent('ulm-library-sync', { detail: { reason: 'almari_single_assign' } })
      );

      setCapacityWarningBanner(null);

      // 6. Switch/highlight spillover shelf and show clear Frosted Glass toast
      if (spilloverType === 'same_almari') {
        notifyGlassToast({
          type: 'info',
          title: 'Auto-Spilled to Open Shelf',
          message: `Shelf ${requestedShelfNo} is full (${requestedShelfUsed}/${requestedShelfCap}) — automatically added to Shelf ${finalShelfNo} (${finalShelfUsedAfter}/${finalShelfCap}).`,
          meta: `${finalAlmari.code} · Shelf ${finalShelfNo}`,
        });
        jumpToShelfAndSpotlight({
          book: updatedBook,
          almari: finalAlmari,
          shelfNo: finalShelfNo,
          slotPosition: finalShelfUsedAfter,
          shelfTotalBooks: finalShelfUsedAfter,
          shelfCapacity: finalShelfCap,
        });
      } else if (spilloverType === 'next_almari') {
        notifyGlassToast({
          type: 'info',
          title: 'Auto-Spilled to Next Almari',
          message: `Almari ${targetAlmari.code} is full — automatically added to ${finalAlmari.code} · Shelf ${finalShelfNo}.`,
          meta: `${finalAlmari.code} · Shelf ${finalShelfNo} (${finalShelfUsedAfter}/${finalShelfCap})`,
        });
        jumpToShelfAndSpotlight({
          book: updatedBook,
          almari: finalAlmari,
          shelfNo: finalShelfNo,
          slotPosition: finalShelfUsedAfter,
          shelfTotalBooks: finalShelfUsedAfter,
          shelfCapacity: finalShelfCap,
        });
      } else {
        notifyGlassToast({
          type: 'info',
          title: existing ? 'Volume Relocated' : 'Shelf Location Updated',
          message: existing
            ? `Moved "${targetBook.book_name}" from ${existing.almari.code} · Shelf ${existing.shelfNo} → ${finalAlmari.code} · Shelf ${finalShelfNo} (removed from previous cupboard).`
            : `Placed "${targetBook.book_name}" in ${finalAlmari.code} · Shelf ${finalShelfNo}.`,
          meta: `Acc #${targetBook.accession_no || targetBook.barcode || targetBook.id}`,
        });
      }

      if (options?.closeAssignModalAfter) {
        setAssignModalTarget(null);
      }

      if (!isLargeDiskDb) {
        if (onUpdateBooks) onUpdateBooks(updatedLocalBooks);
        if (onCatalogBooksUpdated) {
          onCatalogBooksUpdated(
            updatedLocalBooks,
            `Placed "${targetBook.book_name}" in ${finalAlmari.code} · Shelf ${finalShelfNo}`
          );
        }
      }
      setSyncRevision((r) => r + 1);
    },
    [
      findExactBookByDragKey,
      almaris,
      placementMap.byAlmariShelf,
      getShelfCapacity,
      localBooks,
      jumpToShelfAndSpotlight,
      onUpdateBooks,
      onCatalogBooksUpdated,
    ]
  );

  // Single Source of Truth Unassignment (IMPLICIT STATES 1, 2, 5 + 300K disk persistence)
  const executeUnassignBook = useCallback(
    async (bookOrId: Book | string) => {
      const targetBook =
        typeof bookOrId === 'string' ? findExactBookByDragKey(bookOrId) : bookOrId;
      if (!targetBook) return;
      if (!targetBook.almari_id && (!targetBook.shelf_no || Number(targetBook.shelf_no) < 1)) {
        return; // Already unassigned
      }

      const bookId = targetBook.id ? String(targetBook.id).trim() : '';
      const bookBarcode = targetBook.barcode ? String(targetBook.barcode).trim() : '';
      const nowIso = new Date().toISOString();

      const nextPlacements = { ...AlmariService.getMasterPlacements() };
      if (bookId && bookId in nextPlacements) delete nextPlacements[bookId];
      if (bookBarcode && bookBarcode in nextPlacements) delete nextPlacements[bookBarcode];
      AlmariService.saveMasterPlacements(nextPlacements);

      const clearedBook: Book = {
        ...targetBook,
        almari_id: null,
        almari_code: null,
        almari_name: null,
        cupboard: '',
        shelf_no: null,
        shelf: '',
        row: '',
        placement_locked: false,
        updated_at: nowIso,
      };

      try {
        await Promise.all([
          UnlimitedStorageDriver.upsertBatch('books', [
            clearedBook as unknown as Record<string, unknown>,
          ]),
          bookId ? UnlimitedStorageDriver.deleteByIds('placements', [bookId]) : Promise.resolve({ deleted: 0 }),
        ]);
      } catch (err) {
        console.warn('[AlmariView] UnlimitedStorageDriver unassign warning:', err);
      }

      const stats = await UnlimitedStorageDriver.getStats().catch(() => null);
      const isLargeDiskDb = (stats?.totalBooks || 0) > 10000;
      const updatedLocalBooks = localBooks.map((b) => {
        const bId = b.id ? String(b.id).trim() : '';
        const bBc = b.barcode ? String(b.barcode).trim() : '';
        const isMatch = bookId ? bId === bookId : bookBarcode !== '' && bBc === bookBarcode;
        return isMatch ? clearedBook : b;
      });
      if (!isLargeDiskDb && localBooks.length <= 10000) {
        LibraryStorage.saveBooks(updatedLocalBooks);
      }

      setDiskAlmariBooks((prev) =>
        prev.filter((b) => String(b.id || b.barcode || '').trim() !== (bookId || bookBarcode))
      );

      window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync'));
      window.dispatchEvent(
        new CustomEvent('ulm-library-sync', { detail: { reason: 'almari_unassign' } })
      );

      setCapacityWarningBanner(null);
      notifyGlassToast({
        type: 'info',
        title: 'Shelf Location Updated',
        message: `Unassigned "${targetBook.book_name}" back to Unassigned Queue.`,
        meta: `Acc #${targetBook.accession_no || targetBook.barcode || targetBook.id}`,
      });

      if (!isLargeDiskDb) {
        if (onUpdateBooks) onUpdateBooks(updatedLocalBooks);
        if (onCatalogBooksUpdated) {
          onCatalogBooksUpdated(updatedLocalBooks, `Unassigned "${targetBook.book_name}"`);
        }
      }
      setSyncRevision((r) => r + 1);
    },
    [findExactBookByDragKey, localBooks, onUpdateBooks, onCatalogBooksUpdated]
  );

  // Helper: Find first open shelf (< capacity) in a target cupboard for Flow 3 (Cupboard Card Drop)
  const findFirstOpenShelf = useCallback(
    (almari: Almari): number => {
      const shelfCount = Math.max(1, almari.shelf_count || 5);
      for (let s = 1; s <= shelfCount; s++) {
        const list = placementMap.byAlmariShelf.get(`${almari.id}::${s}`) || [];
        const cap = getShelfCapacity(almari, s);
        if (list.length < cap) return s;
      }
      return 1;
    },
    [placementMap.byAlmariShelf, getShelfCapacity]
  );

  // DRAG HANDLERS (ALL 4 FLOWS + ZERO STUCK HIGHLIGHTS)
  const handleDragStart = (
    e: React.DragEvent,
    book: Book,
    currentAlmariId?: string,
    currentShelf?: number
  ) => {
    const strictKey = (book.id && String(book.id).trim()) || (book.barcode && String(book.barcode).trim()) || '';
    if (!strictKey) return;
    e.dataTransfer.setData('text/plain', strictKey);
    e.dataTransfer.effectAllowed = 'move';
    draggedBookIdRef.current = strictKey;
    sourceAlmariIdRef.current = currentAlmariId ?? null;
    sourceShelfRef.current = currentShelf ?? null;
    clearHoverImmediately();
    setIsDraggingBook(true);
  };

  const handleDragEnd = () => {
    clearAllDragStates();
  };

  // Flow 1 & 2: Drop onto Shelf (1..N) in Active Cupboard
  const handleShelfDragOver = (e: React.DragEvent, shelfNo: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverShelfNo !== shelfNo) setDragOverShelfNo(shelfNo);
    if (dragOverAlmariId !== null) setDragOverAlmariId(null);
    if (dragOverUnassigned) setDragOverUnassigned(false);
  };

  const handleShelfDragLeave = (e: React.DragEvent, shelfNo: number) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    if (dragOverShelfNo === shelfNo) setDragOverShelfNo(null);
  };

  const handleShelfDrop = (e: React.DragEvent, targetShelfNo: number) => {
    e.preventDefault();
    const bookKey = e.dataTransfer.getData('text/plain') || draggedBookIdRef.current;
    clearAllDragStates();
    if (bookKey && selectedAlmari) {
      executeAssignBook(bookKey, selectedAlmari, targetShelfNo, { allowMove: true });
    }
  };

  // Flow 3: Drop onto Another Cupboard Card in Left Cupboards List (places on first open shelf)
  const handleCupboardCardDragOver = (e: React.DragEvent, almariId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverAlmariId !== almariId) setDragOverAlmariId(almariId);
    if (dragOverShelfNo !== null) setDragOverShelfNo(null);
    if (dragOverUnassigned) setDragOverUnassigned(false);
  };

  const handleCupboardCardDragLeave = (e: React.DragEvent, almariId: string) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    if (dragOverAlmariId === almariId) setDragOverAlmariId(null);
  };

  const handleCupboardCardDrop = (e: React.DragEvent, targetAlmari: Almari) => {
    e.preventDefault();
    e.stopPropagation();
    const bookKey = e.dataTransfer.getData('text/plain') || draggedBookIdRef.current;
    clearAllDragStates();
    if (bookKey && targetAlmari) {
      const openShelf = findFirstOpenShelf(targetAlmari);
      executeAssignBook(bookKey, targetAlmari, openShelf, { allowMove: true });
    }
  };

  // Flow 4: Drop onto Unassigned Queue Dropzone (Unassigns cleanly)
  const handleUnassignedDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!dragOverUnassigned) setDragOverUnassigned(true);
    if (dragOverShelfNo !== null) setDragOverShelfNo(null);
    if (dragOverAlmariId !== null) setDragOverAlmariId(null);
  };

  const handleUnassignedDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragOverUnassigned(false);
  };

  const handleUnassignedDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const bookKey = e.dataTransfer.getData('text/plain') || draggedBookIdRef.current;
    clearAllDragStates();
    if (bookKey) {
      executeUnassignBook(bookKey);
    }
  };

  // Quick-Move Popover Handlers
  const openQuickMovePopover = (book: Book) => {
    clearHoverImmediately();
    setQuickMoveBook(book);
    const defaultAlmId =
      (book.almari_id && almaris.some((a) => a.id === book.almari_id) && book.almari_id) ||
      selectedAlmari?.id ||
      almaris[0]?.id ||
      '';
    setQuickMoveAlmariId(defaultAlmId);

    const targetAlm = almaris.find((a) => a.id === defaultAlmId);
    if (targetAlm) {
      const currentShelf = Number(book.shelf_no) || 0;
      if (book.almari_id === targetAlm.id && currentShelf >= 1 && currentShelf <= (targetAlm.shelf_count || 5)) {
        setQuickMoveShelfNo(currentShelf);
      } else {
        setQuickMoveShelfNo(findFirstOpenShelf(targetAlm));
      }
    } else {
      setQuickMoveShelfNo(1);
    }
  };

  const handleQuickMoveAlmariChange = (nextAlmariId: string) => {
    setQuickMoveAlmariId(nextAlmariId);
    const targetAlm = almaris.find((a) => a.id === nextAlmariId);
    if (targetAlm) {
      setQuickMoveShelfNo(findFirstOpenShelf(targetAlm));
    } else {
      setQuickMoveShelfNo(1);
    }
  };

  const handleConfirmQuickMove = () => {
    if (!quickMoveBook || !quickMoveAlmariId) return;
    const targetAlm = almaris.find((a) => a.id === quickMoveAlmariId);
    if (!targetAlm) return;
    executeAssignBook(quickMoveBook, targetAlm, quickMoveShelfNo, { allowMove: true });
    setQuickMoveBook(null);
  };

  const handleQuickMoveUnassign = () => {
    if (!quickMoveBook) return;
    executeUnassignBook(quickMoveBook);
    setQuickMoveBook(null);
  };

  const handleOpenFullBookDetails = (book: Book) => {
    setQuickMoveBook(null);
    if (onSelectBook) onSelectBook(book);
    else if (onOpenBook) onOpenBook(book);
  };

  // Add Almari Handler — persists to all storage layers + desktop bridge and dispatches sync events
  const handleCreateManualAlmari = (e: React.FormEvent) => {
    e.preventDefault();
    const code =
      newAlmariCode.trim().toUpperCase() || `ALM-${String(almaris.length + 1).padStart(2, '0')}`;
    const nameEn = newAlmariName.trim() || `Academic Cupboard ${almaris.length + 1}`;
    const shelfCount = Math.max(1, Math.min(12, Number(newAlmariShelves) || 5));
    const perShelfCap = Math.max(1, Math.min(200, Number(newAlmariShelfCap) || 25));
    const uniqueId = `almari_${Date.now()}`;

    try {
      localStorage.removeItem('ulm_factory_reset_empty_v1');
    } catch {}

    const created = AlmariService.saveAlmari({
      id: uniqueId,
      code,
      name_en: nameEn,
      name_ur: nameEn,
      location: newAlmariWing.trim() || 'Main Library Wing',
      location_note: newAlmariWing.trim() || 'Main Library Wing',
      shelf_count: shelfCount,
      books_per_shelf: perShelfCap,
      approx_capacity: shelfCount * perShelfCap,
      is_active: true,
    });

    let updatedCaps = AlmariService.getShelfCapacities();
    for (let s = 1; s <= shelfCount; s++) {
      updatedCaps = AlmariService.setShelfCapacity(created, s, perShelfCap);
    }
    setShelfCapacities(updatedCaps);

    const refreshed = [...AlmariService.getAlmaris()];
    try {
      const serialized = JSON.stringify(refreshed);
      localStorage.setItem('ulm_almaris_registry_v2', serialized);
      localStorage.setItem('ulm_lms_almaris_v1', serialized);
      localStorage.setItem('ulm_shelf_capacities_v3', JSON.stringify(updatedCaps));
      localStorage.removeItem('ulm_factory_reset_empty_v1');
    } catch {}

    persistAlmarisToDesktopBridge(refreshed, updatedCaps);

    setAlmaris(refreshed);
    handleSelectAlmari(created.id);
    setIsAddAlmariOpen(false);
    setNewAlmariCode('');
    setNewAlmariName('');

    window.dispatchEvent(new CustomEvent('ulm-library-sync', { detail: { source: 'almari-add', almariId: created.id } }));
    window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync', { detail: { almariId: created.id } }));

    notifyGlassToast({
      type: 'success',
      title: 'Almari Created',
      message: `Created Physical Almari ${created.code} (${created.name_en}).`,
      meta: `${created.code} · ${shelfCount} shelves · ${perShelfCap}/shelf`,
    });
  };

  // Open Edit Modal
  const handleOpenEditModal = (almariToEdit: Almari) => {
    setEditingAlmari(almariToEdit);
    setEditAlmariCode(almariToEdit.code);
    setEditAlmariName(almariToEdit.name_en);
    setEditAlmariWing(almariToEdit.location_note || almariToEdit.location || 'Main Hall • Ground Floor');
    setEditAlmariShelves(almariToEdit.shelf_count || 5);
    setEditAlmariShelfCap(getShelfCapacity(almariToEdit, 1));
    setIsEditAlmariOpen(true);
  };

  // Save Edited Almari + Deterministic Reconciliation for Out-of-Bounds Shelves (IMPLICIT STATE 3)
  const handleSaveEditedAlmari = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAlmari) return;

    const updatedCode = editAlmariCode.trim().toUpperCase() || editingAlmari.code;
    const updatedName = editAlmariName.trim() || editingAlmari.name_en;
    const updatedShelves = Math.max(1, Math.min(12, Number(editAlmariShelves) || 5));
    const updatedShelfCap = Math.max(1, Math.min(200, Number(editAlmariShelfCap) || 24));
    const prevShelves = Math.max(1, editingAlmari.shelf_count || 5);

    const updatedAlmari: Almari = {
      ...editingAlmari,
      code: updatedCode,
      name_en: updatedName,
      name_ur: updatedName,
      location_note: editAlmariWing.trim() || 'Main Library Wing',
      location: editAlmariWing.trim() || 'Main Library Wing',
      shelf_count: updatedShelves,
      books_per_shelf: updatedShelfCap,
      approx_capacity: updatedShelves * updatedShelfCap,
      is_active: true,
    };

    AlmariService.saveAlmari(updatedAlmari);

    let updatedCaps = AlmariService.getShelfCapacities();
    for (let s = 1; s <= updatedShelves; s++) {
      updatedCaps = AlmariService.setShelfCapacity(updatedAlmari, s, updatedShelfCap);
    }
    setShelfCapacities(updatedCaps);

    const refreshedAlmaris = [...AlmariService.getAlmaris()];
    try {
      const serialized = JSON.stringify(refreshedAlmaris);
      localStorage.setItem('ulm_almaris_registry_v2', serialized);
      localStorage.setItem('ulm_lms_almaris_v1', serialized);
      localStorage.setItem('ulm_shelf_capacities_v3', JSON.stringify(updatedCaps));
    } catch {}
    persistAlmarisToDesktopBridge(refreshedAlmaris, updatedCaps);
    setAlmaris(refreshedAlmaris);

    // Reconcile immediately: returns out-of-bounds books from removed shelves to Unassigned Queue & syncs renamed almari_code
    const recon = AlmariService.reconcileAlmariPlacements(localBooks, refreshedAlmaris, {
      persist: true,
      outOfBoundsMode: 'unassign',
    });

    if (recon.changedCount > 0) {
      if (onUpdateBooks) onUpdateBooks(recon.books);
      if (onCatalogBooksUpdated) {
        onCatalogBooksUpdated(
          recon.books,
          `Updated Cupboard ${updatedAlmari.code} and reconciled ${recon.changedCount} volume placement(s).`
        );
      }
    }

    handleSelectAlmari(updatedAlmari.id);
    setIsEditAlmariOpen(false);
    setEditingAlmari(null);
    setSyncRevision((r) => r + 1);
    window.dispatchEvent(new CustomEvent('ulm-library-sync', { detail: { source: 'almari-edit', almariId: updatedAlmari.id } }));
    window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync', { detail: { almariId: updatedAlmari.id } }));

    const extraNote =
      updatedShelves < prevShelves && recon.outOfBoundsCount > 0
        ? ` ${recon.outOfBoundsCount} volume(s) from removed shelves returned to Unassigned Queue.`
        : '';
    notifyGlassToast({
      type: 'success',
      title: 'Almari Updated',
      message: `Updated Cupboard ${updatedAlmari.code} (${updatedName}).${extraNote}`,
      meta: `${updatedAlmari.code} · ${updatedShelves} shelves`,
    });
  };

  // Safe Delete Almari Handler + Deterministic Reconciliation (IMPLICIT STATE 3)
  const handleConfirmDeleteAlmari = () => {
    if (!almariToDelete) return;
    const deletedId = almariToDelete.id;
    const deletedCode = almariToDelete.code;

    // 1. Delete cupboard from persistent AlmariService (cleans registry, v1, placements, capacities)
    AlmariService.deleteAlmari(deletedId);
    const refreshedAlmaris = [...AlmariService.getAlmaris()];
    const refreshedCaps = AlmariService.getShelfCapacities();
    setAlmaris(refreshedAlmaris);
    setShelfCapacities(refreshedCaps);

    // 2. Run deterministic reconciliation to unassign every orphaned volume cleanly
    const recon = AlmariService.reconcileAlmariPlacements(localBooks, refreshedAlmaris, {
      persist: true,
      outOfBoundsMode: 'unassign',
    });

    // 3. Persist explicitly across localStorage & desktop bridge
    try {
      const serialized = JSON.stringify(refreshedAlmaris);
      localStorage.setItem('ulm_almaris_registry_v2', serialized);
      localStorage.setItem('ulm_lms_almaris_v1', serialized);
      localStorage.setItem('ulm_shelf_capacities_v3', JSON.stringify(refreshedCaps));
    } catch {}
    persistAlmarisToDesktopBridge(refreshedAlmaris, refreshedCaps);

    // 4. Auto-switch activeAlmariId to first remaining cupboard (or '' if 0 left)
    const nextAlmariId = refreshedAlmaris[0]?.id || '';
    handleSelectAlmari(nextAlmariId);

    // 5. Sync parent, catalog & cross-view listeners
    if (onUpdateBooks) onUpdateBooks(recon.books);
    if (onCatalogBooksUpdated) {
      onCatalogBooksUpdated(
        recon.books,
        `Cupboard ${deletedCode} deleted. ${recon.orphanedCount} allocated volume(s) returned to Unassigned Queue.`
      );
    }

    setAlmariToDelete(null);
    setIsEditAlmariOpen(false);
    setEditingAlmari(null);
    setSyncRevision((r) => r + 1);

    window.dispatchEvent(new CustomEvent('ulm-library-sync', { detail: { source: 'almari-delete', almariId: deletedId } }));
    window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync', { detail: { almariId: deletedId } }));

    notifyGlassToast({
      type: 'danger',
      title: 'Almari Deleted',
      message: `Cupboard ${deletedCode} deleted. ${recon.orphanedCount} volume(s) safely returned to Unassigned Queue.`,
      meta: deletedCode,
    });
  };

  // IMPLICIT STATE 9: Dynamic Header & Cupboard Stats via useMemo
  const activeAlmariBooksCount = useMemo(() => {
    if (!selectedAlmari) return 0;
    return (placementMap.byAlmari.get(selectedAlmari.id) || []).length;
  }, [selectedAlmari, placementMap.byAlmari]);

  const activeAlmariCheckedOutCount = useMemo(() => {
    if (!selectedAlmari) return 0;
    const list = placementMap.byAlmari.get(selectedAlmari.id) || [];
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      if (isBookCheckedOut(list[i])) count++;
    }
    return count;
  }, [selectedAlmari, placementMap.byAlmari]);

  const quickMoveTargetAlmari = useMemo(
    () => almaris.find((a) => a.id === quickMoveAlmariId) || null,
    [almaris, quickMoveAlmariId]
  );

  return (
    <div className="space-y-4 pb-16 select-none">
      {/* 1. Top Toolbar Banner (Frosted Crystal Liquid-Glass + Live Header Sync) */}
      <div className="ulm-preserve-glass p-4 rounded-[22px] bg-gradient-to-br from-white/60 via-white/40 to-white/25 dark:from-white/[0.08] dark:via-white/[0.035] dark:to-white/[0.015] backdrop-blur-2xl backdrop-saturate-[180%] border border-white/70 dark:border-white/[0.15] shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.6),0_10px_28px_rgba(15,23,42,0.07)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_10px_28px_rgba(0,0,0,0.2)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
            <Library className="w-5 h-5" strokeWidth={2} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                Physical Almari Cupboard &amp; 3D Bookshelf Registry
              </h2>
              {activeAlmariCheckedOutCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                  {activeAlmariCheckedOutCount} OUT ON LOAN
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Drag volumes between shelves, onto any cupboard card, or back to Unassigned Queue — or click any spine for instant Quick-Move.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            variant={isFloorMapOpen ? 'default' : 'light-white'}
            size="sm"
            onClick={() => setIsFloorMapOpen((prev) => !prev)}
          >
            <Compass className="w-3.5 h-3.5" strokeWidth={2} />
            <span>{isFloorMapOpen ? 'Hide Floor Map' : 'Floor Map View'}</span>
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={openAddAlmariModal}
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Add Almari</span>
          </Button>
        </div>
      </div>

      {/* 1B. Instant 50k-Safe Google-Maps-Style "Locate Book on Map" Search Bar */}
      <div
        ref={locatorContainerRef}
        className="relative z-40 ulm-preserve-glass p-3 rounded-[20px] bg-gradient-to-r from-white/72 via-white/55 to-white/45 dark:from-[#1B1030]/85 dark:via-[#150C26]/80 dark:to-[#110820]/80 backdrop-blur-2xl backdrop-saturate-[180%] border border-white/80 dark:border-[#C8963E]/35 shadow-[inset_1px_1px_2px_rgba(255,255,255,0.7),0_10px_28px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.18),0_10px_30px_rgba(0,0,0,0.28)]"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-[#C8963E]/40 flex items-center justify-center text-[#8A4B00] dark:text-[#FFD147]">
              <Navigation className="w-4 h-4" />
            </div>
            <div className="hidden md:block">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 dark:text-[#FFD147] block leading-tight">
                Locate Book on Map
              </span>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                Pinpoint Almari, Shelf &amp; Slot
              </span>
            </div>
          </div>

          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#C8963E] dark:text-[#FFD147] pointer-events-none" />
            <input
              type="text"
              value={locatorInput}
              onFocus={() => setIsLocatorDropdownOpen(true)}
              onChange={(e) => {
                setLocatorInput(e.target.value);
                setIsLocatorDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setIsLocatorDropdownOpen(false);
                if (e.key === 'Enter' && locatorMatches.length > 0) {
                  e.preventDefault();
                  handleLocateBookOnMap(locatorMatches[0].book, true);
                }
              }}
              placeholder="Search by title, author, barcode, accession, or call no. to pinpoint shelf..."
              style={{ paddingLeft: '2.5rem', paddingRight: '2.25rem' }}
              className="w-full h-10 rounded-xl text-xs font-medium bg-white/85 dark:bg-black/40 border border-slate-300/80 dark:border-white/15 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#C8963E] focus:ring-2 focus:ring-[#C8963E]/25 transition-all"
            />
            {(locatorInput || locatedBookId) && (
              <button
                type="button"
                onClick={handleClearLocatedPin}
                aria-label="Clear locator search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Instant Top-12 Autocomplete Dropdown */}
            {isLocatorDropdownOpen && deferredLocatorQuery.length > 0 && (
              <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-[80] rounded-2xl bg-white/[0.98] dark:bg-[#170E2C]/[0.98] backdrop-blur-2xl border border-slate-300/90 dark:border-[#C8963E]/50 shadow-[0_22px_55px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.82)] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-200/80 dark:border-white/10 flex items-center justify-between text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                  <span>
                    Top {locatorMatches.length} instant match{locatorMatches.length === 1 ? '' : 'es'}
                  </span>
                  <span>Click any volume to pin on Floor Map</span>
                </div>

                {locatorMatches.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No catalog volumes matching &quot;{locatorInput}&quot;
                  </div>
                ) : (
                  <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                    {locatorMatches.map(({ book, almari, shelfNo }) => {
                      const copyMeta = getCopyStatusMeta(book.copy_status);
                      const checkedOut = isBookCheckedOut(book);
                      const isRef = book.copy_status === 'REFERENCE_ONLY';

                      return (
                        <div
                          key={book.id || book.barcode}
                          onClick={() => handleLocateBookOnMap(book, true)}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#541A72]/[0.07] dark:hover:bg-white/[0.07] cursor-pointer transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate max-w-[340px]">
                                {book.book_name}
                              </p>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold border shrink-0 ${
                                  isRef
                                    ? 'bg-purple-500/15 text-purple-800 dark:text-purple-200 border-purple-500/35'
                                    : checkedOut
                                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40'
                                      : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35'
                                }`}
                              >
                                {isRef ? copyMeta.shortLabel : checkedOut ? 'ISSUED' : 'IN STACK'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {book.author || 'Unknown Author'} ·{' '}
                              <span className="font-mono font-bold text-[#8A4B00] dark:text-[#FFD147]">
                                #{book.barcode || book.accession_no || book.id}
                              </span>
                              {book.dewey_call_number ? ` · ${book.dewey_call_number}` : ''}
                            </p>
                          </div>

                          <div className="shrink-0 flex items-center gap-1.5">
                            {almari && shelfNo >= 1 ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-extrabold bg-[#541A72]/12 dark:bg-[#FFD147]/15 text-[#541A72] dark:text-[#FFD147] border border-[#541A72]/25 dark:border-[#FFD147]/40">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span>
                                  {almari.code} · Shelf {shelfNo}
                                </span>
                              </span>
                            ) : (
                              <>
                                <span className="px-2 py-1 rounded-lg text-[10px] font-mono font-bold bg-slate-200/80 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                                  Unassigned
                                </span>
                                <Button
                                  type="button"
                                  variant="default"
                                  size="xs"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setIsLocatorDropdownOpen(false);
                                    openQuickMovePopover(book);
                                  }}
                                >
                                  Assign
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 1C. Collapsible Interactive 2D Indoor Library Floor Map Panel */}
      {isFloorMapOpen && (
        <LibraryFloorMapPanel
          almaris={almaris}
          selectedAlmariId={selectedAlmari?.id || ''}
          locatedInfo={locatedBookInfo}
          byAlmari={placementMap.byAlmari}
          byAlmariShelf={placementMap.byAlmariShelf}
          getShelfCapacity={getShelfCapacity}
          activeLoanForLocated={activeLoanForLocated}
          onSelectAlmari={handleSelectAlmari}
          onJumpToShelfAndSpotlight={jumpToShelfAndSpotlight}
          onAssignUnassignedBook={(book) => openQuickMovePopover(book)}
          onClearPin={handleClearLocatedPin}
          onCloseMap={() => setIsFloorMapOpen(false)}
        />
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 2. Left Column: Cupboards Panel (Drop-Target Cards) + High-Scale Unassigned Queue (Dropzone) */}
        <div className="lg:col-span-3 space-y-3">
          {/* Cupboards List */}
          <div className="ulm-preserve-glass p-3.5 rounded-[22px] bg-gradient-to-br from-white/60 via-white/40 to-white/25 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-2xl backdrop-saturate-[180%] border border-white/70 dark:border-white/[0.14] shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.55),0_8px_24px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.2),0_8px_24px_rgba(0,0,0,0.18)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 truncate">
                  Cupboards ({almaris.length})
                </span>
                <Button
                  type="button"
                  variant="light-white"
                  size="xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    openAddAlmariModal();
                  }}
                  aria-label="Add new cupboard"
                >
                  <Plus className="w-3 h-3 shrink-0" strokeWidth={2} />
                  <span>Add</span>
                </Button>
              </div>
              <span className="text-[10.5px] font-mono font-bold text-amber-700 dark:text-[#FFD147] shrink-0 whitespace-nowrap">
                {placementMap.unassigned.length.toLocaleString()} unplaced
              </span>
            </div>

            {/* Search Almari Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none z-10" />
              <input
                type="text"
                value={almariSearchQuery}
                onChange={(e) => setAlmariSearchQuery(e.target.value)}
                placeholder="Search almari code, name, book..."
                style={{ paddingLeft: '2.25rem', paddingRight: '2rem', height: '32px' }}
                className="ulm-compact-control w-full h-8 pl-9 pr-8 text-xs rounded-xl bg-white/65 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#C8963E]/80 focus:ring-1 focus:ring-[#C8963E]/40 transition-all"
              />
              {almariSearchQuery && (
                <button
                  type="button"
                  onClick={() => setAlmariSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 cursor-pointer z-10"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {filteredAlmaris.map((almari, idx) => {
                const isSelected = selectedAlmari?.id === almari.id;
                const isDropTarget = dragOverAlmariId === almari.id;
                const shelfCount = Math.max(1, almari.shelf_count || 5);
                let allocated = 0;
                let capacity = 0;
                for (let s = 1; s <= shelfCount; s++) {
                  const list = placementMap.byAlmariShelf.get(`${almari.id}::${s}`) || [];
                  allocated += list.length;
                  capacity += getShelfCapacity(almari, s);
                }
                const ratio = Math.min(100, Math.round((allocated / Math.max(1, capacity)) * 100));
                const nextOpenShelf = isDropTarget ? findFirstOpenShelf(almari) : 1;

                return (
                  <div
                    key={almari.id}
                    onClick={() => handleSelectAlmari(almari.id)}
                    onDragOver={(e) => handleCupboardCardDragOver(e, almari.id)}
                    onDragLeave={(e) => handleCupboardCardDragLeave(e, almari.id)}
                    onDrop={(e) => handleCupboardCardDrop(e, almari)}
                    style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                    className={`ulm-stagger-card p-3 rounded-2xl border transition-all cursor-pointer relative group ${
                      isDropTarget
                        ? 'bg-[#FFD147]/20 dark:bg-[#FFD147]/15 border-[#C8963E] dark:border-[#FFD147] ring-2 ring-[#FFD147]/70 scale-[1.01] shadow-lg'
                        : isSelected
                          ? 'ulm-dark-plaque bg-gradient-to-r from-[#541A72]/90 to-[#3B1054]/90 !text-white border-[#FFD147]/70 shadow-md ring-1 ring-[#FFD147]/45'
                          : 'bg-white/55 dark:bg-white/[0.04] text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-white/10 hover:border-[#C8963E]/60 hover:bg-white/75 dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span
                          className={`font-mono text-[11px] font-extrabold px-2 py-0.5 rounded-md border shrink-0 ${
                            isSelected && !isDropTarget
                              ? 'bg-black/25 text-[#FFD147] border-[#FFD147]/40'
                              : 'bg-[#541A72]/10 dark:bg-white/10 text-[#541A72] dark:text-[#FFD147] border-[#541A72]/20 dark:border-white/15'
                          }`}
                        >
                          {almari.code}
                        </span>
                        <span
                          className={`text-[10.5px] font-mono font-bold tabular-nums truncate ${
                            isSelected && !isDropTarget
                              ? '!text-white/95'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {allocated} / {capacity} vols
                        </span>
                      </div>

                      <div className="shrink-0 flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Edit cupboard"
                          onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            handleOpenEditModal(almari);
                          }}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center border transition-all cursor-pointer ${
                            isSelected && !isDropTarget
                              ? 'border-white/15 bg-white/10 hover:bg-white/20 text-[#FFD147]'
                              : 'border-slate-300/70 dark:border-white/10 bg-white/50 dark:bg-white/5 hover:bg-white/85 dark:hover:bg-white/10 text-[#541A72] dark:text-[#FFD147]'
                          }`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          aria-label="Delete cupboard"
                          onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            setAlmariToDelete(almari);
                          }}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center border transition-all cursor-pointer ${
                            isSelected && !isDropTarget
                              ? 'border-white/15 bg-white/10 text-white/80 hover:bg-rose-500/25 hover:border-rose-400/40 hover:text-rose-200'
                              : 'border-slate-300/70 dark:border-white/10 bg-white/50 dark:bg-white/5 text-slate-500 dark:text-slate-300 hover:bg-rose-500/20 hover:border-rose-500/35 hover:text-rose-600 dark:hover:text-rose-300'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p
                      className={`font-bold text-xs mt-1 truncate ${
                        isSelected && !isDropTarget
                          ? '!text-white'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {almari.name_en}
                    </p>
                    <p
                      className={`text-[10px] flex items-center gap-1 mt-0.5 truncate ${
                        isSelected && !isDropTarget
                          ? '!text-white/85'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <MapPin className="w-2.5 h-2.5 shrink-0" />
                      <span className={isSelected && !isDropTarget ? '!text-white/85' : ''}>
                        {almari.location_note || almari.location || 'Main Wing'}
                      </span>
                    </p>

                    {isDropTarget && (
                      <div className="mt-1.5 px-2 py-1 rounded-lg bg-[#541A72] text-[#FFD147] text-[10px] font-mono font-bold text-center">
                        Drop to place on Shelf {nextOpenShelf}
                      </div>
                    )}

                    <div
                      className={`mt-2 h-1.5 w-full rounded-full overflow-hidden ${
                        isSelected && !isDropTarget
                          ? 'bg-black/25'
                          : 'bg-slate-200/80 dark:bg-white/10'
                      }`}
                    >
                      <div
                        className={`h-full transition-all ${
                          ratio >= 100
                            ? 'bg-rose-500'
                            : ratio >= 85
                              ? 'bg-amber-400'
                              : ratio >= 60
                                ? 'bg-[#FFD147]'
                                : 'bg-emerald-400'
                        }`}
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              {almaris.length > 0 && filteredAlmaris.length === 0 && (
                <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 rounded-xl bg-white/40 dark:bg-white/[0.02] border border-dashed border-slate-200 dark:border-white/10">
                  No cupboards found matching &quot;{almariSearchQuery}&quot;
                </div>
              )}

              {almaris.length === 0 && (
                <div className="p-4 text-center space-y-2 rounded-xl bg-white/40 dark:bg-white/[0.02] border border-dashed border-slate-300/80 dark:border-white/15">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    No cupboards yet
                  </p>
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    onClick={openAddAlmariModal}
                  >
                    <Plus className="w-3 h-3" strokeWidth={2} />
                    <span>Create First Almari</span>
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* High-Scale Draggable Unassigned Queue + Flow 4 Unassign Dropzone */}
          <div
            onDragOver={handleUnassignedDragOver}
            onDragLeave={handleUnassignedDragLeave}
            onDrop={handleUnassignedDrop}
            className={`ulm-preserve-glass p-3.5 rounded-[22px] backdrop-blur-2xl backdrop-saturate-[180%] border transition-all space-y-2.5 ${
              dragOverUnassigned
                ? 'bg-amber-500/15 dark:bg-amber-500/15 border-amber-500 ring-2 ring-amber-400/60 shadow-lg'
                : isDraggingBook && sourceShelfRef.current !== null
                  ? 'bg-gradient-to-br from-white/65 via-white/45 to-white/30 dark:from-white/[0.09] dark:via-white/[0.04] dark:to-white/[0.02] border-dashed border-amber-500/70 dark:border-[#FFD147]/60'
                  : 'bg-gradient-to-br from-white/60 via-white/40 to-white/25 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] border-white/70 dark:border-white/[0.14] shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.55),0_8px_24px_rgba(15,23,42,0.06)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.2),0_8px_24px_rgba(0,0,0,0.18)]'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Unassigned Queue ({placementMap.unassigned.length.toLocaleString()})
              </span>
              <span className="text-[9px] font-mono text-slate-400 dark:text-slate-400">
                {dragOverUnassigned ? 'Release to unassign' : 'Drag or click'}
              </span>
            </div>

            {dragOverUnassigned && (
              <div className="p-2.5 rounded-xl border-2 border-dashed border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200 text-[11px] font-bold text-center flex items-center justify-center gap-1.5">
                <Undo2 className="w-3.5 h-3.5" />
                <span>Drop volume here to unassign to queue</span>
              </div>
            )}

            {/* Compact Debounced Search Input inside Unassigned Queue (IMPLICIT STATE 7) */}
            {placementMap.unassigned.length > 0 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none z-10" />
                <input
                  type="text"
                  value={unassignedSearchInput}
                  onChange={(e) => setUnassignedSearchInput(e.target.value)}
                  placeholder="Search unassigned title, barcode, Acc #..."
                  style={{ paddingLeft: '2rem', paddingRight: '1.75rem', height: '30px' }}
                  className="ulm-compact-control w-full text-[11px] rounded-xl bg-white/65 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#C8963E]/80 focus:ring-1 focus:ring-[#C8963E]/40"
                />
                {unassignedSearchInput && (
                  <button
                    type="button"
                    onClick={() => setUnassignedSearchInput('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer z-10"
                    aria-label="Clear queue search"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {/* Live Showing X of Y counter */}
            {placementMap.unassigned.length > 0 && (
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400 px-0.5">
                <span>
                  Showing {visibleUnassigned.length.toLocaleString()} of{' '}
                  {filteredUnassigned.length.toLocaleString()} unassigned
                </span>
                {debouncedUnassignedQuery && (
                  <span className="text-[#8A4B00] dark:text-[#FFD147]">Filtered</span>
                )}
              </div>
            )}

            <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
              {visibleUnassigned.map((b, uIdx) => {
                const strictId = b.id || b.barcode || `unassigned-${uIdx}`;
                const checkedOut = isBookCheckedOut(b);
                return (
                  <div
                    key={strictId}
                    draggable
                    onDragStart={(e) => handleDragStart(e, b)}
                    onDragEnd={handleDragEnd}
                    onClick={() => openQuickMovePopover(b)}
                    className="p-2 rounded-xl bg-white/60 dark:bg-white/[0.04] backdrop-blur-md border border-slate-200/80 dark:border-white/10 text-xs flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing hover:border-[#C8963E]/70 shadow-2xs transition-all group"
                    aria-label={`Drag ${b.book_name} onto any shelf or click to quick-assign`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <p className="font-bold truncate text-[11px] text-slate-800 dark:text-slate-200">
                          {b.book_name}
                        </p>
                        {checkedOut && (
                          <span className="px-1 py-[1px] rounded text-[8px] font-mono font-extrabold bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40 shrink-0">
                            OUT
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[9px] text-[#8A4B00] dark:text-[#C8963E] block truncate">
                        #{b.barcode || b.accession_no || b.id}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openQuickMovePopover(b);
                        }}
                        className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-[#541A72]/10 dark:bg-[#FFD147]/15 text-[#541A72] dark:text-[#FFD147] border border-[#541A72]/20 dark:border-[#FFD147]/30 hover:brightness-110 cursor-pointer"
                        aria-label="Quick-Assign to Shelf"
                      >
                        Place
                      </button>
                      <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </div>
                  </div>
                );
              })}

              {/* Show 50 More Button (IMPLICIT STATE 7) */}
              {visibleUnassigned.length < filteredUnassigned.length && (
                <button
                  type="button"
                  onClick={() => setUnassignedLimit((prev) => prev + UNASSIGNED_PAGE_STEP)}
                  className="w-full py-2 mt-1 rounded-xl text-[11px] font-bold bg-[#541A72]/10 hover:bg-[#541A72]/20 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-[#541A72] dark:text-[#FFD147] border border-[#541A72]/20 dark:border-[#FFD147]/30 flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>
                    Show {Math.min(UNASSIGNED_PAGE_STEP, filteredUnassigned.length - visibleUnassigned.length)} More (
                    {(filteredUnassigned.length - visibleUnassigned.length).toLocaleString()} left)
                  </span>
                </button>
              )}

              {/* Search empty state */}
              {placementMap.unassigned.length > 0 && filteredUnassigned.length === 0 && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 text-center py-4">
                  No unassigned books matching &quot;{unassignedSearchInput}&quot;
                </p>
              )}

              {/* IMPLICIT STATE 8: 0 Unassigned Books State (Crisp Emerald Status Pill) */}
              {placementMap.unassigned.length === 0 && (
                <div className="py-3 px-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold text-center flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
                  <span>All cataloged volumes are assigned to physical shelves</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 3. Right Column: Theme-Aware Frosted 3D Physical Cupboard & Shelves */}
        <div className="lg:col-span-9 space-y-4">
          {selectedAlmari ? (
            <div className="ulm-preserve-glass rounded-[26px] bg-gradient-to-br from-white/65 via-white/45 to-white/30 dark:from-white/[0.07] dark:via-[#180E29]/55 dark:to-[#10081E]/45 backdrop-blur-2xl backdrop-saturate-[180%] border border-white/80 dark:border-[#C8963E]/35 p-5 shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.8),0_16px_40px_rgba(15,23,42,0.08)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_20px_50px_rgba(0,0,0,0.45)] relative overflow-hidden">
              {/* Cupboard Plaque Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-[#C8963E]/25">
                <div className="flex items-center gap-3">
                  <div className="px-3 py-1 rounded-xl bg-[#541A72]/12 dark:bg-[#FFD147]/15 border border-[#541A72]/25 dark:border-[#FFD147]/45 text-[#541A72] dark:text-[#FFD147] font-mono font-extrabold text-xs shadow-2xs">
                    {selectedAlmari.code}
                  </div>
                  <div>
                    <h3
                      className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight"
                      style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                    >
                      {selectedAlmari.name_en}
                    </h3>
                    <p className="text-[11px] text-[#8A4B00] dark:text-[#FFD147]/85 flex items-center gap-1.5 font-mono mt-0.5">
                      <MapPin className="w-3 h-3 text-[#C8963E] dark:text-[#FFD147]" />
                      <span>
                        {selectedAlmari.location_note || selectedAlmari.location || 'Main Wing'} •{' '}
                        {selectedAlmari.shelf_count || 5} Physical Shelves
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="light-white"
                    size="sm"
                    aria-label="Edit cupboard"
                    onClick={() => handleOpenEditModal(selectedAlmari)}
                  >
                    <Edit2 className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Edit Cupboard</span>
                  </Button>

                  <Button
                    type="button"
                    variant="destructive-outline"
                    size="sm"
                    aria-label="Delete cupboard"
                    onClick={() => setAlmariToDelete(selectedAlmari)}
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Delete</span>
                  </Button>
                </div>
              </div>

              {/* IMPLICIT STATE 6: Inline Over-Capacity Guard Warning Banner */}
              {capacityWarningBanner && (
                <div className="mt-3 px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/45 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>{capacityWarningBanner}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCapacityWarningBanner(null)}
                    className="text-[11px] underline shrink-0 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              )}

              {/* Pure 3D Physical Shelves */}
              <div className="mt-4 space-y-4">
                {Array.from({ length: Math.max(1, selectedAlmari.shelf_count || 5) }, (_, idx) => {
                  const shelfNo = idx + 1;
                  const shelfBooks =
                    placementMap.byAlmariShelf.get(`${selectedAlmari.id}::${shelfNo}`) || [];
                  const capacity = getShelfCapacity(selectedAlmari, shelfNo);
                  const isDragTarget = dragOverShelfNo === shelfNo;
                  const isFull = shelfBooks.length >= capacity;
                  const isOverfull = shelfBooks.length > capacity;

                  const isLocatedShelf =
                    locatedBookInfo?.almari?.id === selectedAlmari.id &&
                    locatedBookInfo.shelfNo === shelfNo;

                  return (
                    <div
                      key={`${selectedAlmari.id}-${shelfNo}`}
                      ref={(el) => {
                        shelfRowRefs.current[`${selectedAlmari.id}-row-${shelfNo}`] = el;
                      }}
                      onDragOver={(e) => handleShelfDragOver(e, shelfNo)}
                      onDragLeave={(e) => handleShelfDragLeave(e, shelfNo)}
                      onDrop={(e) => handleShelfDrop(e, shelfNo)}
                      style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                      className={`ulm-stagger-card ulm-preserve-glass relative rounded-2xl p-3.5 transition-all duration-200 border backdrop-blur-xl ${
                        isDragTarget
                          ? isFull
                            ? 'bg-amber-500/15 border-amber-500 ring-2 ring-amber-400/60 shadow-lg'
                            : 'bg-[#FFD147]/15 border-[#C8963E] dark:border-[#FFD147] ring-2 ring-[#FFD147]/50 shadow-lg'
                          : isLocatedShelf
                            ? 'bg-emerald-500/[0.08] dark:bg-emerald-500/[0.09] border-emerald-500/75 dark:border-[#FFD147]/70 ring-2 ring-emerald-400/45 shadow-lg'
                            : 'bg-slate-900/[0.035] dark:bg-black/30 border-slate-200/90 dark:border-white/[0.10] hover:border-[#C8963E]/50 dark:hover:border-[#FFD147]/35 shadow-[inset_0_2px_6px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_2px_8px_rgba(0,0,0,0.35)]'
                      }`}
                    >
                      {/* Shelf Top Bar */}
                      <div className="flex items-center justify-between flex-wrap gap-2 text-xs mb-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-extrabold text-[11px] px-2.5 py-0.5 rounded-md bg-[#541A72]/12 dark:bg-[#FFD147]/15 text-[#541A72] dark:text-[#FFD147] border border-[#541A72]/25 dark:border-[#FFD147]/35">
                            SHELF {shelfNo}
                          </span>
                          <span className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                            {shelfBooks.length} / {capacity} Volumes
                          </span>
                          {/* IMPLICIT STATE 6: [ FULL ] Micro-Tag */}
                          {isFull && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-extrabold tracking-wider border ${
                                isOverfull
                                  ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/45'
                                  : 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/45'
                              }`}
                            >
                              [ FULL ]
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 text-[11px]">
                          <Button
                            type="button"
                            variant="light-white"
                            size="xs"
                            onClick={() => openAssignShelfModal(selectedAlmari, shelfNo)}
                          >
                            <Plus className="w-3 h-3 shrink-0" strokeWidth={2} />
                            <span>Assign Book</span>
                          </Button>

                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-500 dark:text-slate-400">Max:</span>
                            <input
                              type="number"
                              min={1}
                              max={200}
                              value={capacity}
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                handleSetShelfCapacity(
                                  selectedAlmari,
                                  shelfNo,
                                  Number.isFinite(parsed) ? parsed : 24
                                );
                              }}
                              className="ulm-compact-control w-14 h-6 px-1.5 text-center font-mono font-bold rounded-lg bg-white/75 dark:bg-white/[0.07] border border-slate-300/80 dark:border-white/20 text-slate-900 dark:text-[#FFD147] focus:outline-none focus:border-[#C8963E] dark:focus:border-[#FFD147] shadow-2xs"
                            />
                          </div>
                        </div>
                      </div>

                      {/* 3D Spines Container */}
                      <div
                        ref={(el) => {
                          shelfScrollRefs.current[`${selectedAlmari.id}-shelf-${shelfNo}`] = el;
                        }}
                        className="relative min-h-[152px] flex items-end px-3 pt-4 pb-0 overflow-x-auto scroll-smooth gap-1.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:bg-[#C8963E]/40 [&::-webkit-scrollbar-thumb]:rounded-full"
                      >
                        {shelfBooks.length === 0 ? (
                          /* IMPLICIT STATE 8: Interactive Empty Shelf State (Click to Assign Book) */
                          <button
                            type="button"
                            onClick={() => openAssignShelfModal(selectedAlmari, shelfNo)}
                            className="w-full h-24 rounded-xl border border-dashed border-slate-300/80 dark:border-white/15 hover:border-[#C8963E] dark:hover:border-[#FFD147]/60 hover:bg-[#FFD147]/[0.06] flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-[#FFD147] font-mono italic text-center px-4 transition-all cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 shrink-0 not-italic" />
                            <span>Empty Shelf — Drag books here or click to assign a volume</span>
                          </button>
                        ) : (
                          shelfBooks.map((book, bIdx) => {
                            const strictKey = book.id || book.barcode || `shelf-${shelfNo}-${bIdx}`;
                            const palette = SPINE_PALETTES[bIdx % SPINE_PALETTES.length];
                            const isUrdu = /[\u0600-\u06FF]/.test(book.book_name || '');
                            const checkedOut = isBookCheckedOut(book);
                            const isSpotlit =
                              Boolean(spotlightBookId) &&
                              (spotlightBookId === book.id ||
                                (book.barcode && spotlightBookId === book.barcode));

                            return (
                              /* Stationary Outer Hit-Target Wrapper (Zero translate-y / width change -> Eliminates Hover Popping) */
                              <div
                                key={strictKey}
                                ref={(el) => {
                                  if (book.id) spineRefs.current[book.id] = el;
                                  if (book.barcode) spineRefs.current[book.barcode] = el;
                                }}
                                draggable
                                onDragStart={(e) => handleDragStart(e, book, selectedAlmari.id, shelfNo)}
                                onDragEnd={handleDragEnd}
                                onClick={() => {
                                  clearHoverImmediately();
                                  openQuickMovePopover(book);
                                }}
                                onMouseEnter={() => handleSpineEnter(book)}
                                onMouseLeave={handleSpineLeave}
                                className={`group relative shrink-0 pt-6 pb-0.5 w-8 cursor-grab active:cursor-grabbing select-none ${
                                  isSpotlit ? 'z-30' : 'hover:z-30'
                                }`}
                                aria-label={
                                  checkedOut
                                    ? `Checked out book ${book.book_name}`
                                    : `${book.book_name} — click to quick-move or inspect`
                                }
                              >
                                {/* Floating Pulsing "LOCATED" Pin Badge for Spotlighted Book */}
                                {isSpotlit && (
                                  <div className="pointer-events-none absolute -top-1 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center animate-bounce">
                                    <span className="px-1.5 py-[1.5px] rounded-md bg-emerald-400 !text-slate-950 text-[7.5px] font-mono font-black tracking-wider shadow-[0_0_12px_rgba(52,211,153,0.9)] border border-white whitespace-nowrap">
                                      LOCATED
                                    </span>
                                    <span className="w-1.5 h-1.5 rotate-45 bg-emerald-400 -mt-1 border-r border-b border-white" />
                                  </div>
                                )}

                                {/* Inner Visual Spine (Pointer-Events-None -> Smooth Lift Without Flicker) */}
                                <div
                                  className={`ulm-dark-plaque pointer-events-none relative h-32 w-8 rounded-t-[4px] bg-gradient-to-r ${palette.bg} shadow-lg transition-transform duration-150 ease-out ${
                                    isSpotlit
                                      ? '-translate-y-2.5 border-2 border-[#FFD147] ring-4 ring-emerald-400/80 shadow-[0_0_24px_rgba(255,209,71,0.85)] animate-pulse'
                                      : 'group-hover:-translate-y-2'
                                  } flex flex-col justify-between p-1 overflow-hidden ${
                                    !isSpotlit && checkedOut
                                      ? 'border-2 border-dashed border-amber-400/90 opacity-75 ring-1 ring-amber-400/35'
                                      : !isSpotlit
                                        ? `border-t-2 border-r border-l ${palette.border}`
                                        : ''
                                  }`}
                                >
                                  <div className="absolute left-[3px] top-0 bottom-0 w-[1px] bg-white/20" />
                                  {/* IMPLICIT STATE 4: Checked-Out Book Spine OUT Micro-Badge */}
                                  {checkedOut ? (
                                    <span className="w-full py-[1px] rounded-[2px] bg-amber-400 !text-slate-950 text-[6.5px] font-mono font-black tracking-tighter text-center uppercase shadow-2xs">
                                      OUT
                                    </span>
                                  ) : (
                                    <span
                                      className={`text-[6px] font-mono font-bold tracking-widest text-center ${palette.text} uppercase`}
                                    >
                                      {shortCode}
                                    </span>
                                  )}
                                  <div className="flex-1 flex items-center justify-center overflow-hidden py-1">
                                    <span
                                      className={`text-[9px] font-bold !text-white tracking-wider truncate [writing-mode:vertical-rl] rotate-180 max-h-20 ${
                                        isUrdu ? 'font-serif text-[10px]' : ''
                                      }`}
                                    >
                                      {book.book_name}
                                    </span>
                                  </div>
                                  <div className="w-full py-0.5 rounded-[2px] bg-white !text-slate-950 font-mono text-[6.5px] font-extrabold text-center shadow-xs">
                                    {String(book.barcode || book.accession_no || book.id).slice(-4)}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* Wooden Shelf Beam */}
                      <div className="h-3 w-full rounded bg-gradient-to-r from-[#9A6B24] via-[#FFD147] to-[#8C5D19] border-t border-white/40 shadow-[0_4px_12px_rgba(0,0,0,0.35)] dark:shadow-[0_4px_12px_rgba(0,0,0,0.6)] relative z-10" />

                      {/* Frosted Crystal Left / Right Shelf Scroll Arrow Rail */}
                      {shelfBooks.length > 0 && (
                        <div className="mt-2 flex items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              const el = shelfScrollRefs.current[`${selectedAlmari.id}-shelf-${shelfNo}`];
                              el?.scrollBy({ left: -320, behavior: 'smooth' });
                            }}
                            className="h-7 px-3 rounded-lg bg-white/75 dark:bg-white/[0.07] hover:bg-amber-500/20 border border-slate-300/75 dark:border-white/[0.14] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] font-semibold transition-all cursor-pointer"
                            aria-label={`Scroll shelf ${shelfNo} left`}
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Prev</span>
                          </button>

                          <span className="font-['JetBrains_Mono'] text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums px-1">
                            {shelfBooks.length} / {capacity} vols
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              const el = shelfScrollRefs.current[`${selectedAlmari.id}-shelf-${shelfNo}`];
                              el?.scrollBy({ left: 320, behavior: 'smooth' });
                            }}
                            className="h-7 px-3 rounded-lg bg-white/75 dark:bg-white/[0.07] hover:bg-amber-500/20 border border-slate-300/75 dark:border-white/[0.14] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] font-semibold transition-all cursor-pointer"
                            aria-label={`Scroll shelf ${shelfNo} right`}
                          >
                            <span>Next</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* IMPLICIT STATE 8: 0 Cupboards Empty State & Recovery */
            <div className="ulm-preserve-glass rounded-[26px] bg-gradient-to-br from-white/65 via-white/45 to-white/30 dark:from-white/[0.07] dark:via-[#180E29]/55 dark:to-[#10081E]/45 backdrop-blur-2xl backdrop-saturate-[180%] border border-white/80 dark:border-[#C8963E]/35 p-12 shadow-xl text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#541A72]/12 dark:bg-[#FFD147]/15 border border-[#541A72]/25 dark:border-[#FFD147]/40 flex items-center justify-center text-[#541A72] dark:text-[#FFD147]">
                <Library className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  No Physical Almaris Configured
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Create your first physical library cupboard to organize shelves, track per-shelf capacity, and drag volumes into locked positions.
                </p>
              </div>
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={openAddAlmariModal}
              >
                <Plus className="w-4 h-4" strokeWidth={2} />
                <span>Create First Almari</span>
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* ========================================================================
          ZERO-LAYOUT-SHIFT FLOATING FROSTED CRYSTAL HOVER HUD (createPortal)
         ======================================================================== */}
      {hoveredBook &&
        !isDraggingBook &&
        !quickMoveBook &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-[90] w-[620px] max-w-[92vw] transition-all duration-150">
            <div className="ulm-preserve-glass px-4 py-2.5 rounded-2xl bg-white/88 dark:bg-[#140C24]/92 backdrop-blur-2xl backdrop-saturate-[180%] border border-[#C8963E]/50 dark:border-[#FFD147]/45 shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_18px_46px_rgba(15,23,42,0.22)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.18),0_20px_56px_rgba(0,0,0,0.68)] flex items-center justify-between gap-3 text-xs transition-all duration-150">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-[#C8963E]/40 flex items-center justify-center shrink-0">
                  <BookMarked className="w-4 h-4 text-[#8A4B00] dark:text-[#FFD147]" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-extrabold text-slate-900 dark:text-white truncate">
                      {hoveredBook.book_name}
                    </p>
                    {isBookCheckedOut(hoveredBook) && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40 shrink-0">
                        CHECKED OUT · HOME SLOT RESERVED
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#8A4B00] dark:text-[#FFD147]/85 font-mono truncate">
                    Barcode: #{hoveredBook.barcode || hoveredBook.accession_no || hoveredBook.id} • Author:{' '}
                    {hoveredBook.author || 'Unknown'} • Category: {hoveredBook.category || 'General'}
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400 font-extrabold shrink-0 hidden sm:inline">
                Click for Quick-Move &amp; Details
              </span>
            </div>
          </div>,
          document.body
        )}

      {/* ========================================================================
          PORTALED MODALS (createPortal at fixed inset-0 z-[99999])
         ======================================================================== */}

      {/* MODAL 1: ADD MANUAL ALMARI */}
      {isAddAlmariOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop">
            <form
              onSubmit={handleCreateManualAlmari}
              className="ulm-glass-modal-65 w-full max-w-md rounded-[26px] p-5 space-y-4 text-slate-900 dark:text-white"
            >
              <div className="flex items-center justify-between gap-3 border-b border-slate-300/70 dark:border-white/12 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Library className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                    Add New Physical Almari Cupboard
                  </h3>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setIsAddAlmariOpen(false)}
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                    Almari Code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. ALM-CS-02"
                    value={newAlmariCode}
                    onChange={(e) => setNewAlmariCode(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-white/80 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                    Cupboard Title / Department
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. AI & Robotics Research Cupboard"
                    value={newAlmariName}
                    onChange={(e) => setNewAlmariName(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-white/80 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                    Physical Location / Wing
                  </label>
                  <input
                    type="text"
                    value={newAlmariWing}
                    onChange={(e) => setNewAlmariWing(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-white/80 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                      Physical Shelves (1–12)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={newAlmariShelves}
                      onChange={(e) => setNewAlmariShelves(parseInt(e.target.value, 10) || 5)}
                      className="w-full h-9 px-3 rounded-xl bg-white/80 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                      Capacity / Shelf (1–200)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={newAlmariShelfCap}
                      onChange={(e) => setNewAlmariShelfCap(parseInt(e.target.value, 10) || 24)}
                      className="w-full h-9 px-3 rounded-xl bg-white/80 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-300/70 dark:border-white/12">
                <Button
                  type="button"
                  variant="light-white"
                  size="sm"
                  onClick={() => setIsAddAlmariOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Create Cupboard</span>
                </Button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* MODAL 2: EDIT EXISTING ALMARI */}
      {isEditAlmariOpen &&
        editingAlmari &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop">
            <form
              onSubmit={handleSaveEditedAlmari}
              className="ulm-glass-modal-65 w-full max-w-md rounded-[26px] p-5 space-y-4 text-slate-900 dark:text-white"
            >
              <div className="flex items-center justify-between gap-3 border-b border-slate-300/70 dark:border-white/12 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Settings2 className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                    Edit Almari ({editingAlmari.code})
                  </h3>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setIsEditAlmariOpen(false)}
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                    Cupboard Code
                  </label>
                  <input
                    type="text"
                    required
                    value={editAlmariCode}
                    onChange={(e) => setEditAlmariCode(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-white/85 dark:bg-black/40 border border-slate-300 dark:border-white/15 font-mono text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                    Cupboard Title / Department
                  </label>
                  <input
                    type="text"
                    required
                    value={editAlmariName}
                    onChange={(e) => setEditAlmariName(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-white/85 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                    Location / Campus Wing
                  </label>
                  <input
                    type="text"
                    value={editAlmariWing}
                    onChange={(e) => setEditAlmariWing(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-white/85 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                      Number of Shelves (1–12)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={editAlmariShelves}
                      onChange={(e) => setEditAlmariShelves(parseInt(e.target.value, 10) || 5)}
                      className="w-full h-9 px-3 rounded-xl bg-white/85 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                      Capacity / Shelf (1–200)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={editAlmariShelfCap}
                      onChange={(e) => setEditAlmariShelfCap(parseInt(e.target.value, 10) || 24)}
                      className="w-full h-9 px-3 rounded-xl bg-white/85 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>
                {editAlmariShelves < (editingAlmari.shelf_count || 5) && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
                    Reducing shelves from {editingAlmari.shelf_count} to {editAlmariShelves} will automatically return any volumes on removed shelves to the <strong>Unassigned Queue</strong> so zero books become orphaned.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-300/70 dark:border-white/12">
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  onClick={() => {
                    setAlmariToDelete(editingAlmari);
                    setIsEditAlmariOpen(false);
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Delete Cupboard</span>
                </Button>

                <div className="flex items-center gap-2.5">
                  <Button
                    type="button"
                    variant="light-white"
                    size="sm"
                    onClick={() => setIsEditAlmariOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="default"
                    size="sm"
                  >
                    Save Changes
                  </Button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* MODAL 3: CONFIRM DELETE ALMARI (SAFE DELETION) */}
      {almariToDelete &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop">
            <div className="ulm-glass-modal-65 w-full max-w-sm rounded-[26px] p-5 space-y-4 text-slate-900 dark:text-white">
              <div className="flex items-center justify-between gap-3 border-b border-slate-300/70 dark:border-white/12 pb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                    <AlertTriangle className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                      Delete Cupboard {almariToDelete.code}?
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {almariToDelete.name_en}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setAlmariToDelete(null)}
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>

              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-white/60 dark:bg-black/40 p-3 rounded-xl border border-slate-200/80 dark:border-white/10">
                Are you sure you want to delete this physical cupboard?
                <br />
                <br />
                <strong className="text-amber-700 dark:text-amber-400">Safe Protection:</strong> Any books currently placed inside this Almari will <strong>NOT be deleted</strong>. They will automatically be returned to the <strong>Unassigned Queue</strong>.
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-300/70 dark:border-white/12">
                <Button
                  type="button"
                  variant="light-white"
                  size="sm"
                  onClick={() => setAlmariToDelete(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleConfirmDeleteAlmari}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Confirm Delete</span>
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 4: CLICK-TO-INSPECT & QUICK-MOVE POPOVER (IMPLICIT STATES 5 & 9) */}
      {quickMoveBook &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setQuickMoveBook(null)}
            className="fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="ulm-glass-modal-65 w-full max-w-md rounded-[26px] p-5 space-y-4 text-slate-900 dark:text-white"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-300/70 dark:border-white/12 pb-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <ArrowRightLeft className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug line-clamp-2">
                      {quickMoveBook.book_name}
                    </h3>
                    <p className="text-[11px] font-mono text-[#8A4B00] dark:text-[#FFD147]/85 mt-0.5 truncate">
                      Acc/Barcode: #{quickMoveBook.barcode || quickMoveBook.accession_no || quickMoveBook.id}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setQuickMoveBook(null)}
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>

              {/* Current Status Summary */}
              <div className="p-3 rounded-xl bg-white/60 dark:bg-black/35 border border-slate-200/80 dark:border-white/10 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Current Location:</span>
                  <span className="font-mono font-bold text-[#541A72] dark:text-[#FFD147]">
                    {quickMoveBook.almari_code && Number(quickMoveBook.shelf_no) >= 1
                      ? `${quickMoveBook.almari_code} · Shelf ${quickMoveBook.shelf_no}`
                      : 'Unassigned Queue'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Copy Availability:</span>
                  {isBookCheckedOut(quickMoveBook) ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-extrabold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40">
                      OUT ON LOAN · Home Slot Reserved
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-extrabold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35">
                      ON SHELF · Available
                    </span>
                  )}
                </div>
              </div>

              {/* Quick-Move Controls */}
              {almaris.length > 0 ? (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block font-bold mb-1 text-slate-800 dark:text-slate-200">
                      Change Almari Cupboard
                    </label>
                    <select
                      value={quickMoveAlmariId}
                      onChange={(e) => handleQuickMoveAlmariChange(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl bg-white/85 dark:bg-black/45 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white font-semibold"
                    >
                      {almaris.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name_en} ({a.shelf_count || 5} shelves)
                        </option>
                      ))}
                    </select>
                  </div>

                  {quickMoveTargetAlmari && (
                    <div>
                      <label className="block font-bold mb-1.5 text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-[#8A4B00] dark:text-[#FFD147]" strokeWidth={2} />
                        <span>Change Shelf (1–{Math.max(1, quickMoveTargetAlmari.shelf_count || 5)})</span>
                      </label>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                        {Array.from(
                          { length: Math.max(1, quickMoveTargetAlmari.shelf_count || 5) },
                          (_, i) => {
                            const sNo = i + 1;
                            const count = (
                              placementMap.byAlmariShelf.get(`${quickMoveTargetAlmari.id}::${sNo}`) ||
                              []
                            ).length;
                            const cap = getShelfCapacity(quickMoveTargetAlmari, sNo);
                            const full = count >= cap;
                            const isSelectedShelf = quickMoveShelfNo === sNo;

                            return (
                              <button
                                key={sNo}
                                type="button"
                                onClick={() => setQuickMoveShelfNo(sNo)}
                                className={`py-1.5 px-2 rounded-xl border text-center transition-all cursor-pointer ${
                                  isSelectedShelf
                                    ? 'bg-gradient-to-r from-[#541A72] to-[#3B1054] !text-white border-[#FFD147] ring-1 ring-[#FFD147]/50'
                                    : full
                                      ? 'bg-amber-500/10 border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20'
                                      : 'bg-white/70 dark:bg-white/[0.05] border-slate-200 dark:border-white/15 text-slate-800 dark:text-slate-200 hover:border-[#C8963E]'
                                }`}
                              >
                                <div className="font-mono font-extrabold text-[11px]">Shelf {sNo}</div>
                                <div
                                  className={`font-mono text-[9.5px] ${
                                    isSelectedShelf ? 'text-[#FFD147]' : 'opacity-75'
                                  }`}
                                >
                                  {count}/{cap}
                                  {full ? ' FULL' : ''}
                                </div>
                              </button>
                            );
                          }
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200">
                  No physical Almaris exist yet. Create an Almari first to place this volume.
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-300/70 dark:border-white/12">
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="light-white"
                    size="sm"
                    onClick={() => handleOpenFullBookDetails(quickMoveBook)}
                  >
                    <Eye className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>View Full Details</span>
                  </Button>

                  {Boolean(quickMoveBook.almari_id && Number(quickMoveBook.shelf_no) >= 1) && (
                    <Button
                      type="button"
                      variant="destructive-outline"
                      size="sm"
                      onClick={handleQuickMoveUnassign}
                    >
                      <Undo2 className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Unassign</span>
                    </Button>
                  )}
                </div>

                {almaris.length > 0 && (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={handleConfirmQuickMove}
                  >
                    Save Shelf Placement
                  </Button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 5: 50,000-BOOK SAFE SHELF ASSIGNMENT MODAL (MAX 50 VISIBLE ROWS) */}
      {assignModalTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setAssignModalTarget(null)}
            className="fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="ulm-glass-modal-65 w-full max-w-lg rounded-[26px] p-5 space-y-3.5 text-slate-900 dark:text-white"
            >
              <div className="flex items-center justify-between gap-3 border-b border-slate-300/70 dark:border-white/12 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Layers className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                      Assign Book to {assignModalTarget.almari.code} · Shelf {assignModalTarget.shelfNo}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {assignModalTarget.almari.name_en} — Showing up to 50 instant matches
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setAssignModalTarget(null)}
                  aria-label="Close assign modal"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" strokeWidth={2} />
                  <input
                    type="text"
                    autoFocus
                    value={assignSearchInput}
                    onChange={(e) => setAssignSearchInput(e.target.value)}
                    placeholder="Search title, author, barcode, accession #..."
                    style={{ paddingLeft: '2.1rem', paddingRight: '1.8rem' }}
                    className="w-full h-9 text-xs rounded-xl bg-white/85 dark:bg-black/40 border border-slate-300 dark:border-white/15 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#C8963E]"
                  />
                  {assignSearchInput && (
                    <button
                      type="button"
                      onClick={() => setAssignSearchInput('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={2} />
                    </button>
                  )}
                </div>

                <div className="inline-flex rounded-xl p-0.5 bg-slate-200/70 dark:bg-white/[0.06] border border-slate-300/60 dark:border-white/10 text-[11px] font-bold shrink-0">
                  <button
                    type="button"
                    onClick={() => setAssignOnlyUnassigned(true)}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                      assignOnlyUnassigned
                        ? 'bg-[#541A72] text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Unassigned Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssignOnlyUnassigned(false)}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                      !assignOnlyUnassigned
                        ? 'bg-[#541A72] text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Show Placed Books
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                <span>
                  Showing {assignModalMatches.items.length} of {assignModalMatches.total.toLocaleString()} matching volume(s)
                </span>
                {assignModalMatches.total > 50 && (
                  <span className="text-amber-700 dark:text-[#FFD147]">Type to narrow results</span>
                )}
              </div>

              <div className="max-h-[300px] overflow-y-auto space-y-1.5 pr-1">
                {assignModalMatches.items.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-300 dark:border-white/10">
                    No matching volumes found. Try switching to &quot;Show Placed Books&quot; or clearing the search.
                  </div>
                ) : (
                  assignModalMatches.items.map((book) => {
                    const isAlreadyPlaced = Boolean(book.almari_id && Number(book.shelf_no) >= 1);
                    const existingAlmariObj = isAlreadyPlaced
                      ? almaris.find((a) => a.id === book.almari_id)
                      : null;
                    const existingCode = existingAlmariObj?.code || book.almari_code || 'ALM';
                    const existingName = existingAlmariObj?.name_en || book.almari_name || '';

                    return (
                      <div
                        key={book.id || book.barcode}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-all ${
                          isAlreadyPlaced
                            ? 'bg-amber-500/[0.06] dark:bg-amber-500/[0.08] border-amber-500/30'
                            : 'bg-white/75 dark:bg-white/[0.05] border-slate-200/80 dark:border-white/10 hover:border-[#C8963E]/70'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[240px]">
                              {book.book_name}
                            </p>
                            {isAlreadyPlaced && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-mono font-extrabold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40 shrink-0">
                                <Lock className="w-2.5 h-2.5" strokeWidth={2} />
                                <span>
                                  Placed in {existingCode} · Shelf {book.shelf_no}
                                </span>
                              </span>
                            )}
                          </div>
                          <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            #{book.barcode || book.accession_no || book.id}
                            {book.author ? ` · ${book.author}` : ''}
                            {!isAlreadyPlaced ? ' · Unassigned' : ''}
                          </p>
                        </div>

                        {isAlreadyPlaced ? (
                          <div className="shrink-0 flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled
                              aria-label={`Already placed in ${existingCode} Shelf ${book.shelf_no}`}
                            >
                              Add
                            </Button>
                            <Button
                              type="button"
                              variant="light-white"
                              size="xs"
                              onClick={() => {
                                setPendingMoveConfirm({
                                  book,
                                  fromAlmariCode: existingCode,
                                  fromAlmariName: existingName,
                                  fromShelfNo: Number(book.shelf_no) || 1,
                                  toAlmari: assignModalTarget.almari,
                                  toShelfNo: assignModalTarget.shelfNo,
                                  closeAssignModalAfter: true,
                                });
                              }}
                            >
                              <ArrowRightLeft className="w-3 h-3" strokeWidth={2} />
                              <span>Move Here</span>
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="default"
                            size="xs"
                            className="shrink-0"
                            onClick={() => {
                              executeAssignBook(
                                book,
                                assignModalTarget.almari,
                                assignModalTarget.shelfNo,
                                { allowMove: false, closeAssignModalAfter: true }
                              );
                            }}
                          >
                            Place Here
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 6: FROSTED CRYSTAL CONFIRM RELOCATE MODAL (STRICT SINGLE-CUPBOARD UNIQUENESS) */}
      {pendingMoveConfirm &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setPendingMoveConfirm(null)}
            className="fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="ulm-glass-modal-65 w-full max-w-md rounded-[26px] p-5 space-y-4 text-slate-900 dark:text-white"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-300/70 dark:border-white/12 pb-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <ArrowRightLeft className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                      Move Book to Another Cupboard?
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                      {pendingMoveConfirm.book.book_name}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setPendingMoveConfirm(null)}
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </Button>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs space-y-2">
                <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                  A physical book copy can only exist in <strong>one cupboard at a time</strong>.
                  Confirming this move will automatically <strong>remove it from its previous shelf</strong> and place it here:
                </p>
                <div className="flex items-center justify-between gap-2 pt-1 font-mono text-[11px] font-extrabold">
                  <span className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-500/30">
                    {pendingMoveConfirm.fromAlmariCode} · Shelf {pendingMoveConfirm.fromShelfNo}
                  </span>
                  <span className="text-amber-700 dark:text-[#FFD147]">→</span>
                  <span className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                    {pendingMoveConfirm.toAlmari.code} · Shelf {pendingMoveConfirm.toShelfNo}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-300/70 dark:border-white/12">
                <Button
                  type="button"
                  variant="light-white"
                  size="sm"
                  onClick={() => setPendingMoveConfirm(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={() => {
                    const req = pendingMoveConfirm;
                    setPendingMoveConfirm(null);
                    executeAssignBook(req.book, req.toAlmari, req.toShelfNo, {
                      allowMove: true,
                      closeAssignModalAfter: req.closeAssignModalAfter,
                    });
                  }}
                >
                  Confirm Move
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default AlmariView;
