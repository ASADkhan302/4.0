import { useState, useEffect } from 'react';
import { flushSync } from 'react-dom';
import { syncAppDesktopAndFaviconIcon } from '../constants/ulmOfficialAssets';
import { idbGet, idbSet } from '../services/indexedDbStorage';
import { INITIAL_SETTINGS } from '../services/initialData';
import type { SystemSettings } from '../types/library';

/**
 * Clean, neutral, white-label Academic Shield & Open Book Vector Emblem
 * (Gold & Royal Indigo, 512x512 viewBox, zero university-specific text).
 * Used as the universal default emblem whenever no custom university logo is uploaded.
 */
const DEFAULT_EMBLEM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  <defs>
    <linearGradient id="shieldBg" x1="64" y1="36" x2="448" y2="476" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#3B0764"/>
      <stop offset="52%" stop-color="#312E81"/>
      <stop offset="100%" stop-color="#1E1B4B"/>
    </linearGradient>
    <linearGradient id="goldRim" x1="80" y1="32" x2="432" y2="480" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FDE68A"/>
      <stop offset="45%" stop-color="#F59E0B"/>
      <stop offset="100%" stop-color="#B45309"/>
    </linearGradient>
    <linearGradient id="bookPage" x1="140" y1="210" x2="372" y2="355" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="#FEF3C7"/>
    </linearGradient>
  </defs>
  <circle cx="256" cy="256" r="240" fill="url(#shieldBg)" stroke="url(#goldRim)" stroke-width="14"/>
  <circle cx="256" cy="256" r="218" stroke="#FDE68A" stroke-opacity="0.38" stroke-width="3" stroke-dasharray="6 6"/>
  <path d="M256 76L388 124V248C388 334 331 400 256 432C181 400 124 334 124 248V124L256 76Z" fill="url(#shieldBg)" stroke="url(#goldRim)" stroke-width="11" stroke-linejoin="round"/>
  <path d="M256 96L368 137V246C368 320 319 378 256 408C193 378 144 320 144 246V137L256 96Z" stroke="#FDE68A" stroke-opacity="0.32" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M256 126L266 154L296 155L272 173L281 201L256 184L231 201L240 173L216 155L246 154L256 126Z" fill="url(#goldRim)"/>
  <path d="M164 236C198 224 232 228 256 248C280 228 314 224 348 236V334C314 322 280 326 256 346C232 326 198 322 164 334V236Z" fill="url(#bookPage)" stroke="url(#goldRim)" stroke-width="6" stroke-linejoin="round"/>
  <line x1="256" y1="248" x2="256" y2="346" stroke="#B45309" stroke-width="5"/>
  <path d="M184 260C205 254 224 256 240 266" stroke="#4F46E5" stroke-width="4" stroke-linecap="round" stroke-opacity="0.6"/>
  <path d="M184 282C205 276 224 278 240 288" stroke="#4F46E5" stroke-width="4" stroke-linecap="round" stroke-opacity="0.6"/>
  <path d="M184 304C205 298 224 300 240 310" stroke="#4F46E5" stroke-width="4" stroke-linecap="round" stroke-opacity="0.6"/>
  <path d="M328 260C307 254 288 256 272 266" stroke="#4F46E5" stroke-width="4" stroke-linecap="round" stroke-opacity="0.6"/>
  <path d="M328 282C307 276 288 278 272 288" stroke="#4F46E5" stroke-width="4" stroke-linecap="round" stroke-opacity="0.6"/>
  <path d="M328 304C307 298 288 300 272 310" stroke="#4F46E5" stroke-width="4" stroke-linecap="round" stroke-opacity="0.6"/>
  <path d="M214 372H298" stroke="url(#goldRim)" stroke-width="6" stroke-linecap="round"/>
</svg>`;

export const DEFAULT_UNIVERSITY_EMBLEM_DATA_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  DEFAULT_EMBLEM_SVG.replace(/\s+/g, ' ').trim()
)}`;

export interface InstitutionalIdentity {
  universityName: string;
  shortCode: string;              // 2–8 uppercase alphanumeric chars (e.g., "UCL", "ULM", "NUST", "PU")
  short_code?: string;            // Synced alias for snake_case consumers
  libraryDepartmentName: string;
  campusAddress: string;
  phone: string;
  email: string;
  signatoryTitle: string;         // e.g., "Chief Librarian" / "Director of Libraries"
  signatory_title?: string;       // Synced alias for snake_case consumers
  signatory_signature_data_uri?: string; // Processed crisp Black & White transparent PNG data URI
  contactPhone: string;           // Backwards-compatible alias synced with phone
  circulationEmail: string;       // Backwards-compatible alias synced with email
  workstationNodeId: string;
  customLogoDataUri?: string;     // Normalized 512x512 transparent PNG data URI when uploaded
  customCrestUrl: string | null;  // Backwards-compatible alias synced with customLogoDataUri
}

export const INSTITUTIONAL_IDENTITY_STORAGE_KEY = 'ulm_institutional_identity_v1';
export const INSTITUTIONAL_IDENTITY_IDB_KEY = 'institutional_identity';

export const DEFAULT_INSTITUTIONAL_IDENTITY: InstitutionalIdentity = {
  universityName: 'University Library Management System',
  shortCode: 'UCL',
  short_code: 'UCL',
  libraryDepartmentName: 'Central Campus Library',
  campusAddress: 'Main Campus',
  phone: '',
  email: 'library@university.edu',
  signatoryTitle: 'Chief Librarian',
  signatory_title: 'Chief Librarian',
  signatory_signature_data_uri: undefined,
  contactPhone: '',
  circulationEmail: 'library@university.edu',
  workstationNodeId: 'LMS-WIN-01',
  customLogoDataUri: undefined,
  customCrestUrl: null,
};

/**
 * Sanitizes or derives a 2–8 character uppercase alphanumeric short code
 * suitable for CR80 card footers, PDF prefixes, and export filenames.
 */
export function sanitizeShortCode(rawCode?: string | null, fallbackName?: string): string {
  const cleaned = String(rawCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (cleaned.length >= 2) return cleaned;

  const words = String(fallbackName || '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['OF', 'THE', 'AND', 'FOR', 'IN', 'AT'].includes(w.toUpperCase()));

  if (words.length >= 2) {
    const acronym = words
      .map((w) => w[0].toUpperCase())
      .join('')
      .slice(0, 6);
    if (acronym.length >= 2) return acronym;
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 4).toUpperCase();
  }
  return 'LMS';
}

export function getSanitizedShortCode(identity?: Partial<InstitutionalIdentity> | null): string {
  const resolved = identity || getInstitutionalIdentity();
  return sanitizeShortCode(resolved.shortCode, resolved.universityName);
}

/**
 * Resolves the active university logo data URI, falling back to the neutral academic vector emblem.
 */
export function getActiveUniversityLogo(identity?: Partial<InstitutionalIdentity> | null): string {
  const resolved = identity || getInstitutionalIdentity();
  const custom = resolved.customLogoDataUri || resolved.customCrestUrl;
  return custom && custom.trim() ? custom : DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
}

/**
 * Normalizes any uploaded university logo (.png, .jpg, .jpeg, .webp, .svg)
 * onto a transparent 512x512 HTML5 <canvas> with aspect-ratio containment
 * so ID cards, PDFs, headers, and watermarks stay crisp without bloating storage.
 */
export function normalizeUniversityLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read the selected logo file.'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Logo file is empty or unreadable.'));
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const size = 512;
          const padding = 16;
          const maxDim = size - padding * 2;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }

          ctx.clearRect(0, 0, size, size);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          const naturalW = img.naturalWidth || img.width || size;
          const naturalH = img.naturalHeight || img.height || size;
          const scale = Math.min(maxDim / naturalW, maxDim / naturalH);
          const drawW = Math.max(1, Math.round(naturalW * scale));
          const drawH = Math.max(1, Math.round(naturalH * scale));
          const offsetX = Math.round((size - drawW) / 2);
          const offsetY = Math.round((size - drawH) / 2);

          ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
          const normalizedPng = canvas.toDataURL('image/png');
          resolve(normalizedPng);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to process logo image on canvas.'));
        }
      };
      img.onerror = () => {
        reject(new Error('Unsupported or corrupted image file. Please select a PNG, JPG, WebP, or SVG logo.'));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

let cachedPngMap = new Map<string, string>();

/**
 * Rasterizes any logo Data URI (including SVG default emblem) into a cached 512x512 PNG Data URI
 * for engines such as jsPDF.addImage that require raster PNG/JPEG input.
 */
export function ensureRasterPngLogoDataUri(logoSrc?: string): Promise<string> {
  const src = logoSrc || getActiveUniversityLogo();
  if (src.startsWith('data:image/png;base64,')) {
    return Promise.resolve(src);
  }
  const hit = cachedPngMap.get(src);
  if (hit) return Promise.resolve(hit);

  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(src);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 512;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.clearRect(0, 0, 512, 512);
        const nw = img.naturalWidth || 512;
        const nh = img.naturalHeight || 512;
        const scale = Math.min(512 / nw, 512 / nh);
        const dw = Math.round(nw * scale);
        const dh = Math.round(nh * scale);
        ctx.drawImage(img, Math.round((512 - dw) / 2), Math.round((512 - dh) / 2), dw, dh);
        const png = canvas.toDataURL('image/png');
        cachedPngMap.set(src, png);
        resolve(png);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

function buildResolvedIdentity(
  parsedIdentity: Record<string, any> = {},
  parsedSettings: Record<string, any> = {}
): InstitutionalIdentity {
  const universityName =
    String(
      parsedIdentity.universityName ??
        parsedSettings.university_name ??
        DEFAULT_INSTITUTIONAL_IDENTITY.universityName
    ).trim() || DEFAULT_INSTITUTIONAL_IDENTITY.universityName;

  const shortCode = sanitizeShortCode(
    parsedIdentity.shortCode ?? parsedSettings.short_code ?? parsedSettings.barcode_prefix,
    universityName
  );

  const libraryDepartmentName =
    String(
      parsedIdentity.libraryDepartmentName ??
        parsedSettings.library_name ??
        DEFAULT_INSTITUTIONAL_IDENTITY.libraryDepartmentName
    ).trim() || DEFAULT_INSTITUTIONAL_IDENTITY.libraryDepartmentName;

  const campusAddress =
    String(
      parsedIdentity.campusAddress ??
        parsedSettings.campus_address ??
        DEFAULT_INSTITUTIONAL_IDENTITY.campusAddress
    ).trim() || DEFAULT_INSTITUTIONAL_IDENTITY.campusAddress;

  const phone = String(
    parsedIdentity.phone ??
      parsedIdentity.contactPhone ??
      parsedSettings.phone ??
      DEFAULT_INSTITUTIONAL_IDENTITY.phone
  ).trim();

  const email = String(
    parsedIdentity.email ??
      parsedIdentity.circulationEmail ??
      parsedSettings.email ??
      DEFAULT_INSTITUTIONAL_IDENTITY.email
  ).trim();

  const workstationNodeId =
    String(
      parsedIdentity.workstationNodeId ??
        parsedSettings.station_id ??
        DEFAULT_INSTITUTIONAL_IDENTITY.workstationNodeId
    ).trim() || DEFAULT_INSTITUTIONAL_IDENTITY.workstationNodeId;

  const signatoryTitle =
    String(
      parsedIdentity.signatoryTitle ??
        parsedIdentity.signatory_title ??
        parsedSettings.signatory_title ??
        DEFAULT_INSTITUTIONAL_IDENTITY.signatoryTitle
    ).trim() || DEFAULT_INSTITUTIONAL_IDENTITY.signatoryTitle;

  const rawSignature =
    parsedIdentity.signatory_signature_data_uri !== undefined
      ? parsedIdentity.signatory_signature_data_uri
      : parsedSettings.signatory_signature_data_uri ?? null;
  const cleanSignature =
    typeof rawSignature === 'string' && rawSignature.trim() ? rawSignature.trim() : undefined;

  const rawLogo =
    parsedIdentity.customLogoDataUri !== undefined
      ? parsedIdentity.customLogoDataUri
      : parsedIdentity.customCrestUrl !== undefined
      ? parsedIdentity.customCrestUrl
      : parsedSettings.custom_logo_data_uri ?? parsedSettings.customLogoDataUri ?? null;

  const cleanLogo = typeof rawLogo === 'string' && rawLogo.trim() ? rawLogo.trim() : null;

  return {
    universityName,
    shortCode,
    short_code: shortCode,
    libraryDepartmentName,
    campusAddress,
    phone,
    email,
    signatoryTitle,
    signatory_title: signatoryTitle,
    signatory_signature_data_uri: cleanSignature,
    contactPhone: phone,
    circulationEmail: email,
    workstationNodeId,
    customLogoDataUri: cleanLogo || undefined,
    customCrestUrl: cleanLogo,
  };
}

let latestIdentityQuotaFallback: InstitutionalIdentity | null = null;

export function getInstitutionalIdentity(): InstitutionalIdentity {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_INSTITUTIONAL_IDENTITY };
  }

  if (latestIdentityQuotaFallback) {
    return { ...latestIdentityQuotaFallback };
  }

  try {
    const rawIdentity = localStorage.getItem(INSTITUTIONAL_IDENTITY_STORAGE_KEY);
    const rawSettings = localStorage.getItem('ulm_lms_settings_v1');
    const parsedSettings = rawSettings ? JSON.parse(rawSettings) : {};
    const parsedIdentity = rawIdentity ? JSON.parse(rawIdentity) : {};

    const resolved = buildResolvedIdentity(parsedIdentity, parsedSettings);

    if (!rawIdentity) {
      localStorage.setItem(INSTITUTIONAL_IDENTITY_STORAGE_KEY, JSON.stringify(resolved));
    }

    return resolved;
  } catch {
    return { ...DEFAULT_INSTITUTIONAL_IDENTITY };
  }
}

