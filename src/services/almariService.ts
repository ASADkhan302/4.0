import { Book, BookGroup, Almari, AlmariGroup, AlmariShelf, AlmariPlanEntry, BookLocationHistory } from '../types/library';
import { INITIAL_BOOK_GROUPS, INITIAL_ALMARIS, INITIAL_ALMARI_GROUPS, DEFAULT_ALMARI_PLAN, toUrduDigits } from './initialAlmariData';
import { LibraryStorage } from './storage';
import { idbGet, idbSet } from './indexedDbStorage';

const STORAGE_KEYS = {
  GROUPS: 'ulm_lms_book_groups_v1',
  ALMARIS: 'ulm_lms_almaris_v1',
  ALMARI_GROUPS: 'ulm_lms_almari_groups_v1',
  ALMARI_SHELVES: 'ulm_lms_almari_shelves_v1',
  ALMARI_PLAN: 'ulm_lms_almari_plan_v1',
  LOCATION_HISTORY: 'ulm_lms_location_history_v1',
};

export interface AutoArrangeOptions {
  scope?: 'unassigned' | 'except_manual' | 'everything';
  freeSpacePercent?: number; // default 20
  order?: 'barcode_series' | 'call_number' | 'title' | 'author';
  mode?: 'full' | 'incremental';
  batchId?: string;
  roundNo?: number;
  previewOnly?: boolean;
}

export interface AutoArrangePreviewAlmari {
  almariId: string;
  code: string;
  name_en: string;
  name_ur: string;
  isNew: boolean;
  totalShelves: number;
  totalCapacity: number;
  booksAssignedCount: number;
  shelves: {
    shelf_no: number;
    capacity: number;
    bookCount: number;
    rangeStr: string;
    fromBarcode?: string;
    toBarcode?: string;
  }[];
}

export interface AutoArrangeResult {
  batchId: string;
  booksToUpdate: Book[];
  almarisCreated: Almari[];
  linksCreated: AlmariGroup[];
  preview: {
    totalBooksProcessed: number;
    totalBooksPlaced: number;
    totalBooksSkipped: number;
    almarisSummary: AutoArrangePreviewAlmari[];
  };
}

export class AlmariService {
  private static groupsCache: BookGroup[] | null = null;
  private static almarisCache: Almari[] | null = null;
  private static almariGroupsCache: AlmariGroup[] | null = null;
  private static almariShelvesCache: AlmariShelf[] | null = null;
  private static almariPlanCache: AlmariPlanEntry[] | null = null;
  private static historyCache: BookLocationHistory[] | null = null;

  private static readonly FACTORY_RESET_EMPTY_KEY = 'ulm_factory_reset_empty_v1';
  private static readonly ALT_GROUPS_KEY = 'ulm_book_groups_v1';

