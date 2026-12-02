import type { Almari, Book } from '../types/library';
import { AlmariService } from '../services/almariService';
import { LibraryStorage } from '../services/storage';
import { getInstitutionalIdentity, getSanitizedShortCode } from './themeTransition';

export interface MasterPlacementRecord {
  almari_id?: string;
  almari_code?: string;
  almari_name?: string;
  shelf_no?: number;
  placement_locked?: boolean;
  updated_at?: string;
}

export interface ResolvedBookLabelMetadata {
  callNo: string;
  almariName: string;
  /** Resolved Almari display name or "Unassigned" (used on Thin Spine labels). */
  almariDisplayName: string;
  /** Formatted Almari label line ("Almari: <name>" or "Almari: Unassigned"). */
  almariDisplayLine: string;
  /** Backwards-compatible alias for almariDisplayLine. */
  almariLabelLine: string;
  /** Clean numeric shelf number string (e.g. "1") or "" if unset. */
  shelfNo: string;
  /** Backwards-compatible alias for shelfNo. */
  shelfNumber: string;
  /** Clean bottom-right footer text: "Shelf 1" when shelf is set, "Stack" if Almari-only, or "Unassigned". */
  shelfDisplayFooter: string;
  /** Compact shelf footer text ("S1", "Stack", or "Unassigned"). */
  shelfDisplayFooterCompact: string;
  /** Backwards-compatible alias for shelfDisplayFooter. */
  shelfLabel: string;
  /** Combined Almari + Shelf label text (e.g. "URDU · Shelf 1"). */
  almariShelfLabel: string;
  /** Compact combined label text (e.g. "URDU · S1"). */
  almariShelfLabelCompact: string;
  /** Full descriptive label text (e.g. "URDU · Shelf 1"). */
  almariShelfLabelLong: string;
  isAssigned: boolean;
  barcode: string;
  accessionNo: string;
  shortCode: string;
}

const UNASSIGNED_TOKEN_RE = /^(?:unassigned(?:\s*\(.*\))?|no\s+almari|none|n\/a|null|undefined|-+|—+)$/i;

function cleanNonEmpty(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s || UNASSIGNED_TOKEN_RE.test(s)) return '';
  return s;
}

function normalizeCodeToken(val: unknown): string {
  const s = cleanNonEmpty(val).toLowerCase();
  if (!s) return '';
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return Number.isFinite(n) ? String(n) : s;
  }
  return s;
}

function getSubjectFallbackDdc(book: Book): string {
  const raw = String(book.category || book.discipline || '').trim().toLowerCase();
  if (!raw) return '000';
  if (raw.includes('computer') || raw.includes('software') || raw.includes('cyber') || raw.includes('ai')) return '005';
  if (raw.includes('islam') || raw.includes('quran') || raw.includes('hadith')) return '297';
  if (raw.includes('econom')) return '330';
  if (raw.includes('law') || raw.includes('legal')) return '340';
  if (raw.includes('educat')) return '370';
  if (raw.includes('math') || raw.includes('stat')) return '510';
  if (raw.includes('physic')) return '530';
  if (raw.includes('chem')) return '540';
  if (raw.includes('bio') || raw.includes('botan') || raw.includes('zoolog')) return '570';
  if (raw.includes('med') || raw.includes('health') || raw.includes('pharm')) return '610';
  if (raw.includes('civil') || raw.includes('structur')) return '624';
  if (raw.includes('electr') || raw.includes('engineer')) return '620';
  if (raw.includes('business') || raw.includes('manage') || raw.includes('account')) return '650';
  if (raw.includes('urdu')) return '891.439';
  if (raw.includes('arabic')) return '892.7';
  if (raw.includes('english') || raw.includes('literat')) return '820';
  if (raw.includes('histor') || raw.includes('pakistan')) return '954.91';
  return '000';
}

