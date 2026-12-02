import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Printer,
  IdCard,
  Layers,
  FileDown,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Sliders,
  RotateCcw,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { Borrower } from '../../types/library';
import {
  UlmSmartIdCard,
  CardMemberData,
  DEFAULT_STUDENT,
  SAMPLE_CARD_PRESETS,
  borrowerToCardMemberData,
  resolveCardRoleBadge,
} from '../library/UlmSmartIdCard';
import { PdfGeneratorService, CardPdfLayout } from '../../services/pdfGeneratorService';
import {
  buildCr80CardsPrintHtml,
  isSandboxedPreviewIframe,
  openPrintablePdfDocument,
  printIsolatedHtml,
  renderCr80SideToDataUrl,
  saveJsPdfDocumentDetailed,
  type RenderedCr80CardImages,
} from '../../services/printAndPdfEngine';
import {
  getActiveUniversityLogo,
  getSanitizedShortCode,
  useInstitutionalIdentity,
} from '../../utils/themeTransition';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { resolveMemberCardStanding } from '../../utils/memberStanding';
import { Button } from '../ui/cnippet-button';
import { CustomSelect, type SelectOption } from '../ui/CustomSelect';

interface MemberCardPrintModalProps {
  borrower: Borrower | null;
  members?: Borrower[];
  allMembers?: Borrower[];
  isOpen: boolean;
  onClose: () => void;
}

const ROLE_PRESET_MAP: Record<string, string> = {
  role_faculty: 'FACULTY CARD',
  role_teacher: 'TEACHER CARD',
  role_staff: 'STAFF CARD',
  role_student: 'STUDENT CARD',
  role_scholar: 'RESEARCH SCHOLAR',
};

const ROLE_BADGE_OPTIONS = [
  'FACULTY CARD',
  'TEACHER CARD',
  'STAFF CARD',
  'STUDENT CARD',
  'RESEARCH SCHOLAR',
  'VISITOR CARD',
] as const;