export function saveInstitutionalIdentity(
  updates: Partial<InstitutionalIdentity>,
  broadcast = true
): InstitutionalIdentity {
  const current = getInstitutionalIdentity();

  const nextUniversityName =
    (updates.universityName ?? current.universityName).trim() ||
    DEFAULT_INSTITUTIONAL_IDENTITY.universityName;

  const hasExplicitShortCode = updates.shortCode !== undefined;
  const nextShortCode = sanitizeShortCode(
    hasExplicitShortCode ? updates.shortCode : current.shortCode,
    nextUniversityName
  );

  const nextPhone = String(
    updates.phone ?? updates.contactPhone ?? current.phone ?? current.contactPhone ?? ''
  ).trim();

  const nextEmail = String(
    updates.email ?? updates.circulationEmail ?? current.email ?? current.circulationEmail ?? ''
  ).trim();

  let nextLogo: string | null = current.customLogoDataUri || current.customCrestUrl || null;
  if ('customLogoDataUri' in updates) {
    nextLogo = updates.customLogoDataUri && updates.customLogoDataUri.trim() ? updates.customLogoDataUri.trim() : null;
  } else if ('customCrestUrl' in updates) {
    nextLogo = updates.customCrestUrl && updates.customCrestUrl.trim() ? updates.customCrestUrl.trim() : null;
  }

  let nextSignature: string | undefined = current.signatory_signature_data_uri;
  if ('signatory_signature_data_uri' in updates) {
    nextSignature =
      updates.signatory_signature_data_uri && updates.signatory_signature_data_uri.trim()
        ? updates.signatory_signature_data_uri.trim()
        : undefined;
  }

  const nextSignatoryTitle =
    (updates.signatoryTitle ?? updates.signatory_title ?? current.signatoryTitle).trim() ||
    DEFAULT_INSTITUTIONAL_IDENTITY.signatoryTitle;

  const updatedIdentity: InstitutionalIdentity = {
    universityName: nextUniversityName,
    shortCode: nextShortCode,
    short_code: nextShortCode,
    libraryDepartmentName:
      (updates.libraryDepartmentName ?? current.libraryDepartmentName).trim() ||
      DEFAULT_INSTITUTIONAL_IDENTITY.libraryDepartmentName,
    campusAddress:
      (updates.campusAddress ?? current.campusAddress).trim() ||
      DEFAULT_INSTITUTIONAL_IDENTITY.campusAddress,
    phone: nextPhone,
    email: nextEmail,
    signatoryTitle: nextSignatoryTitle,
    signatory_title: nextSignatoryTitle,
    signatory_signature_data_uri: nextSignature,
    contactPhone: nextPhone,
    circulationEmail: nextEmail,
    workstationNodeId:
      (updates.workstationNodeId ?? current.workstationNodeId).trim() ||
      DEFAULT_INSTITUTIONAL_IDENTITY.workstationNodeId,
    customLogoDataUri: nextLogo || undefined,
    customCrestUrl: nextLogo,
  };

  if (typeof window !== 'undefined') {
    const serializableIdentity = {
      ...updatedIdentity,
      // Keep explicit empty string in JSON so clearing a signature never resurrects an older value
      signatory_signature_data_uri: updatedIdentity.signatory_signature_data_uri ?? '',
    };
    try {
      localStorage.setItem(INSTITUTIONAL_IDENTITY_STORAGE_KEY, JSON.stringify(serializableIdentity));

      // Keep legacy settings object in sync as well
      const rawSettings = localStorage.getItem('ulm_lms_settings_v1');
      const parsedSettings = rawSettings ? JSON.parse(rawSettings) : {};
      const syncedSettings = {
        ...parsedSettings,
        university_name: updatedIdentity.universityName,
        short_code: updatedIdentity.shortCode,
        library_name: updatedIdentity.libraryDepartmentName,
        library_department_name: updatedIdentity.libraryDepartmentName,
        campus_address: updatedIdentity.campusAddress,
        phone: updatedIdentity.phone,
        email: updatedIdentity.email,
        signatory_title: updatedIdentity.signatoryTitle,
        signatory_signature_data_uri: updatedIdentity.signatory_signature_data_uri ?? '',
        station_id: updatedIdentity.workstationNodeId,
        customLogoDataUri: updatedIdentity.customLogoDataUri,
        custom_logo_data_uri: updatedIdentity.customLogoDataUri,
      };
      localStorage.setItem('ulm_lms_settings_v1', JSON.stringify(syncedSettings));
      void idbSet('system_settings', syncedSettings).catch(() => {});
      latestIdentityQuotaFallback = null;
    } catch {
      // localStorage quota exceeded — keep authoritative in-memory identity & persist via IndexedDB
      latestIdentityQuotaFallback = { ...updatedIdentity };
    }

    // Persist asynchronously in IndexedDB so large 512x512 logos & signatures survive storage cleanup
    void idbSet(INSTITUTIONAL_IDENTITY_IDB_KEY, serializableIdentity).catch(() => {});

    const nextTitle = `${updatedIdentity.universityName} — ${updatedIdentity.libraryDepartmentName}`;
    if (typeof document !== 'undefined') {
      document.title = nextTitle;
    }
    const activeLogo = getActiveUniversityLogo(updatedIdentity);
    syncAppDesktopAndFaviconIcon(activeLogo, nextTitle);

    if (broadcast) {
      window.dispatchEvent(new CustomEvent('ulm-branding-sync', { detail: updatedIdentity }));
    }
  }

  return updatedIdentity;
}

