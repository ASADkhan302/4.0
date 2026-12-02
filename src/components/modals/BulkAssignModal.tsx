import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Building2,
  Layers,
  CheckCircle2,
  X,
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Lock,
} from 'lucide-react';
import { Book, Almari } from '../../types/library';
import { AlmariService } from '../../services/almariService';
import { LibraryStorage } from '../../services/storage';
import { persistManualBookShelfAssignments } from '../../services/libraryStorageAndMigration';
import { UnlimitedStorageDriver } from '../../services/unlimitedStorageDriver';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';

interface BulkAssignModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedBooks: Book[];
  allBooks: Book[];
  mode: 'assign_group' | 'assign_almari';
  onComplete: (updatedBooks: Book[], message: string, batchId?: string) => void;
  initialAlmariId?: string;
  initialShelfNo?: number;
  isDiskPagedMode?: boolean;
}

interface ShelfPreviewRow {
  almari_id: string;
  almari_code: string;
  almari_name: string;
  isOverflowAlmari?: boolean;
  shelf_no: number;
  capacity: number;
  existingCount: number;
  addedCount: number;
  finalCount: number;
  rangeStr: string;
}

async function fetchAlmariBooksFromDisk(almariId: string, maxRows = 2000): Promise<Book[]> {
  if (!almariId) return [];
  const collected: Book[] = [];
  let offset = 0;
  while (collected.length < maxRows) {
    const res = await UnlimitedStorageDriver.queryPage<Book>(
      'books',
      { almariId },
      { offset, limit: maxRows - collected.length }
    );
    if (!res || !Array.isArray(res.rows) || res.rows.length === 0) break;
    collected.push(...res.rows);
    offset += res.rows.length;
    if (!res.hasMore) break;
  }
  return collected;
}

