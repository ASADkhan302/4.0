import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Building2,
  Landmark,
  Upload,
  RotateCcw,
  Coins,
  BookOpen,
  GraduationCap,
  Plus,
  X,
  Barcode,
  Languages,
  CreditCard,
  Save,
  Download,
  FileUp,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  PenTool,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '../ui/cnippet-button';
import { SystemSettings, RolePolicyRule } from '../../types/library';
import { DEFAULT_UNIVERSAL_CONFIG } from '../../services/initialData';
import { LibraryStorage } from '../../services/storage';
import {
  DEFAULT_UNIVERSITY_EMBLEM_DATA_URI,
  normalizeUniversityLogoFile,
  sanitizeShortCode,
  saveInstitutionalIdentity,
} from '../../utils/themeTransition';
import { formatIdCardTerm, formatLibraryCurrency } from '../../utils/circulationRules';
import {
  processSignatureToBlackAndWhite,
  readSignatureFileAsDataUrl,
} from '../../utils/signatureProcessor';
import { idbDelete, idbGet, idbSet } from '../../services/indexedDbStorage';

const RAW_SIGNATURE_IDB_KEY = 'ulm_raw_signature_upload_v1';

interface UniversityProfileTabProps {
  settings: SystemSettings;
  onSaveSettings: (nextSettings: SystemSettings) => void;
  onToast?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const CURRENCY_PRESETS = [
  { code: 'PKR', symbol: 'Rs.', label: 'PKR (Rs.) — Pakistani Rupee' },
  { code: 'USD', symbol: '$', label: 'USD ($) — US Dollar' },
  { code: 'GBP', symbol: '£', label: 'GBP (£) — British Pound' },
  { code: 'EUR', symbol: '€', label: 'EUR (€) — Euro' },
  { code: 'AED', symbol: 'AED', label: 'AED — UAE Dirham' },
  { code: 'SAR', symbol: 'SAR', label: 'SAR — Saudi Riyal' },
  { code: 'CUSTOM', symbol: '', label: 'Custom Currency' },
];

const STORAGE_UNIT_OPTIONS: Array<'Almari' | 'Cupboard' | 'Stack' | 'Rack'> = [
  'Almari',
  'Cupboard',
  'Stack',
  'Rack',
];

const SECONDARY_SCRIPT_OPTIONS = ['Urdu', 'Arabic', 'Pashto', 'Persian', 'Local'];

const ROLE_ORDER: Array<'Student' | 'Faculty' | 'Staff' | 'Visitor'> = [
  'Student',
  'Faculty',
  'Staff',
  'Visitor',
];

const SIGNATORY_TITLE_PRESETS = [
  'Chief Librarian',
  'Head of Library',
  'Director of Libraries',
  'Assistant Librarian',
  'Deputy Librarian',
];

const glassCardClass =
  'rounded-[22px] p-5 sm:p-6 space-y-5 transition-all duration-300 ' +
  'bg-white/86 backdrop-blur-xl border border-slate-200/90 shadow-[0_10px_30px_rgba(15,23,42,0.05)] ' +
  'dark:bg-[#16102c]/72 dark:border-white/12 dark:shadow-[0_14px_38px_rgba(0,0,0,0.45)]';

const sectionIconBoxClass =
  'w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ' +
  'bg-violet-600/10 border border-violet-600/20 text-violet-800 ' +
  'dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300';

const microTagNeutralClass =
  'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-[0.06em] shrink-0 ' +
  'bg-slate-100 border border-slate-300/80 text-slate-700 ' +
  'dark:bg-white/[0.06] dark:border-white/15 dark:text-slate-200';

const microTagActiveClass =
  'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-[0.06em] shrink-0 ' +
  'bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-300';

const subPanelClass =
  'p-4 rounded-2xl bg-slate-50/85 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/12';

const inputClass =
  'ulm-compact-control w-full h-10 px-3.5 rounded-xl text-[13px] font-medium transition-all outline-none ' +
  'bg-white/95 dark:bg-[#0b071b]/80 text-slate-900 dark:text-slate-100 ' +
  'border border-slate-300/85 dark:border-white/14 ' +
  'focus:border-violet-600 dark:focus:border-amber-400/80 focus:ring-2 focus:ring-violet-500/15 dark:focus:ring-amber-400/15 ' +
  'placeholder:text-slate-400 dark:placeholder:text-slate-500';

const labelClass =
  'block text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300 mb-1.5';

export const UniversityProfileTab: React.FC<UniversityProfileTabProps> = ({
  settings,
  onSaveSettings,
  onToast,
}) => {
  const [draft, setDraft] = useState<SystemSettings>(() => ({
    ...LibraryStorage.getSettings(),
    ...settings,
  }));

  const [newDepartment, setNewDepartment] = useState('');
  const [newDegreeLevel, setNewDegreeLevel] = useState('');
  const [newSession, setNewSession] = useState('');
  const [isProcessingLogo, setIsProcessingLogo] = useState(false);
  const [rawSigUpload, setRawSigUpload] = useState<string | null>(null);
  const [sigThreshold, setSigThreshold] = useState<number>(185);
  const [sigVersion, setSigVersion] = useState<number>(0);
  const [isProcessingSig, setIsProcessingSig] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const draftRef = useRef<SystemSettings>(draft);
  draftRef.current = draft;

  const logoInputRef = useRef<HTMLInputElement>(null);
  const sigInputRef = useRef<HTMLInputElement>(null);
  const sigProcessSeqRef = useRef(0);
  const importConfigInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft((prev) => ({
      ...prev,
      ...settings,
      // Explicitly sync removable branding fields so undefined values clear stale draft state
      signatory_signature_data_uri: settings.signatory_signature_data_uri || undefined,
      custom_logo_data_uri: settings.custom_logo_data_uri || settings.customLogoDataUri || undefined,
      customLogoDataUri: settings.customLogoDataUri || settings.custom_logo_data_uri || undefined,
      role_policies: settings.role_policies || prev.role_policies || DEFAULT_UNIVERSAL_CONFIG.role_policies,
      departments:
        Array.isArray(settings.departments) && settings.departments.length > 0
          ? settings.departments
          : prev.departments || DEFAULT_UNIVERSAL_CONFIG.departments,
      degree_levels:
        Array.isArray(settings.degree_levels) && settings.degree_levels.length > 0
          ? settings.degree_levels
          : prev.degree_levels || DEFAULT_UNIVERSAL_CONFIG.degree_levels,
      academic_sessions:
        Array.isArray(settings.academic_sessions) && settings.academic_sessions.length > 0
          ? settings.academic_sessions
          : prev.academic_sessions || DEFAULT_UNIVERSAL_CONFIG.academic_sessions,
      id_card_terms:
        Array.isArray(settings.id_card_terms) && settings.id_card_terms.length > 0
          ? settings.id_card_terms
          : prev.id_card_terms || DEFAULT_UNIVERSAL_CONFIG.id_card_terms,
    }));
  }, [settings]);

  // Hydrate original uploaded signature scan from IndexedDB so Ink Clarity slider always re-processes cleanly
  useEffect(() => {
    let cancelled = false;
    void idbGet<string>(RAW_SIGNATURE_IDB_KEY)
      .then((savedRaw) => {
        if (!cancelled && typeof savedRaw === 'string' && savedRaw.trim()) {
          setRawSigUpload(savedRaw);
        }
      })
      .catch(() => {});

    const handleExternalBrandingSync = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      const latest = LibraryStorage.getSettings();
      const resolvedSig =
        detail && typeof detail === 'object' && 'signatory_signature_data_uri' in detail
          ? typeof detail.signatory_signature_data_uri === 'string' && detail.signatory_signature_data_uri.trim()
            ? detail.signatory_signature_data_uri.trim()
            : undefined
          : latest.signatory_signature_data_uri || undefined;
      const resolvedLogo =
        detail && typeof detail === 'object' && 'customLogoDataUri' in detail
          ? detail.customLogoDataUri || undefined
          : latest.custom_logo_data_uri || latest.customLogoDataUri || undefined;

      setDraft((prev) => ({
        ...prev,
        ...latest,
        signatory_signature_data_uri: resolvedSig,
        custom_logo_data_uri: resolvedLogo,
        customLogoDataUri: resolvedLogo,
      }));
    };
    window.addEventListener('ulm-branding-sync', handleExternalBrandingSync);
    return () => {
      cancelled = true;
      window.removeEventListener('ulm-branding-sync', handleExternalBrandingSync);
    };
  }, []);

  const showNotice = (text: string, tone: 'success' | 'error' = 'success') => {
    setInlineNotice({ text, tone });
    if (onToast) onToast(text, tone);
    window.setTimeout(() => {
      setInlineNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const activeLogoSrc =
    draft.custom_logo_data_uri || draft.customLogoDataUri || DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
  const hasCustomLogo = Boolean(
    (draft.custom_logo_data_uri && draft.custom_logo_data_uri.trim()) ||
      (draft.customLogoDataUri && draft.customLogoDataUri.trim())
  );

  const resolvedShortCode = sanitizeShortCode(draft.short_code, draft.university_name);
  const rolePolicies = draft.role_policies || DEFAULT_UNIVERSAL_CONFIG.role_policies;
  const departments = draft.departments || DEFAULT_UNIVERSAL_CONFIG.departments;
  const degreeLevels = draft.degree_levels || DEFAULT_UNIVERSAL_CONFIG.degree_levels;
  const academicSessions = draft.academic_sessions || DEFAULT_UNIVERSAL_CONFIG.academic_sessions;
  const idCardTerms = useMemo(() => {
    const base = Array.isArray(draft.id_card_terms) && draft.id_card_terms.length > 0
      ? [...draft.id_card_terms]
      : [...DEFAULT_UNIVERSAL_CONFIG.id_card_terms];
    while (base.length < 4) base.push('');
    return base.slice(0, 4);
  }, [draft.id_card_terms]);

  const currentPresetValue = useMemo(() => {
    const code = (draft.currency_code || 'PKR').toUpperCase();
    const match = CURRENCY_PRESETS.find((p) => p.code === code && p.code !== 'CUSTOM');
    return match ? match.code : 'CUSTOM';
  }, [draft.currency_code]);

  const memberIdPreview = useMemo(() => {
    const pattern = (draft.member_id_pattern || '{SHORTCODE}-{SESSION}-{ROLL}').trim();
    const sampleSession = academicSessions[academicSessions.length - 1] || 'FA26';
    return pattern
      .replace(/\{SHORTCODE\}/gi, resolvedShortCode)
      .replace(/\{SESSION\}/gi, sampleSession)
      .replace(/\{ROLL\}/gi, '042')
      .replace(/\{YEAR\}/gi, String(new Date().getFullYear()));
  }, [draft.member_id_pattern, resolvedShortCode, academicSessions]);

  const handleLogoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsProcessingLogo(true);
    try {
      const normalizedPng = await normalizeUniversityLogoFile(file);
      const next: SystemSettings = {
        ...draft,
        custom_logo_data_uri: normalizedPng,
        customLogoDataUri: normalizedPng,
      };
      setDraft(next);
      // Persist logo immediately so Header, Splash & CR80 cards reflect it live
      saveInstitutionalIdentity({
        universityName: next.university_name,
        shortCode: sanitizeShortCode(next.short_code, next.university_name),
        libraryDepartmentName: next.library_department_name || next.library_name,
        campusAddress: next.campus_address,
        phone: next.phone,
        email: next.email,
        signatoryTitle: next.signatory_title || 'Chief Librarian',
        customLogoDataUri: normalizedPng,
        customCrestUrl: normalizedPng,
      });
      LibraryStorage.saveSettings(next);
      onSaveSettings(next);
      showNotice('University logo uploaded and synced across Header, Splash, ID Cards, and PDFs.');
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Unable to process the selected logo image.',
        'error'
      );
    } finally {
      setIsProcessingLogo(false);
    }
  };

  const handleResetLogo = () => {
    const next: SystemSettings = {
      ...draft,
      custom_logo_data_uri: undefined,
      customLogoDataUri: undefined,
    };
    setDraft(next);
    saveInstitutionalIdentity({
      customLogoDataUri: undefined,
      customCrestUrl: null,
    });
    LibraryStorage.saveSettings(next);
    onSaveSettings(next);
    showNotice('Reverted to the universal Default Academic Emblem.');
  };

  const persistSignatureChange = (nextSigUri: string | undefined) => {
    const cleanSig = typeof nextSigUri === 'string' && nextSigUri.trim() ? nextSigUri.trim() : undefined;
    const next: SystemSettings = {
      ...draftRef.current,
      signatory_signature_data_uri: cleanSig,
    };
    draftRef.current = next;
    setDraft(next);
    setSigVersion((v) => v + 1);
    // Sync institutional identity silently first, then let LibraryStorage.saveSettings perform a single atomic broadcast
    saveInstitutionalIdentity(
      {
        universityName: next.university_name,
        shortCode: sanitizeShortCode(next.short_code, next.university_name),
        libraryDepartmentName: next.library_department_name || next.library_name,
        campusAddress: next.campus_address,
        phone: next.phone,
        email: next.email,
        signatoryTitle: next.signatory_title || 'Chief Librarian',
        signatory_signature_data_uri: cleanSig,
        customLogoDataUri: next.custom_logo_data_uri || next.customLogoDataUri,
        customCrestUrl: next.custom_logo_data_uri || next.customLogoDataUri || null,
      },
      false
    );
    LibraryStorage.saveSettings(next);
    onSaveSettings(next);
  };

  const handleSignatureFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const seq = ++sigProcessSeqRef.current;
    const freshThreshold = 185;
    setSigThreshold(freshThreshold);
    setIsProcessingSig(true);
    try {
      const rawDataUrl = await readSignatureFileAsDataUrl(file);
      const processedPng = await processSignatureToBlackAndWhite(rawDataUrl, freshThreshold);
      if (seq !== sigProcessSeqRef.current) return;
      setRawSigUpload(rawDataUrl);
      void idbSet(RAW_SIGNATURE_IDB_KEY, rawDataUrl).catch(() => {});
      persistSignatureChange(processedPng);
      showNotice('Signature converted to crisp Black & White transparent PNG and synced to CR80 cards & PDFs.');
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Unable to process the selected signature image.',
        'error'
      );
    } finally {
      if (seq === sigProcessSeqRef.current) {
        setIsProcessingSig(false);
      }
    }
  };

  const handleSignatureThresholdChange = async (nextThreshold: number) => {
    setSigThreshold(nextThreshold);
    const source = rawSigUpload || draftRef.current.signatory_signature_data_uri;
    if (!source) return;

    const seq = ++sigProcessSeqRef.current;
    setIsProcessingSig(true);
    try {
      const processedPng = await processSignatureToBlackAndWhite(source, nextThreshold);
      if (seq !== sigProcessSeqRef.current) return;
      persistSignatureChange(processedPng);
    } catch {
      // ignore transient slider drag errors
    } finally {
      if (seq === sigProcessSeqRef.current) {
        setIsProcessingSig(false);
      }
    }
  };

  const handleRemoveSignature = () => {
    sigProcessSeqRef.current += 1;
    setRawSigUpload(null);
    setSigThreshold(185);
    void idbDelete(RAW_SIGNATURE_IDB_KEY).catch(() => {});
    persistSignatureChange(undefined);
    showNotice('Authorized signatory signature removed.');
  };

  const handleCurrencyPresetChange = (presetCode: string) => {
    const found = CURRENCY_PRESETS.find((p) => p.code === presetCode);
    if (!found || presetCode === 'CUSTOM') {
      setDraft((prev) => ({ ...prev, currency_code: prev.currency_code || 'CUSTOM' }));
      return;
    }
    setDraft((prev) => ({
      ...prev,
      currency_code: found.code,
      currency_symbol: found.symbol,
    }));
  };

  const updateRolePolicy = (
    role: 'Student' | 'Faculty' | 'Staff' | 'Visitor',
    field: keyof RolePolicyRule,
    rawVal: string
  ) => {
    const parsed = Math.max(1, Math.min(365, parseInt(rawVal || '1', 10) || 1));
    setDraft((prev) => ({
      ...prev,
      role_policies: {
        ...(prev.role_policies || DEFAULT_UNIVERSAL_CONFIG.role_policies),
        [role]: {
          ...(prev.role_policies?.[role] || DEFAULT_UNIVERSAL_CONFIG.role_policies[role]),
          [field]: parsed,
        },
      },
    }));
  };

  const addChipItem = (
    field: 'departments' | 'degree_levels' | 'academic_sessions',
    rawValue: string,
    clearInput: () => void
  ) => {
    const clean = rawValue.trim();
    if (!clean) return;
    const currentList = (draft[field] || []) as string[];
    if (currentList.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      showNotice(`"${clean}" is already in the list.`, 'error');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      [field]: [...((prev[field] || []) as string[]), clean],
    }));
    clearInput();
  };

  const removeChipItem = (
    field: 'departments' | 'degree_levels' | 'academic_sessions',
    valueToRemove: string
  ) => {
    const currentList = (draft[field] || []) as string[];
    if (currentList.length <= 1) {
      showNotice('Keep at least one option configured.', 'error');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      [field]: ((prev[field] || []) as string[]).filter((item) => item !== valueToRemove),
    }));
  };

  const updateIdCardTerm = (index: number, value: string) => {
    const nextTerms = [...idCardTerms];
    nextTerms[index] = value;
    setDraft((prev) => ({
      ...prev,
      id_card_terms: nextTerms,
    }));
  };

  const handleSaveAll = () => {
    const cleanShortCode = sanitizeShortCode(draft.short_code, draft.university_name);
    const finePerDay = Math.max(0, Number(draft.fine_per_day ?? draft.fine_per_day_pkr ?? 10));
    const maxUnpaidFine = Math.max(0, Number(draft.max_unpaid_fine ?? draft.max_unpaid_fine_pkr ?? 500));
    const deptName = (
      draft.library_department_name ||
      draft.library_name ||
      DEFAULT_UNIVERSAL_CONFIG.library_department_name
    ).trim();

    const finalized: SystemSettings = {
      ...draft,
      university_name: (draft.university_name || DEFAULT_UNIVERSAL_CONFIG.university_name).trim(),
      short_code: cleanShortCode,
      library_name: deptName,
      library_department_name: deptName,
      campus_address: (draft.campus_address || DEFAULT_UNIVERSAL_CONFIG.campus_address).trim(),
      phone: (draft.phone || '').trim(),
      email: (draft.email || '').trim(),
      signatory_title: (draft.signatory_title || DEFAULT_UNIVERSAL_CONFIG.signatory_title).trim(),
      currency_code: (draft.currency_code || 'PKR').trim().toUpperCase(),
      currency_symbol: (draft.currency_symbol || 'Rs.').trim(),
      fine_per_day: finePerDay,
      fine_per_day_pkr: finePerDay,
      max_unpaid_fine: maxUnpaidFine,
      max_unpaid_fine_pkr: maxUnpaidFine,
      max_renewals: Math.max(0, Number(draft.max_renewals ?? 2)),
      role_policies: rolePolicies,
      departments,
      degree_levels: degreeLevels,
      academic_sessions: academicSessions,
      barcode_prefix: String(draft.barcode_prefix ?? cleanShortCode).trim(),
      accession_prefix: String(draft.accession_prefix ?? '').trim(),
      member_id_pattern: (draft.member_id_pattern || '{SHORTCODE}-{SESSION}-{ROLL}').trim(),
      storage_unit_label: draft.storage_unit_label || 'Almari',
      enable_rtl_secondary_fields: draft.enable_rtl_secondary_fields !== false,
      secondary_script_label: (draft.secondary_script_label || 'Urdu').trim(),
      id_card_terms: idCardTerms.map((t) => t.trim()).filter(Boolean),
    };

    setDraft(finalized);
    saveInstitutionalIdentity({
      universityName: finalized.university_name,
      shortCode: cleanShortCode,
      libraryDepartmentName: deptName,
      campusAddress: finalized.campus_address,
      phone: finalized.phone,
      email: finalized.email,
      signatoryTitle: finalized.signatory_title,
      signatory_signature_data_uri: finalized.signatory_signature_data_uri,
      customLogoDataUri: finalized.custom_logo_data_uri || finalized.customLogoDataUri,
      customCrestUrl: finalized.custom_logo_data_uri || finalized.customLogoDataUri || null,
    });
    LibraryStorage.saveSettings(finalized);
    onSaveSettings(finalized);
    showNotice(`Saved Universal Campus Profile for ${finalized.university_name} (${cleanShortCode}).`);
  };

  const handleExportCampusConfig = () => {
    try {
      const exportPayload = {
        schema: 'universal-university-library-config-v1',
        exportedAt: new Date().toISOString(),
        config: {
          university_name: draft.university_name,
          short_code: resolvedShortCode,
          library_department_name: draft.library_department_name || draft.library_name,
          campus_address: draft.campus_address,
          phone: draft.phone,
          email: draft.email,
          signatory_title: draft.signatory_title || 'Chief Librarian',
          signatory_signature_data_uri: draft.signatory_signature_data_uri || undefined,
          custom_logo_data_uri: draft.custom_logo_data_uri || draft.customLogoDataUri || undefined,
          currency_code: draft.currency_code || 'PKR',
          currency_symbol: draft.currency_symbol || 'Rs.',
          fine_per_day: Number(draft.fine_per_day ?? draft.fine_per_day_pkr ?? 10),
          max_unpaid_fine: Number(draft.max_unpaid_fine ?? draft.max_unpaid_fine_pkr ?? 500),
          max_renewals: Number(draft.max_renewals ?? 2),
          role_policies: rolePolicies,
          departments,
          degree_levels: degreeLevels,
          academic_sessions: academicSessions,
          barcode_prefix: draft.barcode_prefix || resolvedShortCode,
          accession_prefix: draft.accession_prefix || '',
          member_id_pattern: draft.member_id_pattern || '{SHORTCODE}-{SESSION}-{ROLL}',
          storage_unit_label: draft.storage_unit_label || 'Almari',
          enable_rtl_secondary_fields: draft.enable_rtl_secondary_fields !== false,
          secondary_script_label: draft.secondary_script_label || 'Urdu',
          id_card_terms: idCardTerms,
        },
      };
      const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${resolvedShortCode}_Campus_Config_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showNotice(`Exported ${resolvedShortCode} campus configuration JSON.`);
    } catch {
      showNotice('Failed to export campus configuration.', 'error');
    }
  };

  const handleImportCampusConfigFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const incoming = parsed?.config && typeof parsed.config === 'object' ? parsed.config : parsed;
        if (!incoming || typeof incoming !== 'object' || (!incoming.university_name && !incoming.role_policies && !incoming.departments)) {
          showNotice('Invalid Campus Config JSON file. No university settings found.', 'error');
          return;
        }

        const merged: SystemSettings = {
          ...LibraryStorage.getSettings(),
          ...draft,
          ...incoming,
          library_name:
            incoming.library_department_name ||
            incoming.library_name ||
            draft.library_name,
          library_department_name:
            incoming.library_department_name ||
            incoming.library_name ||
            draft.library_department_name ||
            draft.library_name,
          fine_per_day: Number(incoming.fine_per_day ?? incoming.fine_per_day_pkr ?? draft.fine_per_day ?? 10),
          fine_per_day_pkr: Number(incoming.fine_per_day ?? incoming.fine_per_day_pkr ?? draft.fine_per_day ?? 10),
          max_unpaid_fine: Number(incoming.max_unpaid_fine ?? incoming.max_unpaid_fine_pkr ?? draft.max_unpaid_fine ?? 500),
          max_unpaid_fine_pkr: Number(incoming.max_unpaid_fine ?? incoming.max_unpaid_fine_pkr ?? draft.max_unpaid_fine ?? 500),
          customLogoDataUri: incoming.custom_logo_data_uri ?? incoming.customLogoDataUri ?? draft.customLogoDataUri,
          custom_logo_data_uri: incoming.custom_logo_data_uri ?? incoming.customLogoDataUri ?? draft.custom_logo_data_uri,
        };

        setDraft(merged);
        saveInstitutionalIdentity({
          universityName: merged.university_name,
          shortCode: sanitizeShortCode(merged.short_code, merged.university_name),
          libraryDepartmentName: merged.library_department_name || merged.library_name,
          campusAddress: merged.campus_address,
          phone: merged.phone,
          email: merged.email,
          signatoryTitle: merged.signatory_title || 'Chief Librarian',
          signatory_signature_data_uri: merged.signatory_signature_data_uri,
          customLogoDataUri: merged.custom_logo_data_uri || merged.customLogoDataUri,
          customCrestUrl: merged.custom_logo_data_uri || merged.customLogoDataUri || null,
        });
        LibraryStorage.saveSettings(merged);
        onSaveSettings(merged);
        showNotice(`Imported campus config for ${merged.university_name} and synced live.`);
      } catch {
        showNotice('Could not parse JSON file. Ensure it is a valid Campus Config (.json).', 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Hidden File Inputs — never nested inside <label> */}
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={handleLogoFileSelected}
      />
      <input
        ref={sigInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml"
        className="hidden"
        onClick={(e) => {
          (e.currentTarget as HTMLInputElement).value = '';
        }}
        onChange={handleSignatureFileSelected}
      />
      <input
        ref={importConfigInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleImportCampusConfigFile}
      />

      {/* Top Hero Header + Primary Save Action */}
      <div className="rounded-[22px] p-5 sm:p-6 bg-white/86 backdrop-blur-xl border border-slate-200/90 shadow-[0_10px_30px_rgba(15,23,42,0.05)] dark:bg-[#16102c]/72 dark:border-white/12 dark:shadow-[0_14px_38px_rgba(0,0,0,0.45)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className={sectionIconBoxClass}>
            <Building2 className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center flex-wrap gap-2.5">
              <h2 className="text-[17px] sm:text-[18px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-snug">
                Universal University Profile &amp; Library Rules
              </h2>
              <span className={microTagNeutralClass}>
                <span className="w-1.5 h-1.5 rounded-[2px] bg-violet-600 dark:bg-amber-400 shrink-0" />
                <span>WHITE-LABEL · {resolvedShortCode}</span>
              </span>
            </div>
            <p className="text-[12.5px] text-slate-600 dark:text-slate-400 mt-1">
              Configure your university identity, logo, currency, borrowing rules, academic departments, and ID card policies in one place. Every change syncs live across the entire system.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="default"
            size="default"
            onClick={handleSaveAll}
          >
            <Save className="w-4 h-4" strokeWidth={2} />
            <span>Save Universal Settings</span>
          </Button>
        </div>
      </div>

      {/* Inline Toast Feedback */}
      {inlineNotice && (
        <div
          className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl border text-[13px] font-semibold backdrop-blur-md transition-all ${
            inlineNotice.tone === 'error'
              ? 'bg-rose-500/12 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {inlineNotice.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{inlineNotice.text}</span>
        </div>
      )}

      {/* CARD 1: Institution Identity & Custom Logo */}
      <section className={glassCardClass}>
        <div className="flex items-center gap-3">
          <div className={sectionIconBoxClass}>
            <Landmark className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-white leading-snug">
              1. Institution Identity &amp; Custom University Logo
            </h3>
            <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              Synced live across Splash Gate, App Header, CR80 ID Cards, Watermarks, Reports &amp; Export Filenames
            </p>
          </div>
        </div>

        {/* Universal White-Label Logo Row */}
        <div className={subPanelClass + ' flex flex-col sm:flex-row sm:items-center justify-between gap-4'}>
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/14 p-1.5 flex items-center justify-center overflow-hidden shrink-0">
              <img
                src={activeLogoSrc}
                alt={draft.university_name || 'University Logo'}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[14.5px] font-extrabold text-slate-900 dark:text-white truncate">
                  {draft.university_name || 'University Library Management System'}
                </span>
                {hasCustomLogo ? (
                  <span className={microTagActiveClass}>
                    <span className="w-1.5 h-1.5 rounded-[2px] bg-emerald-500 shrink-0" />
                    <span>CUSTOM UNIVERSITY LOGO</span>
                  </span>
                ) : (
                  <span className={microTagNeutralClass}>
                    <span className="w-1.5 h-1.5 rounded-[2px] bg-violet-600 dark:bg-amber-400 shrink-0" />
                    <span>DEFAULT EMBLEM</span>
                  </span>
                )}
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-1">
                PNG, JPG, WebP, or SVG · Auto-normalized to crisp 512×512 transparent PNG
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={isProcessingLogo}
              onClick={() => logoInputRef.current?.click()}
            >
              <Upload className="w-4 h-4" strokeWidth={2} />
              <span>{isProcessingLogo ? 'Processing...' : 'Upload University Logo'}</span>
            </Button>
            {hasCustomLogo && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetLogo}
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Reset to Default Emblem</span>
              </Button>
            )}
          </div>
        </div>

        {/* Identity Form Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className={labelClass}>University / Institution Name</label>
            <input
              type="text"
              value={draft.university_name || ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, university_name: e.target.value }))}
              placeholder="e.g., Central Campus University"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Short Code / Acronym (2–8 chars)</label>
            <input
              type="text"
              maxLength={8}
              value={draft.short_code || ''}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  short_code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
                }))
              }
              placeholder="e.g., UCL, NUST, PU"
              className={inputClass + ' font-mono uppercase tracking-wider'}
            />
          </div>
          <div>
            <label className={labelClass}>Library Department Name</label>
            <input
              type="text"
              value={draft.library_department_name || draft.library_name || ''}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  library_name: e.target.value,
                  library_department_name: e.target.value,
                }))
              }
              placeholder="e.g., Central Campus Library"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Official Signatory Title</label>
            <input
              type="text"
              value={draft.signatory_title || ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, signatory_title: e.target.value }))}
              placeholder="e.g., Chief Librarian / Director of Libraries"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Campus Address / Location</label>
            <input
              type="text"
              value={draft.campus_address || ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, campus_address: e.target.value }))}
              placeholder="e.g., Main Campus, Academic Block"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Library Contact Phone</label>
            <input
              type="text"
              value={draft.phone || ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
              placeholder="e.g., +92-969-510012"
              className={inputClass}
            />
          </div>
          <div className="md:col-span-2">
            <label className={labelClass}>Library Email / Helpdesk</label>
            <input
              type="email"
              value={draft.email || ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))}
              placeholder="e.g., library@university.edu"
              className={inputClass}
            />
          </div>
        </div>

        {/* Authorized Signatory & Automatic Black & White Transparent Signature Sub-Panel */}
        <div className={subPanelClass + ' ulm-preserve-glass sm:p-5 space-y-4'}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className={sectionIconBoxClass}>
                <PenTool className="w-[18px] h-[18px] stroke-[1.9]" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-[13.5px] font-extrabold text-slate-900 dark:text-white">
                    Authorized Signatory &amp; B&amp;W Signature
                  </h4>
                  {draft.signatory_signature_data_uri ? (
                    <span className={microTagActiveClass}>
                      <span className="w-1.5 h-1.5 rounded-[2px] bg-emerald-500 shrink-0" />
                      <span>B&amp;W TRANSPARENT PNG ACTIVE</span>
                    </span>
                  ) : (
                    <span className={microTagNeutralClass}>
                      <span className="w-1.5 h-1.5 rounded-[2px] bg-violet-600 dark:bg-amber-400 shrink-0" />
                      <span>NO SIGNATURE UPLOADED</span>
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Upload any photo or scan of a handwritten signature — automatically converted to pure Black &amp; White with transparent background for CR80 ID Cards, Printouts, PDFs &amp; Clearance Certificates.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={isProcessingSig}
                onClick={() => sigInputRef.current?.click()}
              >
                <Upload className="w-3.5 h-3.5" strokeWidth={2} />
                <span>
                  {isProcessingSig
                    ? 'Converting to B&W...'
                    : draft.signatory_signature_data_uri
                    ? 'Replace Signature'
                    : 'Upload Signature'}
                </span>
              </Button>
              {draft.signatory_signature_data_uri && (
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  onClick={handleRemoveSignature}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Remove Signature</span>
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
            {/* Left: Signatory Title Presets + Ink Clarity Slider */}
            <div className="lg:col-span-7 space-y-3">
              <div>
                <span className={labelClass}>Quick Signatory Role Presets</span>
                <div className="flex flex-wrap gap-1.5">
                  {SIGNATORY_TITLE_PRESETS.map((preset) => {
                    const isActive =
                      (draft.signatory_title || '').trim().toLowerCase() === preset.toLowerCase();
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, signatory_title: preset }))}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-[#4c1d95] text-white border-[#4c1d95] dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 shadow-xs'
                            : 'bg-white/95 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border-slate-300/85 dark:border-white/14 hover:border-violet-500/60 dark:hover:border-amber-400/50'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-white/90 dark:bg-[#0b071b]/65 border border-slate-200/90 dark:border-white/12 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300 shrink-0" />
                    <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 truncate">
                      Ink Clarity / Paper Removal
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {sigThreshold !== 185 && (
                      <button
                        type="button"
                        onClick={() => handleSignatureThresholdChange(185)}
                        className="text-[11px] font-semibold text-slate-500 hover:text-violet-700 dark:text-slate-400 dark:hover:text-amber-300 transition-colors cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                    <span className="font-mono text-[11.5px] font-bold px-2 py-0.5 rounded-md bg-violet-600/10 text-violet-800 border border-violet-600/20 dark:bg-amber-400/12 dark:text-amber-300 dark:border-amber-400/25">
                      {sigThreshold}
                    </span>
                  </div>
                </div>

                <div className="relative flex items-center py-1">
                  <input
                    type="range"
                    min={110}
                    max={235}
                    step={1}
                    aria-label="Ink Clarity and Paper Removal Threshold"
                    value={sigThreshold}
                    onChange={(e) => handleSignatureThresholdChange(Number(e.target.value))}
                    className="w-full h-2 rounded-full appearance-none cursor-pointer bg-slate-200 dark:bg-white/15 accent-violet-700 dark:accent-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 dark:focus-visible:ring-amber-400/40 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-violet-700 dark:[&::-webkit-slider-thumb]:bg-amber-400 [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-110 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-violet-700 dark:[&::-moz-range-thumb]:bg-amber-400 [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow-md"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400 leading-tight">
                  <span>110 · Less shadow</span>
                  <span className="font-medium text-slate-600 dark:text-slate-300">185 · Balanced</span>
                  <span className="text-right">235 · Finer ink</span>
                </div>
              </div>
            </div>

            {/* Right: Live CR80 Footer Signature Strip Preview */}
            <div className="lg:col-span-5 min-w-0">
              <span className={labelClass}>Live CR80 Card Footer Preview</span>
              <div className="cr80-card relative overflow-hidden rounded-xl bg-[#F8FAFC] border border-slate-300/90 shadow-inner p-3.5 flex items-end justify-between gap-3 min-h-[96px]">
                <div className="flex flex-col gap-1 opacity-75 select-none min-w-0">
                  <div className="flex items-end gap-[2px] h-5">
                    {[2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 3, 1, 2, 1, 2, 1, 3].map((w, idx) => (
                      <div
                        key={idx}
                        className="bg-slate-900 h-full"
                        style={{ width: `${w}px` }}
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[8px] font-bold tracking-[0.12em] text-slate-700 truncate">
                    *{memberIdPreview}*
                  </span>
                </div>

                <div className="shrink-0 flex flex-col items-end justify-end text-right min-w-[116px] max-w-[58%]">
                  {isProcessingSig ? (
                    <span className="text-[9.5px] font-semibold text-violet-700 mb-1.5 animate-pulse">
                      Updating signature...
                    </span>
                  ) : draft.signatory_signature_data_uri ? (
                    <img
                      key={`sig-preview-${sigVersion}-${sigThreshold}`}
                      src={draft.signatory_signature_data_uri}
                      alt={`${draft.signatory_title || 'Chief Librarian'} signature`}
                      className="h-9 max-w-[130px] object-contain object-right -mb-0.5 select-none pointer-events-none transition-all duration-150"
                      style={{
                        filter: rawSigUpload
                          ? 'grayscale(100%) contrast(140%)'
                          : `grayscale(100%) contrast(${Math.round(100 + ((sigThreshold - 110) / 125) * 90)}%)`,
                        opacity: rawSigUpload
                          ? 1
                          : Math.max(0.45, Math.min(1, 0.55 + ((sigThreshold - 110) / 125) * 0.45)),
                      }}
                    />
                  ) : (
                    <span className="text-[9.5px] italic text-slate-500 mb-1.5">
                      Signature appears here
                    </span>
                  )}
                  <div className="w-full border-t border-slate-400/80 pt-1">
                    <div
                      className="text-[10px] font-bold italic text-[#3B1054] leading-tight truncate"
                      style={{ fontFamily: "'Cinzel', Georgia, serif" }}
                    >
                      {(draft.signatory_title || 'Chief Librarian').trim()}
                    </div>
                    <div className="text-[7px] font-bold uppercase tracking-[0.07em] text-slate-600 leading-tight truncate mt-0.5">
                      ISSUING AUTHORITY · {resolvedShortCode}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CARD 2: Currency, Overdue Fines & Role Borrowing Limits */}
      <section className={glassCardClass}>
        <div className="flex items-center gap-3">
          <div className={sectionIconBoxClass}>
            <Coins className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-white leading-snug">
              2. Currency, Overdue Fines &amp; Role Borrowing Limits
            </h3>
            <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              Applied live across Circulation Desk, Barcode Station, Clearance Certificates, Receipts, and Overdue Reports
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="lg:col-span-2">
            <label className={labelClass}>Currency Preset</label>
            <select
              value={currentPresetValue}
              onChange={(e) => handleCurrencyPresetChange(e.target.value)}
              className={inputClass + ' cursor-pointer'}
            >
              {CURRENCY_PRESETS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Currency Symbol</label>
            <input
              type="text"
              maxLength={8}
              value={draft.currency_symbol || 'Rs.'}
              onChange={(e) => setDraft((prev) => ({ ...prev, currency_symbol: e.target.value }))}
              placeholder="Rs., $, £, €"
              className={inputClass + ' font-mono font-bold'}
            />
          </div>
          <div>
            <label className={labelClass}>Fine Per Day ({draft.currency_symbol || 'Rs.'})</label>
            <input
              type="number"
              min={0}
              value={draft.fine_per_day ?? draft.fine_per_day_pkr ?? 10}
              onChange={(e) => {
                const v = Math.max(0, Number(e.target.value) || 0);
                setDraft((prev) => ({ ...prev, fine_per_day: v, fine_per_day_pkr: v }));
              }}
              className={inputClass + ' font-mono'}
            />
          </div>
          <div>
            <label className={labelClass}>Max Unpaid Fine Cap</label>
            <input
              type="number"
              min={0}
              value={draft.max_unpaid_fine ?? draft.max_unpaid_fine_pkr ?? 500}
              onChange={(e) => {
                const v = Math.max(0, Number(e.target.value) || 0);
                setDraft((prev) => ({ ...prev, max_unpaid_fine: v, max_unpaid_fine_pkr: v }));
              }}
              className={inputClass + ' font-mono'}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Max Renewals & Live Fine Preview */}
          <div className={subPanelClass + ' space-y-3'}>
            <div>
              <label className={labelClass}>Max Loan Renewals Per Issue</label>
              <input
                type="number"
                min={0}
                max={20}
                value={draft.max_renewals ?? 2}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, max_renewals: Math.max(0, Number(e.target.value) || 0) }))
                }
                className={inputClass + ' font-mono'}
              />
            </div>
            <div className="pt-2.5 border-t border-slate-200/80 dark:border-white/10 text-[12px] text-slate-600 dark:text-slate-400 space-y-1.5">
              <div className="flex justify-between">
                <span>Daily Overdue Preview:</span>
                <strong className="font-mono text-slate-900 dark:text-white">
                  {formatLibraryCurrency(Number(draft.fine_per_day ?? 10), draft)}/day
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Circulation Block Cap:</span>
                <strong className="font-mono text-rose-600 dark:text-rose-400">
                  {formatLibraryCurrency(Number(draft.max_unpaid_fine ?? 500), draft)}
                </strong>
              </div>
            </div>
          </div>

          {/* 4-Row Compact Role Policy Grid */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-200/90 dark:border-white/12 overflow-hidden bg-white/70 dark:bg-white/[0.025]">
            <div className="grid grid-cols-3 gap-3 px-4 py-2.5 bg-slate-100/85 dark:bg-white/[0.05] border-b border-slate-200/90 dark:border-white/12 text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300">
              <span>Borrower Role</span>
              <span>Max Books Quota</span>
              <span>Loan Duration (Days)</span>
            </div>
            <div className="divide-y divide-slate-200/80 dark:divide-white/10">
              {ROLE_ORDER.map((role) => {
                const rule = rolePolicies[role] || DEFAULT_UNIVERSAL_CONFIG.role_policies[role];
                return (
                  <div
                    key={role}
                    className="grid grid-cols-3 gap-3 items-center px-4 py-2.5 hover:bg-slate-50/80 dark:hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <BookOpen className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300 shrink-0" />
                      <span className="text-[13px] font-bold text-slate-800 dark:text-slate-100 truncate">
                        {role}
                      </span>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={rule.max_books}
                      onChange={(e) => updateRolePolicy(role, 'max_books', e.target.value)}
                      className={inputClass + ' font-mono'}
                    />
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={rule.loan_days}
                      onChange={(e) => updateRolePolicy(role, 'loan_days', e.target.value)}
                      className={inputClass + ' font-mono'}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* CARD 3: Academic Departments, Degree Levels & Sessions */}
      <section className={glassCardClass}>
        <div className="flex items-center gap-3">
          <div className={sectionIconBoxClass}>
            <GraduationCap className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-white leading-snug">
              3. Academic Departments, Degree Levels &amp; Sessions
            </h3>
            <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              Populates dropdowns inside Enroll / Edit Borrower modals while still allowing custom entries
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Departments */}
          <div className={subPanelClass + ' flex flex-col'}>
            <label className={labelClass}>Departments ({departments.length})</label>
            <div className="flex items-center gap-2 mb-3">
              <input
                type="text"
                value={newDepartment}
                onChange={(e) => setNewDepartment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChipItem('departments', newDepartment, () => setNewDepartment(''));
                  }
                }}
                placeholder="Add department..."
                className={inputClass + ' flex-1 min-w-0'}
              />
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={() => addChipItem('departments', newDepartment, () => setNewDepartment(''))}
                className="shrink-0 h-10"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Add</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto custom-scrollbar pr-1">
              {departments.map((dept) => (
                <span
                  key={dept}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-semibold bg-white/95 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200/90 dark:border-white/12 hover:border-violet-400/60 dark:hover:border-amber-400/40 transition-colors"
                >
                  {dept}
                  <button
                    type="button"
                    onClick={() => removeChipItem('departments', dept)}
                    className="text-slate-400 hover:text-rose-500 transition-colors cursor-pointer !min-h-0"
                    aria-label={`Remove ${dept}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Degree Levels */}
          <div className={subPanelClass + ' flex flex-col'}>
            <label className={labelClass}>Degree Levels ({degreeLevels.length})</label>
            <div className="flex items-center gap-2 mb-3">
              <input
                type="text"
                value={newDegreeLevel}
                onChange={(e) => setNewDegreeLevel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChipItem('degree_levels', newDegreeLevel, () => setNewDegreeLevel(''));
                  }
                }}
                placeholder="e.g., BS, MS, PhD..."
                className={inputClass + ' flex-1 min-w-0'}
              />
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={() => addChipItem('degree_levels', newDegreeLevel, () => setNewDegreeLevel(''))}
                className="shrink-0 h-10"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Add</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto custom-scrollbar pr-1">
              {degreeLevels.map((deg) => (
                <span
                  key={deg}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-semibold bg-white/95 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200/90 dark:border-white/12 hover:border-violet-400/60 dark:hover:border-amber-400/40 transition-colors"
                >
                  {deg}
                  <button
                    type="button"
                    onClick={() => removeChipItem('degree_levels', deg)}
                    className="text-slate-400 hover:text-rose-500 transition-colors cursor-pointer !min-h-0"
                    aria-label={`Remove ${deg}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Academic Sessions */}
          <div className={subPanelClass + ' flex flex-col'}>
            <label className={labelClass}>Academic Sessions ({academicSessions.length})</label>
            <div className="flex items-center gap-2 mb-3">
              <input
                type="text"
                value={newSession}
                onChange={(e) => setNewSession(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChipItem('academic_sessions', newSession, () => setNewSession(''));
                  }
                }}
                placeholder="e.g., FA26, 2026-2030..."
                className={inputClass + ' flex-1 min-w-0'}
              />
              <Button
                type="button"
                variant="default"
                size="default"
                onClick={() => addChipItem('academic_sessions', newSession, () => setNewSession(''))}
                className="shrink-0 h-10"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Add</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto custom-scrollbar pr-1">
              {academicSessions.map((session) => (
                <span
                  key={session}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-mono font-semibold bg-white/95 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200/90 dark:border-white/12 hover:border-violet-400/60 dark:hover:border-amber-400/40 transition-colors"
                >
                  {session}
                  <button
                    type="button"
                    onClick={() => removeChipItem('academic_sessions', session)}
                    className="text-slate-400 hover:text-rose-500 transition-colors cursor-pointer !min-h-0"
                    aria-label={`Remove ${session}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CARD 4: Barcode Prefixes, Terminology & Language Options */}
      <section className={glassCardClass}>
        <div className="flex items-center gap-3">
          <div className={sectionIconBoxClass}>
            <Barcode className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-white leading-snug">
              4. Barcode Prefixes, Storage Terminology &amp; Script Options
            </h3>
            <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              Tailor numbering patterns, shelf unit terminology, and optional bilingual RTL fields for your campus
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className={labelClass}>Book Barcode Prefix</label>
            <input
              type="text"
              maxLength={10}
              value={draft.barcode_prefix ?? ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, barcode_prefix: e.target.value }))}
              placeholder="e.g., UCL or 0092"
              className={inputClass + ' font-mono'}
            />
          </div>
          <div>
            <label className={labelClass}>Accession Number Prefix</label>
            <input
              type="text"
              maxLength={10}
              value={draft.accession_prefix ?? ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, accession_prefix: e.target.value }))}
              placeholder="e.g., ACC- or leave blank"
              className={inputClass + ' font-mono'}
            />
          </div>
          <div>
            <label className={labelClass}>Storage Unit Terminology</label>
            <select
              value={draft.storage_unit_label || 'Almari'}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  storage_unit_label: e.target.value as 'Almari' | 'Cupboard' | 'Stack' | 'Rack',
                }))
              }
              className={inputClass + ' cursor-pointer'}
            >
              {STORAGE_UNIT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label className={labelClass}>Member ID Pattern (Tokens: {'{SHORTCODE}'}, {'{SESSION}'}, {'{ROLL}'})</label>
            <input
              type="text"
              value={draft.member_id_pattern || '{SHORTCODE}-{SESSION}-{ROLL}'}
              onChange={(e) => setDraft((prev) => ({ ...prev, member_id_pattern: e.target.value }))}
              placeholder="{SHORTCODE}-{SESSION}-{ROLL}"
              className={inputClass + ' font-mono'}
            />
          </div>
          <div className="flex flex-col justify-end">
            <div className="h-10 px-3.5 rounded-xl bg-violet-600/8 border border-violet-600/20 dark:bg-amber-400/10 dark:border-amber-400/25 flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-violet-800 dark:text-amber-300">
                Live Preview
              </span>
              <span className="font-mono text-[13px] font-extrabold text-violet-900 dark:text-amber-200">
                {memberIdPreview}
              </span>
            </div>
          </div>
        </div>

        {/* RTL Bilingual Toggle Bar */}
        <div className={subPanelClass + ' flex flex-col sm:flex-row sm:items-center justify-between gap-4'}>
          <div className="flex items-start gap-3">
            <div className={sectionIconBoxClass}>
              <Languages className="w-[18px] h-[18px] stroke-[1.9]" />
            </div>
            <div>
              <div className="text-[13.5px] font-bold text-slate-900 dark:text-white">
                Enable Secondary RTL Script Fields (Urdu / Arabic / Pashto)
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                Turn off for English-only campuses to hide RTL name inputs in Borrower Enrollment and Forms.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {draft.enable_rtl_secondary_fields !== false && (
              <select
                value={draft.secondary_script_label || 'Urdu'}
                onChange={(e) => setDraft((prev) => ({ ...prev, secondary_script_label: e.target.value }))}
                className={inputClass + ' w-32 cursor-pointer'}
              >
                {SECONDARY_SCRIPT_OPTIONS.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={draft.enable_rtl_secondary_fields !== false}
              aria-label="Enable Secondary RTL Script Fields"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  enable_rtl_secondary_fields: !(prev.enable_rtl_secondary_fields !== false),
                }))
              }
              className={`relative inline-flex w-[44px] h-[24px] shrink-0 items-center rounded-full border-0 transition-colors duration-200 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50 dark:focus-visible:ring-amber-400/50 ${
                draft.enable_rtl_secondary_fields !== false
                  ? 'bg-emerald-500 shadow-[inset_0_1px_2px_rgba(0,0,0,0.18)]'
                  : 'bg-slate-300 dark:bg-white/20 shadow-[inset_0_1px_2px_rgba(15,23,42,0.14)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none block w-[18px] h-[18px] rounded-full bg-white shadow-[0_1px_3px_rgba(15,23,42,0.3)] transition-transform duration-200 ease-out ${
                  draft.enable_rtl_secondary_fields !== false ? 'translate-x-[23px]' : 'translate-x-[3px]'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* CARD 5: CR80 ID Card Rules & Config Portability */}
      <section className={glassCardClass}>
        <div className="flex items-center gap-3">
          <div className={sectionIconBoxClass}>
            <CreditCard className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-white leading-snug">
              5. CR80 Smart ID Card Back Terms &amp; Config Portability
            </h3>
            <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              Supports live <code className="font-mono text-violet-700 dark:text-amber-300">{'{CURRENCY}'}</code> and{' '}
              <code className="font-mono text-violet-700 dark:text-amber-300">{'{FINE}'}</code> placeholders automatically rendered on printed CR80 cards
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {idCardTerms.map((term, idx) => (
            <div key={idx} className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-7">
                <label className={labelClass}>
                  Rule Line {idx + 1}
                </label>
                <input
                  type="text"
                  value={term}
                  onChange={(e) => updateIdCardTerm(idx, e.target.value)}
                  placeholder={`Card policy line ${idx + 1}...`}
                  className={inputClass}
                />
              </div>
              <div className="lg:col-span-5">
                <div className="h-10 px-3.5 rounded-xl bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/12 text-[12px] text-slate-600 dark:text-slate-300 flex items-center truncate">
                  <span className="font-bold text-violet-700 dark:text-amber-300 mr-1.5 shrink-0">•</span>
                  <span className="truncate">{formatIdCardTerm(term, draft) || 'Empty line'}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Footer Portability Bar (Single Place for Export / Import Config JSON) */}
        <div className="pt-4 border-t border-slate-200/85 dark:border-white/12 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[12px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>
              Persisted to Local Storage &amp; IndexedDB with zero impact on existing books, borrowers, or circulation loans.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCampusConfig}
            >
              <Download className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Export Config (.json)</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => importConfigInputRef.current?.click()}
            >
              <FileUp className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Import Config (.json)</span>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
};

export default UniversityProfileTab;