/**
 * Clears custom university identity & logo back to neutral white-label defaults
 * (used during Reset App / Clear All Data before launching the 4-step Onboarding Wizard).
 */
export function resetInstitutionalIdentityToNeutral(broadcast = true): InstitutionalIdentity {
  latestIdentityQuotaFallback = null;
  const neutral: InstitutionalIdentity = { ...DEFAULT_INSTITUTIONAL_IDENTITY };
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(INSTITUTIONAL_IDENTITY_STORAGE_KEY);
      localStorage.removeItem('ulm_lms_settings_v1');
      localStorage.removeItem('ulm_library_repo_path_v1');
      localStorage.removeItem('ulm_data_folder_config_v1');
    } catch {
      // ignore storage errors
    }
    const neutralTitle = `${neutral.universityName} — ${neutral.libraryDepartmentName}`;
    if (typeof document !== 'undefined') {
      document.title = neutralTitle;
    }
    syncAppDesktopAndFaviconIcon(DEFAULT_UNIVERSITY_EMBLEM_DATA_URI, neutralTitle);
    if (broadcast) {
      window.dispatchEvent(new CustomEvent('ulm-branding-sync', { detail: neutral }));
    }
  }
  return neutral;
}

/**
 * Hydrates saved InstitutionalIdentity from IndexedDB if available (e.g., if localStorage
 * was cleared or logo was stored in IDB), then broadcasts `'ulm-branding-sync'`.
 */