function extractShelfNumber(raw: unknown): string {
  const s = cleanNonEmpty(raw);
  if (!s) return '';
  // Match pure digits ("1"), "Shelf 1", "S1", "S-1", "Row 2"
  const explicitMatch = s.match(/^(?:shelf|s|row|r)[\s\-:#]*(\d+)$/i);
  if (explicitMatch) {
    const n = parseInt(explicitMatch[1], 10);
    return n > 0 ? String(n) : '';
  }
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return n > 0 ? String(n) : '';
  }
  // Composite shelf string such as "URDU · Shelf 1", "01 - Shelf 1", or "A-01, S3"
  const trailingMatch = s.match(/(?:shelf|s|row|r)[\s\-:#]*(\d+)\s*$/i);
  if (trailingMatch) {
    const n = parseInt(trailingMatch[1], 10);
    return n > 0 ? String(n) : '';
  }
  return '';
}

function getAlmariPreferredName(almari?: Almari | null): string {
  if (!almari) return '';
  const dyn = almari as Almari & { name?: string };
  return (
    cleanNonEmpty(almari.name_en) ||
    cleanNonEmpty(dyn.name) ||
    cleanNonEmpty(almari.name_ur)
  );
}

/**
 * Merges Almaris from explicit caller override, AlmariService, and legacy settings.almaris,
 * deduplicated by `id` while preserving the richest human name (`name_en` / `name`).
 */
export function getAllKnownAlmaris(explicitAlmaris?: Almari[]): Almari[] {
  const byId = new Map<string, Almari>();
  const addList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (item && typeof item === 'object' && 'id' in item) {
        const alm = item as Almari & { name?: string };
        if (!alm.id) continue;
        const existing = byId.get(alm.id) as (Almari & { name?: string }) | undefined;
        if (!existing) {
          byId.set(alm.id, alm);
        } else {
          // Prefer whichever entry has a human-readable name_en / name
          const existingName = getAlmariPreferredName(existing);
          const incomingName = getAlmariPreferredName(alm);
          if (!existingName && incomingName) {
            byId.set(alm.id, { ...existing, ...alm });
          } else if (!cleanNonEmpty(existing.code) && cleanNonEmpty(alm.code)) {
            byId.set(alm.id, { ...alm, ...existing, code: alm.code });
          }
        }
      }
    }
  };

  addList(explicitAlmaris);
  try {
    addList(AlmariService.getAlmaris());
  } catch {
    // ignore storage errors
  }
  try {
    const settingsAny = LibraryStorage.getSettings() as unknown as { almaris?: Almari[] };
    addList(settingsAny?.almaris);
  } catch {
    // ignore storage errors
  }

  return Array.from(byId.values());
}

function findMatchingAlmari(
  allAlmaris: Almari[],
  effectiveAlmariId: string,
  candidates: string[]
): Almari | undefined {
  if (!allAlmaris.length) return undefined;

  if (effectiveAlmariId) {
    const exactId = allAlmaris.find((a) => a.id === effectiveAlmariId);
    if (exactId) return exactId;
  }

  const normalizedCandidates = candidates
    .map((c) => cleanNonEmpty(c).toLowerCase())
    .filter(Boolean);

  if (!normalizedCandidates.length) return undefined;

  // Pass 1: exact match on id, name_en, name, name_ur, or code
  for (const token of normalizedCandidates) {
    const match = allAlmaris.find((a) => {
      const dyn = a as Almari & { name?: string };
      const idNorm = cleanNonEmpty(a.id).toLowerCase();
      const codeNorm = cleanNonEmpty(a.code).toLowerCase();
      const nameNorm = cleanNonEmpty(dyn.name).toLowerCase();
      const nameEnNorm = cleanNonEmpty(a.name_en).toLowerCase();
      const nameUrNorm = cleanNonEmpty(a.name_ur).toLowerCase();
      return (
        idNorm === token ||
        codeNorm === token ||
        nameNorm === token ||
        nameEnNorm === token ||
        nameUrNorm === token
      );
    });
    if (match) return match;
  }

  // Pass 2: numeric-normalized code match (e.g. "01" matches "1" and vice versa)
  for (const rawToken of candidates) {
    const numNorm = normalizeCodeToken(rawToken);
    if (!numNorm) continue;
    const match = allAlmaris.find((a) => normalizeCodeToken(a.code) === numNorm);
    if (match) return match;
  }

  return undefined;
}

/**
 * Looks up a book's live placement entry from a master placements map by id, barcode, or accession_no.
 */
export function findPlacementForBook(
  book: Book,
  masterPlacements?: Record<string, MasterPlacementRecord> | null
): MasterPlacementRecord | undefined {
  const map = masterPlacements || AlmariService.getMasterPlacements();
  if (!map || typeof map !== 'object') return undefined;
  return (
    (book.id && map[book.id]) ||
    (book.barcode && map[book.barcode]) ||
    (book.accession_no && map[book.accession_no]) ||
    undefined
  );
}

/**
 * Merges live placement fields (from master placements or IndexedDB placements) onto a book object
 * without mutating the original reference.
 */
export function applyMasterPlacementToBook(
  book: Book,
  masterPlacements?: Record<string, MasterPlacementRecord> | null,
  almaris?: Almari[]
): Book {
  const placement = findPlacementForBook(book, masterPlacements);
  if (!placement) return book;

  const knownAlmaris = getAllKnownAlmaris(almaris);
  const placementAlmariId = cleanNonEmpty(placement.almari_id);
  const placementCode = cleanNonEmpty(placement.almari_code);
  const placementName = cleanNonEmpty(placement.almari_name);
  const matchedAlmari = findMatchingAlmari(knownAlmaris, placementAlmariId, [
    placementAlmariId,
    placementName,
    placementCode,
  ]);

  const resolvedAlmariId =
    cleanNonEmpty(matchedAlmari?.id) || placementAlmariId || cleanNonEmpty(book.almari_id);
  const resolvedAlmariCode =
    cleanNonEmpty(matchedAlmari?.code) || placementCode || cleanNonEmpty(book.almari_code);
  const resolvedAlmariName =
    getAlmariPreferredName(matchedAlmari) || placementName || cleanNonEmpty(book.almari_name);
  const resolvedShelfNo =
    typeof placement.shelf_no === 'number' && Number.isFinite(placement.shelf_no) && placement.shelf_no >= 1
      ? Math.round(placement.shelf_no)
      : typeof book.shelf_no === 'number' && Number.isFinite(book.shelf_no) && book.shelf_no >= 1
      ? Math.round(book.shelf_no)
      : undefined;

  if (!resolvedAlmariId && !resolvedAlmariName && !resolvedShelfNo) {
    return book;
  }

  return {
    ...book,
    almari_id: resolvedAlmariId || book.almari_id,
    almari_code: resolvedAlmariCode || book.almari_code,
    almari_name: resolvedAlmariName || book.almari_name,
    shelf_no: resolvedShelfNo ?? book.shelf_no,
  };
}

/**
 * Shared single-source-of-truth metadata resolver for Barcode & Spine Labels
 * across Single Label Generator, Batch Label Studio Preview, Direct HTML Print, and Vector jsPDF Export.
 */
export function resolveBookLabelMetadata(
  book: Book,
  almaris?: Almari[],
  shortCodeOverride?: string
): ResolvedBookLabelMetadata {
  const identity = getInstitutionalIdentity();
  const shortCode = (shortCodeOverride || getSanitizedShortCode(identity) || 'LIB').trim() || 'LIB';

  const bookAny = book as Book & {
    call_number?: string;
    dewey_call_no?: string;
    almari_name?: string;
    almari_code?: string;
    cupboard?: string;
  };

  const barcode = cleanNonEmpty(book.barcode) || `${shortCode}-00001`;
  const accessionNo =
    cleanNonEmpty(book.accession_no) || barcode.replace(/^[A-Z0-9]+-/i, '') || barcode;

  // 1. Live Call Number (checks dewey_call_number, dewey_call_no, and call_number alias)
  const rawCallNo =
    cleanNonEmpty(book.dewey_call_number) ||
    cleanNonEmpty(bookAny.dewey_call_no) ||
    cleanNonEmpty(bookAny.call_number);
  const callNo = rawCallNo || `${getSubjectFallbackDdc(book)} ${shortCode}`;

  // 2. Resolve Almari & Shelf from Almaris registry, book fields, and master placements map
  const allAlmaris = getAllKnownAlmaris(almaris);

  let placementAlmariId = '';
  let placementAlmariCode = '';
  let placementAlmariName = '';
  let placementShelfNo = 0;
  try {
    const match = findPlacementForBook(book);
    if (match) {
      placementAlmariId = cleanNonEmpty(match.almari_id);
      placementAlmariCode = cleanNonEmpty(match.almari_code);
      placementAlmariName = cleanNonEmpty(match.almari_name);
      placementShelfNo = Number(match.shelf_no) || 0;
    }
  } catch {
    // ignore placement lookup errors
  }

  const rawShelfField = cleanNonEmpty(book.shelf);
  let compositeAlmariCandidate = '';
  if (rawShelfField) {
    const compositeMatch = rawShelfField.match(
      /^(.+?)\s*[·•,\-|/]\s*(?:shelf|s|row|r)\s*[\-:#]?\s*(\d+)$/i
    );
    if (compositeMatch) {
      compositeAlmariCandidate = cleanNonEmpty(compositeMatch[1]);
    }
  }

  const effectiveAlmariId = cleanNonEmpty(book.almari_id) || placementAlmariId;
  const rawBookAlmariName = cleanNonEmpty(bookAny.almari_name) || placementAlmariName;
  const rawBookAlmariCode =
    cleanNonEmpty(bookAny.almari_code) || placementAlmariCode || cleanNonEmpty(bookAny.cupboard);

  const matchedAlmari = findMatchingAlmari(allAlmaris, effectiveAlmariId, [
    effectiveAlmariId,
    rawBookAlmariName,
    rawBookAlmariCode,
    compositeAlmariCandidate,
    rawShelfField,
  ]);

  // Strict Priority for almariName:
  // 1. matchedAlmari?.name_en?.trim() || matchedAlmari?.name?.trim() (e.g. "URDU") — ALWAYS prefer human name over numeric code "01"
  // 2. book.almari_name / placement.almari_name (if not just a bare code matching matchedAlmari.code)
  // 3. compositeAlmariCandidate (if not a bare code matching matchedAlmari.code)
  // 4. matchedAlmari?.code || book.almari_code ONLY if the Almari has no human name
  // 5. '' if genuinely unassigned (rendered as "Almari: Unassigned")
  const matchedPreferredName = getAlmariPreferredName(matchedAlmari);
  const matchedCode = cleanNonEmpty(matchedAlmari?.code);
  const matchedCodeNorm = normalizeCodeToken(matchedCode);

  const isBareMatchedCode = (val: string): boolean => {
    if (!val || !matchedCodeNorm) return false;
    return normalizeCodeToken(val) === matchedCodeNorm;
  };

  const almariName =
    matchedPreferredName ||
    (!isBareMatchedCode(rawBookAlmariName) ? rawBookAlmariName : '') ||
    (compositeAlmariCandidate && !isBareMatchedCode(compositeAlmariCandidate)
      ? compositeAlmariCandidate
      : '') ||
    matchedCode ||
    rawBookAlmariCode;

  // Resolve clean numeric Shelf number (strip "Shelf ", "S", "Row ", or "01 - Shelf 1" prefixes)
  const shelfNo =
    typeof book.shelf_no === 'number' && Number.isFinite(book.shelf_no) && book.shelf_no >= 1
      ? String(Math.round(book.shelf_no))
      : placementShelfNo >= 1
      ? String(Math.round(placementShelfNo))
      : extractShelfNumber(book.row) || extractShelfNumber(rawShelfField);

  let almariShelfLabel = 'Unassigned';
  let almariShelfLabelCompact = 'Unassigned';
  let almariShelfLabelLong = 'Unassigned';
  let isAssigned = false;

  if (almariName && shelfNo) {
    const longForm = `${almariName} · Shelf ${shelfNo}`;
    const compactForm = `${almariName} · S${shelfNo}`;
    almariShelfLabelLong = longForm;
    almariShelfLabelCompact = compactForm;
    almariShelfLabel = longForm.length <= 18 ? longForm : compactForm;
    isAssigned = true;
  } else if (almariName) {
    almariShelfLabel = almariName;
    almariShelfLabelCompact = almariName;
    almariShelfLabelLong = almariName;
    isAssigned = true;
  } else if (shelfNo) {
    almariShelfLabel = `Shelf ${shelfNo}`;
    almariShelfLabelCompact = `S${shelfNo}`;
    almariShelfLabelLong = `Shelf ${shelfNo}`;
    isAssigned = true;
  } else if (rawShelfField) {
    almariShelfLabel = rawShelfField;
    almariShelfLabelCompact = rawShelfField;
    almariShelfLabelLong = rawShelfField;
    isAssigned = true;
  }

  // Clean bottom-right footer (never repeats numeric Almari code like "01 - Shelf 1" when Almari is printed above)
  const shelfDisplayFooter = shelfNo
    ? `Shelf ${shelfNo}`
    : almariName
    ? 'Stack'
    : 'Unassigned';
  const shelfDisplayFooterCompact = shelfNo
    ? `S${shelfNo}`
    : almariName
    ? 'Stack'
    : 'Unassigned';

  const almariDisplayName = almariName || 'Unassigned';
  const almariDisplayLine = almariName ? `Almari: ${almariName}` : 'Almari: Unassigned';

  return {
    callNo,
    almariName,
    almariDisplayName,
    almariDisplayLine,
    almariLabelLine: almariDisplayLine,
    shelfNo,
    shelfNumber: shelfNo,
    shelfDisplayFooter,
    shelfDisplayFooterCompact,
    shelfLabel: shelfDisplayFooter,
    almariShelfLabel,
    almariShelfLabelCompact,
    almariShelfLabelLong,
    isAssigned,
    barcode,
    accessionNo,
    shortCode,
  };
}
