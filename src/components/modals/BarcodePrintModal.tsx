import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Printer, Bookmark, FileDown, AlertTriangle, Layers, CheckCircle2 } from 'lucide-react';
import { Almari, Book } from '../../types/library';
import { AlmariService } from '../../services/almariService';
import { PdfGeneratorService } from '../../services/pdfGeneratorService';
import {
  buildBarcodeLabelsPrintHtml,
  openPrintablePdfDocument,
  printIsolatedHtml,
  saveJsPdfDocument,
} from '../../services/printAndPdfEngine';
import { UnlimitedStorageDriver } from '../../services/unlimitedStorageDriver';
import {
  applyMasterPlacementToBook,
  getAllKnownAlmaris,
  resolveBookLabelMetadata,
  type MasterPlacementRecord,
} from '../../utils/labelMetadata';
import { getSanitizedShortCode, useInstitutionalIdentity } from '../../utils/themeTransition';
import { CrispCode128BarcodeSvg } from '../shared/CrispCode128BarcodeSvg';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';

interface BarcodePrintModalProps {
  book: Book | null;
  isOpen: boolean;
  onClose: () => void;
  onOpenBatchStudio?: (bookId: string) => void;
}

export const BarcodePrintModal: React.FC<BarcodePrintModalProps> = ({
  book,
  isOpen,
  onClose,
  onOpenBatchStudio,
}) => {
  const identity = useInstitutionalIdentity();
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [almaris, setAlmaris] = useState<Almari[]>([]);
  const [liveBook, setLiveBook] = useState<Book | null>(book);
  const [statusNotice, setStatusNotice] = useState<{ type: 'warn' | 'success'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setStatusNotice(null);
    const initialAlmaris = getAllKnownAlmaris();
    setAlmaris(initialAlmaris);
    setLiveBook(book ? applyMasterPlacementToBook(book, undefined, initialAlmaris) : book);

    if (book) {
      const lookupKey = book.id || book.barcode || book.accession_no || '';
      void (async () => {
        try {
          const [placementsMap, freshByLookup, idbPlacement] = await Promise.all([
            AlmariService.hydratePlacementsFromIndexedDb().catch(() =>
              AlmariService.getMasterPlacements()
            ),
            lookupKey
              ? UnlimitedStorageDriver.findBookByCodeOrId<Book>(lookupKey).catch(() => null)
              : Promise.resolve(null),
            book.id
              ? UnlimitedStorageDriver.getById<MasterPlacementRecord>('placements', book.id).catch(
                  () => null
                )
              : Promise.resolve(null),
          ]);
          if (cancelled) return;
          const freshAlmaris = getAllKnownAlmaris();
          setAlmaris(freshAlmaris);

          const baseBook = freshByLookup || book;
          const effectiveMap: Record<string, MasterPlacementRecord> = { ...(placementsMap || {}) };
          if (idbPlacement && baseBook.id) {
            effectiveMap[baseBook.id] = idbPlacement;
          }
          setLiveBook(applyMasterPlacementToBook(baseBook, effectiveMap, freshAlmaris));
        } catch {
          // keep baseline book on lookup failure
        }
      })();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, book, onClose]);

  const activeBook = liveBook || book;
  if (!isOpen || !activeBook) return null;

  const shortCode = getSanitizedShortCode(identity) || 'LIB';
  const labelMeta = resolveBookLabelMetadata(activeBook, almaris, shortCode);

  const handleSaveAsPdf = async () => {
    setIsGeneratingPdf(true);
    setStatusNotice(null);
    try {
      const res = await PdfGeneratorService.generateLabelsPdf([activeBook], {
        sizePreset: 'standard',
        sheetLayout: 'thermal_roll',
        universityName: identity.universityName,
        libraryName: identity.libraryDepartmentName,
        almaris,
      });
      const uniqueSuffix = Date.now().toString().slice(-4);
      const filename = `${shortCode}_Spine_Label_${(labelMeta.barcode || labelMeta.accessionNo || 'book').replace(/[^a-zA-Z0-9_-]/g, '_')}_${uniqueSuffix}.pdf`;
      const saved = await saveJsPdfDocument(res.doc, filename);
      setStatusNotice(
        saved
          ? { type: 'success', text: `Saved PDF label (${filename}).` }
          : { type: 'warn', text: 'Unable to save PDF file. Please try again.' }
      );
      if (saved) {
        notifyGlassToast({
          type: 'success',
          title: 'Spine Label PDF Saved',
          message: `Exported barcode label for "${activeBook.book_name}".`,
          meta: filename,
        });
      }
    } catch (e: any) {
      setStatusNotice({
        type: 'warn',
        text: e?.message || 'Failed to export spine label PDF.',
      });
      notifyGlassToast({
        type: 'danger',
        title: 'PDF Export Failed',
        message: e?.message || 'Failed to export spine label PDF.',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handlePrint = async () => {
    setIsGeneratingPdf(true);
    setStatusNotice(null);
    try {
      const { html, pageCss } = buildBarcodeLabelsPrintHtml([activeBook], {
        sizePreset: 'standard',
        sheetLayout: 'thermal_roll',
        showCutLines: false,
        universityName: identity.universityName,
        libraryName: identity.libraryDepartmentName,
        almaris,
      });
      const printRes = await printIsolatedHtml(
        `${identity.universityName} — Spine Label ${labelMeta.barcode}`,
        html,
        pageCss,
        async () => {
          const res = await PdfGeneratorService.generateLabelsPdf([activeBook], {
            sizePreset: 'standard',
            sheetLayout: 'thermal_roll',
            universityName: identity.universityName,
            libraryName: identity.libraryDepartmentName,
            almaris,
          });
          const uniqueSuffix = Date.now().toString().slice(-4);
          const filename = `${shortCode}_Spine_Label_${(labelMeta.barcode || labelMeta.accessionNo || 'book').replace(/[^a-zA-Z0-9_-]/g, '_')}_${uniqueSuffix}.pdf`;
          await openPrintablePdfDocument(res.doc, filename);
        }
      );
      if (printRes.usedPdfFallback) {
        setStatusNotice({
          type: 'success',
          text: `Opened printable PDF label (${labelMeta.barcode}) — press Ctrl+P to print.`,
        });
      } else if (!printRes.success && printRes.blocked) {
        setStatusNotice({
          type: 'warn',
          text: 'Direct printing is blocked in this preview frame. Click "Save as PDF" to download and print.',
        });
        notifyGlassToast({
          type: 'warning',
          title: 'Print Unavailable',
          message: 'Use "Save as PDF" to download and print this spine label.',
        });
      } else {
        setStatusNotice({
          type: 'success',
          text: `Print dialog dispatched for 1 spine label (${labelMeta.barcode}).`,
        });
        notifyGlassToast({
          type: 'info',
          title: 'Spine Label Print Ready',
          message: `Dispatched 1 spine label to print dialog.`,
          meta: labelMeta.barcode,
        });
      }
    } catch {
      setStatusNotice({
        type: 'warn',
        text: 'Direct printing is unavailable here. Use "Save as PDF" to download your label.',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ulm-glass-backdrop bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="ulm-glass-modal-65 w-full max-w-md rounded-[26px] overflow-hidden flex flex-col text-slate-900 dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-300/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Printer className="w-4 h-4" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight truncate">
                Barcode Label Generator
              </h3>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                Thermal Spine Sticker · 63.5 × 38.1 mm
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

        {statusNotice && (
          <div
            className={`px-4 py-2 border-b text-xs flex items-center gap-2 ${
              statusNotice.type === 'warn'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-600/30 text-amber-900 dark:text-amber-200'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-600/30 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            {statusNotice.type === 'warn' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" strokeWidth={2} />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2} />
            )}
            <span>{statusNotice.text}</span>
          </div>
        )}

        {/* Printable Label Preview Area */}
        <div className="p-6 bg-slate-900/[0.03] dark:bg-black/25 flex flex-col items-center justify-center space-y-3">
          <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
            Standard 63.5 × 38.1 mm Adhesive Spine Label (1 Volume):
          </span>

          {/* Printable Sticker Container (Locked Optical Barcode Safe-Pad) */}
          <div
            id="printable-barcode-label"
            className="w-72 bg-white text-slate-950 p-4 rounded-lg shadow-md border-2 border-slate-300 space-y-2 text-center select-none ulm-barcode-safepad"
          >
            {/* Header */}
            <div className="border-b border-slate-300 pb-1.5 flex items-center justify-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-amber-600 fill-amber-600 shrink-0" />
              <span className="font-cinzel text-[10.5px] font-bold tracking-wider uppercase text-slate-900 truncate">
                {identity.universityName}
              </span>
            </div>

            {/* Book Name */}
            <div>
              <p className="font-semibold text-xs text-slate-950 line-clamp-1">
                {activeBook.book_name}
              </p>
              <p className="text-[11px] text-blue-900 font-mono font-bold mt-0.5 truncate">
                {labelMeta.almariDisplayLine}
              </p>
            </div>

            {/* Barcode vector graphic (Pure-White Crisp Code-128) */}
            <div className="py-1 flex flex-col items-center justify-center">
              <CrispCode128BarcodeSvg
                value={labelMeta.barcode}
                height={38}
                showValue={true}
                className="w-full max-w-[210px] mx-auto drop-shadow-2xs"
              />
            </div>

            {/* Footer */}
            <div className="border-t border-slate-300 pt-1 flex items-center justify-between gap-2 text-[9.5px] font-mono font-bold text-slate-800">
              <span>ACC: {labelMeta.accessionNo}</span>
              <span
                className={
                  labelMeta.isAssigned
                    ? 'text-indigo-950 font-bold truncate max-w-[58%] text-right'
                    : 'text-slate-400 font-normal truncate max-w-[58%] text-right'
                }
                title={labelMeta.almariShelfLabelLong}
              >
                {labelMeta.shelfDisplayFooter}
              </span>
            </div>
          </div>
        </div>

        {/* Action Footer */}
        <div className="px-5 py-3.5 border-t border-slate-300/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={onClose}
          >
            Cancel
          </Button>

          <div className="flex items-center gap-2">
            {onOpenBatchStudio && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenBatchStudio(activeBook.id);
                }}
                title="Open this volume in Batch Label Studio"
              >
                <Layers className="w-3.5 h-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">Batch</span>
                <span>Studio</span>
              </Button>
            )}

            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={isGeneratingPdf}
              loading={isGeneratingPdf}
              onClick={handleSaveAsPdf}
            >
              {!isGeneratingPdf && <FileDown className="w-3.5 h-3.5" strokeWidth={2} />}
              <span>Save as PDF</span>
            </Button>

            <Button
              type="button"
              variant="light-white"
              size="sm"
              disabled={isGeneratingPdf}
              onClick={handlePrint}
            >
              <Printer className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Print</span>
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default BarcodePrintModal;