export async function hydrateInstitutionalIdentityFromIndexedDb(): Promise<InstitutionalIdentity> {
  try {
    const idbIdentity = await idbGet<Partial<InstitutionalIdentity>>(INSTITUTIONAL_IDENTITY_IDB_KEY);
    if (idbIdentity && typeof idbIdentity === 'object') {
      const localRaw =
        typeof window !== 'undefined'
          ? localStorage.getItem(INSTITUTIONAL_IDENTITY_STORAGE_KEY)
          : null;
      const localParsed = localRaw ? JSON.parse(localRaw) : {};
      const merged = buildResolvedIdentity(
        {
          ...idbIdentity,
          ...localParsed,
          customLogoDataUri:
            localParsed.customLogoDataUri ||
            localParsed.customCrestUrl ||
            idbIdentity.customLogoDataUri ||
            idbIdentity.customCrestUrl,
          signatory_signature_data_uri:
            localParsed.signatory_signature_data_uri !== undefined
              ? localParsed.signatory_signature_data_uri
              : idbIdentity.signatory_signature_data_uri,
        },
        {}
      );
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(INSTITUTIONAL_IDENTITY_STORAGE_KEY, JSON.stringify(merged));
        } catch {}
        const nextTitle = `${merged.universityName} — ${merged.libraryDepartmentName}`;
        syncAppDesktopAndFaviconIcon(getActiveUniversityLogo(merged), nextTitle);
        window.dispatchEvent(new CustomEvent('ulm-branding-sync', { detail: merged }));
      }
      return merged;
    }
  } catch {
    // fallback to localStorage
  }
  return getInstitutionalIdentity();
}