export const MemberCardPrintModal: React.FC<MemberCardPrintModalProps> = ({
  borrower,
  members: passedMembers,
  allMembers,
  isOpen,
  onClose,
}) => {
  const identity = useInstitutionalIdentity();
  const [activeSide, setActiveSide] = useState<'both' | 'front' | 'back'>('both');
  const [cardLayout, setCardLayout] = useState<CardPdfLayout>('cr80_single');
  const [selectedMemberIndex, setSelectedMemberIndex] = useState<number>(0);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>('selected');
  const [showFieldEditor, setShowFieldEditor] = useState<boolean>(true);
  const [watermarkAlpha, setWatermarkAlpha] = useState<number>(6.5);
  const [editorFields, setEditorFields] = useState<CardMemberData>(DEFAULT_STUDENT);
  const [activeAction, setActiveAction] = useState<'pdf' | 'print' | null>(null);
  const isGenerating = activeAction !== null;
  const [lastGeneratedPdf, setLastGeneratedPdf] = useState<{ url: string; filename: string } | null>(null);
  const [renderProgress, setRenderProgress] = useState<{ done: number; total: number } | null>(null);
  const [statusNotification, setStatusNotification] = useState<{
    type: 'info' | 'success' | 'warn';
    message: string;
  } | null>(null);

  // Selected batch passed to the modal
  const memberList: Borrower[] = useMemo(() => {
    if (passedMembers && passedMembers.length > 0) return passedMembers;
    if (borrower) return [borrower];
    return [];
  }, [passedMembers, borrower]);

  // Complete directory available for all_members & individual member:<id> presets
  const directoryMembers: Borrower[] = useMemo(() => {
    const map = new Map<string, Borrower>();
    for (const m of memberList) {
      if (m?.id) map.set(m.id, m);
    }
    for (const m of allMembers || []) {
      if (m?.id && !map.has(m.id)) map.set(m.id, m);
    }
    return Array.from(map.values());
  }, [memberList, allMembers]);

  // Active navigable list based on whether all_members preset is selected
  const activeNavList: Borrower[] = useMemo(() => {
    if (selectedPresetKey === 'all_members' && directoryMembers.length > 0) {
      return directoryMembers;
    }
    return memberList;
  }, [selectedPresetKey, directoryMembers, memberList]);

  const currentMember = activeNavList[selectedMemberIndex] || memberList[0] || null;

  // Initialize modal state cleanly whenever opened
  useEffect(() => {
    if (!isOpen) return;
    const initialMember = memberList[0] || null;
    setSelectedMemberIndex(0);
    setSelectedPresetKey(
      memberList.length > 1
        ? 'all_members'
        : initialMember
        ? 'selected'
        : 'student_default'
    );
    setEditorFields(
      initialMember
        ? borrowerToCardMemberData(initialMember)
        : { ...DEFAULT_STUDENT }
    );
    setStatusNotification(null);
    setActiveAction(null);
    setLastGeneratedPdf((prev) => {
      if (prev?.url) {
        try {
          URL.revokeObjectURL(prev.url);
        } catch {
          // ignore
        }
      }
      return null;
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, memberList, onClose]);

  // Clean up any active PDF Blob URL when modal unmounts or closes
  useEffect(() => {
    return () => {
      if (lastGeneratedPdf?.url) {
        try {
          URL.revokeObjectURL(lastGeneratedPdf.url);
        } catch {
          // ignore
        }
      }
    };
  }, [lastGeneratedPdf]);

  const presetOptions = useMemo<SelectOption[]>(() => {
    const opts: SelectOption[] = [];

    if (memberList[0]) {
      const m = memberList[0];
      opts.push({
        value: 'selected',
        label: `Selected: ${m.name}`,
        sublabel: `${m.university_id || m.student_id || 'Active Member'} · Current Selection`,
        badge: resolveCardRoleBadge(m),
      });
    }

    if (directoryMembers.length > 1) {
      opts.push({
        value: 'all_members',
        label: `All Members Batch (${directoryMembers.length} Cards)`,
        sublabel: 'Preserves each member’s real role badge',
        badge: 'BATCH',
      });
    }

    opts.push(
      { value: 'role_faculty', label: 'Role Override: Faculty', sublabel: 'Apply FACULTY CARD header badge', badge: 'FACULTY' },
      { value: 'role_teacher', label: 'Role Override: Teacher', sublabel: 'Apply TEACHER CARD header badge', badge: 'TEACHER' },
      { value: 'role_staff', label: 'Role Override: Staff', sublabel: 'Apply STAFF CARD header badge', badge: 'STAFF' },
      { value: 'role_student', label: 'Role Override: Student', sublabel: 'Apply STUDENT CARD header badge', badge: 'STUDENT' },
      { value: 'role_scholar', label: 'Role Override: Scholar', sublabel: 'Apply RESEARCH SCHOLAR header badge', badge: 'SCHOLAR' }
    );

    if (directoryMembers.length > 0) {
      for (const m of directoryMembers.slice(0, 100)) {
        opts.push({
          value: `member:${m.id}`,
          label: m.name,
          sublabel: m.university_id || m.student_id || m.department || 'Registered Member',
          badge: resolveCardRoleBadge(m),
        });
      }
    }

    opts.push(
      { value: 'student_default', label: 'Sample Student: Asad Zeb', sublabel: 'BSCS-23-42 · Template', badge: 'SAMPLE' },
      { value: 'faculty_sample', label: 'Sample Faculty: Dr. Kamran Ullah Marwat', sublabel: 'Faculty Template', badge: 'SAMPLE' },
      { value: 'teacher_sample', label: 'Sample Teacher: Prof. Rehmat Ullah Khan', sublabel: 'Teacher Template', badge: 'SAMPLE' },
      { value: 'staff_sample', label: 'Sample Staff: Tariq Mahmood Khan', sublabel: 'Staff Template', badge: 'SAMPLE' },
      { value: 'scholar_sample', label: 'Sample Scholar: Ayesha Gul Marwat', sublabel: 'Research Scholar Template', badge: 'SAMPLE' }
    );

    return opts;
  }, [memberList, directoryMembers]);

  const sheetOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: 'cr80_single',
        label: 'Exact CR80 Pages',
        sublabel: '85.60 × 53.98 mm · Direct PVC card printer',
        badge: 'CR80',
      },
      {
        value: 'a4_sheet_10',
        label: 'A4 Sheet (Front + Back Side-by-Side)',
        sublabel: 'Up to 10 slots per sheet · With crop marks',
        badge: 'A4',
      },
      {
        value: 'a4_duplex',
        label: 'Double-Sided A4 Duplex',
        sublabel: 'Fronts on p1 · Mirrored backs on p2',
        badge: 'DUPLEX',
      },
    ],
    []
  );

  if (!isOpen) return null;

  // Synchronize all editorFields immediately whenever Preset changes
  const handlePresetChange = (presetKey: string) => {
    setSelectedPresetKey(presetKey);
    setStatusNotification(null);

    if (presetKey === 'selected') {
      const target = memberList[0] || directoryMembers[0] || null;
      setSelectedMemberIndex(0);
      setEditorFields(target ? borrowerToCardMemberData(target) : { ...DEFAULT_STUDENT });
      return;
    }

    if (presetKey === 'all_members') {
      const target = directoryMembers[0] || memberList[0] || null;
      setSelectedMemberIndex(0);
      setEditorFields(target ? borrowerToCardMemberData(target) : { ...DEFAULT_STUDENT });
      return;
    }

    if (presetKey.startsWith('member:')) {
      const id = presetKey.slice('member:'.length);
      const foundIdx = directoryMembers.findIndex((m) => m.id === id);
      const found = foundIdx >= 0 ? directoryMembers[foundIdx] : null;
      if (found) {
        const navIdx = memberList.findIndex((m) => m.id === id);
        if (navIdx >= 0) setSelectedMemberIndex(navIdx);
        setEditorFields(borrowerToCardMemberData(found));
      }
      return;
    }

    if (ROLE_PRESET_MAP[presetKey]) {
      const nextBadge = ROLE_PRESET_MAP[presetKey];
      setEditorFields((prev) => ({
        ...prev,
        role: resolveCardRoleBadge(prev, nextBadge),
      }));
      return;
    }

    if (SAMPLE_CARD_PRESETS[presetKey]) {
      setEditorFields({
        ...SAMPLE_CARD_PRESETS[presetKey],
        role: resolveCardRoleBadge(SAMPLE_CARD_PRESETS[presetKey]),
      });
    }
  };

  const handleNavigateMember = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(activeNavList.length - 1, nextIndex));
    setSelectedMemberIndex(clamped);
    const target = activeNavList[clamped];
    if (target) {
      setEditorFields(borrowerToCardMemberData(target));
    }
  };

  const handleFieldChange = (field: keyof CardMemberData, value: string) => {
    setEditorFields((prev) => ({
      ...prev,
      [field]: field === 'role' ? resolveCardRoleBadge(prev, value) : value,
    }));
  };

  const handleResetFields = () => {
    setWatermarkAlpha(6.5);
    if (selectedPresetKey.startsWith('member:')) {
      const id = selectedPresetKey.slice('member:'.length);
      const found = directoryMembers.find((m) => m.id === id);
      if (found) {
        setEditorFields(borrowerToCardMemberData(found));
        return;
      }
    }
    if (SAMPLE_CARD_PRESETS[selectedPresetKey]) {
      setEditorFields({ ...SAMPLE_CARD_PRESETS[selectedPresetKey] });
      return;
    }
    if (currentMember) {
      setEditorFields(borrowerToCardMemberData(currentMember));
    } else {
      setSelectedPresetKey('student_default');
      setEditorFields({ ...DEFAULT_STUDENT });
    }
  };

  // Single source of truth for BOTH Save as PDF and Print CR80 Card
  // Merges 100% of live editorFields for the active card and real per-member resolveCardRoleBadge(m) for batch cards
  const getCardsForOutput = (): CardMemberData[] => {
    const activeCard: CardMemberData = {
      ...editorFields,
      role: resolveCardRoleBadge(editorFields, editorFields.role),
    };

    if (selectedPresetKey === 'all_members' && activeNavList.length > 1) {
      return activeNavList.map((m, idx) =>
        idx === selectedMemberIndex
          ? activeCard
          : borrowerToCardMemberData(m)
      );
    }

    return [activeCard];
  };

  const cardsOutputCount =
    selectedPresetKey === 'all_members' && activeNavList.length > 1
      ? activeNavList.length
      : 1;

  // Handle Save as PDF (uses exact 300-DPI CR80 Master Canvas Renderer — always fresh Blob & unique filename)
  const handleSaveAsPdf = async () => {
    if (activeAction !== null) return;
    setActiveAction('pdf');
    setStatusNotification({
      type: 'info',
      message: 'Rendering 300-DPI CR80 master cards for PDF export...',
    });

    try {
      const outputCards = getCardsForOutput();
      const shortCode = getSanitizedShortCode(identity);
      const rawMemberId =
        outputCards.length === 1
          ? outputCards[0]?.memberId || 'Member'
          : `Batch_${outputCards.length}`;
      const safeMemberId =
        String(rawMemberId)
          .replace(/[^A-Za-z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'Member';
      const uniqueFilename = `${shortCode}_ID_Card_${safeMemberId}_${Date.now().toString().slice(-4)}.pdf`;

      setRenderProgress({ done: 0, total: outputCards.length });
      const result = await PdfGeneratorService.generateMemberCardsPdf(
        selectedPresetKey === 'all_members' ? activeNavList : currentMember ? [currentMember] : [],
        {
          layout: cardLayout,
          side: activeSide,
          watermarkAlpha,
          cards: outputCards,
          identity,
        }
      );
      setRenderProgress({ done: outputCards.length, total: outputCards.length });

      const saved = await saveJsPdfDocumentDetailed(result.doc, uniqueFilename, {
        keepBlobUrl: true,
      });
      if (!saved.ok) {
        throw new Error('Browser blocked the PDF download. Please allow downloads and try again.');
      }

      if (saved.blobUrl) {
        setLastGeneratedPdf({ url: saved.blobUrl, filename: saved.filename });
      }

      setStatusNotification({
        type: 'success',
        message: `Saved ${result.cardCount} CR80 card(s) across ${result.pageCount} page(s) to ${saved.filename}`,
      });
      notifyGlassToast({
        type: 'success',
        title: 'ID Card PDF Saved',
        message: `Saved ${result.cardCount} CR80 card(s) across ${result.pageCount} page(s).`,
        meta: saved.filename,
      });
    } catch (err: any) {
      setStatusNotification({
        type: 'warn',
        message: `Failed to export PDF: ${err?.message || 'Error occurred'}`,
      });
      notifyGlassToast({
        type: 'danger',
        title: 'PDF Export Failed',
        message: err?.message || 'Failed to generate CR80 ID card PDF.',
      });
    } finally {
      setActiveAction(null);
      setRenderProgress(null);
    }
  };

  // Handle Print CR80 Card (uses the EXACT SAME 300-DPI CR80 Master Canvas Renderer)
  const handlePrint = async () => {
    if (activeAction !== null) return;
    setActiveAction('print');
    setStatusNotification({
      type: 'info',
      message: 'Rendering pixel-perfect 300-DPI CR80 print sheet...',
    });

    try {
      const outputCards = getCardsForOutput();
      const nativeApi =
        typeof window !== 'undefined'
          ? (window as any).desktopAPI || (window as any).electronAPI
          : null;
      const willUseIframeFallback =
        !nativeApi?.printCurrentView && isSandboxedPreviewIframe();

      const openCr80PdfFallback = async () => {
        const result = await PdfGeneratorService.generateMemberCardsPdf(
          selectedPresetKey === 'all_members' ? activeNavList : currentMember ? [currentMember] : [],
          {
            layout: cardLayout,
            side: activeSide,
            watermarkAlpha,
            cards: outputCards,
            identity,
          }
        );
        await openPrintablePdfDocument(result.doc, result.filename);
      };

      let html = '';
      let pageCss = '';
      if (!willUseIframeFallback) {
        const renderedCards: RenderedCr80CardImages[] = [];
        setRenderProgress({ done: 0, total: outputCards.length });
        for (let i = 0; i < outputCards.length; i++) {
          const card = outputCards[i];
          const [frontUrl, backUrl] = await Promise.all([
            activeSide === 'both' || activeSide === 'front'
              ? renderCr80SideToDataUrl(card, 'front', { watermarkAlpha, identity })
              : Promise.resolve(undefined),
            activeSide === 'both' || activeSide === 'back'
              ? renderCr80SideToDataUrl(card, 'back', { watermarkAlpha, identity })
              : Promise.resolve(undefined),
          ]);
          renderedCards.push({
            memberId: card.memberId,
            name: card.name,
            frontUrl,
            backUrl,
          });
          setRenderProgress({ done: i + 1, total: outputCards.length });
          if (i % 5 === 4) {
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        const built = buildCr80CardsPrintHtml(renderedCards, {
          layout: cardLayout,
          activeSide,
        });
        html = built.html;
        pageCss = built.pageCss;
      }

      const printRes = await printIsolatedHtml(
        `${identity.universityName} — Member ID Card (${editorFields.name})`,
        html,
        pageCss,
        openCr80PdfFallback
      );

      if (printRes.usedPdfFallback) {
        setStatusNotification({
          type: 'success',
          message: `Opened printable 300-DPI CR80 PDF for ${outputCards.length} card${
            outputCards.length === 1 ? '' : 's'
          } — press Ctrl+P to print.`,
        });
      } else if (!printRes.success && printRes.blocked) {
        setStatusNotification({
          type: 'warn',
          message:
            'Direct printing is blocked in this preview frame. Click "Save as PDF" to download and print.',
        });
        notifyGlassToast({
          type: 'warning',
          title: 'Print Frame Blocked',
          message: 'Direct printing is blocked here. Use "Save as PDF" to download and print.',
        });
      } else {
        setStatusNotification({
          type: 'success',
          message: `300-DPI CR80 print sheet dispatched for ${outputCards.length} card${
            outputCards.length === 1 ? '' : 's'
          }.`,
        });
        notifyGlassToast({
          type: 'success',
          title: 'ID Card Ready to Print',
          message: `Dispatched ${outputCards.length} CR80 card${
            outputCards.length === 1 ? '' : 's'
          } (${activeSide === 'both' ? 'Front & Back' : activeSide === 'front' ? 'Front Only' : 'Back Only'}).`,
          meta: editorFields.memberId || undefined,
        });
      }
    } catch {
      setStatusNotification({
        type: 'warn',
        message: 'Direct printing is unavailable here. Use "Save as PDF" to export your CR80 cards.',
      });
      notifyGlassToast({
        type: 'warning',
        title: 'Print Unavailable',
        message: 'Use "Save as PDF" to export your CR80 cards.',
      });
    } finally {
      setActiveAction(null);
      setRenderProgress(null);
    }
  };

  if (typeof document === 'undefined') return null;

  const resolvedPreviewData: CardMemberData = {
    ...editorFields,
    role: resolveCardRoleBadge(editorFields, editorFields.role),
  };

  const isKnownBadge = (ROLE_BADGE_OPTIONS as readonly string[]).includes(resolvedPreviewData.role);

  return createPortal(
    <div
      className="ulm-glass-backdrop fixed inset-0 z-[9999] w-screen h-screen flex items-center justify-center p-3 sm:p-5 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md overflow-y-auto print:p-0 print:bg-white print:fixed print:inset-0 print:overflow-visible"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-5xl my-auto rounded-[26px] overflow-hidden flex flex-col max-h-[94vh] transition-all text-slate-900 dark:text-slate-100 print:border-none print:shadow-none print:w-auto print:max-w-none print:max-h-none print:bg-white print:rounded-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0 print:hidden no-print">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <IdCard className="w-4 h-4" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white font-cinzel leading-tight flex items-center gap-2 flex-wrap">
                <span>{getSanitizedShortCode(identity)} Smart Library ID Card Studio (CR80 ISO/IEC 7810 ID-1)</span>
                {cardsOutputCount > 1 && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-lg bg-violet-600/12 text-violet-800 dark:bg-amber-400/15 dark:text-amber-300 border border-violet-600/20 dark:border-amber-400/30">
                    Batch: {cardsOutputCount} Cards
                  </span>
                )}
              </h3>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                85.60 × 53.98 mm · 300-DPI Print &amp; PDF Master · Code-128B &amp; Verification QR
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </Button>
        </div>

        {/* Studio Inline Notification Banner (65% Frosted Crystal Glass) */}
        {statusNotification && (
          <div className="px-5 sm:px-6 pt-3 shrink-0 print:hidden no-print">
            <div
              role={statusNotification.type === 'warn' ? 'alert' : 'status'}
              className="ulm-glass-modal-65 relative overflow-hidden rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                    statusNotification.type === 'warn'
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-700 dark:text-amber-300'
                      : statusNotification.type === 'success'
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-700 dark:text-emerald-300'
                      : 'bg-sky-500/15 border-sky-400/35 text-sky-700 dark:text-sky-300'
                  }`}
                >
                  {statusNotification.type === 'warn' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                  ) : statusNotification.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                  ) : (
                    <Info className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[12px] font-bold text-slate-900 dark:text-white leading-tight">
                    {statusNotification.type === 'warn'
                      ? 'Export Notice'
                      : statusNotification.type === 'success'
                      ? 'CR80 Output Ready'
                      : 'Studio Processing'}
                  </div>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-snug truncate mt-0.5">
                    {statusNotification.message}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {statusNotification.type === 'success' && lastGeneratedPdf && (
                  <>
                    <a
                      href={lastGeneratedPdf.url}
                      download={lastGeneratedPdf.filename}
                      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-colors whitespace-nowrap"
                    >
                      <FileDown className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                      <span>Download PDF</span>
                    </a>
                    <a
                      href={lastGeneratedPdf.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-white/80 hover:bg-white text-slate-800 border border-slate-300/80 dark:bg-white/10 dark:hover:bg-white/16 dark:text-white dark:border-white/15 transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                      <span>Open</span>
                    </a>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setStatusNotification(null)}
                  aria-label="Dismiss status notice"
                  className="w-7 h-7 min-h-0! rounded-lg flex items-center justify-center shrink-0 text-slate-500 hover:text-slate-900 hover:bg-slate-900/8 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2.2} />
                </button>
              </div>
              <div
                className={`absolute bottom-0 left-0 right-0 h-[2px] ${
                  statusNotification.type === 'warn'
                    ? 'bg-gradient-to-r from-amber-400 to-orange-400'
                    : statusNotification.type === 'success'
                    ? 'bg-gradient-to-r from-emerald-400 to-teal-400'
                    : 'bg-gradient-to-r from-violet-400 to-sky-400'
                }`}
              />
            </div>
          </div>
        )}

        {/* Large Batch (>50 Cards) Guidance Banner & Live Rendering Progress */}
        {cardsOutputCount > 50 && (
          <div className="px-6 py-2 bg-amber-500/10 border-b border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-center gap-2 shrink-0 print:hidden no-print">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              Large batch selected (<strong>{cardsOutputCount} cards</strong> at 300-DPI). For fastest printing and lower memory usage, consider exporting batches of up to 50 cards via &ldquo;Save as PDF&rdquo;.
            </span>
          </div>
        )}
        {renderProgress && renderProgress.total > 1 && (
          <div className="px-6 py-2 bg-purple-500/10 border-b border-purple-500/25 shrink-0 print:hidden no-print space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-purple-900 dark:text-purple-200">
              <span>Rendering 300-DPI CR80 Cards...</span>
              <span>{renderProgress.done} / {renderProgress.total} ({Math.round((renderProgress.done / Math.max(1, renderProgress.total)) * 100)}%)</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-violet-700 dark:bg-amber-400 transition-all duration-150"
                style={{ width: `${Math.min(100, Math.round((renderProgress.done / Math.max(1, renderProgress.total)) * 100))}%` }}
              />
            </div>
          </div>
        )}

        {/* Balanced 2-Row Frosted Crystal Liquid-Glass Studio Toolbar */}
        <div className="px-5 sm:px-6 py-3.5 bg-white/55 dark:bg-white/[0.03] backdrop-blur-xl border-b border-slate-300/65 dark:border-white/[0.10] space-y-3 shrink-0 print:hidden no-print">
          {/* Row 1: Side Switcher + Batch Navigator (left) | Field Editor Toggle (right) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Side Selector (Both / Front / Back) */}
              <div className="inline-flex items-center gap-1 bg-slate-200/75 dark:bg-white/[0.06] p-1 rounded-xl border border-slate-300/80 dark:border-white/[0.12]">
                {(
                  [
                    { id: 'both', label: 'Both Sides' },
                    { id: 'front', label: 'Front Side' },
                    { id: 'back', label: 'Back Side' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={activeSide === opt.id}
                    onClick={() => setActiveSide(opt.id)}
                    className={`ulm-btn-tactile h-8 min-h-0! px-3 text-xs font-semibold rounded-lg! transition-all cursor-pointer whitespace-nowrap ${
                      activeSide === opt.id
                        ? 'bg-violet-700 text-white dark:bg-amber-400 dark:text-slate-950 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Batch Member Navigator when multiple members are active */}
              {selectedPresetKey === 'all_members' && activeNavList.length > 1 && (
                <div className="inline-flex items-center gap-1 px-1.5 py-1 rounded-xl bg-white/85 dark:bg-white/[0.05] border border-slate-300/85 dark:border-white/[0.14] text-xs font-mono text-slate-700 dark:text-slate-200">
                  <button
                    type="button"
                    disabled={selectedMemberIndex <= 0}
                    onClick={() => handleNavigateMember(selectedMemberIndex - 1)}
                    className="w-7 h-7 min-h-0! rounded-lg! inline-flex items-center justify-center hover:bg-slate-200/70 dark:hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    aria-label="Previous member card"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="whitespace-nowrap px-1.5 font-semibold tabular-nums">
                    {selectedMemberIndex + 1} / {activeNavList.length}
                  </span>
                  <button
                    type="button"
                    disabled={selectedMemberIndex >= activeNavList.length - 1}
                    onClick={() => handleNavigateMember(selectedMemberIndex + 1)}
                    className="w-7 h-7 min-h-0! rounded-lg! inline-flex items-center justify-center hover:bg-slate-200/70 dark:hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    aria-label="Next member card"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Hide / Show Field Editor Toggle */}
            <Button
              type="button"
              variant={showFieldEditor ? 'secondary' : 'light-white'}
              size="sm"
              onClick={() => setShowFieldEditor((prev) => !prev)}
            >
              <Sliders className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span>{showFieldEditor ? 'Hide Field Editor' : 'Show Field Editor'}</span>
            </Button>
          </div>

          {/* Row 2: Balanced 2-Column Preset & Sheet Glass Dropdowns */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Preset Selector */}
            <div className="flex items-center gap-2.5 min-w-0">
              <label
                htmlFor="ulm-card-preset-select"
                className="text-slate-700 dark:text-slate-300 text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300 shrink-0" />
                <span>Preset</span>
              </label>
              <CustomSelect
                id="ulm-card-preset-select"
                value={selectedPresetKey}
                onChange={(val) => handlePresetChange(String(val))}
                options={presetOptions}
                searchable
                compact
                className="flex-1 min-w-0"
              />
            </div>

            {/* Print / PDF Sheet Layout Selector */}
            <div className="flex items-center gap-2.5 min-w-0">
              <label
                htmlFor="ulm-card-sheet-select"
                className="text-slate-700 dark:text-slate-300 text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Layers className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300 shrink-0" />
                <span>Sheet</span>
              </label>
              <CustomSelect
                id="ulm-card-sheet-select"
                value={cardLayout}
                onChange={(val) => setCardLayout(val as CardPdfLayout)}
                options={sheetOptions}
                searchable={false}
                compact
                className="flex-1 min-w-0"
              />
            </div>
          </div>
        </div>

        {/* Scrollable Body: Interactive Card Preview + Single Live Field Editor */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 bg-slate-900/[0.025] dark:bg-black/20 space-y-5 print:p-0 print:bg-white print:overflow-visible">
          {/* Interactive CR80 Card Preview */}
          <div className="flex flex-col items-center justify-center space-y-3 print:space-y-0">
            <div className="p-4 sm:p-5 rounded-2xl bg-white/65 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] shadow-inner flex items-center justify-center overflow-x-auto max-w-full ulm-preserve-dark print:p-0 print:bg-transparent print:border-none print:shadow-none">
              <UlmSmartIdCard
                data={resolvedPreviewData}
                crestUrl={getActiveUniversityLogo(identity)}
                watermarkAlpha={watermarkAlpha}
                side={activeSide}
              />
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 text-[11px] text-slate-600 dark:text-[#B3AABD] font-mono print:hidden no-print">
              <span>ISO/IEC 7810 ID-1 (85.60 × 53.98 mm)</span>
              <span>•</span>
              <span>Badge: <strong className="text-purple-800 dark:text-purple-300">{resolvedPreviewData.role}</strong></span>
              <span>•</span>
              {(() => {
                const liveStanding = resolveMemberCardStanding(resolvedPreviewData, resolvedPreviewData.validTill);
                const tagTone =
                  liveStanding.state === 'EXPIRING_SOON'
                    ? 'bg-amber-500/15 border-amber-400/35 text-amber-800 dark:text-amber-300'
                    : liveStanding.state === 'EXPIRED' || liveStanding.state === 'SUSPENDED'
                    ? 'bg-rose-500/15 border-rose-400/35 text-rose-700 dark:text-rose-300'
                    : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-700 dark:text-emerald-300';
                const dotTone =
                  liveStanding.state === 'EXPIRING_SOON'
                    ? 'bg-amber-500 dark:bg-amber-400'
                    : liveStanding.state === 'EXPIRED' || liveStanding.state === 'SUSPENDED'
                    ? 'bg-rose-500 dark:bg-rose-400'
                    : 'bg-emerald-500 dark:bg-emerald-400';
                return (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-sans font-bold uppercase tracking-wider ${tagTone}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-[2px] shrink-0 ${dotTone}`} />
                    <span>{liveStanding.label}</span>
                  </span>
                );
              })()}
              <span>•</span>
              <span>Watermark: {watermarkAlpha.toFixed(1)}%</span>
              <span>•</span>
              <span className="text-amber-800 dark:text-[#FFD147] font-bold">
                {resolvedPreviewData.name} ({resolvedPreviewData.memberId})
              </span>
            </div>
          </div>

          {/* Single Live Card Field Editor Panel (Cleanly toggled by showFieldEditor) */}
          {showFieldEditor && (
            <div className="ulm-stagger-card rounded-[20px] bg-white/75 dark:bg-white/[0.035] border border-slate-200/85 dark:border-white/[0.12] p-4 sm:p-5 space-y-4 print:hidden no-print">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-white/[0.10]">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-amber-600 dark:text-[#FFD147]" />
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    Live Card Field Editor &amp; Watermark Calibration
                  </h4>
                </div>
                <Button
                  type="button"
                  variant="light-white"
                  size="xs"
                  onClick={handleResetFields}
                >
                  <RotateCcw className="w-3 h-3" strokeWidth={2} />
                  <span>Reset Fields</span>
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Borrower Full Name
                  </label>
                  <input
                    type="text"
                    value={editorFields.name}
                    onChange={(e) => handleFieldChange('name', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Card Role Badge
                  </label>
                  <CustomSelect
                    value={resolvedPreviewData.role}
                    onChange={(val) => handleFieldChange('role', String(val))}
                    options={[
                      ...ROLE_BADGE_OPTIONS.map((badge) => ({
                        value: badge,
                        label: badge,
                      })),
                      ...(!isKnownBadge
                        ? [{ value: resolvedPreviewData.role, label: resolvedPreviewData.role }]
                        : []),
                    ]}
                    searchable={false}
                    className="w-full"
                    triggerClassName="h-10 px-3 text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Member ID / Barcode
                  </label>
                  <input
                    type="text"
                    value={editorFields.memberId}
                    onChange={(e) => handleFieldChange('memberId', e.target.value.toUpperCase())}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Roll No / Reg ID
                  </label>
                  <input
                    type="text"
                    value={editorFields.rollNo}
                    onChange={(e) => handleFieldChange('rollNo', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Academic Session
                  </label>
                  <input
                    type="text"
                    value={editorFields.session}
                    onChange={(e) => handleFieldChange('session', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Program / Designation
                  </label>
                  <input
                    type="text"
                    value={editorFields.program}
                    onChange={(e) => handleFieldChange('program', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Department
                  </label>
                  <input
                    type="text"
                    value={editorFields.department}
                    onChange={(e) => handleFieldChange('department', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Blood Group
                  </label>
                  <input
                    type="text"
                    value={editorFields.bloodGroup}
                    onChange={(e) => handleFieldChange('bloodGroup', e.target.value.toUpperCase())}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Borrowing Limit
                  </label>
                  <input
                    type="text"
                    value={editorFields.borrowingLimit}
                    onChange={(e) => handleFieldChange('borrowingLimit', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Holder Contact Phone
                  </label>
                  <input
                    type="text"
                    value={editorFields.phone}
                    onChange={(e) => handleFieldChange('phone', e.target.value)}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Valid Till
                  </label>
                  <input
                    type="text"
                    value={editorFields.validTill}
                    onChange={(e) => handleFieldChange('validTill', e.target.value.toUpperCase())}
                    className="ulm-compact-control w-full h-10 px-3 rounded-xl bg-white dark:bg-[#110A20]/85 border border-slate-300/90 dark:border-white/[0.14] text-slate-900 dark:text-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap truncate mb-1.5">
                    Watermark Alpha ({watermarkAlpha.toFixed(1)}%)
                  </label>
                  <div className="flex items-center gap-2 h-10">
                    <input
                      type="range"
                      min={2}
                      max={15}
                      step={0.5}
                      value={watermarkAlpha}
                      onChange={(e) => setWatermarkAlpha(parseFloat(e.target.value) || 6.5)}
                      className="flex-1 accent-amber-500 cursor-pointer"
                    />
                    <span className="font-mono text-xs text-amber-800 dark:text-[#FFD147] font-bold w-12 text-right">
                      {watermarkAlpha.toFixed(1)}%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden no-print">
          <span className="text-xs text-slate-600 dark:text-slate-300 font-mono">
            Output:{' '}
            <strong className="text-emerald-700 dark:text-emerald-400">
              {cardsOutputCount > 1 ? `${cardsOutputCount} Cards (Batch)` : resolvedPreviewData.name}
            </strong>{' '}
            ·{' '}
            <span className="text-violet-800 dark:text-amber-300 font-semibold">
              {resolvedPreviewData.role}
            </span>
          </span>

          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="light-white"
              size="sm"
              onClick={onClose}
            >
              Close
            </Button>

            {/* Save as PDF Button */}
            <Button
              type="button"
              variant="light-white"
              size="sm"
              disabled={isGenerating}
              loading={activeAction === 'pdf'}
              onClick={handleSaveAsPdf}
              title="Save exact 300-DPI CR80 PDF matching the live preview"
            >
              {activeAction !== 'pdf' && <FileDown className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2.2} />}
              <span>{activeAction === 'pdf' ? 'Saving PDF...' : 'Save as PDF'}</span>
            </Button>

            {/* Direct Print Button */}
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={isGenerating}
              loading={activeAction === 'print'}
              onClick={handlePrint}
            >
              {activeAction !== 'print' && <Printer className="w-3.5 h-3.5" strokeWidth={2} />}
              <span>{activeAction === 'print' ? 'Preparing Print...' : 'Print CR80 Card'}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default MemberCardPrintModal;