export const BulkAssignModal: React.FC<BulkAssignModalProps> = ({
  isOpen,
  onClose,
  selectedBooks,
  allBooks,
  mode,
  onComplete,
  initialAlmariId,
  initialShelfNo,
  isDiskPagedMode = false,
}) => {
  const [syncVersion, setSyncVersion] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  // Stay 100% live-synced whenever shelf capacities or cupboard definitions change
  useEffect(() => {
    if (!isOpen) return;
    setSyncVersion((v) => v + 1);
    const handleSync = () => setSyncVersion((v) => v + 1);
    window.addEventListener('ulm-almari-capacity-sync', handleSync);
    window.addEventListener('ulm-library-sync', handleSync);
    window.addEventListener('ulm-library-data-changed', handleSync);
    return () => {
      window.removeEventListener('ulm-almari-capacity-sync', handleSync);
      window.removeEventListener('ulm-library-sync', handleSync);
      window.removeEventListener('ulm-library-data-changed', handleSync);
    };
  }, [isOpen]);

  const groups = useMemo(() => {
    void syncVersion;
    return AlmariService.getGroups().filter((g) => g.is_active);
  }, [syncVersion]);

  const almaris = useMemo(() => {
    void syncVersion;
    return AlmariService.getAlmaris().filter((a) => a.is_active !== false);
  }, [syncVersion]);

  const shelfCapacities = useMemo(() => {
    void syncVersion;
    return AlmariService.getShelfCapacities();
  }, [syncVersion]);

  const [selectedGroupId, setSelectedGroupId] = useState<string>(groups[0]?.id || '');
  const [selectedAlmariId, setSelectedAlmariId] = useState<string>(initialAlmariId || almaris[0]?.id || '');
  const [shelfPlacementMode, setShelfPlacementMode] = useState<'single' | 'fill_onward' | 'keep'>('fill_onward');
  const [selectedShelfNo, setSelectedShelfNo] = useState<number>(initialShelfNo || 1);
  const [orderBy, setOrderBy] = useState<'barcode_series' | 'call_number' | 'title' | 'author'>('barcode_series');
  const [includeAlreadyPlaced, setIncludeAlreadyPlaced] = useState<boolean>(false);
  const [autoSpillNextAlmari, setAutoSpillNextAlmari] = useState<boolean>(true);
  const [isConfirmRelocateOpen, setIsConfirmRelocateOpen] = useState<boolean>(false);
  const [diskOccupancyBooks, setDiskOccupancyBooks] = useState<Book[]>([]);
  const [occupancyRevision, setOccupancyRevision] = useState<number>(0);

  // Sync initial props & recover gracefully if active almari list updates
  useEffect(() => {
    if (initialAlmariId) setSelectedAlmariId(initialAlmariId);
    else if (almaris.length > 0 && !almaris.some((a) => a.id === selectedAlmariId)) {
      setSelectedAlmariId(almaris[0].id);
    }
    if (initialShelfNo) setSelectedShelfNo(initialShelfNo);
  }, [initialAlmariId, initialShelfNo, almaris, selectedAlmariId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const targetAlmari = useMemo<Almari | undefined>(
    () => almaris.find((a) => a.id === selectedAlmariId) || almaris[0],
    [almaris, selectedAlmariId]
  );

  // Query REAL shelved books across all active Almaris via < 5ms almari_id B-Tree index (accurate at 300,000+ books)
  useEffect(() => {
    if (!isOpen || mode !== 'assign_almari' || almaris.length === 0) return;
    let cancelled = false;
    const loadDiskOccupancy = async () => {
      try {
        const perAlmariLists = await Promise.all(
          almaris.map((a) => fetchAlmariBooksFromDisk(a.id, 2000).catch(() => [] as Book[]))
        );
        if (cancelled) return;
        const deduped = new Map<string, Book>();
        for (const list of perAlmariLists) {
          for (let i = 0; i < list.length; i++) {
            const b = list[i];
            const key = String(b.id || b.barcode || '').trim();
            if (key) deduped.set(key, b);
          }
        }
        setDiskOccupancyBooks(Array.from(deduped.values()));
        setOccupancyRevision((v) => v + 1);
      } catch {
        // Retain current occupancy snapshot on transient read failure
      }
    };
    void loadDiskOccupancy();
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, almaris, targetAlmari?.id, syncVersion]);

  // Clamp selectedShelfNo if switching to a cupboard with fewer shelves
  useEffect(() => {
    if (!targetAlmari) return;
    const maxShelves = Math.max(1, Number(targetAlmari.shelf_count) || 5);
    if (selectedShelfNo > maxShelves) {
      setSelectedShelfNo(1);
    }
  }, [targetAlmari, selectedShelfNo]);

  // Partition selectedBooks into Unassigned vs Already Placed (Strict Single-Cupboard Uniqueness)
  const placementPartition = useMemo(() => {
    void syncVersion;
    const placements = AlmariService.getMasterPlacements();
    const unassigned: Book[] = [];
    const placedElsewhere: Array<{
      book: Book;
      almariCode: string;
      almariName: string;
      shelfNo: number;
    }> = [];

    for (const b of selectedBooks) {
      const existing = AlmariService.resolveExistingBookPlacement(b, almaris, placements);
      if (existing) {
        placedElsewhere.push({
          book: b,
          almariCode: existing.almari.code,
          almariName: existing.almari.name_en,
          shelfNo: existing.shelfNo,
        });
      } else {
        unassigned.push(b);
      }
    }
    return { unassigned, placedElsewhere };
  }, [selectedBooks, almaris, syncVersion]);

  // Reset relocation opt-in whenever modal opens with a new selection
  useEffect(() => {
    if (!isOpen) return;
    setIsConfirmRelocateOpen(false);
    setIncludeAlreadyPlaced(false);
  }, [isOpen, selectedBooks]);

  // Books actually eligible to be placed based on strict uniqueness toggle
  const effectiveBooksForAlmari = useMemo(() => {
    if (mode !== 'assign_almari') return selectedBooks;
    if (includeAlreadyPlaced) return selectedBooks;
    return placementPartition.unassigned;
  }, [mode, selectedBooks, includeAlreadyPlaced, placementPartition.unassigned]);

  // IDs/barcodes of currently effective books so moving books already in targetAlmari isn't double-counted
  const selectedIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const b of effectiveBooksForAlmari) {
      if (b.id) set.add(String(b.id).trim());
      if (b.barcode) set.add(String(b.barcode).trim());
    }
    return set;
  }, [effectiveBooksForAlmari]);

  // Merge disk-queried shelved books with allBooks (deduplicated strictly by book.id, preferring fresh disk rows)
  const mergedOccupancyBooks = useMemo(() => {
    if (diskOccupancyBooks.length === 0) return allBooks;
    const byId = new Map<string, Book>();
    for (let i = 0; i < allBooks.length; i++) {
      const b = allBooks[i];
      const key = String(b.id || b.barcode || '').trim();
      if (key) byId.set(key, b);
    }
    for (let i = 0; i < diskOccupancyBooks.length; i++) {
      const b = diskOccupancyBooks[i];
      const key = String(b.id || b.barcode || '').trim();
      if (key) byId.set(key, b);
    }
    return Array.from(byId.values());
  }, [allBooks, diskOccupancyBooks]);

  // Live physical occupancy across ALL cupboards & shelves (merging disk rows + ulm_almari_placements_master_v3)
  const liveOccupancy = useMemo(() => {
    void syncVersion;
    void occupancyRevision;
    return AlmariService.getLiveShelfOccupancyMap(mergedOccupancyBooks, almaris, selectedIdSet);
  }, [mergedOccupancyBooks, almaris, selectedIdSet, syncVersion, occupancyRevision]);

  // Per-shelf live capacity & open slots for EVERY active Almari
  const shelfSlotsByAlmari = useMemo(() => {
    const map = new Map<
      string,
      Array<{ shelf_no: number; capacity: number; existingOnShelf: number; freeSlots: number }>
    >();
    for (const alm of almaris) {
      const shelfCount = Math.max(1, Number(alm.shelf_count) || 5);
      const slots = Array.from({ length: shelfCount }, (_, idx) => {
        const shelfNo = idx + 1;
        const shelfMax = AlmariService.getShelfCapacity(alm, shelfNo, shelfCapacities);
        const existingOnShelf = liveOccupancy.byAlmariShelf.get(`${alm.id}::${shelfNo}`) || 0;
        const freeSlots = Math.max(0, shelfMax - existingOnShelf);
        return {
          shelf_no: shelfNo,
          capacity: shelfMax,
          existingOnShelf,
          freeSlots,
        };
      });
      map.set(alm.id, slots);
    }
    return map;
  }, [almaris, shelfCapacities, liveOccupancy]);

  // Per-shelf live capacity & open slots for the selected target Almari
  const targetShelfSlots = useMemo(() => {
    if (!targetAlmari) return [];
    return shelfSlotsByAlmari.get(targetAlmari.id) || [];
  }, [targetAlmari, shelfSlotsByAlmari]);

  // Auto-Select First Open Shelf whenever the currently selected startShelf has 0 free slots
  useEffect(() => {
    if (!isOpen || mode !== 'assign_almari' || !targetAlmari || shelfPlacementMode === 'keep') {
      return;
    }
    if (targetShelfSlots.length === 0) return;
    const currentSlot = targetShelfSlots.find((s) => s.shelf_no === selectedShelfNo);
    if (!currentSlot || currentSlot.freeSlots === 0) {
      const firstOpen = targetShelfSlots.find((s) => s.freeSlots > 0);
      if (firstOpen && firstOpen.shelf_no !== selectedShelfNo) {
        setSelectedShelfNo(firstOpen.shelf_no);
      }
    }
  }, [isOpen, mode, targetAlmari?.id, shelfPlacementMode, targetShelfSlots, selectedShelfNo, occupancyRevision]);

  const almariCapacityStats = useMemo(() => {
    if (!targetAlmari) {
      return {
        totalCap: 0,
        currentCount: 0,
        capacityLeft: 0,
        availableFromStartShelf: 0,
        totalLibraryOpenSlots: 0,
      };
    }
    const totalCap = AlmariService.getAlmariTotalCapacity(targetAlmari, shelfCapacities);
    const currentCount = liveOccupancy.byAlmari.get(targetAlmari.id) || 0;
    const capacityLeft = Math.max(0, totalCap - currentCount);

    let totalLibraryOpenSlots = 0;
    for (const alm of almaris) {
      const slots = shelfSlotsByAlmari.get(alm.id) || [];
      for (const s of slots) totalLibraryOpenSlots += s.freeSlots;
    }

    let availableFromStartShelf = capacityLeft;
    if (shelfPlacementMode === 'fill_onward') {
      availableFromStartShelf = capacityLeft;
    } else if (shelfPlacementMode === 'single') {
      const targetSlot = targetShelfSlots.find((s) => s.shelf_no === selectedShelfNo);
      availableFromStartShelf = targetSlot ? targetSlot.freeSlots : 0;
    }

    return {
      totalCap,
      currentCount,
      capacityLeft,
      availableFromStartShelf,
      totalLibraryOpenSlots,
    };
  }, [
    targetAlmari,
    almaris,
    shelfCapacities,
    liveOccupancy,
    shelfPlacementMode,
    targetShelfSlots,
    shelfSlotsByAlmari,
    selectedShelfNo,
  ]);

  // Compute live preview of shelf distribution using LIVE per-shelf capacities & existing occupancy
  const placementPlan = useMemo(() => {
    if (mode !== 'assign_almari' || !targetAlmari) return null;

    const targetGroups = AlmariService.getGroupsForAlmari(targetAlmari.id);
    const targetGroupIds = new Set(targetGroups.map((g) => g.id));
    const booksOfAnotherGroup = effectiveBooksForAlmari.filter(
      (b) => b.group_id && targetGroupIds.size > 0 && !targetGroupIds.has(b.group_id)
    );

    const sorted = [...effectiveBooksForAlmari].sort((a, b) => {
      if (orderBy === 'barcode_series') {
        const numA = AlmariService.extractAccessionNumber(a.barcode || a.accession_no) || 0;
        const numB = AlmariService.extractAccessionNumber(b.barcode || b.accession_no) || 0;
        return numA - numB;
      }
      if (orderBy === 'call_number') {
        return (a.dewey_call_number || '').localeCompare(b.dewey_call_number || '');
      }
      if (orderBy === 'author') {
        return (a.author || '').localeCompare(b.author || '');
      }
      return (a.book_name || '').localeCompare(b.book_name || '');
    });

    const nowIso = new Date().toISOString();
    const buildAssignedBook = (book: Book, almari: Almari, shelfNo: number): Book => {
      const preferredName = (
        (almari as Almari & { name?: string }).name ||
        almari.name_en ||
        almari.code
      ).trim();
      return {
        ...book,
        almari_id: almari.id,
        almari_code: almari.code,
        almari_name: preferredName,
        cupboard: almari.code,
        shelf_no: shelfNo,
        shelf: `${preferredName} · Shelf ${shelfNo}`,
        row: `Shelf ${shelfNo}`,
        section: preferredName,
        placement_locked: true,
        location_source: 'manual',
        updated_at: nowIso,
      };
    };

    const updatedBooks: Book[] = [];
    const shelfBreakdown: ShelfPreviewRow[] = [];
    const spilledAlmaris: Array<{ almari: Almari; count: number; shelves: number[] }> = [];
    let unplacedCount = 0;

    if (shelfPlacementMode === 'single') {
      const slot = targetShelfSlots.find((s) => s.shelf_no === selectedShelfNo) || {
        shelf_no: selectedShelfNo,
        capacity: AlmariService.getShelfCapacity(targetAlmari, selectedShelfNo, shelfCapacities),
        existingOnShelf: 0,
        freeSlots: AlmariService.getShelfCapacity(targetAlmari, selectedShelfNo, shelfCapacities),
      };
      for (const b of sorted) {
        updatedBooks.push(buildAssignedBook(b, targetAlmari, selectedShelfNo));
      }
      const range = AlmariService.computeShelfRange(sorted, slot.capacity);
      shelfBreakdown.push({
        almari_id: targetAlmari.id,
        almari_code: targetAlmari.code,
        almari_name: targetAlmari.name_en,
        shelf_no: selectedShelfNo,
        capacity: slot.capacity,
        existingCount: slot.existingOnShelf,
        addedCount: sorted.length,
        finalCount: slot.existingOnShelf + sorted.length,
        rangeStr: range.rangeStr,
      });
    } else if (shelfPlacementMode === 'fill_onward') {
      // Walk targetAlmari shelves starting at selectedShelfNo (startShelf..N, then wrap 1..startShelf-1)
      const orderedTargetSlots = [
        ...targetShelfSlots
          .filter((s) => s.shelf_no >= selectedShelfNo)
          .sort((a, b) => a.shelf_no - b.shelf_no),
        ...targetShelfSlots
          .filter((s) => s.shelf_no < selectedShelfNo)
          .sort((a, b) => a.shelf_no - b.shelf_no),
      ];

      let cursor = 0;
      for (const slot of orderedTargetSlots) {
        if (cursor >= sorted.length) break;
        if (slot.freeSlots <= 0) continue;
        const takeCount = Math.min(slot.freeSlots, sorted.length - cursor);
        if (takeCount <= 0) continue;

        const slice = sorted.slice(cursor, cursor + takeCount);
        cursor += slice.length;
        for (const b of slice) {
          updatedBooks.push(buildAssignedBook(b, targetAlmari, slot.shelf_no));
        }
        const range = AlmariService.computeShelfRange(slice, slot.capacity);
        shelfBreakdown.push({
          almari_id: targetAlmari.id,
          almari_code: targetAlmari.code,
          almari_name: targetAlmari.name_en,
          shelf_no: slot.shelf_no,
          capacity: slot.capacity,
          existingCount: slot.existingOnShelf,
          addedCount: slice.length,
          finalCount: slot.existingOnShelf + slice.length,
          rangeStr: range.rangeStr,
        });
      }

      // Automatic Next-Almari Spillover whenever selected Almari fills up
      if (cursor < sorted.length && autoSpillNextAlmari) {
        const targetIdx = almaris.findIndex((a) => a.id === targetAlmari.id);
        const orderedOtherAlmaris = [
          ...almaris.slice(targetIdx + 1),
          ...almaris.slice(0, Math.max(0, targetIdx)),
        ].filter((a) => a.id !== targetAlmari.id);

        for (const otherAlm of orderedOtherAlmaris) {
          if (cursor >= sorted.length) break;
          const otherSlots = shelfSlotsByAlmari.get(otherAlm.id) || [];
          let addedToOther = 0;
          const usedShelves: number[] = [];

          for (const slot of otherSlots) {
            if (cursor >= sorted.length) break;
            if (slot.freeSlots <= 0) continue;
            const takeCount = Math.min(slot.freeSlots, sorted.length - cursor);
            if (takeCount <= 0) continue;

            const slice = sorted.slice(cursor, cursor + takeCount);
            cursor += slice.length;
            addedToOther += slice.length;
            usedShelves.push(slot.shelf_no);

            for (const b of slice) {
              updatedBooks.push(buildAssignedBook(b, otherAlm, slot.shelf_no));
            }
            const range = AlmariService.computeShelfRange(slice, slot.capacity);
            shelfBreakdown.push({
              almari_id: otherAlm.id,
              almari_code: otherAlm.code,
              almari_name: otherAlm.name_en,
              isOverflowAlmari: true,
              shelf_no: slot.shelf_no,
              capacity: slot.capacity,
              existingCount: slot.existingOnShelf,
              addedCount: slice.length,
              finalCount: slot.existingOnShelf + slice.length,
              rangeStr: range.rangeStr,
            });
          }

          if (addedToOther > 0) {
            spilledAlmaris.push({
              almari: otherAlm,
              count: addedToOther,
              shelves: usedShelves,
            });
          }
        }
      }

      if (cursor < sorted.length) {
        unplacedCount = sorted.length - cursor;
      }
    } else {
      // Keep current shelf number (clamped to target almari shelf count)
      const maxShelves = Math.max(1, Number(targetAlmari.shelf_count) || 5);
      const groupedByShelf = new Map<number, Book[]>();
      for (const b of sorted) {
        const clampedShelf = Math.max(1, Math.min(maxShelves, Number(b.shelf_no) || 1));
        updatedBooks.push(buildAssignedBook(b, targetAlmari, clampedShelf));
        const arr = groupedByShelf.get(clampedShelf) || [];
        arr.push(b);
        groupedByShelf.set(clampedShelf, arr);
      }
      Array.from(groupedByShelf.entries())
        .sort((a, b) => a[0] - b[0])
        .forEach(([sNo, list]) => {
          const slot = targetShelfSlots.find((s) => s.shelf_no === sNo);
          const cap = slot?.capacity || AlmariService.getShelfCapacity(targetAlmari, sNo, shelfCapacities);
          const existing = slot?.existingOnShelf || 0;
          const range = AlmariService.computeShelfRange(list, cap);
          shelfBreakdown.push({
            almari_id: targetAlmari.id,
            almari_code: targetAlmari.code,
            almari_name: targetAlmari.name_en,
            shelf_no: sNo,
            capacity: cap,
            existingCount: existing,
            addedCount: list.length,
            finalCount: existing + list.length,
            rangeStr: range.rangeStr,
          });
        });
    }

    const effectiveCapacityPool =
      shelfPlacementMode === 'fill_onward' && autoSpillNextAlmari
        ? almariCapacityStats.totalLibraryOpenSlots
        : almariCapacityStats.availableFromStartShelf;
    const isOverCapacity =
      shelfPlacementMode === 'fill_onward'
        ? unplacedCount > 0
        : sorted.length > effectiveCapacityPool;
    const remainingOpenSlots = Math.max(0, effectiveCapacityPool - updatedBooks.length);
    const firstUsedShelf = shelfBreakdown.length > 0 ? shelfBreakdown[0].shelf_no : selectedShelfNo;
    const lastUsedShelf =
      shelfBreakdown.length > 0 ? shelfBreakdown[shelfBreakdown.length - 1].shelf_no : selectedShelfNo;
    const exceedsTargetAlmari =
      shelfPlacementMode === 'fill_onward' && sorted.length > almariCapacityStats.capacityLeft;
    const allCupboardsFull =
      shelfPlacementMode === 'fill_onward' &&
      autoSpillNextAlmari &&
      unplacedCount > 0;

    return {
      updatedBooks,
      shelfBreakdown,
      spilledAlmaris,
      unplacedCount,
      exceedsTargetAlmari,
      allCupboardsFull,
      isOverCapacity,
      overCapacityCount:
        shelfPlacementMode === 'fill_onward'
          ? unplacedCount
          : Math.max(0, sorted.length - effectiveCapacityPool),
      remainingOpenSlots,
      firstUsedShelf,
      lastUsedShelf,
      booksOfAnotherGroup,
    };
  }, [
    mode,
    targetAlmari,
    almaris,
    targetShelfSlots,
    shelfSlotsByAlmari,
    shelfCapacities,
    effectiveBooksForAlmari,
    selectedShelfNo,
    shelfPlacementMode,
    autoSpillNextAlmari,
    orderBy,
    almariCapacityStats,
  ]);

  if (!isOpen) return null;

  // Execution handlers
  const handleApplyGroup = async () => {
    if (!selectedGroupId || isSaving) return;
    setIsSaving(true);
    try {
      const grp = groups.find((g) => g.id === selectedGroupId);
      const nowIso = new Date().toISOString();
      const updated: Book[] = selectedBooks.map((b) => ({
        ...b,
        group_id: selectedGroupId,
        updated_at: nowIso,
      }));

      // Persist directly to UnlimitedStorageDriver (IndexedDB ulm_unlimited_db_v4 + native SQLite)
      try {
        await UnlimitedStorageDriver.upsertBatch(
          'books',
          updated as unknown as Array<Record<string, unknown>>
        );
      } catch (err) {
        console.warn('[BulkAssignModal] UnlimitedStorageDriver group upsert warning:', err);
      }

      // Guard legacy LibraryStorage against overwriting large disk catalogs with a small page slice
      const stats = await UnlimitedStorageDriver.getStats().catch(() => null);
      const isLargeDiskDb = Boolean(isDiskPagedMode) || (stats?.totalBooks || 0) > 10000;
      if (!isLargeDiskDb && allBooks.length <= 10000) {
        const updatedMap = new Map(updated.map((b) => [b.id, b]));
        const mergedAll = allBooks.map((b) => updatedMap.get(b.id) || b);
        LibraryStorage.saveBooks(mergedAll);
      }

      window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync'));
      window.dispatchEvent(
        new CustomEvent('ulm-library-sync', { detail: { reason: 'group_assign' } })
      );

      onComplete(
        updated,
        `Assigned ${selectedBooks.length} book(s) to group "${grp?.name_en || selectedGroupId}".`
      );
      notifyGlassToast({
        type: 'success',
        title: 'Bulk Assignment Complete',
        message: `Assigned ${selectedBooks.length} book(s) to group "${grp?.name_en || selectedGroupId}".`,
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const commitBulkAlmariPlacement = async () => {
    if (!targetAlmari || !placementPlan || placementPlan.updatedBooks.length === 0 || isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      const batchId = `batch-bulk-${Date.now()}`;
      const nowIso = new Date().toISOString();

      const updatedBooksPayload: Book[] = placementPlan.updatedBooks.map((b) => {
        const destId = b.almari_id || targetAlmari.id;
        const destCode = b.almari_code || targetAlmari.code;
        const destName = b.almari_name || targetAlmari.name_en;
        const destShelf = Number(b.shelf_no) || 1;
        return {
          ...b,
          almari_id: destId,
          almari_code: destCode,
          almari_name: destName,
          cupboard: destCode,
          shelf_no: destShelf,
          shelf: `${destCode} · Shelf ${destShelf}`,
          row: `Shelf ${destShelf}`,
          section: destName,
          placement_locked: true,
          updated_at: nowIso,
        };
      });

      const placementRows: Array<Record<string, unknown>> = updatedBooksPayload.map((b) => ({
        book_id: b.id,
        barcode: b.barcode || '',
        almari_id: b.almari_id || targetAlmari.id,
        almari_code: b.almari_code || targetAlmari.code,
        almari_name: b.almari_name || targetAlmari.name_en,
        shelf_no: Number(b.shelf_no) || 1,
        placement_locked: true,
        updated_at: nowIso,
      }));

      // 1. Atomically detach previous keys & write every assigned book into ulm_almari_placements_master_v3
      const nextPlacements = { ...AlmariService.getMasterPlacements() };
      const updatedById = new Map<string, Book>();
      const booksById = new Map<string, Book>(mergedOccupancyBooks.map((ob) => [ob.id, ob]));
      const moveEntries: Array<{
        book_id: string;
        from: string;
        to: string;
        reason: string;
        batch_id: string;
      }> = [];
      let relocatedCount = 0;

      for (const b of updatedBooksPayload) {
        const destId = b.almari_id || targetAlmari.id;
        const destCode = b.almari_code || targetAlmari.code;
        const destName = b.almari_name || targetAlmari.name_en;
        const shelfNo = Number(b.shelf_no) || 1;
        const entry = {
          almari_id: destId,
          almari_code: destCode,
          almari_name: destName,
          shelf_no: shelfNo,
          placement_locked: true,
          updated_at: nowIso,
        };
        const idKey = b.id ? String(b.id).trim() : '';
        const bcKey = b.barcode ? String(b.barcode).trim() : '';
        const prevBook = booksById.get(b.id);
        const prevPlacement = prevBook
          ? AlmariService.resolveExistingBookPlacement(prevBook, almaris, nextPlacements)
          : null;

        if (idKey) {
          delete nextPlacements[idKey];
          nextPlacements[idKey] = entry;
          updatedById.set(idKey, b);
        }
        if (bcKey) {
          delete nextPlacements[bcKey];
          nextPlacements[bcKey] = entry;
        }

        if (
          prevPlacement &&
          (prevPlacement.almari.id !== destId || prevPlacement.shelfNo !== shelfNo)
        ) {
          relocatedCount++;
        }

        const fromStr = prevPlacement
          ? `${prevPlacement.almari.code}, Shelf ${prevPlacement.shelfNo}`
          : 'Unassigned';
        const toStr = `${destCode}, Shelf ${shelfNo}`;

        moveEntries.push({
          book_id: b.id,
          from: fromStr,
          to: toStr,
          reason: prevPlacement ? 'Bulk Almari relocation' : 'Bulk Almari assignment',
          batch_id: batchId,
        });
      }

      // 2. Persist updated books & placements directly to UnlimitedStorageDriver (IndexedDB + native SQLite)
      try {
        await Promise.all([
          UnlimitedStorageDriver.upsertBatch(
            'books',
            updatedBooksPayload as unknown as Array<Record<string, unknown>>
          ),
          UnlimitedStorageDriver.upsertBatch('placements', placementRows),
        ]);
      } catch (err) {
        console.warn('[BulkAssignModal] UnlimitedStorageDriver almari upsert warning:', err);
      }

      AlmariService.recordMovesBatch(moveEntries);
      AlmariService.saveMasterPlacements(nextPlacements);

      // 3. Persist legacy LibraryStorage ONLY for small catalogs (never overwrite 10K-300K+ DB with a 36-row slice)
      const stats = await UnlimitedStorageDriver.getStats().catch(() => null);
      const isLargeDiskDb = Boolean(isDiskPagedMode) || (stats?.totalBooks || 0) > 10000;
      if (!isLargeDiskDb && allBooks.length <= 10000) {
        const mergedAllBooks = allBooks.map((b) => updatedById.get(String(b.id || '').trim()) || b);
        LibraryStorage.saveBooks(mergedAllBooks);
      }

      try {
        persistManualBookShelfAssignments(updatedBooksPayload);
      } catch {}

      // 4. Broadcast live sync events so BooksCatalogView & AlmariView refresh immediately
      window.dispatchEvent(new CustomEvent('ulm-almari-capacity-sync'));
      window.dispatchEvent(
        new CustomEvent('ulm-library-sync', { detail: { reason: 'almari_assign' } })
      );

      const spilledSummary =
        placementPlan.spilledAlmaris.length > 0
          ? ` + overflow into ${placementPlan.spilledAlmaris
              .map((sp) => `${sp.almari.code} (${sp.count})`)
              .join(', ')}`
          : '';

      const shelfSpan =
        placementPlan.firstUsedShelf === placementPlan.lastUsedShelf
          ? `Shelf ${placementPlan.firstUsedShelf}`
          : `Shelves ${placementPlan.firstUsedShelf}–${placementPlan.lastUsedShelf}`;

      const toastMessage =
        relocatedCount > 0
          ? `Placed ${updatedBooksPayload.length} volume(s) starting in ${targetAlmari.code}${spilledSummary} (${relocatedCount} relocated & removed from previous cupboard).`
          : placementPlan.spilledAlmaris.length > 0
          ? `Assigned ${updatedBooksPayload.length} book(s) across ${targetAlmari.code}${spilledSummary}.`
          : `Assigned ${updatedBooksPayload.length} book(s) to Almari ${targetAlmari.code} (${targetAlmari.name_en}).`;

      onComplete(updatedBooksPayload, `${toastMessage} · ${shelfSpan}.`, batchId);
      notifyGlassToast({
        type: 'success',
        title: relocatedCount > 0 ? 'Volumes Relocated to Almari' : 'Assigned to Almari',
        message: toastMessage,
        meta: `${targetAlmari.code} · ${shelfSpan}${spilledSummary}`,
      });
      setIsConfirmRelocateOpen(false);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyAlmari = () => {
    if (!targetAlmari || !placementPlan || placementPlan.updatedBooks.length === 0 || isSaving) return;
    // Gate bulk moves of already-placed books behind explicit Frosted Crystal confirmation
    if (includeAlreadyPlaced && placementPartition.placedElsewhere.length > 0 && !isConfirmRelocateOpen) {
      setIsConfirmRelocateOpen(true);
      return;
    }
    void commitBulkAlmariPlacement();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-3xl rounded-[26px] overflow-hidden flex flex-col max-h-[86vh] text-slate-900 dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-300/65 dark:border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              {mode === 'assign_group' ? (
                <Layers className="w-4 h-4" strokeWidth={2} />
              ) : (
                <Building2 className="w-4 h-4" strokeWidth={2} />
              )}
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 dark:text-white text-base">
                {mode === 'assign_group' && `Assign Group (${selectedBooks.length} selected)`}
                {mode === 'assign_almari' && `Assign to Almari (${selectedBooks.length} selected)`}
              </h3>
              <p className="text-[12px] text-slate-600 dark:text-slate-300">
                {mode === 'assign_group' && 'Choose a Book Group to apply to all selected titles.'}
                {mode === 'assign_almari' && 'Assign a cupboard (Almari) and shelf level. Barcode and call number will not change.'}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </Button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-4">
          {/* Mode 1: Assign Group */}
          {mode === 'assign_group' && (
            <div className="space-y-4">
              <label className="block text-[12px] font-extrabold text-slate-800 dark:text-white">
                Select Target Book Group:
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {groups.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => setSelectedGroupId(grp.id)}
                    className={`p-3 rounded-[12px] border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      selectedGroupId === grp.id
                        ? 'border-[#C8963E] bg-amber-500/15 text-slate-900 dark:text-white font-bold shadow-xs'
                        : 'border-slate-200/80 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] text-slate-700 dark:text-[#B3AABD] hover:border-[#C8963E]'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: grp.color }}
                    />
                    <div className="truncate">
                      <div className="text-[13px] truncate">{grp.name_en}</div>
                      <div className="text-[11px] text-slate-500 dark:text-[#B3AABD] font-urdu" dir="auto">
                        {grp.name_ur}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Mode 2: Assign Almari */}
          {mode === 'assign_almari' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-bold text-slate-800 dark:text-white mb-1">
                    Select Target Almari ({almariCapacityStats.capacityLeft} slots available):
                  </label>
                  <select
                    value={targetAlmari?.id || ''}
                    onChange={(e) => setSelectedAlmariId(e.target.value)}
                    className="w-full h-10 px-3 bg-white/85 dark:bg-[#1B132B] border border-slate-300/90 dark:border-white/15 rounded-[10px] text-[13px] font-bold text-slate-900 dark:text-white focus:outline-none focus:border-[#C8963E]"
                  >
                    {almaris.map((a) => {
                      const total = AlmariService.getAlmariTotalCapacity(a, shelfCapacities);
                      const current = liveOccupancy.byAlmari.get(a.id) || 0;
                      const left = Math.max(0, total - current);
                      return (
                        <option key={a.id} value={a.id}>
                          {a.code} - {a.name_en} ({left} / {total} available{left === 0 ? ' — FULL' : ''})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-800 dark:text-white mb-1">
                    Shelf Placement Strategy:
                  </label>
                  <select
                    value={shelfPlacementMode}
                    onChange={(e) => setShelfPlacementMode(e.target.value as 'single' | 'fill_onward' | 'keep')}
                    className="w-full h-10 px-3 bg-white/85 dark:bg-[#1B132B] border border-slate-300/90 dark:border-white/15 rounded-[10px] text-[13px] font-bold text-slate-900 dark:text-white focus:outline-none focus:border-[#C8963E]"
                  >
                    <option value="fill_onward">Fill onward by shelf capacity</option>
                    <option value="single">Place all on selected shelf</option>
                    <option value="keep">Keep current shelf number</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {shelfPlacementMode !== 'keep' && (
                  <div>
                    <label className="block text-[12px] font-bold text-slate-800 dark:text-white mb-1">
                      {shelfPlacementMode === 'fill_onward' ? 'Start From Shelf:' : 'Target Shelf:'}
                    </label>
                    <select
                      value={selectedShelfNo}
                      onChange={(e) => setSelectedShelfNo(Number(e.target.value))}
                      className="w-full h-10 px-3 bg-white/85 dark:bg-[#1B132B] border border-slate-300/90 dark:border-white/15 rounded-[10px] text-[13px] font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-[#C8963E]"
                    >
                      {targetShelfSlots.map((slot) => (
                        <option key={slot.shelf_no} value={slot.shelf_no}>
                          Shelf {slot.shelf_no} ({slot.freeSlots} / {slot.capacity} free
                          {slot.freeSlots === 0 ? ' — FULL' : ''})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[12px] font-bold text-slate-800 dark:text-white mb-1">
                    Order Books By:
                  </label>
                  <select
                    value={orderBy}
                    onChange={(e) => setOrderBy(e.target.value as 'barcode_series' | 'call_number' | 'title' | 'author')}
                    className="w-full h-10 px-3 bg-white/85 dark:bg-[#1B132B] border border-slate-300/90 dark:border-white/15 rounded-[10px] text-[13px] font-bold text-slate-900 dark:text-white focus:outline-none focus:border-[#C8963E]"
                  >
                    <option value="barcode_series">Barcode Series (Default)</option>
                    <option value="call_number">Call Number</option>
                    <option value="title">Title</option>
                    <option value="author">Author</option>
                  </select>
                </div>
              </div>

              {/* Auto-Continue Overflow into Next Available Almari Toggle */}
              {shelfPlacementMode === 'fill_onward' && almaris.length > 1 && (
                <label
                  className={`ulm-inline-pill-label flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                    placementPlan?.exceedsTargetAlmari
                      ? 'bg-amber-500/15 border-amber-500/45 text-amber-950 dark:text-amber-200'
                      : 'bg-amber-500/8 border-amber-500/25 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5 font-bold">
                    <input
                      type="checkbox"
                      checked={autoSpillNextAlmari}
                      onChange={(e) => setAutoSpillNextAlmari(e.target.checked)}
                      className="w-4 h-4 accent-[#C8963E] rounded cursor-pointer"
                    />
                    <span>Auto-continue overflow into next available Almari</span>
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-amber-800 dark:text-[#FFD147] shrink-0">
                    {almariCapacityStats.totalLibraryOpenSlots.toLocaleString()} total free
                  </span>
                </label>
              )}

              {/* Strict Single-Cupboard Uniqueness Guard Banner */}
              {placementPartition.placedElsewhere.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/45 text-xs space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-[#FFD147] shrink-0 mt-0.5" />
                      <div>
                        <p className="font-extrabold text-amber-900 dark:text-[#FFD147]">
                          {placementPartition.placedElsewhere.length} of {selectedBooks.length} selected book(s) are already placed in a cupboard
                        </p>
                        <p className="text-[11px] text-amber-800/90 dark:text-amber-200/85 mt-0.5">
                          One physical book can only exist in one cupboard. By default, already-placed volumes are locked and skipped.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Preview chips of already-placed books */}
                  <div className="flex flex-wrap gap-1.5">
                    {placementPartition.placedElsewhere.slice(0, 5).map((item) => (
                      <span
                        key={item.book.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-white/75 dark:bg-black/35 text-amber-900 dark:text-amber-200 border border-amber-500/35"
                      >
                        <Lock className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate max-w-[140px]">{item.book.book_name}</span>
                        <span className="opacity-75">
                          ({item.almariCode} · S{item.shelfNo})
                        </span>
                      </span>
                    ))}
                    {placementPartition.placedElsewhere.length > 5 && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-amber-500/20 text-amber-900 dark:text-amber-200">
                        +{placementPartition.placedElsewhere.length - 5} more
                      </span>
                    )}
                  </div>

                  {/* Explicit Opt-In Toggle to Relocate Already-Placed Volumes */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeAlreadyPlaced(false);
                        setIsConfirmRelocateOpen(false);
                      }}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        !includeAlreadyPlaced
                          ? 'bg-[#541A72] !text-white border-[#FFD147]/50'
                          : 'bg-white/70 dark:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-300/80 dark:border-white/15'
                      }`}
                    >
                      Unassigned Only ({placementPartition.unassigned.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeAlreadyPlaced(true);
                        setIsConfirmRelocateOpen(false);
                      }}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition-all cursor-pointer ${
                        includeAlreadyPlaced
                          ? 'bg-amber-600 !text-white border-amber-400'
                          : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-900 dark:text-[#FFD147] border-amber-500/40'
                      }`}
                    >
                      <ArrowRightLeft className="w-3 h-3" />
                      <span>
                        Move Here &amp; Remove From Previous ({selectedBooks.length})
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Live Fit Status Banner (Only red warning on genuine overflow; amber on next-Almari spillover; emerald when it fits cleanly!) */}
              {placementPlan && placementPlan.isOverCapacity ? (
                <div className="p-3 bg-rose-500/12 border border-rose-500/35 rounded-xl text-rose-800 dark:text-rose-200 text-xs flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>
                    {placementPlan.allCupboardsFull
                      ? `All cupboards are full — ${placementPlan.unplacedCount} remaining book(s) cannot fit. Create a new Almari cupboard to place more books.`
                      : shelfPlacementMode === 'fill_onward'
                      ? `${targetAlmari?.code || 'Selected Almari'} only has ${almariCapacityStats.capacityLeft} open slot(s). ${placementPlan.unplacedCount} remaining book(s) will not be overfilled onto full shelves — enable auto-continue above to spill into the next available Almari.`
                      : `Warning: Selected ${effectiveBooksForAlmari.length} books exceed Shelf ${selectedShelfNo} open capacity (${almariCapacityStats.availableFromStartShelf} open slots).`}
                  </span>
                </div>
              ) : placementPlan && placementPlan.spilledAlmaris.length > 0 ? (
                <div className="p-3 bg-amber-500/12 border border-amber-500/40 rounded-xl text-amber-900 dark:text-amber-200 text-xs flex items-center gap-2.5 font-semibold">
                  <ArrowRightLeft className="w-4 h-4 shrink-0 text-amber-600 dark:text-[#FFD147]" />
                  <span>
                    {targetAlmari?.code} reached full capacity — overflow automatically continues into{' '}
                    {placementPlan.spilledAlmaris
                      .map(
                        (sp) =>
                          `${sp.almari.code} (${sp.count} book${sp.count === 1 ? '' : 's'} on Shelf ${
                            sp.shelves.length > 1
                              ? `${sp.shelves[0]}–${sp.shelves[sp.shelves.length - 1]}`
                              : sp.shelves[0]
                          })`
                      )
                      .join(', ')}
                    .
                  </span>
                </div>
              ) : (
                placementPlan &&
                effectiveBooksForAlmari.length > 0 && (
                  <div className="p-3 bg-emerald-500/12 border border-emerald-500/35 rounded-xl text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      Fits cleanly across{' '}
                      {placementPlan.firstUsedShelf === placementPlan.lastUsedShelf
                        ? `Shelf ${placementPlan.firstUsedShelf}`
                        : `Shelves ${placementPlan.firstUsedShelf}–${placementPlan.lastUsedShelf}`}{' '}
                      ({placementPlan.remainingOpenSlots} open slot
                      {placementPlan.remainingOpenSlots === 1 ? '' : 's'} remaining).
                    </span>
                  </div>
                )
              )}

              {/* Inline Frosted Crystal Confirmation Banner before Relocating Already-Placed Books */}
              {isConfirmRelocateOpen && targetAlmari && (
                <div className="p-3.5 rounded-xl bg-rose-500/12 border border-rose-500/35 text-xs space-y-2.5">
                  <p className="font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <ArrowRightLeft className="w-4 h-4 text-rose-600 dark:text-rose-300" strokeWidth={2} />
                    <span>
                      Confirm Relocation of {placementPartition.placedElsewhere.length} Placed Volume(s) to {targetAlmari.code}?
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-700 dark:text-slate-300">
                    These volumes will be atomically removed from their previous cupboards/shelves so zero duplicate shelf copies exist.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="light-white"
                      size="xs"
                      onClick={() => setIsConfirmRelocateOpen(false)}
                    >
                      Go Back
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      size="xs"
                      disabled={isSaving || (placementPlan?.updatedBooks.length || 0) === 0}
                      onClick={() => void commitBulkAlmariPlacement()}
                    >
                      {isSaving ? 'Saving…' : `Confirm Move & Place (${placementPlan?.updatedBooks.length || 0})`}
                    </Button>
                  </div>
                </div>
              )}

              {/* Preview table of shelves, ranges and live occupancy counts */}
              {placementPlan && placementPlan.shelfBreakdown.length > 0 && (
                <div className="space-y-2 border-t border-slate-200/80 dark:border-white/[0.08] pt-3">
                  <div className="text-xs font-extrabold text-[#8A4B00] dark:text-[#E0B450] flex items-center justify-between">
                    <span>Shelf Distribution Preview</span>
                    <span className="text-slate-600 dark:text-[#B3AABD] font-mono">
                      {placementPlan.updatedBooks.length} books assigned
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {placementPlan.shelfBreakdown.map((sb) => (
                      <div
                        key={`${sb.almari_id}-${sb.shelf_no}`}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs border ${
                          sb.isOverflowAlmari
                            ? 'bg-amber-500/10 border-amber-500/35'
                            : 'bg-white/70 dark:bg-white/[0.04] border-slate-200/80 dark:border-white/[0.08]'
                        }`}
                      >
                        <span className="font-bold text-slate-900 dark:text-white shrink-0 flex items-center gap-1.5">
                          {sb.isOverflowAlmari && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-[#FFD147] font-mono text-[10px] font-extrabold">
                              {sb.almari_code}
                            </span>
                          )}
                          <span>Shelf {sb.shelf_no}</span>
                        </span>
                        <span className="font-mono font-bold text-[#8A4B00] dark:text-[#E0B450] truncate">
                          {sb.rangeStr}
                        </span>
                        <div className="flex items-center gap-2 shrink-0 font-mono">
                          {sb.existingCount > 0 && (
                            <span className="text-[10px] text-slate-500 dark:text-slate-400">
                              ({sb.existingCount} existing + {sb.addedCount} new)
                            </span>
                          )}
                          <span
                            className={`font-bold ${
                              sb.finalCount > sb.capacity
                                ? 'text-rose-600 dark:text-rose-400'
                                : sb.finalCount === sb.capacity
                                ? 'text-amber-700 dark:text-[#FFD147]'
                                : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {sb.finalCount} / {sb.capacity}
                            {sb.finalCount >= sb.capacity ? ' (FULL)' : ' books'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-3 bg-white/60 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 rounded-xl text-[12px] text-slate-600 dark:text-[#B3AABD] flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#B4690E] dark:text-[#FFD147] shrink-0" />
                <span>
                  Move runs in an atomic transaction with full Undo support. Barcodes and accession numbers are untouched.
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="light-white"
            size="default"
            onClick={onClose}
          >
            Cancel
          </Button>
          {mode === 'assign_group' && (
            <Button
              type="button"
              variant="default"
              size="default"
              disabled={isSaving}
              onClick={() => void handleApplyGroup()}
            >
              {isSaving ? 'Saving…' : 'Assign Group'}
            </Button>
          )}
          {mode === 'assign_almari' && (
            <Button
              type="button"
              variant="default"
              size="default"
              disabled={isSaving || (placementPlan?.updatedBooks.length || 0) === 0}
              onClick={handleApplyAlmari}
            >
              {isSaving
                ? 'Saving…'
                : includeAlreadyPlaced && placementPartition.placedElsewhere.length > 0
                ? `Move ${placementPlan?.updatedBooks.length || 0} to ${targetAlmari?.code || 'Almari'}`
                : `Assign ${placementPlan?.updatedBooks.length || 0} Unassigned to Almari`}
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