export function useInstitutionalIdentity(): InstitutionalIdentity {
  const [identity, setIdentity] = useState<InstitutionalIdentity>(() => getInstitutionalIdentity());

  useEffect(() => {
    const handleSync = (e: Event) => {
      const custom = e as CustomEvent<InstitutionalIdentity>;
      if (custom.detail && typeof custom.detail === 'object') {
        setIdentity(buildResolvedIdentity(custom.detail, {}));
      } else {
        setIdentity(getInstitutionalIdentity());
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === INSTITUTIONAL_IDENTITY_STORAGE_KEY || e.key === 'ulm_lms_settings_v1') {
        setIdentity(getInstitutionalIdentity());
      }
    };

    window.addEventListener('ulm-branding-sync', handleSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('ulm-branding-sync', handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return identity;
}

function readMergedSystemSettings(): SystemSettings {
  if (typeof window === 'undefined') return { ...INITIAL_SETTINGS };
  try {
    const rawSettings = localStorage.getItem('ulm_lms_settings_v1');
    const parsed = rawSettings ? JSON.parse(rawSettings) : {};
    const identity = getInstitutionalIdentity();
    const defaultPolicies = INITIAL_SETTINGS.role_policies!;
    const savedPolicies = parsed.role_policies || {};
    const finePerDay = Number.isFinite(Number(parsed.fine_per_day))
      ? Number(parsed.fine_per_day)
      : Number.isFinite(Number(parsed.fine_per_day_pkr))
      ? Number(parsed.fine_per_day_pkr)
      : Number(INITIAL_SETTINGS.fine_per_day ?? 10);
    const maxUnpaidFine = Number.isFinite(Number(parsed.max_unpaid_fine))
      ? Number(parsed.max_unpaid_fine)
      : Number.isFinite(Number(parsed.max_unpaid_fine_pkr))
      ? Number(parsed.max_unpaid_fine_pkr)
      : Number(INITIAL_SETTINGS.max_unpaid_fine ?? 500);

    return {
      ...INITIAL_SETTINGS,
      ...parsed,
      university_name: identity.universityName,
      short_code: identity.shortCode,
      library_name: identity.libraryDepartmentName,
      library_department_name: identity.libraryDepartmentName,
      campus_address: identity.campusAddress,
      phone: identity.phone,
      email: identity.email,
      signatory_title: identity.signatoryTitle,
      signatory_signature_data_uri: identity.signatory_signature_data_uri,
      station_id: identity.workstationNodeId,
      customLogoDataUri: identity.customLogoDataUri,
      custom_logo_data_uri: identity.customLogoDataUri,
      currency_code: (parsed.currency_code || INITIAL_SETTINGS.currency_code || 'PKR').trim(),
      currency_symbol: (parsed.currency_symbol || INITIAL_SETTINGS.currency_symbol || 'Rs.').trim(),
      fine_per_day: finePerDay,
      fine_per_day_pkr: finePerDay,
      max_unpaid_fine: maxUnpaidFine,
      max_unpaid_fine_pkr: maxUnpaidFine,
      max_renewals: Number.isFinite(Number(parsed.max_renewals))
        ? Math.max(0, Number(parsed.max_renewals))
        : Number(INITIAL_SETTINGS.max_renewals ?? 2),
      role_policies: {
        Student: {
          max_books: Math.max(1, Number(savedPolicies.Student?.max_books ?? defaultPolicies.Student.max_books)),
          loan_days: Math.max(1, Number(savedPolicies.Student?.loan_days ?? defaultPolicies.Student.loan_days)),
        },
        Faculty: {
          max_books: Math.max(1, Number(savedPolicies.Faculty?.max_books ?? defaultPolicies.Faculty.max_books)),
          loan_days: Math.max(1, Number(savedPolicies.Faculty?.loan_days ?? defaultPolicies.Faculty.loan_days)),
        },
        Staff: {
          max_books: Math.max(1, Number(savedPolicies.Staff?.max_books ?? defaultPolicies.Staff.max_books)),
          loan_days: Math.max(1, Number(savedPolicies.Staff?.loan_days ?? defaultPolicies.Staff.loan_days)),
        },
        Visitor: {
          max_books: Math.max(1, Number(savedPolicies.Visitor?.max_books ?? defaultPolicies.Visitor.max_books)),
          loan_days: Math.max(1, Number(savedPolicies.Visitor?.loan_days ?? defaultPolicies.Visitor.loan_days)),
        },
      },
      departments:
        Array.isArray(parsed.departments) && parsed.departments.length > 0
          ? parsed.departments
          : [...(INITIAL_SETTINGS.departments || [])],
      degree_levels:
        Array.isArray(parsed.degree_levels) && parsed.degree_levels.length > 0
          ? parsed.degree_levels
          : [...(INITIAL_SETTINGS.degree_levels || [])],
      academic_sessions:
        Array.isArray(parsed.academic_sessions) && parsed.academic_sessions.length > 0
          ? parsed.academic_sessions
          : [...(INITIAL_SETTINGS.academic_sessions || [])],
      barcode_prefix:
        parsed.barcode_prefix !== undefined
          ? String(parsed.barcode_prefix)
          : INITIAL_SETTINGS.barcode_prefix || identity.shortCode,
      accession_prefix:
        parsed.accession_prefix !== undefined
          ? String(parsed.accession_prefix)
          : INITIAL_SETTINGS.accession_prefix || '',
      member_id_pattern: (
        parsed.member_id_pattern ||
        INITIAL_SETTINGS.member_id_pattern ||
        '{SHORTCODE}-{SESSION}-{ROLL}'
      ).trim(),
      storage_unit_label: parsed.storage_unit_label || INITIAL_SETTINGS.storage_unit_label || 'Almari',
      enable_rtl_secondary_fields:
        parsed.enable_rtl_secondary_fields !== undefined
          ? Boolean(parsed.enable_rtl_secondary_fields)
          : INITIAL_SETTINGS.enable_rtl_secondary_fields !== false,
      secondary_script_label: (parsed.secondary_script_label || INITIAL_SETTINGS.secondary_script_label || 'Urdu').trim(),
      id_card_terms:
        Array.isArray(parsed.id_card_terms) && parsed.id_card_terms.length > 0
          ? parsed.id_card_terms
          : [...(INITIAL_SETTINGS.id_card_terms || [])],
    };
  } catch {
    return { ...INITIAL_SETTINGS };
  }
}

export function useSystemSettings(): SystemSettings {
  const [settings, setSettings] = useState<SystemSettings>(() => readMergedSystemSettings());

  useEffect(() => {
    const refresh = () => setSettings(readMergedSystemSettings());
    window.addEventListener('ulm-branding-sync', refresh);
    window.addEventListener('ulm-library-sync', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('ulm-branding-sync', refresh);
      window.removeEventListener('ulm-library-sync', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  return settings;
}

export const VIEW_TRANSITION_THEME_CSS = `
::view-transition-old(root),
::view-transition-new(root) {
  animation: none !important;
  mix-blend-mode: normal !important;
}
::view-transition-old(root) {
  z-index: 1;
}
::view-transition-new(root) {
  z-index: 999999;
}
`;

export async function triggerCircularThemeTransition(
  triggerElement: HTMLElement | null,
  applyThemeUpdate: () => void
): Promise<void> {
  if (typeof document !== 'undefined' && !document.getElementById('ulm-view-transition-css')) {
    const style = document.createElement('style');
    style.id = 'ulm-view-transition-css';
    style.textContent = VIEW_TRANSITION_THEME_CSS;
    document.head.appendChild(style);
  }

  const docAny = document as any;
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  if (!triggerElement || typeof docAny.startViewTransition !== 'function' || prefersReducedMotion) {
    applyThemeUpdate();
    return;
  }

  const { left, top, width, height } = triggerElement.getBoundingClientRect();
  const centerX = left + width / 2;
  const centerY = top + height / 2;
  const maxDistance = Math.hypot(
    Math.max(centerX, window.innerWidth - centerX),
    Math.max(centerY, window.innerHeight - centerY)
  );

  try {
    const transition = docAny.startViewTransition(() => {
      flushSync(() => {
        applyThemeUpdate();
      });
    });

    await transition.ready;

    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${centerX}px ${centerY}px)`,
          `circle(${maxDistance}px at ${centerX}px ${centerY}px)`,
        ],
      },
      {
        duration: 700,
        easing: 'ease-in-out',
        pseudoElement: '::view-transition-new(root)',
      }
    );
  } catch {
    applyThemeUpdate();
  }
}