  private static isFactoryResetEmpty(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(this.FACTORY_RESET_EMPTY_KEY) === 'true';
    } catch {
      return false;
    }
  }

  // --- GROUPS ---
  static getGroups(): BookGroup[] {
    if (this.groupsCache !== null) return this.groupsCache;
    const isFactoryEmpty = this.isFactoryResetEmpty();
    try {
      const raw =
        localStorage.getItem(STORAGE_KEYS.GROUPS) ??
        localStorage.getItem(this.ALT_GROUPS_KEY);
      // If the key exists (even as "[]"), NEVER auto-reseed defaults!
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.groupsCache = parsed;
          return this.groupsCache;
        }
      }
    } catch {}
    if (isFactoryEmpty) {
      this.groupsCache = [];
      return [];
    }
    this.groupsCache = [...INITIAL_BOOK_GROUPS];
    this.saveGroups(this.groupsCache);
    return this.groupsCache;
  }

  static saveGroups(groups: BookGroup[]): void {
    this.groupsCache = groups;
    try {
      const serialized = JSON.stringify(groups);
      localStorage.setItem(STORAGE_KEYS.GROUPS, serialized);
      localStorage.setItem(this.ALT_GROUPS_KEY, serialized);
    } catch {}
  }

  /**
   * Manual user-triggered action to load the default institutional book groups.
   * Never invoked automatically during factory reset or empty-state loads.
   */
  static loadDefaultGroups(): BookGroup[] {
    const defaults = [...INITIAL_BOOK_GROUPS];
    this.saveGroups(defaults);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ulm-library-data-changed'));
    }
    return defaults;
  }

  static addGroup(group: Omit<BookGroup, 'id'>): BookGroup {
    const groups = [...this.getGroups()];
    const id = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newGroup: BookGroup = { ...group, id };
    groups.push(newGroup);
    this.saveGroups(groups);
    return newGroup;
  }

  static updateGroup(id: string, updates: Partial<BookGroup>): void {
    const groups = this.getGroups().map(g => (g.id === id ? { ...g, ...updates, updated_at: new Date().toISOString() } : g));
    this.saveGroups(groups);
  }

  static deleteGroup(id: string): void {
    const groups = this.getGroups().filter(g => g.id !== id);
    this.saveGroups(groups);
    // Remove links in almari_groups
    const links = this.getAlmariGroups().filter(l => l.group_id !== id);
    this.saveAlmariGroups(links);
  }

  // --- ALMARIS (Persistent Cupboard Registry — strictly honors [] and factory-reset empty state) ---
  private static readonly ALMARI_STORAGE_KEY_V2 = 'ulm_almaris_registry_v2';
  private static readonly LEGACY_SEEDED_ALMARI_IDS = new Set([
    'alm-01',
    'alm-02',
    'alm-03',
    'alm-04',
    'alm-05',
    'alm-06',
    'alm-07',
  ]);

  private static readonly DEFAULT_IH_ALMARI: Almari = {
    id: 'alm-ih-01',
    code: 'IH',
    name_en: 'Institutional Holdings & Main Stack',
    name_ur: 'ادارہ جاتی ذخیرہ کتب',
    shelf_count: 5,
    books_per_shelf: 25,
    approx_capacity: 125,
    location: 'Main Hall • Ground Floor',
    location_note: 'Main Hall • Ground Floor',
    is_active: true,
    created_at: new Date().toISOString(),
  };

  static getAlmaris(): Almari[] {
    if (this.almarisCache !== null) return this.almarisCache;
    const isFactoryEmpty = this.isFactoryResetEmpty();
    try {
      const rawV2 = localStorage.getItem(this.ALMARI_STORAGE_KEY_V2);
      const rawV1 = localStorage.getItem(STORAGE_KEYS.ALMARIS);
      const raw = rawV2 ?? rawV1;
      // If the key exists (even as "[]"), NEVER auto-reseed defaults!
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (a: Almari) => !this.LEGACY_SEEDED_ALMARI_IDS.has(a.id) && a.is_active !== false
          );
          this.almarisCache = valid.map((a) => this.ensureAlmariShelves(a));
          try {
            const serialized = JSON.stringify(this.almarisCache);
            localStorage.setItem(this.ALMARI_STORAGE_KEY_V2, serialized);
            localStorage.setItem(STORAGE_KEYS.ALMARIS, serialized);
          } catch {}
          return this.almarisCache;
        }
      }
    } catch {}

    if (isFactoryEmpty) {
      this.almarisCache = [];
      return [];
    }

    const initialList = [this.DEFAULT_IH_ALMARI].map((a) => this.ensureAlmariShelves(a));
    this.saveAlmaris(initialList);
    return initialList;
  }

  static resetCaches(): void {
    this.groupsCache = null;
    this.almarisCache = null;
    this.almariGroupsCache = null;
    this.almariShelvesCache = null;
    this.almariPlanCache = null;
    this.historyCache = null;
  }

  /**
   * Explicitly wipes Book Groups, Almaris, links, shelf capacities, and placements to strictly 0
   * and sets the factory-reset empty guard so defaults are never re-seeded automatically.
   */
  static clearAllToZero(): void {
    this.groupsCache = [];
    this.almarisCache = [];
    this.almariGroupsCache = [];
    this.almariShelvesCache = [];
    this.historyCache = [];
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(this.FACTORY_RESET_EMPTY_KEY, 'true');
        localStorage.setItem(this.ALMARI_STORAGE_KEY_V2, '[]');
        localStorage.setItem(STORAGE_KEYS.ALMARIS, '[]');
        localStorage.setItem(STORAGE_KEYS.GROUPS, '[]');
        localStorage.setItem(this.ALT_GROUPS_KEY, '[]');
        localStorage.setItem(STORAGE_KEYS.ALMARI_GROUPS, '[]');
        localStorage.setItem(STORAGE_KEYS.ALMARI_SHELVES, '[]');
        localStorage.setItem(STORAGE_KEYS.LOCATION_HISTORY, '[]');
        localStorage.setItem(this.MASTER_PLACEMENTS_KEY, '{}');
        localStorage.setItem(this.SHELF_CAPACITIES_KEY, '{}');
        localStorage.removeItem('ulm_active_almari_id_v3');
      } catch {}
    }
  }

  static saveAlmaris(almaris: Almari[]): void {
    const normalized = almaris.map(a =>
      this.ensureAlmariShelves({
        ...a,
        approx_capacity: a.approx_capacity || ((a.shelf_count || 5) * (a.books_per_shelf || 25)),
        location_note: a.location_note || a.location || 'Main Hall • Ground Floor',
        location: a.location || a.location_note || 'Main Hall • Ground Floor',
      })
    );
    this.almarisCache = normalized;
    try {
      localStorage.setItem(this.ALMARI_STORAGE_KEY_V2, JSON.stringify(normalized));
      localStorage.setItem(STORAGE_KEYS.ALMARIS, JSON.stringify(normalized));
    } catch {}
  }

  static saveAlmari(almariData: Omit<Almari, 'id'> & { id?: string }): Almari {
    const current = [...this.getAlmaris()];
    const newAlmari: Almari = this.ensureAlmariShelves({
      ...almariData,
      id: almariData.id || `almari_${Date.now()}`,
      location: almariData.location || almariData.location_note || 'Main Hall • Ground Floor',
      location_note: almariData.location_note || almariData.location || 'Main Hall • Ground Floor',
      approx_capacity: almariData.approx_capacity || ((almariData.shelf_count || 5) * (almariData.books_per_shelf || 25)),
      created_at: almariData.created_at || new Date().toISOString(),
    });
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(this.FACTORY_RESET_EMPTY_KEY);
      } catch {}
    }
    const existsIdx = current.findIndex(a => a.id === newAlmari.id || a.code.toUpperCase() === newAlmari.code.toUpperCase());
    if (existsIdx >= 0) {
      current[existsIdx] = { ...current[existsIdx], ...newAlmari, id: current[existsIdx].id };
      this.saveAlmaris(current);
      return current[existsIdx];
    } else {
      current.push(newAlmari);
      this.saveAlmaris(current);
      return newAlmari;
    }
  }

  static addAlmari(almari: Omit<Almari, 'id'>, groupIds: string[] = []): Almari {
    const newAlmari = this.saveAlmari(almari);
    const id = newAlmari.id;

    if (groupIds.length > 0) {
      const links = this.getAlmariGroups();
      groupIds.forEach(gid => {
        links.push({
          id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          almari_id: id,
          group_id: gid,
        });
      });
      this.saveAlmariGroups(links);
    }
    return newAlmari;
  }

  static updateAlmari(id: string, updates: Partial<Almari>, groupIds?: string[]): void {
    const almaris = this.getAlmaris().map(a => {
      if (a.id !== id) return a;
      // If user is editing the name directly, lock the name
      const nameLocked = updates.name_en !== undefined && updates.name_en !== a.name_en ? true : a.name_locked;
      const updated = { ...a, ...updates, name_locked: nameLocked, updated_at: new Date().toISOString() };
      return this.ensureAlmariShelves(updated);
    });
    this.saveAlmaris(almaris);

    if (groupIds !== undefined) {
      const otherLinks = this.getAlmariGroups().filter(l => l.almari_id !== id);
      const newLinks = groupIds.map(gid => ({
        id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        almari_id: id,
        group_id: gid,
      }));
      this.saveAlmariGroups([...otherLinks, ...newLinks]);
    }
  }

  static deleteAlmari(id: string): void {
    const existing = this.getAlmaris();
    const target = existing.find(a => a.id === id);
    const targetCodeUpper = target?.code ? target.code.toUpperCase() : '';
    const almaris = existing.filter(a => a.id !== id);
    this.saveAlmaris(almaris);
    const links = this.getAlmariGroups().filter(l => l.almari_id !== id);
    this.saveAlmariGroups(links);

    if (typeof window !== 'undefined') {
      try {
        // Purge deleted cupboard entries from master placements map via
        // saveMasterPlacements so both IndexedDB and in-memory cache stay synchronized.
        const placements = this.getMasterPlacements();
        let changed = false;
        for (const key of Object.keys(placements)) {
          const entry = placements[key];
          if (
            entry &&
            (entry.almari_id === id ||
              (targetCodeUpper && String(entry.almari_code || '').toUpperCase() === targetCodeUpper))
          ) {
            delete placements[key];
            changed = true;
          }
        }
        if (changed) {
          this.saveMasterPlacements(placements);
        }
      } catch {}

      try {
        // Purge shelf capacities for deleted cupboard
        const rawCaps = localStorage.getItem(this.SHELF_CAPACITIES_KEY);
        if (rawCaps) {
          const parsedCaps = JSON.parse(rawCaps);
          if (parsedCaps && typeof parsedCaps === 'object') {
            let capChanged = false;
            for (const k of Object.keys(parsedCaps)) {
              if (k.startsWith(`${id}::`)) {
                delete parsedCaps[k];
                capChanged = true;
              }
            }
            if (capChanged) {
              localStorage.setItem(this.SHELF_CAPACITIES_KEY, JSON.stringify(parsedCaps));
            }
          }
        }
      } catch {}
    }
  }

  /**
   * Soft delete an Almari in one transaction:
   * 1. Marks the almari inactive (is_active: false)
   * 2. Removes capacity (almaris filtering ignores inactive)
   * 3. Either moves its books to targetAlmariId or unassigns them (almari_id: null, shelf_no: null)
   * 4. Logs BookLocationHistory for each moved book under batchId
   * 5. Writes LibraryStorage history entry with batch_id
   */
  static softDeleteAlmari(
    almariId: string,
    action: 'move' | 'unassign',
    targetAlmariId?: string,
    allBooks: Book[] = LibraryStorage.getBooks()
  ): {
    success: boolean;
    batchId: string;
    deletedAlmari: Almari;
    affectedBooksCount: number;
    updatedBooks: Book[];
    message: string;
  } {
    const almaris = this.getAlmaris();
    const targetAlmari = almaris.find(a => a.id === almariId);
    if (!targetAlmari) {
      return {
        success: false,
        batchId: '',
        deletedAlmari: {} as Almari,
        affectedBooksCount: 0,
        updatedBooks: allBooks,
        message: 'Almari not found.',
      };
    }

    const batchId = `alm-del-${almariId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();

    // 1. Soft delete almari (mark inactive)
    const updatedAlmaris = almaris.map(a =>
      a.id === almariId ? { ...a, is_active: false, updated_at: nowIso } : a
    );
    this.saveAlmaris(updatedAlmaris);

    // 2. Prepare destination details if moving
    const destAlm = targetAlmariId ? almaris.find(a => a.id === targetAlmariId && a.is_active) : null;
    const destCode = destAlm ? destAlm.code : '';

    // 3. Update books and record location history
    let affectedCount = 0;
    const historyEntries: BookLocationHistory[] = [];
    const fromLocationStr = `${targetAlmari.code}, Cupboard Stacks`;

    const updatedBooks = allBooks.map(b => {
      if (b.almari_id === almariId) {
        affectedCount++;
        const prevLocation = b.shelf_no ? `${targetAlmari.code}, Shelf ${b.shelf_no}` : fromLocationStr;
        
        let newAlmariId: string | null = null;
        let newShelfNo: number | null = null;
        let toLocation = 'Unassigned (No almari)';

        if (action === 'move' && destAlm) {
          newAlmariId = destAlm.id;
          newShelfNo = 1;
          toLocation = `${destCode}, Shelf 1`;
        }

        historyEntries.push({
          id: `lh-${Date.now()}-${affectedCount}-${Math.random().toString(36).slice(2, 6)}`,
          book_id: b.id,
          from: prevLocation,
          to: toLocation,
          moved_at: nowIso,
          reason: `Almari ${targetAlmari.code} deleted (${action === 'move' ? `moved to ${destCode}` : 'unassigned'})`,
          batch_id: batchId,
        });

        return {
          ...b,
          almari_id: newAlmariId,
          shelf_no: newShelfNo,
          updated_at: nowIso,
        };
      }
      return b;
    });

    // 4. Save location history
    if (historyEntries.length > 0) {
      const existingHistory = this.getLocationHistory();
      this.historyCache = [...historyEntries, ...existingHistory];
      try {
        localStorage.setItem(STORAGE_KEYS.LOCATION_HISTORY, JSON.stringify(this.historyCache));
      } catch (_) {
        // Quota safety
      }
    }

    // 5. Save updated books
    LibraryStorage.saveBooks(updatedBooks);

    // 6. Log system history in LibraryStorage
    LibraryStorage.logHistory({
      action: 'ALMARI_DELETED',
      description: `Deleted almari "${targetAlmari.name_en}" (${targetAlmari.code}) - ${affectedCount} books ${action === 'move' && destAlm ? `moved to ${destCode}` : 'left unassigned'}. Batch: ${batchId}`,
      barcode: targetAlmari.code,
      book_id: batchId,
      user: 'Librarian-Admin',
    });

    const msg = action === 'move' && destAlm
      ? `Almari "${targetAlmari.code}" deleted. ${affectedCount} books moved to ${destAlm.code}.`
      : `Almari "${targetAlmari.code}" deleted. ${affectedCount} books left unassigned.`;

    return {
      success: true,
      batchId,
      deletedAlmari: targetAlmari,
      affectedBooksCount: affectedCount,
      updatedBooks,
      message: msg,
    };
  }

  /**
   * Undo an Almari deletion batch:
   * Restores the almari (is_active: true), restores every affected book's previous almari_id and shelf_no,
   * cleans the batch history, and logs the restoration.
   */
  static undoAlmariDeletion(
    batchId: string,
    allBooks: Book[] = LibraryStorage.getBooks()
  ): {
    success: boolean;
    restoredAlmari: Almari | null;
    restoredBooksCount: number;
    updatedBooks: Book[];
    message: string;
  } {
    const history = this.getLocationHistory();
    const batchHistory = history.filter(h => h.batch_id === batchId);

    // Extract target almari id from batchId if present
    const idMatch = batchId.match(/^alm-del-(.+?)-\d+-[a-z0-9]+$/);
    const targetAlmariId = idMatch ? idMatch[1] : null;

    // Find the deleted almari code from history or system logs
    const sysLogs = LibraryStorage.getHistory();
    const sysLog = sysLogs.find((l: any) => l.book_id === batchId || l.description?.includes(batchId));

    // Try finding the almari by id, code or previous location
    const almaris = this.getAlmaris();
    let targetAlmariCode: string | null = sysLog?.barcode || null;

    if (!targetAlmariCode && batchHistory.length > 0) {
      const match = batchHistory[0].from.match(/A-\d+/i);
      if (match) targetAlmariCode = match[0].toUpperCase();
    }

    const foundAlmari = almaris.find(a =>
      (targetAlmariId && a.id === targetAlmariId) ||
      (targetAlmariCode && a.code.toUpperCase() === targetAlmariCode.toUpperCase())
    );

    // Restore the almari if found
    let restoredAlm: Almari | null = null;
    if (foundAlmari) {
      restoredAlm = { ...foundAlmari, is_active: true, updated_at: new Date().toISOString() };
      const updatedAlmaris = almaris.map(a => (a.id === foundAlmari.id ? restoredAlm! : a));
      this.saveAlmaris(updatedAlmaris);
    }

    // Restore books' previous placement
    const updatedBooks = [...allBooks];
    let restoredCount = 0;

    for (const h of batchHistory) {
      const idx = updatedBooks.findIndex(b => b.id === h.book_id);
      if (idx !== -1) {
        if (h.from === 'Unassigned (No almari)' || h.from === 'Unassigned') {
          updatedBooks[idx] = { ...updatedBooks[idx], almari_id: null, shelf_no: null };
        } else {
          const codeMatch = h.from.match(/A-\d+/i);
          const shelfMatch = h.from.match(/Shelf\s+(\d+)/i);
          const matchedAlm = restoredAlm || (codeMatch
            ? this.getAlmaris().find(a => a.code.toUpperCase() === codeMatch[0].toUpperCase())
            : null);

          updatedBooks[idx] = {
            ...updatedBooks[idx],
            almari_id: matchedAlm ? matchedAlm.id : null,
            shelf_no: shelfMatch ? parseInt(shelfMatch[1], 10) : 1,
          };
        }
        restoredCount++;
      }
    }

    // Save restored books
    LibraryStorage.saveBooks(updatedBooks);

    // Remove undone entries from location history
    const remainingHistory = history.filter(h => h.batch_id !== batchId);
    this.historyCache = remainingHistory;
    try {
      localStorage.setItem(STORAGE_KEYS.LOCATION_HISTORY, JSON.stringify(remainingHistory));
    } catch {}

    // Log undo action
    LibraryStorage.logHistory({
      action: 'ALMARI_RESTORED',
      description: `Undid deletion for Almari "${restoredAlm?.name_en || targetAlmariCode || ''}" (${targetAlmariCode || restoredAlm?.code || ''}). Restored ${restoredCount} books to previous locations.`,
      barcode: targetAlmariCode || restoredAlm?.code || 'N/A',
      book_id: batchId,
      user: 'Librarian-Admin',
    });

    const almLabel = restoredAlm ? `${restoredAlm.name_en} (${restoredAlm.code})` : (targetAlmariCode || 'Almari');
    return {
      success: true,
      restoredAlmari: restoredAlm,
      restoredBooksCount: restoredCount,
      updatedBooks,
      message: `Restored ${almLabel} and reverted ${restoredCount} book placements.`,
    };
  }

  // --- ALMARI SHELVES & CAPACITY ---
  static ensureAlmariShelves(almari: Almari): Almari {
    const count = Math.max(
      1,
      Number(almari.shelf_count) ||
        (Array.isArray(almari.shelves) && almari.shelves.length > 0 ? almari.shelves.length : 5)
    );
    const capMap = this.getShelfCapacities();
    const hydratedShelves: AlmariShelf[] = [];
    for (let s = 1; s <= count; s++) {
      hydratedShelves.push({
        almari_id: almari.id,
        shelf_no: s,
        capacity: this.getShelfCapacity(almari, s, capMap),
      });
    }
    return { ...almari, shelf_count: count, shelves: hydratedShelves };
  }

  static getShelvesForAlmari(almariId: string): AlmariShelf[] {
    const almari = this.getAlmaris().find(a => a.id === almariId);
    if (!almari) return [];
    return this.ensureAlmariShelves(almari).shelves || [];
  }

  static setAlmariCapacity(almariId: string, totalCapacity: number, shelfCount?: number): AlmariShelf[] {
    const almaris = this.getAlmaris();
    const almari = almaris.find(a => a.id === almariId);
    if (!almari) return [];

    const numShelves = Math.max(1, shelfCount || almari.shelf_count || 5);
    const baseCap = Math.max(1, Math.floor(totalCapacity / numShelves));
    let remainder = Math.max(0, totalCapacity - baseCap * numShelves);

    const newShelves: AlmariShelf[] = [];
    const capMap = { ...this.getShelfCapacities() };
    for (let s = 1; s <= numShelves; s++) {
      const cap = Math.max(1, Math.min(200, baseCap + (remainder > 0 ? 1 : 0)));
      if (remainder > 0) remainder--;
      newShelves.push({
        almari_id: almariId,
        shelf_no: s,
        capacity: cap,
      });
      capMap[`${almari.id}::shelf-${s}`] = cap;
      delete capMap[`${almari.id}::${s}`];
    }

    const totalSum = newShelves.reduce((acc, sh) => acc + sh.capacity, 0);
    almari.shelf_count = numShelves;
    almari.books_per_shelf = baseCap;
    almari.approx_capacity = totalSum;
    almari.shelves = newShelves;
    this.saveAlmaris(almaris);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(this.SHELF_CAPACITIES_KEY, JSON.stringify(capMap));
      } catch {}
      window.dispatchEvent(
        new CustomEvent('ulm-almari-capacity-sync', {
          detail: { almariId: almari.id, totalCapacity: totalSum },
        })
      );
    }
    return newShelves;
  }

  static getAlmariTotalCapacity(almari: Almari, capacitiesMap?: Record<string, number>): number {
    const shelfCount = Math.max(
      1,
      Number(almari.shelf_count) ||
        (Array.isArray(almari.shelves) && almari.shelves.length > 0 ? almari.shelves.length : 5)
    );
    const map = capacitiesMap || this.getShelfCapacities();
    let total = 0;
    for (let s = 1; s <= shelfCount; s++) {
      total += this.getShelfCapacity(almari, s, map);
    }
    return total;
  }

  // --- ALMARI PLAN MANAGEMENT ---
  static getAlmariPlan(): AlmariPlanEntry[] {
    if (this.almariPlanCache) return this.almariPlanCache;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ALMARI_PLAN);
      if (raw) {
        this.almariPlanCache = JSON.parse(raw);
        return this.almariPlanCache!;
      }
    } catch {}
    this.almariPlanCache = [...DEFAULT_ALMARI_PLAN];
    this.saveAlmariPlan(this.almariPlanCache);
    return this.almariPlanCache;
  }

  static saveAlmariPlan(plan: AlmariPlanEntry[]): void {
    this.almariPlanCache = plan;
    try {
      localStorage.setItem(STORAGE_KEYS.ALMARI_PLAN, JSON.stringify(plan));
    } catch {}
  }

  static resetAlmariPlanToDefault(): AlmariPlanEntry[] {
    this.almariPlanCache = [...DEFAULT_ALMARI_PLAN];
    this.saveAlmariPlan(this.almariPlanCache);
    return this.almariPlanCache;
  }

  // --- RANGE UTILITIES ---
  /**
   * Extracts integer accession number inside barcode (e.g. ULM-00020 -> 20, ACC-00150 -> 150)
   */
  static extractAccessionNumber(barcodeOrAccession: string | null | undefined): number | null {
    if (!barcodeOrAccession) return null;
    const str = String(barcodeOrAccession).trim();
    // If it's a 10 or 13-digit standard ISBN barcode starting with 978 or 979,
    // it's an ISBN barcode, not an accession sequence number (which are typically 1 to 999999)
    const digitsOnly = str.replace(/[-\s]/g, '');
    if (/^(978|979)\d{9,10}$/.test(digitsOnly) || digitsOnly.length > 9) {
      return null;
    }
    const match = str.match(/\d+/);
    if (!match) return null;
    const num = parseInt(match[0], 10);
    if (isNaN(num) || num > 9999999 || num < 0) return null;
    return num;
  }

  static formatBarcodeWithPrefix(num: number, prefix = 'ULM'): string {
    return `${prefix}-${String(num).padStart(5, '0')}`;
  }

  /**
   * Computes continuous range, min/max numbers, and gap numbers for a set of books
   */
  static computeShelfRange(books: Book[], capacity = 30): {
    rangeStr: string;
    fromBarcode: string;
    toBarcode: string;
    minNum: number | null;
    maxNum: number | null;
    count: number;
    capacity: number;
    gaps: number[];
    isContinuous: boolean;
  } {
    const count = books.length;
    if (count === 0) {
      return {
        rangeStr: 'Empty',
        fromBarcode: '',
        toBarcode: '',
        minNum: null,
        maxNum: null,
        count: 0,
        capacity,
        gaps: [],
        isContinuous: true,
      };
    }

    const numsWithBook: { num: number; barcode: string }[] = [];
    for (const b of books) {
      const num = this.extractAccessionNumber(b.barcode) ?? this.extractAccessionNumber(b.accession_no);
      if (num !== null) {
        numsWithBook.push({ num, barcode: b.barcode || this.formatBarcodeWithPrefix(num) });
      }
    }

    if (numsWithBook.length === 0) {
      const fromBarcode = books[0]?.barcode || '';
      const toBarcode = books[books.length - 1]?.barcode || fromBarcode;
      const rangeStr = fromBarcode
        ? (fromBarcode === toBarcode ? fromBarcode : `${fromBarcode} - ${toBarcode}`)
        : `${count} books (unindexed)`;
      return {
        rangeStr,
        fromBarcode,
        toBarcode,
        minNum: null,
        maxNum: null,
        count,
        capacity,
        gaps: [],
        isContinuous: true,
      };
    }

    numsWithBook.sort((a, b) => a.num - b.num);
    const minNum = numsWithBook[0].num;
    const maxNum = numsWithBook[numsWithBook.length - 1].num;
    const fromBarcode = numsWithBook[0].barcode;
    const toBarcode = numsWithBook[numsWithBook.length - 1].barcode;

    const span = maxNum - minNum;
    const gaps: number[] = [];
    let isContinuous = false;

    // Safety check: only calculate specific gap numbers if the span is reasonable (<= 500)
    // to prevent RangeError: Invalid array length and browser freeze when accession numbers
    // are disparate or large numbers.
    const MAX_GAP_SPAN = 500;
    const MAX_GAPS_COLLECTED = 50;

    if (span >= 0 && span <= MAX_GAP_SPAN) {
      const numSet = new Set(numsWithBook.map(n => n.num));
      for (let i = minNum; i <= maxNum; i++) {
        if (!numSet.has(i)) {
          gaps.push(i);
          if (gaps.length >= MAX_GAPS_COLLECTED) {
            break;
          }
        }
      }
      isContinuous = (gaps.length === 0 && span === numsWithBook.length - 1);
    } else {
      isContinuous = false;
    }

    const rangeStr = fromBarcode === toBarcode ? fromBarcode : `${fromBarcode} - ${toBarcode}`;
    return {
      rangeStr,
      fromBarcode,
      toBarcode,
      minNum,
      maxNum,
      count,
      capacity,
      gaps,
      isContinuous,
    };
  }

  /**
   * Finds where missing gap numbers are located in the library
   */
  static findGapsInfo(
    gaps: number[],
    allBooks: Book[],
    almarisMap: Map<string, Almari>
  ): { gapNum: number; barcode: string; locationText: string }[] {
    const results: { gapNum: number; barcode: string; locationText: string }[] = [];
    const prefix = 'ULM';

    // Map all books by their accession number
    const bookByNum = new Map<number, Book>();
    for (const b of allBooks) {
      const n = this.extractAccessionNumber(b.barcode) ?? this.extractAccessionNumber(b.accession_no);
      if (n !== null) bookByNum.set(n, b);
    }

    for (const g of gaps) {
      const bc = this.formatBarcodeWithPrefix(g, prefix);
      const found = bookByNum.get(g);
      let loc = 'Not cataloged';
      if (found) {
        if (found.almari_id) {
          const alm = almarisMap.get(found.almari_id);
          const almName = alm ? `${alm.name_en} (${alm.code})` : found.almari_id;
          loc = `In ${almName}, Shelf ${found.shelf_no || 1}`;
        } else {
          loc = 'Cataloged (Unassigned to Almari)';
        }
      }
      results.push({ gapNum: g, barcode: bc, locationText: loc });
    }
    return results;
  }

  /**
   * Live Range Preview for Add/Edit Almari
   */
  static previewRangeAssignment(
    allBooks: Book[],
    fromBarcode: string,
    toBarcode: string,
    targetAlmariId?: string,
    targetGroupIds?: string[]
  ): {
    foundBooks: Book[];
    missingNumbers: number[];
    booksAlreadyInOtherAlmari: Book[];
    booksInAnotherGroup: Book[];
    minNum: number;
    maxNum: number;
    totalExpected: number;
  } {
    const minNum = this.extractAccessionNumber(fromBarcode) || 1;
    const maxNum = this.extractAccessionNumber(toBarcode) || minNum;
    const actualMin = Math.min(minNum, maxNum);
    const actualMax = Math.max(minNum, maxNum);
    const totalExpected = actualMax - actualMin + 1;

    // Index all books by parsed number
    const bookByNum = new Map<number, Book>();
    for (const b of allBooks) {
      if (!b.is_active) continue;
      const n = this.extractAccessionNumber(b.barcode) ?? this.extractAccessionNumber(b.accession_no);
      if (n !== null) bookByNum.set(n, b);
    }

    const foundBooks: Book[] = [];
    const missingNumbers: number[] = [];
    const booksAlreadyInOtherAlmari: Book[] = [];
    const booksInAnotherGroup: Book[] = [];
    const targetGroupSet = new Set(targetGroupIds || []);

    const span = actualMax - actualMin;
    if (span >= 0 && span <= 2000) {
      for (let i = actualMin; i <= actualMax; i++) {
        const b = bookByNum.get(i);
        if (b) {
          foundBooks.push(b);
          if (b.almari_id && b.almari_id !== targetAlmariId) {
            booksAlreadyInOtherAlmari.push(b);
          }
          if (targetGroupSet.size > 0 && b.group_id && !targetGroupSet.has(b.group_id)) {
            booksInAnotherGroup.push(b);
          }
        } else {
          if (missingNumbers.length < 100) {
            missingNumbers.push(i);
          }
        }
      }
    } else {
      for (const [n, b] of bookByNum.entries()) {
        if (n >= actualMin && n <= actualMax) {
          foundBooks.push(b);
          if (b.almari_id && b.almari_id !== targetAlmariId) {
            booksAlreadyInOtherAlmari.push(b);
          }
          if (targetGroupSet.size > 0 && b.group_id && !targetGroupSet.has(b.group_id)) {
            booksInAnotherGroup.push(b);
          }
        }
      }
      foundBooks.sort((a, b) => {
        const na = AlmariService.extractAccessionNumber(a.barcode) ?? 0;
        const nb = AlmariService.extractAccessionNumber(b.barcode) ?? 0;
        return na - nb;
      });
    }

    return {
      foundBooks,
      missingNumbers,
      booksAlreadyInOtherAlmari,
      booksInAnotherGroup,
      minNum: actualMin,
      maxNum: actualMax,
      totalExpected,
    };
  }

  /**
   * Distributes books across shelves based on each shelf's capacity
   */
  static fillShelvesByCapacity(
    booksToPlace: Book[],
    almari: Almari,
    shelves: AlmariShelf[],
    orderBy: 'barcode_series' | 'call_number' | 'title' | 'author' = 'barcode_series'
  ): {
    updatedBooks: Book[];
    shelfDistribution: {
      shelf_no: number;
      capacity: number;
      books: Book[];
      rangeStr: string;
    }[];
    overCapacityCount: number;
  } {
    // Sort books according to requested order
    const sorted = [...booksToPlace].sort((a, b) => {
      if (orderBy === 'barcode_series') {
        const numA = AlmariService.extractAccessionNumber(a.barcode) || 0;
        const numB = AlmariService.extractAccessionNumber(b.barcode) || 0;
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

    const activeShelves = [...shelves].sort((a, b) => a.shelf_no - b.shelf_no);
    const shelfDistribution: {
      shelf_no: number;
      capacity: number;
      books: Book[];
      rangeStr: string;
    }[] = [];

    const updatedBooks: Book[] = [];
    let bookIndex = 0;

    for (const sh of activeShelves) {
      const cap = sh.capacity || 30;
      const slice = sorted.slice(bookIndex, bookIndex + cap);
      bookIndex += slice.length;

      const shelfBooks = slice.map(b => ({
        ...b,
        almari_id: almari.id,
        shelf_no: sh.shelf_no,
      }));
      updatedBooks.push(...shelfBooks);

      const range = this.computeShelfRange(shelfBooks, cap);
      shelfDistribution.push({
        shelf_no: sh.shelf_no,
        capacity: cap,
        books: shelfBooks,
        rangeStr: range.rangeStr,
      });
    }

    const overCapacityCount = Math.max(0, sorted.length - bookIndex);

    // If over capacity, remaining books can be assigned to last shelf or left unassigned
    if (overCapacityCount > 0 && activeShelves.length > 0) {
      const lastShelf = activeShelves[activeShelves.length - 1];
      const overflowSlice = sorted.slice(bookIndex).map(b => ({
        ...b,
        almari_id: almari.id,
        shelf_no: lastShelf.shelf_no,
      }));
      updatedBooks.push(...overflowSlice);
    }

    return { updatedBooks, shelfDistribution, overCapacityCount };
  }

  // --- UNIFIED AUTO-ARRANGE ENGINE ---
  /**
   * ONE universal auto-arrange function used by Almari view button, new book placement,
   * and the staged Excel import pipeline.
   */
  static autoArrangeBooks(
    allBooks: Book[],
    options: AutoArrangeOptions = {}
  ): AutoArrangeResult {
    const scope = options.scope || 'unassigned';
    const freeSpace = (options.freeSpacePercent ?? 20) / 100;
    const order = options.order || 'barcode_series';
    const mode = options.mode || 'full';
    const batchId = options.batchId || `auto-arr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const roundNo = options.roundNo || 1;

    const almaris = [...this.getAlmaris()];
    const groups = [...this.getGroups()];
    const plan = [...this.getAlmariPlan()];
    const almariGroups = [...this.getAlmariGroups()];

    // Build plan lookup by group name
    const planByGroupName = new Map<string, AlmariPlanEntry>();
    for (const p of plan) {
      for (const gn of p.group_names_en) {
        planByGroupName.set(gn.toLowerCase(), p);
      }
    }

    // Determine target books according to scope
    let targetBooks: Book[] = [];
    if (scope === 'unassigned') {
      targetBooks = allBooks.filter(b => b.is_active && (!b.almari_id || !b.shelf_no));
    } else if (scope === 'except_manual') {
      targetBooks = allBooks.filter(b => b.is_active && (!b.almari_id || b.shelf === 'auto' || !b.shelf));
    } else {
      targetBooks = allBooks.filter(b => b.is_active);
    }

    // Group target books by Plan Entry
    const booksByPlanKey = new Map<string, Book[]>();
    const unmappedBooks: Book[] = [];

    for (const b of targetBooks) {
      let grp: BookGroup | null = null;
      if (b.group_id) {
        grp = groups.find(g => g.id === b.group_id) || null;
      }
      if (!grp) {
        grp = this.suggestGroup(b);
      }

      if (grp) {
        const planEntry = planByGroupName.get(grp.name_en.toLowerCase()) || plan.find(p => p.key === 'other');
        const key = planEntry ? planEntry.key : 'other';
        if (!booksByPlanKey.has(key)) booksByPlanKey.set(key, []);
        booksByPlanKey.get(key)!.push({ ...b, group_id: grp.id });
      } else {
        unmappedBooks.push(b);
      }
    }

    const booksToUpdate: Book[] = [];
    const almarisCreated: Almari[] = [];
    const linksCreated: AlmariGroup[] = [];
    const almarisSummary: AutoArrangePreviewAlmari[] = [];

    // Current max code index
    let nextCodeIndex = almaris.length + 1;

    for (const p of plan) {
      const planBooks = booksByPlanKey.get(p.key) || [];
      if (planBooks.length === 0) continue;

      // Sort plan books
      planBooks.sort((a, b) => {
        if (order === 'barcode_series') {
          const numA = this.extractAccessionNumber(a.barcode) || 0;
          const numB = this.extractAccessionNumber(b.barcode) || 0;
          return numA - numB;
        }
        if (order === 'call_number') {
          return (a.dewey_call_number || '').localeCompare(b.dewey_call_number || '');
        }
        return (a.book_name || '').localeCompare(b.book_name || '');
      });

      // Find existing active almaris associated with this plan
      let existingPlanAlmaris = almaris.filter(a => a.is_active && a.plan_key === p.key);
      if (existingPlanAlmaris.length === 0) {
        // Fallback: match by name prefix
        existingPlanAlmaris = almaris.filter(a => a.is_active && a.name_en.startsWith(p.name_en));
      }

      // Calculate effective capacity per shelf with free space buffer
      const defaultShelves = p.default_shelves || 6;
      const defaultCapPerShelf = p.default_capacity_per_shelf || 30;
      // e.g. 30 * (1 - 0.2) = 24 books per shelf target
      const targetPerShelf = Math.max(1, Math.floor(defaultCapPerShelf * (1 - freeSpace)));

      let bookCursor = 0;
      let almariSeq = existingPlanAlmaris.length;

      // Fill existing almaris first
      for (const existingAlm of existingPlanAlmaris) {
        if (bookCursor >= planBooks.length) break;
        const ensured = this.ensureAlmariShelves(existingAlm);
        const shelves = ensured.shelves || [];
        const shelfSummaries = [];

        for (const sh of shelves) {
          if (bookCursor >= planBooks.length) break;
          const shelfEffectiveCap = Math.max(1, Math.floor((sh.capacity || defaultCapPerShelf) * (1 - freeSpace)));

          // Count already placed books on this shelf if mode is incremental
          const alreadyOnShelf = mode === 'incremental'
            ? allBooks.filter(b => b.almari_id === existingAlm.id && b.shelf_no === sh.shelf_no && !targetBooks.some(tb => tb.id === b.id)).length
            : 0;

          const availableSlots = Math.max(0, shelfEffectiveCap - alreadyOnShelf);
          if (availableSlots <= 0) continue;

          const toTake = planBooks.slice(bookCursor, bookCursor + availableSlots);
          bookCursor += toTake.length;

          for (const b of toTake) {
            booksToUpdate.push({
              ...b,
              almari_id: existingAlm.id,
              shelf_no: sh.shelf_no,
            });
          }

          const shelfRange = this.computeShelfRange(toTake, sh.capacity);
          shelfSummaries.push({
            shelf_no: sh.shelf_no,
            capacity: sh.capacity,
            bookCount: toTake.length + alreadyOnShelf,
            rangeStr: shelfRange.rangeStr,
            fromBarcode: shelfRange.fromBarcode,
            toBarcode: shelfRange.toBarcode,
          });
        }

        almarisSummary.push({
          almariId: existingAlm.id,
          code: existingAlm.code,
          name_en: existingAlm.name_en,
          name_ur: existingAlm.name_ur,
          isNew: false,
          totalShelves: existingAlm.shelf_count,
          totalCapacity: this.getAlmariTotalCapacity(existingAlm),
          booksAssignedCount: shelfSummaries.reduce((acc, s) => acc + s.bookCount, 0),
          shelves: shelfSummaries,
        });
      }

      // If more books remain, CREATE new numbered almaris
      while (bookCursor < planBooks.length) {
        almariSeq++;
        const almNumber = almariSeq;
        const code = `A-${String(nextCodeIndex).padStart(2, '0')}`;
        nextCodeIndex++;

        // English name: "Computer Books 1", "Computer Books 2" (or "Computer Books" if only 1)
        const name_en = almNumber === 1 && planBooks.length <= defaultShelves * targetPerShelf
          ? `${p.name_en}`
          : `${p.name_en} ${almNumber}`;

        // Urdu name: "کمپیوٹر کی کتب ۱"
        const name_ur = almNumber === 1 && planBooks.length <= defaultShelves * targetPerShelf
          ? `${p.name_ur}`
          : `${p.name_ur} ${toUrduDigits(almNumber)}`;

        const newAlmId = `alm-auto-${Date.now()}-${nextCodeIndex}`;
        const newShelves: AlmariShelf[] = [];
        for (let s = 1; s <= defaultShelves; s++) {
          newShelves.push({
            almari_id: newAlmId,
            shelf_no: s,
            capacity: defaultCapPerShelf,
          });
        }

        const newAlmari: Almari = {
          id: newAlmId,
          code,
          name_en,
          name_ur,
          shelf_count: defaultShelves,
          books_per_shelf: defaultCapPerShelf,
          notes: `Auto-arranged collection for ${p.name_en}`,
          is_active: true,
          auto_created: true,
          plan_key: p.key,
          shelves: newShelves,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        almarisCreated.push(newAlmari);
        almaris.push(newAlmari);

        // Link with plan's groups
        for (const gn of p.group_names_en) {
          const matchedGrp = groups.find(g => g.name_en.toLowerCase() === gn.toLowerCase());
          if (matchedGrp) {
            linksCreated.push({
              id: `ag-auto-${Date.now()}-${linksCreated.length}`,
              almari_id: newAlmId,
              group_id: matchedGrp.id,
            });
          }
        }

        const shelfSummaries = [];
        for (const sh of newShelves) {
          if (bookCursor >= planBooks.length) break;
          const toTake = planBooks.slice(bookCursor, bookCursor + targetPerShelf);
          bookCursor += toTake.length;

          for (const b of toTake) {
            booksToUpdate.push({
              ...b,
              almari_id: newAlmId,
              shelf_no: sh.shelf_no,
            });
          }

          const shelfRange = this.computeShelfRange(toTake, sh.capacity);
          shelfSummaries.push({
            shelf_no: sh.shelf_no,
            capacity: sh.capacity,
            bookCount: toTake.length,
            rangeStr: shelfRange.rangeStr,
            fromBarcode: shelfRange.fromBarcode,
            toBarcode: shelfRange.toBarcode,
          });
        }

        almarisSummary.push({
          almariId: newAlmId,
          code,
          name_en,
          name_ur,
          isNew: true,
          totalShelves: defaultShelves,
          totalCapacity: defaultShelves * defaultCapPerShelf,
          booksAssignedCount: shelfSummaries.reduce((acc, s) => acc + s.bookCount, 0),
          shelves: shelfSummaries,
        });
      }
    }

    // If preview only, return without mutating storage
    if (options.previewOnly) {
      return {
        batchId,
        booksToUpdate,
        almarisCreated,
        linksCreated,
        preview: {
          totalBooksProcessed: targetBooks.length,
          totalBooksPlaced: booksToUpdate.length,
          totalBooksSkipped: unmappedBooks.length,
          almarisSummary,
        },
      };
    }

    // Persist new almaris and links if created
    if (almarisCreated.length > 0) {
      this.saveAlmaris([...this.getAlmaris(), ...almarisCreated]);
    }
    if (linksCreated.length > 0) {
      this.saveAlmariGroups([...this.getAlmariGroups(), ...linksCreated]);
    }

    // Record movement history with batch_id and round_no
    const historyEntries: BookLocationHistory[] = [];
    const now = new Date().toISOString();
    for (const b of booksToUpdate) {
      const prevBook = allBooks.find(ob => ob.id === b.id);
      const fromText = prevBook && prevBook.almari_id
        ? `${almaris.find(a => a.id === prevBook.almari_id)?.code || prevBook.almari_id}, Shelf ${prevBook.shelf_no || 1}`
        : 'Unassigned';
      const toAlm = almaris.find(a => a.id === b.almari_id);
      const toText = `${toAlm?.code || b.almari_id}, Shelf ${b.shelf_no || 1}`;

      historyEntries.push({
        id: `lh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        book_id: b.id,
        from: fromText,
        to: toText,
        moved_at: now,
        reason: 'Auto-arrange books',
        batch_id: batchId,
        round_no: roundNo,
      });
    }

    if (historyEntries.length > 0) {
      const curHistory = this.getLocationHistory();
      const mergedHistory = [...historyEntries, ...curHistory];
      this.historyCache = mergedHistory;
      try {
        localStorage.setItem(STORAGE_KEYS.LOCATION_HISTORY, JSON.stringify(mergedHistory));
      } catch (_) {}
    }

    return {
      batchId,
      booksToUpdate,
      almarisCreated,
      linksCreated,
      preview: {
        totalBooksProcessed: targetBooks.length,
        totalBooksPlaced: booksToUpdate.length,
        totalBooksSkipped: unmappedBooks.length,
        almarisSummary,
      },
    };
  }

  /**
   * Undoes all location changes performed under a batchId
   */
  static undoLocationBatch(batchId: string, allBooks: Book[]): { updatedBooks: Book[]; undoneCount: number; message: string } {
    const history = this.getLocationHistory();
    const batchHistory = history.filter(h => h.batch_id === batchId);
    if (batchHistory.length === 0) {
      return { updatedBooks: allBooks, undoneCount: 0, message: 'No location moves found for this batch.' };
    }

    const almaris = this.getAlmaris();
    const updatedBooks = [...allBooks];
    let undoneCount = 0;

    for (const h of batchHistory) {
      const idx = updatedBooks.findIndex(b => b.id === h.book_id);
      if (idx !== -1) {
        if (h.from === 'Unassigned') {
          updatedBooks[idx] = { ...updatedBooks[idx], almari_id: null, shelf_no: null };
        } else {
          // Parse "A-01, Shelf 2"
          const codeMatch = h.from.match(/A-\d+/i);
          const shelfMatch = h.from.match(/Shelf\s+(\d+)/i);
          const matchedAlm = codeMatch ? almaris.find(a => a.code.toUpperCase() === codeMatch[0].toUpperCase()) : null;
          updatedBooks[idx] = {
            ...updatedBooks[idx],
            almari_id: matchedAlm ? matchedAlm.id : null,
            shelf_no: shelfMatch ? parseInt(shelfMatch[1], 10) : 1,
          };
        }
        undoneCount++;
      }
    }

    // Clean batch from history
    const remainingHistory = history.filter(h => h.batch_id !== batchId);
    this.historyCache = remainingHistory;
    try {
      localStorage.setItem(STORAGE_KEYS.LOCATION_HISTORY, JSON.stringify(remainingHistory));
    } catch {}

    return { updatedBooks, undoneCount, message: `Reverted ${undoneCount} book placements.` };
  }

  /**
   * Automatic placement for a newly added book
   */
  static autoPlaceNewBook(
    book: Book,
    allBooks: Book[]
  ): { placedBook: Book; message: string; needsRebalance: boolean } {
    const grp = book.group_id ? this.getGroups().find(g => g.id === book.group_id) : this.suggestGroup(book);
    const groupId = grp ? grp.id : null;

    if (!groupId) {
      return { placedBook: book, message: 'No matching group found. Book placed in unassigned stacks.', needsRebalance: false };
    }

    const suggestion = this.suggestAlmariAndShelf(groupId, allBooks);
    if (!suggestion) {
      // Run auto-arrange in incremental mode to create the almari
      const autoRes = this.autoArrangeBooks([{ ...book, group_id: groupId }], { mode: 'incremental', scope: 'unassigned' });
      if (autoRes.booksToUpdate.length > 0) {
        const placed = autoRes.booksToUpdate[0];
        const alm = this.getAlmaris().find(a => a.id === placed.almari_id);
        return {
          placedBook: placed,
          message: `Placed in ${alm?.name_en || 'Stacks'} - ${alm?.code || 'A-01'}, Shelf ${placed.shelf_no || 1}`,
          needsRebalance: false,
        };
      }
      return { placedBook: { ...book, group_id: groupId }, message: `Assigned group ${grp?.name_en}, waiting for almari space.`, needsRebalance: true };
    }

    const placedBook: Book = {
      ...book,
      group_id: groupId,
      almari_id: suggestion.almari.id,
      shelf_no: suggestion.shelf_no,
    };

    // Check if shelf is full
    const booksOnShelf = allBooks.filter(b => b.almari_id === suggestion.almari.id && b.shelf_no === suggestion.shelf_no).length;
    const shelfCap = suggestion.almari.books_per_shelf || 30;
    const needsRebalance = booksOnShelf >= shelfCap;

    return {
      placedBook,
      message: `Placed in ${suggestion.almari.name_en} - ${suggestion.almari.code}, Shelf ${suggestion.shelf_no}`,
      needsRebalance,
    };
  }

  // --- ALMARI_GROUPS (Many-to-Many) ---
  static getAlmariGroups(): AlmariGroup[] {
    if (this.almariGroupsCache !== null) return this.almariGroupsCache;
    const isFactoryEmpty = this.isFactoryResetEmpty();
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ALMARI_GROUPS);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.almariGroupsCache = parsed;
          return this.almariGroupsCache;
        }
      }
    } catch {}
    if (isFactoryEmpty) {
      this.almariGroupsCache = [];
      return [];
    }
    this.almariGroupsCache = [...INITIAL_ALMARI_GROUPS];
    this.saveAlmariGroups(this.almariGroupsCache);
    return this.almariGroupsCache;
  }

  static saveAlmariGroups(links: AlmariGroup[]): void {
    this.almariGroupsCache = links;
    try {
      localStorage.setItem(STORAGE_KEYS.ALMARI_GROUPS, JSON.stringify(links));
    } catch {}
  }

  static getGroupsForAlmari(almariId: string): BookGroup[] {
    const links = this.getAlmariGroups().filter(l => l.almari_id === almariId);
    const groupIds = new Set(links.map(l => l.group_id));
    return this.getGroups().filter(g => groupIds.has(g.id));
  }

  static getAlmarisForGroup(groupId: string): Almari[] {
    const links = this.getAlmariGroups().filter(l => l.group_id === groupId);
    const almariIds = new Set(links.map(l => l.almari_id));
    return this.getAlmaris().filter(a => almariIds.has(a.id));
  }

  // --- LOCATION HISTORY ---
  static getLocationHistory(): BookLocationHistory[] {
    if (this.historyCache) return this.historyCache;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LOCATION_HISTORY);
      if (raw) {
        this.historyCache = JSON.parse(raw);
        return this.historyCache!;
      }
    } catch {}
    this.historyCache = [];
    return this.historyCache;
  }

  static recordMove(entry: Omit<BookLocationHistory, 'id' | 'moved_at'>): void {
    this.recordMovesBatch([entry]);
  }

  /**
   * Batched move history persistence — avoids O(N) JSON.stringify + localStorage.setItem
   * inside bulk assignment loops.
   */
  static recordMovesBatch(entries: Array<Omit<BookLocationHistory, 'id' | 'moved_at'>>): void {
    if (!entries || entries.length === 0) return;
    const list = this.getLocationHistory();
    const nowIso = new Date().toISOString();
    const baseTs = Date.now();
    const newEntries: BookLocationHistory[] = entries.map((entry, idx) => ({
      ...entry,
      id: `lh-${baseTs}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      moved_at: nowIso,
    }));
    const merged = [...newEntries.reverse(), ...list].slice(0, 5000);
    this.historyCache = merged;
    try {
      localStorage.setItem(STORAGE_KEYS.LOCATION_HISTORY, JSON.stringify(this.historyCache));
    } catch (_) {}
  }

  static getHistoryForBook(bookId: string): BookLocationHistory[] {
    return this.getLocationHistory().filter(h => h.book_id === bookId);
  }

  // --- AUTO-SUGGESTION ENGINE ---
  static suggestGroup(book: { category?: string; language?: string; book_name?: string }): BookGroup | null {
    const groups = this.getGroups().filter(g => g.is_active).sort((a, b) => a.sort_order - b.sort_order);
    const lang = (book.language || '').trim().toLowerCase();
    const cat = (book.category || '').trim().toLowerCase();

    for (const grp of groups) {
      if (grp.match_language && grp.match_language.trim().toLowerCase() === lang) {
        return grp;
      }
      if (grp.match_category && grp.match_category.trim().toLowerCase() === cat) {
        return grp;
      }
    }

    for (const grp of groups) {
      if (grp.match_language) {
        const ml = grp.match_language.toLowerCase();
        if (lang.includes(ml) || cat.includes(ml)) return grp;
      }
    }

    for (const grp of groups) {
      if (grp.match_category) {
        const mc = grp.match_category.toLowerCase();
        if (cat.includes(mc)) return grp;
      }
    }

    const other = groups.find(g => g.name_en === 'Other') || groups.find(g => g.name_en === 'General Reference');
    return other || groups[0] || null;
  }

  static suggestAlmariAndShelf(groupId: string, allBooks: Book[]): { almari: Almari; shelf_no: number } | null {
    const candidateAlmaris = this.getAlmarisForGroup(groupId).filter(a => a.is_active);
    if (candidateAlmaris.length === 0) return null;

    const shelfCounts: Record<string, number> = {};
    for (const b of allBooks) {
      if (b.almari_id && b.shelf_no) {
        const key = `${b.almari_id}:${b.shelf_no}`;
        shelfCounts[key] = (shelfCounts[key] || 0) + 1;
      }
    }

    for (const alm of candidateAlmaris) {
      const ensured = this.ensureAlmariShelves(alm);
      const shelves = ensured.shelves || [];
      for (const sh of shelves) {
        const cap = sh.capacity || 30;
        const key = `${alm.id}:${sh.shelf_no}`;
        const count = shelfCounts[key] || 0;
        if (count < cap) {
          return { almari: alm, shelf_no: sh.shelf_no };
        }
      }
    }

    const firstAlm = candidateAlmaris[0];
    return { almari: firstAlm, shelf_no: 1 };
  }

  static createAlmarisFromGroups(): Almari[] {
    const res = this.autoArrangeBooks([], { mode: 'full', scope: 'unassigned' });
    return this.getAlmaris();
  }

  // --- SAFE MIGRATION HELPER ---
  static migrateBooksWithGroupsAndAlmaris(books: Book[]): { migrated: Book[]; changesCount: number } {
    const groups = this.getGroups();
    const almaris = this.getAlmaris();
    let changesCount = 0;

    const migrated = books.map(book => {
      let changed = false;
      let group_id = book.group_id;
      let almari_id = book.almari_id;
      let shelf_no = book.shelf_no;

      if (!group_id) {
        const suggested = this.suggestGroup(book);
        if (suggested) {
          group_id = suggested.id;
          changed = true;
        }
      }

      if (!almari_id && book.shelf) {
        const shelfStr = book.shelf.toUpperCase();
        const matchedAlm = almaris.find(a => shelfStr.includes(a.code.toUpperCase()));
        if (matchedAlm) {
          almari_id = matchedAlm.id;
          shelf_no = 1;
          changed = true;
        }
      }

      if (changed) {
        changesCount++;
        return {
          ...book,
          group_id: group_id || null,
          almari_id: almari_id || null,
          shelf_no: shelf_no || null,
        };
      }
      return book;
    });

    return { migrated, changesCount };
  }

  // ============================================================================
  // CENTRALIZED SINGLE-SOURCE-OF-TRUTH PLACEMENT, CAPACITY & RECONCILIATION ENGINE
  // ============================================================================

  static readonly MASTER_PLACEMENTS_KEY = 'ulm_almari_placements_master_v3';
  static readonly SHELF_CAPACITIES_KEY = 'ulm_shelf_capacities_v3';

  private static masterPlacementsCache: Record<
    string,
    {
      almari_id: string;
      almari_code: string;
      almari_name?: string;
      shelf_no: number;
      placement_locked?: boolean;
      updated_at?: string;
    }
  > | null = null;

  static async hydratePlacementsFromIndexedDb(): Promise<
    Record<
      string,
      {
        almari_id: string;
        almari_code: string;
        almari_name?: string;
        shelf_no: number;
        placement_locked?: boolean;
        updated_at?: string;
      }
    >
  > {
    if (typeof window === 'undefined') return {};
    try {
      const idbMap = await idbGet<Record<string, any>>('almari_placements_master_v3');
      if (idbMap && typeof idbMap === 'object' && Object.keys(idbMap).length > 0) {
        this.masterPlacementsCache = idbMap;
        return idbMap;
      }
    } catch {
      // fallback to localStorage below
    }
    const localMap = this.getMasterPlacements();
    if (Object.keys(localMap).length > 0) {
      void idbSet('almari_placements_master_v3', localMap).catch(() => {});
    }
    return localMap;
  }

  static clearMasterPlacementsCache(): void {
    this.masterPlacementsCache = {};
    void idbSet('almari_placements_master_v3', {}).catch(() => {});
  }

  static getMasterPlacements(): Record<
    string,
    {
      almari_id: string;
      almari_code: string;
      almari_name?: string;
      shelf_no: number;
      placement_locked?: boolean;
      updated_at?: string;
    }
  > {
    if (typeof window === 'undefined') return {};
    if (this.masterPlacementsCache !== null) {
      return this.masterPlacementsCache;
    }
    try {
      const raw = localStorage.getItem(this.MASTER_PLACEMENTS_KEY);
      if (!raw) {
        this.masterPlacementsCache = {};
        return {};
      }
      const parsed = JSON.parse(raw);
      const valid = parsed && typeof parsed === 'object' ? parsed : {};
      this.masterPlacementsCache = valid;
      return valid;
    } catch {
      return {};
    }
  }

  static saveMasterPlacements(
    map: Record<
      string,
      {
        almari_id: string;
        almari_code: string;
        almari_name?: string;
        shelf_no: number;
        placement_locked?: boolean;
        updated_at?: string;
      }
    >
  ): void {
    if (typeof window === 'undefined') return;
    this.masterPlacementsCache = map;
    void idbSet('almari_placements_master_v3', map).catch((err) => {
      console.warn('[AlmariService] Failed to persist master placements to IndexedDB:', err);
    });
    const entryCount = Object.keys(map).length;
    if (entryCount <= 2000) {
      try {
        localStorage.setItem(this.MASTER_PLACEMENTS_KEY, JSON.stringify(map));
      } catch (err) {
        console.warn('[AlmariService] LocalStorage quota reached for placements (stored safely in IndexedDB):', err);
      }
    } else {
      try {
        localStorage.removeItem(this.MASTER_PLACEMENTS_KEY);
      } catch {
        // ignore
      }
    }
  }

  static getShelfCapacities(): Record<string, number> {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(this.SHELF_CAPACITIES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  static getSavedShelfCapacities(): Record<string, number> {
    return this.getShelfCapacities();
  }

  static getShelfCapacity(
    almari: Almari,
    shelfNo: number,
    capacitiesMap?: Record<string, number>
  ): number {
    const map = capacitiesMap || this.getShelfCapacities();
    const canonicalKey = `${almari.id}::shelf-${shelfNo}`;
    const legacyKey = `${almari.id}::${shelfNo}`;
    const dashKey = `${almari.id}-${shelfNo}`;
    const codeShelfKey = almari.code ? `${almari.code}::shelf-${shelfNo}` : '';
    const codeDashKey = almari.code ? `${almari.code}-${shelfNo}` : '';

    const stored =
      map[canonicalKey] ??
      map[legacyKey] ??
      map[dashKey] ??
      (codeShelfKey ? map[codeShelfKey] : undefined) ??
      (codeDashKey ? map[codeDashKey] : undefined);

    if (stored !== undefined && Number.isFinite(Number(stored)) && Number(stored) > 0) {
      return Math.max(1, Math.min(200, Math.round(Number(stored))));
    }

    if (Array.isArray(almari.shelves)) {
      const shelfEntry = almari.shelves.find((sh) => Number(sh.shelf_no) === shelfNo);
      if (shelfEntry && Number.isFinite(Number(shelfEntry.capacity)) && Number(shelfEntry.capacity) > 0) {
        return Math.max(1, Math.min(200, Math.round(Number(shelfEntry.capacity))));
      }
    }

    if (almari.books_per_shelf && Number.isFinite(Number(almari.books_per_shelf)) && Number(almari.books_per_shelf) > 0) {
      return Math.max(1, Math.min(200, Math.round(Number(almari.books_per_shelf))));
    }

    const shelfCount = Math.max(1, Number(almari.shelf_count) || 5);
    const perShelf = Math.round((almari.approx_capacity || 120) / shelfCount);
    return Math.max(1, Math.min(200, perShelf || 24));
  }

  static setShelfCapacity(
    almari: Almari,
    shelfNo: number,
    value: number
  ): Record<string, number> {
    const clamped = Math.max(1, Math.min(200, Math.round(Number(value) || 24)));
    const current = this.getShelfCapacities();
    const canonicalKey = `${almari.id}::shelf-${shelfNo}`;
    const legacyKey = `${almari.id}::${shelfNo}`;
    const dashKey = `${almari.id}-${shelfNo}`;
    const updated: Record<string, number> = {
      ...current,
      [canonicalKey]: clamped,
    };
    if (legacyKey in updated) delete updated[legacyKey];
    if (dashKey in updated) delete updated[dashKey];

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(this.SHELF_CAPACITIES_KEY, JSON.stringify(updated));
      } catch {}
    }

    // Keep ulm_almaris_registry_v2 approx_capacity & per-shelf array in sync so every screen agrees
    try {
      const almaris = this.getAlmaris();
      const idx = almaris.findIndex((a) => a.id === almari.id);
      if (idx !== -1) {
        const target = almaris[idx];
        const shelfCount = Math.max(1, Number(target.shelf_count) || 5);
        const syncedShelves: AlmariShelf[] = [];
        let totalCap = 0;
        for (let s = 1; s <= shelfCount; s++) {
          const cap = this.getShelfCapacity(target, s, updated);
          totalCap += cap;
          syncedShelves.push({
            almari_id: target.id,
            shelf_no: s,
            capacity: cap,
          });
        }
        almaris[idx] = {
          ...target,
          approx_capacity: totalCap,
          shelves: syncedShelves,
          updated_at: new Date().toISOString(),
        };
        this.saveAlmaris(almaris);
      }
    } catch {}

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ulm-almari-capacity-sync', {
          detail: { almariId: almari.id, shelfNo, capacity: clamped },
        })
      );
    }

    return updated;
  }

  /**
   * Computes live physical occupancy per Almari and per (Almari, Shelf) merging
   * `allBooks` with `ulm_almari_placements_master_v3`, optionally excluding a set of
   * book IDs/barcodes (such as the books currently selected for bulk relocation).
   */
  static getLiveShelfOccupancyMap(
    allBooks: Book[],
    almarisInput?: Almari[],
    excludeBookIds?: Set<string>
  ): {
    byAlmari: Map<string, number>;
    byAlmariShelf: Map<string, number>;
  } {
    const almaris = almarisInput || this.getAlmaris();
    const almariById = new Map<string, Almari>();
    const almariByCode = new Map<string, Almari>();
    for (const a of almaris) {
      if (a.id) almariById.set(a.id, a);
      if (a.code) almariByCode.set(a.code.toUpperCase(), a);
    }

    const masterPlacements = this.getMasterPlacements();
    const byAlmari = new Map<string, number>();
    const byAlmariShelf = new Map<string, number>();
    const seenBookIds = new Set<string>();

    for (let i = 0; i < allBooks.length; i++) {
      const b = allBooks[i];
      if (!b || b.is_active === false) continue;

      const idKey = b.id ? String(b.id).trim() : '';
      const bcKey = b.barcode ? String(b.barcode).trim() : '';
      const dedupeKey = idKey || (bcKey ? `bc::${bcKey}` : '');
      if (dedupeKey) {
        if (seenBookIds.has(dedupeKey)) continue;
        seenBookIds.add(dedupeKey);
      }

      if (excludeBookIds && ((idKey && excludeBookIds.has(idKey)) || (bcKey && excludeBookIds.has(bcKey)))) {
        continue;
      }

      const override =
        (idKey && masterPlacements[idKey]) ||
        (bcKey && masterPlacements[bcKey]) ||
        null;

      const rawAlmariId = override?.almari_id ?? (b.almari_id ? String(b.almari_id).trim() : '');
      const rawAlmariCode =
        override?.almari_code ??
        (b.almari_code ? String(b.almari_code).trim() : '') ??
        (b.cupboard ? String(b.cupboard).trim() : '');
      const rawShelfNo = override ? Number(override.shelf_no) || 0 : Number(b.shelf_no) || 0;

      const matched =
        (rawAlmariId && almariById.get(rawAlmariId)) ||
        (rawAlmariCode && almariByCode.get(rawAlmariCode.toUpperCase())) ||
        (b.cupboard && almariByCode.get(String(b.cupboard).toUpperCase())) ||
        null;

      if (!matched) continue;
      const maxShelves = Math.max(1, Number(matched.shelf_count) || 5);
      if (rawShelfNo < 1 || rawShelfNo > maxShelves) continue;

      byAlmari.set(matched.id, (byAlmari.get(matched.id) || 0) + 1);
      const shelfKey = `${matched.id}::${rawShelfNo}`;
      byAlmariShelf.set(shelfKey, (byAlmariShelf.get(shelfKey) || 0) + 1);
    }

    return { byAlmari, byAlmariShelf };
  }

  /**
   * Resolve a single book copy's canonical active placement (checking masterPlacements first,
   * then book fields). Returns null if the book is currently unassigned or points to an invalid shelf.
   */
  static resolveExistingBookPlacement(
    book: Book,
    almarisInput?: Almari[],
    masterPlacementsInput?: Record<string, any>
  ): {
    almari: Almari;
    shelfNo: number;
  } | null {
    if (!book) return null;
    const almaris = almarisInput || this.getAlmaris();
    const placements = masterPlacementsInput || this.getMasterPlacements();

    const bookId = book.id ? String(book.id).trim() : '';
    const bookBarcode = book.barcode ? String(book.barcode).trim() : '';
    const override =
      (bookId && placements[bookId]) ||
      (bookBarcode && placements[bookBarcode]) ||
      null;

    const rawAlmariId = override?.almari_id ?? (book.almari_id ? String(book.almari_id).trim() : '');
    const rawAlmariCode =
      override?.almari_code ??
      (book.almari_code ? String(book.almari_code).trim() : '') ??
      (book.cupboard ? String(book.cupboard).trim() : '');
    const rawShelfNo = override ? Number(override.shelf_no) || 0 : Number(book.shelf_no) || 0;

    if (rawShelfNo < 1) return null;

    const matchedAlmari =
      (rawAlmariId && almaris.find((a) => a.id === rawAlmariId)) ||
      (rawAlmariCode &&
        almaris.find((a) => a.code.toUpperCase() === rawAlmariCode.toUpperCase())) ||
      (book.cupboard &&
        almaris.find((a) => a.code.toUpperCase() === String(book.cupboard).toUpperCase())) ||
      null;

    if (!matchedAlmari) return null;
    const maxShelves = Math.max(1, Number(matchedAlmari.shelf_count) || 5);
    if (rawShelfNo > maxShelves) return null;

    return { almari: matchedAlmari, shelfNo: rawShelfNo };
  }

  /**
   * Single Source of Truth for assigning ONE physical book copy to an Almari & Shelf.
   * Enforces Strict Single-Cupboard Uniqueness:
   * - If already on the exact same (almariId, shelfNo), returns ALREADY_IN_SAME_SHELF.
   * - If already placed in another cupboard/shelf and `options?.allowMove !== true`,
   *   blocks duplicate placement and returns ALREADY_IN_ANOTHER_CUPBOARD with existing coordinates.
   * - When `options?.allowMove === true`, atomically clears the old placement keys before writing the new one.
   */
  static assignBookPlacement(
    book: Book,
    almariId: string,
    shelfNo: number,
    allBooks?: Book[],
    options?: { allowMove?: boolean }
  ): {
    ok: boolean;
    success: boolean;
    code: 'OK' | 'ALREADY_IN_SAME_SHELF' | 'ALREADY_IN_ANOTHER_CUPBOARD' | 'NOT_FOUND';
    message: string;
    existingAlmariId?: string;
    existingAlmariCode?: string;
    existingAlmariName?: string;
    existingShelfNo?: number;
    movedFrom?: {
      almariId: string;
      almariCode: string;
      almariName: string;
      shelfNo: number;
    };
    updatedBook?: Book;
    updatedBooks: Book[];
    targetAlmari?: Almari;
    shelfNo: number;
    masterPlacements: Record<string, any>;
  } {
    const almaris = this.getAlmaris();
    const cleanTargetId = String(almariId || '').trim();
    const targetAlmari = almaris.find(
      (a) =>
        a.id === cleanTargetId ||
        a.code.toUpperCase() === cleanTargetId.toUpperCase()
    );

    const sourceBooks =
      Array.isArray(allBooks) && allBooks.length > 0 ? allBooks : LibraryStorage.getBooks();
    const currentPlacements = this.getMasterPlacements();

    if (!targetAlmari) {
      return {
        ok: false,
        success: false,
        code: 'NOT_FOUND',
        message: 'Target Almari cupboard not found.',
        updatedBooks: sourceBooks,
        shelfNo: 0,
        masterPlacements: currentPlacements,
      };
    }

    const maxShelves = Math.max(1, targetAlmari.shelf_count || 5);
    const clampedShelfNo = Math.max(1, Math.min(maxShelves, Math.round(Number(shelfNo) || 1)));
    const nowIso = new Date().toISOString();

    const bookId = book.id ? String(book.id).trim() : '';
    const bookBarcode = book.barcode ? String(book.barcode).trim() : '';

    // Resolve canonical existing placement across masterPlacements + canonical book array
    const canonicalBook =
      sourceBooks.find(
        (b) =>
          (bookId && b.id && String(b.id).trim() === bookId) ||
          (!bookId && bookBarcode && b.barcode && String(b.barcode).trim() === bookBarcode)
      ) || book;
    const existing = this.resolveExistingBookPlacement(canonicalBook, almaris, currentPlacements);

    if (existing) {
      if (existing.almari.id === targetAlmari.id && existing.shelfNo === clampedShelfNo) {
        return {
          ok: false,
          success: false,
          code: 'ALREADY_IN_SAME_SHELF',
          existingAlmariId: existing.almari.id,
          existingAlmariCode: existing.almari.code,
          existingAlmariName: existing.almari.name_en,
          existingShelfNo: existing.shelfNo,
          message: `"${book.book_name}" is already placed in ${existing.almari.code} · Shelf ${existing.shelfNo}.`,
          updatedBooks: sourceBooks,
          targetAlmari,
          shelfNo: clampedShelfNo,
          masterPlacements: currentPlacements,
        };
      }

      if (!options?.allowMove) {
        return {
          ok: false,
          success: false,
          code: 'ALREADY_IN_ANOTHER_CUPBOARD',
          existingAlmariId: existing.almari.id,
          existingAlmariCode: existing.almari.code,
          existingAlmariName: existing.almari.name_en,
          existingShelfNo: existing.shelfNo,
          message: `"${book.book_name}" is already placed in ${existing.almari.code} (${existing.almari.name_en}) · Shelf ${existing.shelfNo}. Confirm a move to relocate it.`,
          updatedBooks: sourceBooks,
          targetAlmari,
          shelfNo: clampedShelfNo,
          masterPlacements: currentPlacements,
        };
      }
    }

    // 1. Atomically detach any old placement entries for this exact copy, then write the new placement
    const nextPlacements = { ...currentPlacements };
    if (bookId && bookId in nextPlacements) delete nextPlacements[bookId];
    if (bookBarcode && bookBarcode in nextPlacements) delete nextPlacements[bookBarcode];

    const entry = {
      almari_id: targetAlmari.id,
      almari_code: targetAlmari.code,
      almari_name: targetAlmari.name_en,
      shelf_no: clampedShelfNo,
      placement_locked: true,
      updated_at: nowIso,
    };
    if (bookId) nextPlacements[bookId] = entry;
    if (bookBarcode) nextPlacements[bookBarcode] = entry;
    this.saveMasterPlacements(nextPlacements);

    // 2. Build updated single-copy record
    const updatedBook: Book = {
      ...canonicalBook,
      almari_id: targetAlmari.id,
      almari_code: targetAlmari.code,
      almari_name: targetAlmari.name_en,
      cupboard: targetAlmari.code,
      shelf_no: clampedShelfNo,
      shelf: `${targetAlmari.code} · Shelf ${clampedShelfNo}`,
      row: `Shelf ${clampedShelfNo}`,
      section: targetAlmari.name_en,
      placement_locked: true,
      location_source: 'manual',
      updated_at: nowIso,
    };

    // 3. Mutate ONLY this exact copy in master books array (never sibling copies)
    let matched = false;
    const updatedBooks = sourceBooks.map((b) => {
      if (matched) return b;
      const bId = b.id ? String(b.id).trim() : '';
      const bBc = b.barcode ? String(b.barcode).trim() : '';
      const isExactCopy = bookId
        ? bId === bookId
        : bookBarcode !== '' && bBc === bookBarcode;
      if (isExactCopy) {
        matched = true;
        return {
          ...b,
          almari_id: targetAlmari.id,
          almari_code: targetAlmari.code,
          almari_name: targetAlmari.name_en,
          cupboard: targetAlmari.code,
          shelf_no: clampedShelfNo,
          shelf: `${targetAlmari.code} · Shelf ${clampedShelfNo}`,
          row: `Shelf ${clampedShelfNo}`,
          section: targetAlmari.name_en,
          placement_locked: true,
          location_source: 'manual' as const,
          updated_at: nowIso,
        };
      }
      return b;
    });

    // 4. Record location history
    this.recordMove({
      book_id: bookId || bookBarcode,
      from: existing ? `${existing.almari.code}, Shelf ${existing.shelfNo}` : 'Unassigned',
      to: `${targetAlmari.code}, Shelf ${clampedShelfNo}`,
      reason: existing ? 'Relocated between shelves/cupboards' : 'Manual shelf placement',
    });

    // 5. Persist asynchronously to IndexedDB & dispatch 'ulm-library-sync'
    LibraryStorage.saveBooks(updatedBooks);
    LibraryStorage.syncBookWithStorageEngine(updatedBook);

    const movedFrom = existing
      ? {
          almariId: existing.almari.id,
          almariCode: existing.almari.code,
          almariName: existing.almari.name_en,
          shelfNo: existing.shelfNo,
        }
      : undefined;

    return {
      ok: true,
      success: true,
      code: 'OK',
      movedFrom,
      message: movedFrom
        ? `Moved "${book.book_name}" from ${movedFrom.almariCode} · Shelf ${movedFrom.shelfNo} → ${targetAlmari.code} · Shelf ${clampedShelfNo} (removed from previous cupboard)`
        : `Placed "${book.book_name}" in ${targetAlmari.code} (${targetAlmari.name_en}) • Shelf ${clampedShelfNo}`,
      updatedBook,
      updatedBooks,
      targetAlmari,
      shelfNo: clampedShelfNo,
      masterPlacements: nextPlacements,
    };
  }

  /**
   * Batch placement for multiple copies in a single O(N) pass and ONE storage write.
   * Enforces Strict Single-Cupboard Uniqueness when `options?.allowMove !== true`.
   */
  static assignBooksPlacementBatch(
    booksToAssign: Book[],
    almariId: string,
    shelfNo: number,
    allBooks?: Book[],
    options?: { allowMove?: boolean }
  ): {
    ok: boolean;
    success: boolean;
    code: 'OK' | 'ALREADY_IN_SAME_SHELF' | 'ALREADY_IN_ANOTHER_CUPBOARD' | 'NOT_FOUND';
    message: string;
    placedCount: number;
    movedCount: number;
    conflicts?: Array<{
      bookId: string;
      bookName: string;
      existingAlmariId: string;
      existingAlmariCode: string;
      existingAlmariName: string;
      existingShelfNo: number;
    }>;
    updatedBooks: Book[];
    targetAlmari?: Almari;
    shelfNo: number;
    masterPlacements: Record<string, any>;
  } {
    const sourceBooks =
      Array.isArray(allBooks) && allBooks.length > 0 ? allBooks : LibraryStorage.getBooks();
    const currentPlacements = this.getMasterPlacements();

    if (!Array.isArray(booksToAssign) || booksToAssign.length === 0) {
      return {
        ok: false,
        success: false,
        code: 'NOT_FOUND',
        message: 'No book copies selected for placement.',
        placedCount: 0,
        movedCount: 0,
        updatedBooks: sourceBooks,
        shelfNo: 0,
        masterPlacements: currentPlacements,
      };
    }

    const almaris = this.getAlmaris();
    const cleanTargetId = String(almariId || '').trim();
    const targetAlmari = almaris.find(
      (a) =>
        a.id === cleanTargetId ||
        a.code.toUpperCase() === cleanTargetId.toUpperCase()
    );
    if (!targetAlmari) {
      return {
        ok: false,
        success: false,
        code: 'NOT_FOUND',
        message: 'Target Almari cupboard not found.',
        placedCount: 0,
        movedCount: 0,
        updatedBooks: sourceBooks,
        shelfNo: 0,
        masterPlacements: currentPlacements,
      };
    }

    const maxShelves = Math.max(1, targetAlmari.shelf_count || 5);
    const clampedShelfNo = Math.max(1, Math.min(maxShelves, Math.round(Number(shelfNo) || 1)));
    const nowIso = new Date().toISOString();

    // Check conflicts before mutating anything
    const conflicts: Array<{
      bookId: string;
      bookName: string;
      existingAlmariId: string;
      existingAlmariCode: string;
      existingAlmariName: string;
      existingShelfNo: number;
    }> = [];
    let sameShelfCount = 0;
    let movedCount = 0;

    const validCopies: Book[] = [];
    const seenCopyIds = new Set<string>();
    for (const copy of booksToAssign) {
      const id = copy.id ? String(copy.id).trim() : '';
      const bc = copy.barcode ? String(copy.barcode).trim() : '';
      const dedupeKey = id || (bc ? `bc::${bc}` : '');
      if (dedupeKey) {
        if (seenCopyIds.has(dedupeKey)) continue;
        seenCopyIds.add(dedupeKey);
      }

      const existing = this.resolveExistingBookPlacement(copy, almaris, currentPlacements);
      if (existing) {
        if (existing.almari.id === targetAlmari.id && existing.shelfNo === clampedShelfNo) {
          sameShelfCount++;
          continue;
        }
        if (!options?.allowMove) {
          conflicts.push({
            bookId: id || bc,
            bookName: copy.book_name,
            existingAlmariId: existing.almari.id,
            existingAlmariCode: existing.almari.code,
            existingAlmariName: existing.almari.name_en,
            existingShelfNo: existing.shelfNo,
          });
          continue;
        }
        movedCount++;
      }
      validCopies.push(copy);
    }

    if (conflicts.length > 0 && !options?.allowMove) {
      const first = conflicts[0];
      return {
        ok: false,
        success: false,
        code: 'ALREADY_IN_ANOTHER_CUPBOARD',
        message: `${conflicts.length} selected volume(s) are already placed in another cupboard (e.g. "${first.bookName}" in ${first.existingAlmariCode} · Shelf ${first.existingShelfNo}). Confirm move to relocate.`,
        placedCount: 0,
        movedCount: 0,
        conflicts,
        updatedBooks: sourceBooks,
        targetAlmari,
        shelfNo: clampedShelfNo,
        masterPlacements: currentPlacements,
      };
    }

    if (validCopies.length === 0 && sameShelfCount > 0) {
      return {
        ok: false,
        success: false,
        code: 'ALREADY_IN_SAME_SHELF',
        message: `Selected volume(s) are already on ${targetAlmari.code} · Shelf ${clampedShelfNo}.`,
        placedCount: 0,
        movedCount: 0,
        updatedBooks: sourceBooks,
        targetAlmari,
        shelfNo: clampedShelfNo,
        masterPlacements: currentPlacements,
      };
    }

    const targetIds = new Set<string>();
    const targetBarcodes = new Set<string>();
    const nextPlacements = { ...currentPlacements };
    const entry = {
      almari_id: targetAlmari.id,
      almari_code: targetAlmari.code,
      almari_name: targetAlmari.name_en,
      shelf_no: clampedShelfNo,
      placement_locked: true,
      updated_at: nowIso,
    };

    for (const copy of validCopies) {
      const id = copy.id ? String(copy.id).trim() : '';
      const bc = copy.barcode ? String(copy.barcode).trim() : '';
      if (id) {
        delete nextPlacements[id];
        targetIds.add(id);
        nextPlacements[id] = entry;
      }
      if (bc) {
        delete nextPlacements[bc];
        targetBarcodes.add(bc);
        nextPlacements[bc] = entry;
      }
    }

    this.saveMasterPlacements(nextPlacements);

    let placedCount = 0;
    const updatedBooks = sourceBooks.map((b) => {
      const bId = b.id ? String(b.id).trim() : '';
      const bBc = b.barcode ? String(b.barcode).trim() : '';
      const isMatch = (bId && targetIds.has(bId)) || (!bId && bBc && targetBarcodes.has(bBc));
      if (!isMatch) return b;
      placedCount += 1;
      return {
        ...b,
        almari_id: targetAlmari.id,
        almari_code: targetAlmari.code,
        almari_name: targetAlmari.name_en,
        cupboard: targetAlmari.code,
        shelf_no: clampedShelfNo,
        shelf: `${targetAlmari.code} · Shelf ${clampedShelfNo}`,
        row: `Shelf ${clampedShelfNo}`,
        section: targetAlmari.name_en,
        placement_locked: true,
        location_source: 'manual' as const,
        updated_at: nowIso,
      };
    });

    LibraryStorage.saveBooks(updatedBooks);

    return {
      ok: true,
      success: true,
      code: 'OK',
      message:
        movedCount > 0
          ? `Moved ${movedCount} and placed ${placedCount} cop${placedCount === 1 ? 'y' : 'ies'} in ${targetAlmari.code} (${targetAlmari.name_en}) • Shelf ${clampedShelfNo}`
          : `Placed ${placedCount} cop${placedCount === 1 ? 'y' : 'ies'} in ${targetAlmari.code} (${targetAlmari.name_en}) • Shelf ${clampedShelfNo}`,
      placedCount,
      movedCount,
      updatedBooks,
      targetAlmari,
      shelfNo: clampedShelfNo,
      masterPlacements: nextPlacements,
    };
  }

  /**
   * Single Source of Truth for unassigning ONE physical book copy back to the Unassigned Queue.
   * Strictly isolated per-copy by `book.id` (fallback only to exact unique `book.barcode`).
   */
  static unassignBookPlacement(
    book: Book,
    allBooks?: Book[]
  ): {
    success: boolean;
    message: string;
    updatedBook: Book;
    updatedBooks: Book[];
    masterPlacements: Record<string, any>;
  } {
    const sourceBooks =
      Array.isArray(allBooks) && allBooks.length > 0 ? allBooks : LibraryStorage.getBooks();
    const nowIso = new Date().toISOString();
    const bookId = book.id ? String(book.id).trim() : '';
    const bookBarcode = book.barcode ? String(book.barcode).trim() : '';

    // 1. Remove strictly this copy's keys from ulm_almari_placements_master_v3
    const nextPlacements = { ...this.getMasterPlacements() };
    if (bookId && bookId in nextPlacements) delete nextPlacements[bookId];
    if (bookBarcode && bookBarcode in nextPlacements) delete nextPlacements[bookBarcode];
    this.saveMasterPlacements(nextPlacements);

    const updatedBook: Book = {
      ...book,
      almari_id: '',
      almari_code: '',
      almari_name: '',
      cupboard: '',
      shelf_no: 0,
      shelf: 'Unassigned (No Almari)',
      row: '',
      placement_locked: false,
      location_source: 'manual',
      updated_at: nowIso,
    };

    // 2. Update ONLY this exact copy in master books array
    let matched = false;
    const updatedBooks = sourceBooks.map((b) => {
      if (matched) return b;
      const bId = b.id ? String(b.id).trim() : '';
      const bBc = b.barcode ? String(b.barcode).trim() : '';
      const isExactCopy = bookId
        ? bId === bookId
        : bookBarcode !== '' && bBc === bookBarcode;
      if (isExactCopy) {
        matched = true;
        return {
          ...b,
          almari_id: '',
          almari_code: '',
          almari_name: '',
          cupboard: '',
          shelf_no: 0,
          shelf: 'Unassigned (No Almari)',
          row: '',
          placement_locked: false,
          location_source: 'manual' as const,
          updated_at: nowIso,
        };
      }
      return b;
    });

    // 3. Persist asynchronously via LibraryStorage.saveBooks & broadcast 'ulm-library-sync'
    LibraryStorage.saveBooks(updatedBooks);
    LibraryStorage.syncBookWithStorageEngine(updatedBook);

    return {
      success: true,
      message: `Unassigned "${book.book_name}" back to Unassigned Queue.`,
      updatedBook,
      updatedBooks,
      masterPlacements: nextPlacements,
    };
  }

  /**
   * Deterministic O(N) reconciler run on load and after every Cupboard Edit or Delete.
   * - Unassigns any book pointing to a non-existent Almari (`almari_id = ''`, `shelf_no = 0`)
   * - Clamps or unassigns any book whose `shelf_no > almari.shelf_count` so zero books become orphaned/invisible
   * - Enforces zero-duplicate book.id placement invariant via seenBookIds
   * - Syncs `ulm_almari_placements_master_v3` strictly by `book.id` / `book.barcode`
   */
  static reconcileAlmariPlacements(
    books: Book[],
    almarisInput?: Almari[],
    options?: { persist?: boolean; outOfBoundsMode?: 'clamp' | 'unassign' }
  ): {
    books: Book[];
    changedCount: number;
    orphanedCount: number;
    outOfBoundsCount: number;
    masterPlacements: Record<string, any>;
  } {
    const almaris = almarisInput || this.getAlmaris();
    const outOfBoundsMode = options?.outOfBoundsMode || 'clamp';

    const almariById = new Map<string, Almari>();
    const almariByCode = new Map<string, Almari>();
    for (const a of almaris) {
      if (a.id) almariById.set(a.id, a);
      if (a.code) almariByCode.set(a.code.toUpperCase(), a);
    }

    const nextPlacements = { ...this.getMasterPlacements() };
    let placementsDirty = false;
    let changedCount = 0;
    let orphanedCount = 0;
    let outOfBoundsCount = 0;

    // 1. Prune stale placement keys pointing to deleted almaris or out-of-bounds shelves
    for (const key of Object.keys(nextPlacements)) {
      const entry = nextPlacements[key];
      if (!entry) {
        delete nextPlacements[key];
        placementsDirty = true;
        continue;
      }
      const matched =
        (entry.almari_id && almariById.get(entry.almari_id)) ||
        (entry.almari_code && almariByCode.get(String(entry.almari_code).toUpperCase()));
      if (!matched) {
        delete nextPlacements[key];
        placementsDirty = true;
        continue;
      }
      const maxShelves = Math.max(1, matched.shelf_count || 5);
      const sNo = Number(entry.shelf_no) || 0;
      if (sNo < 1) {
        delete nextPlacements[key];
        placementsDirty = true;
      } else if (sNo > maxShelves) {
        if (outOfBoundsMode === 'unassign') {
          delete nextPlacements[key];
        } else {
          nextPlacements[key] = {
            ...entry,
            almari_id: matched.id,
            almari_code: matched.code,
            almari_name: matched.name_en,
            shelf_no: maxShelves,
          };
        }
        placementsDirty = true;
      } else if (entry.almari_id !== matched.id || entry.almari_code !== matched.code) {
        nextPlacements[key] = {
          ...entry,
          almari_id: matched.id,
          almari_code: matched.code,
          almari_name: matched.name_en,
          shelf_no: sNo,
        };
        placementsDirty = true;
      }
    }

    // 2. Reconcile every book copy in O(N) with strict seenBookIds deduplication invariant
    const reconciledBooks: Book[] = new Array(books.length);
    const seenBookIds = new Set<string>();

    for (let i = 0; i < books.length; i++) {
      const b = books[i];
      const idKey = b.id ? String(b.id).trim() : '';
      const bcKey = b.barcode ? String(b.barcode).trim() : '';
      const dedupeKey = idKey || (bcKey ? `bc::${bcKey}` : '');

      // If an exact duplicate book.id appears twice in the catalog array, never place it in a second cupboard
      if (dedupeKey && seenBookIds.has(dedupeKey)) {
        reconciledBooks[i] =
          b.almari_id || Number(b.shelf_no) >= 1
            ? {
                ...b,
                almari_id: '',
                almari_code: '',
                almari_name: '',
                cupboard: '',
                shelf_no: 0,
                shelf: '',
                placement_locked: false,
              }
            : b;
        continue;
      }
      if (dedupeKey) seenBookIds.add(dedupeKey);

      const override =
        (idKey && nextPlacements[idKey]) ||
        (bcKey && nextPlacements[bcKey]) ||
        null;

      const rawAlmariId = override?.almari_id ?? (b.almari_id ? String(b.almari_id).trim() : '');
      const rawAlmariCode =
        override?.almari_code ??
        (b.almari_code ? String(b.almari_code).trim() : '') ??
        (b.cupboard ? String(b.cupboard).trim() : '');
      const rawShelfNo = override ? Number(override.shelf_no) || 0 : Number(b.shelf_no) || 0;

      const hasAnyPlacementRef = Boolean(rawAlmariId || rawAlmariCode || rawShelfNo >= 1);

      const matchedAlmari =
        (rawAlmariId && almariById.get(rawAlmariId)) ||
        (rawAlmariCode && almariByCode.get(rawAlmariCode.toUpperCase())) ||
        (b.cupboard && almariByCode.get(String(b.cupboard).toUpperCase())) ||
        null;

      // Case A: Book points to a deleted / non-existent Almari -> unassign cleanly
      if (!matchedAlmari) {
        if (hasAnyPlacementRef || b.almari_id || b.almari_code || (Number(b.shelf_no) || 0) >= 1) {
          orphanedCount++;
          changedCount++;
          if (idKey && idKey in nextPlacements) {
            delete nextPlacements[idKey];
            placementsDirty = true;
          }
          if (bcKey && bcKey in nextPlacements) {
            delete nextPlacements[bcKey];
            placementsDirty = true;
          }
          reconciledBooks[i] = {
            ...b,
            almari_id: '',
            almari_code: '',
            almari_name: '',
            cupboard: '',
            shelf_no: 0,
            shelf: '',
            placement_locked: false,
          };
        } else {
          reconciledBooks[i] = b;
        }
        continue;
      }

      // Case B: Valid Almari, check shelf_no bounds
      const maxShelves = Math.max(1, matchedAlmari.shelf_count || 5);
      if (rawShelfNo < 1) {
        if (b.almari_id || b.almari_code || b.shelf_no) {
          changedCount++;
          reconciledBooks[i] = {
            ...b,
            almari_id: '',
            almari_code: '',
            almari_name: '',
            cupboard: '',
            shelf_no: 0,
            shelf: '',
            placement_locked: false,
          };
        } else {
          reconciledBooks[i] = b;
        }
        continue;
      }

      if (rawShelfNo > maxShelves) {
        outOfBoundsCount++;
        changedCount++;
        if (outOfBoundsMode === 'unassign') {
          if (idKey && idKey in nextPlacements) {
            delete nextPlacements[idKey];
            placementsDirty = true;
          }
          if (bcKey && bcKey in nextPlacements) {
            delete nextPlacements[bcKey];
            placementsDirty = true;
          }
          reconciledBooks[i] = {
            ...b,
            almari_id: '',
            almari_code: '',
            almari_name: '',
            cupboard: '',
            shelf_no: 0,
            shelf: '',
            placement_locked: false,
          };
          continue;
        } else {
          const clampedShelf = maxShelves;
          const clampedEntry = {
            almari_id: matchedAlmari.id,
            almari_code: matchedAlmari.code,
            almari_name: matchedAlmari.name_en,
            shelf_no: clampedShelf,
            placement_locked: true,
          };
          if (idKey) nextPlacements[idKey] = clampedEntry;
          if (bcKey) nextPlacements[bcKey] = clampedEntry;
          placementsDirty = true;
          reconciledBooks[i] = {
            ...b,
            almari_id: matchedAlmari.id,
            almari_code: matchedAlmari.code,
            almari_name: matchedAlmari.name_en,
            cupboard: matchedAlmari.code,
            shelf_no: clampedShelf,
            shelf: `${matchedAlmari.code} · Shelf ${clampedShelf}`,
            row: `Shelf ${clampedShelf}`,
            section: matchedAlmari.name_en,
            placement_locked: true,
          };
          continue;
        }
      }

      // Case C: Valid Almari & in-bounds shelf_no -> ensure fields and masterPlacements are synced
      if (!override) {
        const seedEntry = {
          almari_id: matchedAlmari.id,
          almari_code: matchedAlmari.code,
          almari_name: matchedAlmari.name_en,
          shelf_no: rawShelfNo,
          placement_locked: true,
        };
        if (idKey) {
          nextPlacements[idKey] = seedEntry;
          placementsDirty = true;
        }
        if (bcKey) {
          nextPlacements[bcKey] = seedEntry;
          placementsDirty = true;
        }
      }

      const needsBookFieldSync =
        b.almari_id !== matchedAlmari.id ||
        b.almari_code !== matchedAlmari.code ||
        b.almari_name !== matchedAlmari.name_en ||
        Number(b.shelf_no) !== rawShelfNo ||
        b.cupboard !== matchedAlmari.code;

      if (needsBookFieldSync) {
        changedCount++;
        reconciledBooks[i] = {
          ...b,
          almari_id: matchedAlmari.id,
          almari_code: matchedAlmari.code,
          almari_name: matchedAlmari.name_en,
          cupboard: matchedAlmari.code,
          shelf_no: rawShelfNo,
          shelf: `${matchedAlmari.code} · Shelf ${rawShelfNo}`,
          row: `Shelf ${rawShelfNo}`,
          section: matchedAlmari.name_en,
          placement_locked: true,
        };
      } else {
        reconciledBooks[i] = b;
      }
    }

    if (placementsDirty) {
      this.saveMasterPlacements(nextPlacements);
    }
    if (options?.persist && changedCount > 0 && reconciledBooks.length > 0) {
      LibraryStorage.saveBooks(reconciledBooks);
    }

    return {
      books: reconciledBooks,
      changedCount,
      orphanedCount,
      outOfBoundsCount,
      masterPlacements: nextPlacements,
    };
  }
}

export const getSavedShelfCapacities = (): Record<string, number> =>
  AlmariService.getSavedShelfCapacities();

export const getShelfCapacity = (
  almari: Almari,
  shelfNo: number,
  capacitiesMap?: Record<string, number>
): number => AlmariService.getShelfCapacity(almari, shelfNo, capacitiesMap);

export const getAlmariTotalCapacity = (
  almari: Almari,
  capacitiesMap?: Record<string, number>
): number => AlmariService.getAlmariTotalCapacity(almari, capacitiesMap);

export const setShelfCapacity = (
  almari: Almari,
  shelfNo: number,
  newMax: number
): Record<string, number> => AlmariService.setShelfCapacity(almari, shelfNo, newMax);


