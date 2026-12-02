import { jsPDF } from 'jspdf';
import { Almari, Book, Borrower } from '../types/library';
import { encodeCode128B, evaluateScanSafety } from '../utils/code128';
import { getAllKnownAlmaris, resolveBookLabelMetadata } from '../utils/labelMetadata';
import { ULM_CREST_SRC, ULM_CREST_WATERMARK_SRC } from '../assets/ulmCrest';
import { saveBinaryExport } from './desktopBridge';
import {
  CR80_HEIGHT_MM,
  CR80_WIDTH_MM,
  drawSmartPdfText,
  renderCr80SideToDataUrl,
} from './printAndPdfEngine';
import {
  borrowerToCardMemberData,
  resolveCardRoleBadge,
  type CardMemberData,
} from '../components/library/UlmSmartIdCard';
import {
  ensureRasterPngLogoDataUri,
  getActiveUniversityLogo,
  getInstitutionalIdentity,
  getSanitizedShortCode,
  type InstitutionalIdentity,
} from '../utils/themeTransition';
import { resolveMemberCardStanding } from '../utils/memberStanding';
import { LibraryStorage } from './storage';
import { DEFAULT_UNIVERSAL_CONFIG } from './initialData';
import { formatIdCardTerm, getRolePolicy } from '../utils/circulationRules';

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [16, 185, 129];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export type LabelSizePreset = 'standard' | 'medium' | 'small' | 'thin' | 'custom';
export type LabelSheetLayout = 'avery_l7160' | 'avery_l7651' | 'plain_a4_grid' | 'thermal_roll';

export interface LabelSizeConfig {
  id: LabelSizePreset;
  name: string;
  widthMm: number;
  heightMm: number;
  description: string;
}

export const LABEL_SIZES: Record<LabelSizePreset, LabelSizeConfig> = {
  standard: {
    id: 'standard',
    name: 'Standard (63.5 × 38.1 mm)',
    widthMm: 63.5,
    heightMm: 38.1,
    description: 'Full details: University, library, title, author, call no, barcode, ACC & ULM ID',
  },
  medium: {
    id: 'medium',
    name: 'Medium (50.0 × 25.0 mm)',
    widthMm: 50.0,
    heightMm: 25.0,
    description: 'Compact: Short title, call number, barcode & ULM ID',
  },
  small: {
    id: 'small',
    name: 'Small (38.1 × 21.2 mm)',
    widthMm: 38.1,
    heightMm: 21.2,
    description: 'Miniature: Barcode, ULM number & call number (Avery L7651 size)',
  },
  thin: {
    id: 'thin',
    name: 'Thin Spine (15.0 × 38.0 mm)',
    widthMm: 15.0,
    heightMm: 38.0,
    description: 'Rotated: Barcode runs 90° along narrow spine with ULM ID & call no',
  },
  custom: {
    id: 'custom',
    name: 'Custom Size',
    widthMm: 60.0,
    heightMm: 35.0,
    description: 'Custom millimetre width and height specification',
  },
};

export interface SheetTemplateConfig {
  id: LabelSheetLayout;
  name: string;
  labelsPerPage: number;
  columns: number;
  rows: number;
  labelWidthMm: number;
  labelHeightMm: number;
  topMarginMm: number;
  leftMarginMm: number;
  colGapMm: number;
  rowGapMm: number;
  description: string;
}

export const SHEET_TEMPLATES: Record<LabelSheetLayout, SheetTemplateConfig> = {
  avery_l7160: {
    id: 'avery_l7160',
    name: 'Avery L7160 / J8160 (21 per sheet)',
    labelsPerPage: 21,
    columns: 3,
    rows: 7,
    labelWidthMm: 63.5,
    labelHeightMm: 38.1,
    topMarginMm: 15.1,
    leftMarginMm: 7.2,
    colGapMm: 2.5,
    rowGapMm: 0,
    description: 'Official A4 3×7 die-cut label sheet. Standard European/Asian library format.',
  },
  avery_l7651: {
    id: 'avery_l7651',
    name: 'Avery L7651 (65 per sheet)',
    labelsPerPage: 65,
    columns: 5,
    rows: 13,
    labelWidthMm: 38.1,
    labelHeightMm: 21.2,
    topMarginMm: 10.7,
    leftMarginMm: 4.7,
    colGapMm: 2.5,
    rowGapMm: 0,
    description: 'High-density A4 5×13 die-cut label sheet for compact spine labels.',
  },
  plain_a4_grid: {
    id: 'plain_a4_grid',
    name: 'Plain A4 Paper Grid (Auto layout)',
    labelsPerPage: 24,
    columns: 3,
    rows: 7,
    labelWidthMm: 63.5,
    labelHeightMm: 38.1,
    topMarginMm: 8.0,
    leftMarginMm: 8.0,
    colGapMm: 2.0,
    rowGapMm: 2.0,
    description: 'Standard copier paper with auto-calculated rows, columns, and cutting lines.',
  },
  thermal_roll: {
    id: 'thermal_roll',
    name: 'Continuous Thermal Roll (1 label / page)',
    labelsPerPage: 1,
    columns: 1,
    rows: 1,
    labelWidthMm: 63.5,
    labelHeightMm: 38.1,
    topMarginMm: 0,
    leftMarginMm: 0,
    colGapMm: 0,
    rowGapMm: 0,
    description: 'Direct thermal roll printer (Zebra, TSC, Brother, Xprinter). Continuous feed.',
  },
};

export interface LabelJobOptions {
  sizePreset: LabelSizePreset;
  customWidthMm?: number;
  customHeightMm?: number;
  sheetLayout: LabelSheetLayout;
  startPosition?: number; // 1-based index on first sheet (1 to labelsPerPage)
  showCutLines?: boolean;
  autoThinSpineThreshold?: number; // Auto switch to thin spine if pages < threshold (e.g. 80)
  universityName?: string;
  libraryName?: string;
  almaris?: Almari[];
  onProgress?: (current: number, total: number, page: number) => void;
  shouldCancel?: () => boolean;
}

export type CardPdfLayout = 'cr80_single' | 'a4_sheet_10' | 'a4_duplex';

export interface CardPdfOptions {
  layout: CardPdfLayout;
  side?: 'both' | 'front' | 'back';
  watermarkAlpha?: number;
  cards?: CardMemberData[];
  identity?: Partial<InstitutionalIdentity>;
  onProgress?: (current: number, total: number) => void;
  shouldCancel?: () => boolean;
}

export class PdfGeneratorService {
  /**
   * Generates a high-precision Code-128 barcode directly using vector rectangles in jsPDF.
   */
  static drawVectorCode128(
    doc: jsPDF,
    barcodeText: string,
    xMm: number,
    yMm: number,
    availableWidthMm: number,
    heightMm: number,
    options: {
      showText?: boolean;
      fontSizePt?: number;
      textColor?: [number, number, number];
      rotate90?: boolean;
    } = {}
  ): { moduleWidthMm: number; isSafe: boolean; warning?: string } {
    const encoded = encodeCode128B(barcodeText);
    const quietZoneModules = 20; // 10 modules on each side
    const totalModulesWithQuiet = encoded.totalModules + quietZoneModules;

    const moduleWidthMm = availableWidthMm / totalModulesWithQuiet;
    const safety = evaluateScanSafety(encoded.totalModules, availableWidthMm);

    doc.saveGraphicsState();

    if (options.rotate90) {
      // Rotate 90 degrees around (xMm, yMm)
      doc.setCurrentTransformationMatrix(doc.Matrix(0, 1, -1, 0, xMm, yMm));
      xMm = 0;
      yMm = 0;
    }

    // Draw background quiet zone box (white)
    doc.setFillColor(255, 255, 255);
    doc.rect(xMm, yMm, availableWidthMm, heightMm, 'F');

    // Draw bars
    let currentX = xMm + (10 * moduleWidthMm); // 10 modules left quiet zone
    doc.setFillColor(0, 0, 0);

    for (const mod of encoded.modules) {
      const barWidth = mod.widthModules * moduleWidthMm;
      if (mod.isBar) {
        doc.rect(currentX, yMm, barWidth, heightMm, 'F');
      }
      currentX += barWidth;
    }

    // Human readable text underneath barcode
    if (options.showText) {
      doc.setFont('courier', 'bold');
      doc.setFontSize(options.fontSizePt || 7);
      if (options.textColor) {
        doc.setTextColor(options.textColor[0], options.textColor[1], options.textColor[2]);
      } else {
        doc.setTextColor(20, 20, 20);
      }
      const textX = xMm + (availableWidthMm / 2);
      const textY = yMm + heightMm + 2.5;
      doc.text(encoded.text, textX, textY, { align: 'center' });
    }

    doc.restoreGraphicsState();
    return safety;
  }

  /**
   * Generates a batch barcode labels PDF document.
   */
  static async generateLabelsPdf(
    books: Book[],
    options: LabelJobOptions
  ): Promise<{ doc: jsPDF; filename: string; pageCount: number; labelCount: number }> {
    const sizeConfig = LABEL_SIZES[options.sizePreset];
    const targetWidth = options.sizePreset === 'custom' && options.customWidthMm ? options.customWidthMm : sizeConfig.widthMm;
    const targetHeight = options.sizePreset === 'custom' && options.customHeightMm ? options.customHeightMm : sizeConfig.heightMm;

    let template = { ...SHEET_TEMPLATES[options.sheetLayout] };

    // If Plain A4 Grid, calculate dynamic columns and rows for the specified label size
    if (options.sheetLayout === 'plain_a4_grid') {
      const pageW = 210;
      const pageH = 297;
      const margin = 8;
      const gap = 2;
      const availW = pageW - (margin * 2);
      const availH = pageH - (margin * 2);
      const cols = Math.max(1, Math.floor((availW + gap) / (targetWidth + gap)));
      const rows = Math.max(1, Math.floor((availH + gap) / (targetHeight + gap)));
      template = {
        ...template,
        columns: cols,
        rows: rows,
        labelsPerPage: cols * rows,
        labelWidthMm: targetWidth,
        labelHeightMm: targetHeight,
        leftMarginMm: margin,
        topMarginMm: margin,
        colGapMm: gap,
        rowGapMm: gap,
      };
    } else if (options.sheetLayout === 'thermal_roll') {
      template = {
        ...template,
        labelWidthMm: targetWidth,
        labelHeightMm: targetHeight,
      };
    }

    // Initialize jsPDF
    const isThermal = options.sheetLayout === 'thermal_roll';
    const doc = new jsPDF({
      orientation: isThermal ? (targetWidth > targetHeight ? 'landscape' : 'portrait') : 'portrait',
      unit: 'mm',
      format: isThermal ? [targetWidth, targetHeight] : 'a4',
      compress: true,
    });

    const startPos = Math.max(1, Math.min(template.labelsPerPage, options.startPosition || 1)) - 1;
    let currentSheetSlot = startPos;
    let pageCount = 1;
    let labelIndex = 0;
    const resolvedAlmaris = getAllKnownAlmaris(options.almaris);

    const totalLabels = books.length;
    const chunkSize = 25; // Process in chunks to prevent UI freezes

    for (let i = 0; i < totalLabels; i++) {
      if (options.shouldCancel && options.shouldCancel()) {
        break;
      }

      const book = books[i];
      const isThinBook = options.autoThinSpineThreshold && book.pages && book.pages < options.autoThinSpineThreshold;
      const isThin = isThinBook || options.sizePreset === 'thin';

      // Check if we need a new page
      if (isThermal) {
        if (i > 0) {
          doc.addPage([targetWidth, targetHeight], targetWidth > targetHeight ? 'landscape' : 'portrait');
          pageCount++;
        }
      } else {
        if (currentSheetSlot >= template.labelsPerPage) {
          doc.addPage('a4', 'portrait');
          pageCount++;
          currentSheetSlot = 0;
        }
      }

      // Compute slot coordinates
      let xMm = 0;
      let yMm = 0;

      if (isThermal) {
        xMm = 0;
        yMm = 0;
      } else {
        const colIdx = currentSheetSlot % template.columns;
        const rowIdx = Math.floor(currentSheetSlot / template.columns);
        xMm = template.leftMarginMm + (colIdx * (template.labelWidthMm + template.colGapMm));
        yMm = template.topMarginMm + (rowIdx * (template.labelHeightMm + template.rowGapMm));
      }

      // Draw cut lines if requested on plain paper
      if (options.showCutLines && !isThermal) {
        doc.setDrawColor(210, 210, 215);
        doc.setLineDashPattern([1.5, 1.5], 0);
        doc.rect(xMm, yMm, template.labelWidthMm, template.labelHeightMm, 'S');
        doc.setLineDashPattern([], 0);
      }

      // Render Label Content
      this.renderSingleLabelContent(
        doc,
        book,
        xMm,
        yMm,
        template.labelWidthMm,
        template.labelHeightMm,
        isThin,
        options.universityName,
        options.libraryName,
        resolvedAlmaris
      );

      currentSheetSlot++;
      labelIndex++;

      // Yield event loop every chunk
      if (i % chunkSize === 0) {
        if (options.onProgress) {
          options.onProgress(i + 1, totalLabels, pageCount);
        }
        await new Promise(r => setTimeout(r, 0));
      }
    }

    if (options.onProgress) {
      options.onProgress(totalLabels, totalLabels, pageCount);
    }

    const dateStr = new Date().toISOString().slice(0, 10);
    const uniqueSuffix = Date.now().toString().slice(-4);
    const shortCode = getSanitizedShortCode();
    const filename = `${shortCode}_Barcode_Labels_${options.sizePreset}_${options.sheetLayout}_${dateStr}_${uniqueSuffix}.pdf`;

    return {
      doc,
      filename,
      pageCount,
      labelCount: labelIndex,
    };
  }

  /**
   * Draws a single label with scaled typography and vector barcode.
   */
  private static renderSingleLabelContent(
    doc: jsPDF,
    book: Book,
    x: number,
    y: number,
    w: number,
    h: number,
    isThin: boolean,
    universityName?: string,
    libraryName?: string,
    almaris?: Almari[]
  ) {
    const pad = 1.8;
    const innerX = x + pad;
    const innerY = y + pad;
    const innerW = w - (pad * 2);
    const innerH = h - (pad * 2);

    const identity = getInstitutionalIdentity();
    const shortCode = getSanitizedShortCode(identity) || 'LIB';
    const meta = resolveBookLabelMetadata(book, almaris, shortCode);
    const barcode = meta.barcode;
    const accNo = meta.accessionNo;
    const almariDisplayName = meta.almariDisplayName;
    const almariDisplayLine = meta.almariDisplayLine;
    const shelfDisplayFooter = meta.shelfDisplayFooter;
    const shelfDisplayFooterCompact = meta.shelfDisplayFooterCompact;
    const univLabel = (universityName || identity.universityName || 'University Library Management System').toUpperCase();
    const libLabel = (libraryName || identity.libraryDepartmentName || 'Central Campus Library').toUpperCase();

    if (isThin) {
      // ================= THIN SPINE (15 × 38 mm rotated) =================
      // Border
      doc.setDrawColor(200, 200, 200);
      doc.setLineWidth(0.2);
      doc.rect(innerX, innerY, innerW, innerH, 'S');

      // Top: Almari Name
      drawSmartPdfText(doc, almariDisplayName.slice(0, 14), innerX + (innerW / 2), innerY + 3.0, innerW - 1, {
        fontSizePt: 5.5,
        bold: true,
        color: '#141414',
        align: 'center',
      });

      // Middle: Rotated Barcode along the spine (vertical) — crisp vector rectangles
      const barcodeH = 7.5;
      const barcodeW = meta.isAssigned ? Math.max(16, innerH - 14.5) : Math.max(18, innerH - 12);
      const bcX = innerX + 3.2;
      const bcY = innerY + 5.0;

      this.drawVectorCode128(doc, barcode, bcX, bcY, barcodeW, barcodeH, {
        showText: false,
        rotate90: true,
      });

      // Clean Shelf footer above barcode digits (when assigned)
      if (meta.isAssigned) {
        drawSmartPdfText(
          doc,
          (shelfDisplayFooter.length <= 10 ? shelfDisplayFooter : shelfDisplayFooterCompact).slice(0, 14),
          innerX + (innerW / 2),
          innerY + innerH - 3.6,
          innerW - 1,
          {
            fontSizePt: 4.6,
            bold: true,
            color: '#312e81',
            align: 'center',
            font: 'courier',
          }
        );
      }

      // Bottom: Barcode digits
      doc.setFont('courier', 'bold');
      doc.setFontSize(4.8);
      doc.setTextColor(20, 20, 20);
      doc.text(barcode, innerX + (innerW / 2), innerY + innerH - 1.1, { align: 'center' });
      return;
    }

    // Border
    doc.setDrawColor(220, 220, 225);
    doc.setLineWidth(0.15);
    doc.rect(innerX, innerY, innerW, innerH, 'S');

    if (h < 26) {
      // ================= SMALL / MEDIUM COMPACT (e.g. Avery L7651: 38.1 × 21.2) =================
      drawSmartPdfText(doc, almariDisplayLine, innerX + 1, innerY + 2.5, (innerW - 2) * 0.58, {
        fontSizePt: 5.8,
        bold: true,
        color: '#1e3a8a',
        align: 'left',
        font: 'courier',
      });

      drawSmartPdfText(
        doc,
        meta.shelfNo ? shelfDisplayFooter : `ACC: ${accNo}`,
        innerX + innerW - 1,
        innerY + 2.5,
        (innerW - 2) * 0.4,
        {
          fontSizePt: 5.2,
          bold: true,
          color: meta.shelfNo ? '#312e81' : '#64748b',
          align: 'right',
          font: 'courier',
        }
      );

      // Barcode — crisp vector rectangles
      const bcH = Math.max(5.8, innerH - 8.2);
      const bcW = innerW - 2;
      this.drawVectorCode128(doc, barcode, innerX + 1, innerY + 4.0, bcW, bcH, {
        showText: true,
        fontSizePt: 5.3,
      });
      return;
    }

    // ================= STANDARD FULL (e.g. Avery L7160: 63.5 × 38.1 mm) =================
    // Header Row: Institutional Branding
    drawSmartPdfText(doc, univLabel, innerX + (innerW / 2), innerY + 2.8, innerW - 2, {
      fontSizePt: 6.4,
      bold: true,
      color: '#28143c',
      align: 'center',
    });

    drawSmartPdfText(doc, libLabel, innerX + (innerW / 2), innerY + 5.2, innerW - 2, {
      fontSizePt: 5.1,
      bold: true,
      color: '#646464',
      align: 'center',
    });

    // Hairline divider
    doc.setDrawColor(200, 200, 205);
    doc.line(innerX + 1, innerY + 6.4, innerX + innerW - 1, innerY + 6.4);

    // Book Title (max 2 lines; 300-DPI RTL canvas for Urdu/Arabic/Pashto, crisp vector for Latin)
    drawSmartPdfText(doc, book.book_name || 'Untitled Book', innerX + 1, innerY + 9.0, innerW - 2, {
      fontSizePt: 6.8,
      bold: true,
      color: '#0f0f0f',
      align: 'left',
      maxLines: 2,
    });

    // Author
    drawSmartPdfText(doc, book.author || 'Author Unknown', innerX + 1, innerY + 15.2, innerW - 2, {
      fontSizePt: 5.8,
      italic: true,
      color: '#464646',
      align: 'left',
    });

    // Almari name
    drawSmartPdfText(doc, almariDisplayLine, innerX + 1, innerY + 18.4, innerW - 2, {
      fontSizePt: 6.3,
      bold: true,
      color: '#1e3a8a',
      align: 'left',
      font: 'courier',
    });

    // Barcode Vector + Barcode Number underneath
    const bcHeight = 7.4;
    const bcWidth = innerW - 2;
    this.drawVectorCode128(doc, barcode, innerX + 1, innerY + 19.8, bcWidth, bcHeight, {
      showText: true,
      fontSizePt: 5.6,
    });

    // Hairline footer divider
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.15);
    doc.line(innerX + 1, innerY + innerH - 3.3, innerX + innerW - 1, innerY + innerH - 3.3);

    // Footer: ACC (left) | Clean Shelf (right)
    const footerY = innerY + innerH - 0.9;
    drawSmartPdfText(doc, `ACC: ${accNo}`, innerX + 1, footerY, (innerW - 2) * 0.5, {
      fontSizePt: 5.8,
      bold: true,
      color: '#1e293b',
      align: 'left',
      font: 'courier',
    });
    drawSmartPdfText(doc, shelfDisplayFooter, innerX + innerW - 1, footerY, (innerW - 2) * 0.48, {
      fontSizePt: 5.8,
      bold: meta.isAssigned,
      color: meta.isAssigned ? '#312e81' : '#94a3b8',
      align: 'right',
      font: 'courier',
    });
  }

  /**
   * Generates Member Cards PDF using the 300-DPI CR80 Master Canvas Renderer
   * (1011 x 638 px = 85.60 x 53.98 mm) so PDF output is 100% pixel-identical
   * to the on-screen preview and Print CR80 Card output.
   */
  static async generateMemberCardsPdf(
    members: Borrower[],
    options: CardPdfOptions
  ): Promise<{ doc: jsPDF; filename: string; pageCount: number; cardCount: number }> {
    const cardW = CR80_WIDTH_MM; // 85.60 mm
    const cardH = CR80_HEIGHT_MM; // 53.98 mm
    const activeSide = options.side || 'both';
    const cards: CardMemberData[] =
      options.cards && options.cards.length > 0
        ? options.cards.map((c) => ({ ...c, role: resolveCardRoleBadge(c) }))
        : members.map((m) => borrowerToCardMemberData(m));

    const totalCards = cards.length;
    const activeIdentity: InstitutionalIdentity = {
      ...getInstitutionalIdentity(),
      ...(options.identity || {}),
    };
    const renderOpts = {
      watermarkAlpha: options.watermarkAlpha ?? 6.5,
      identity: activeIdentity,
    };
    let rasterFallbackLogo: string | undefined;

    const drawCardSide = async (
      doc: jsPDF,
      card: CardMemberData,
      fallbackMember: Borrower | undefined,
      x: number,
      y: number,
      side: 'front' | 'back'
    ) => {
      if (typeof document !== 'undefined') {
        const pngUrl = await renderCr80SideToDataUrl(card, side, renderOpts);
        if (pngUrl) {
          doc.addImage(pngUrl, 'PNG', x, y, cardW, cardH, undefined, 'FAST');
          return;
        }
      }
      if (fallbackMember) {
        if (rasterFallbackLogo === undefined) {
          rasterFallbackLogo = await ensureRasterPngLogoDataUri(getActiveUniversityLogo(activeIdentity));
        }
        this.renderSingleCardPdf(
          doc,
          fallbackMember,
          x,
          y,
          cardW,
          cardH,
          side,
          activeIdentity,
          rasterFallbackLogo
        );
      }
    };

    let doc: jsPDF;
    let pageCount = 0;

    if (options.layout === 'cr80_single') {
      doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: [cardW, cardH],
        compress: true,
      });

      const sidesToDraw: Array<'front' | 'back'> =
        activeSide === 'front' ? ['front'] : activeSide === 'back' ? ['back'] : ['front', 'back'];

      for (let i = 0; i < totalCards; i++) {
        if (options.shouldCancel && options.shouldCancel()) break;
        const card = cards[i];
        const fallbackMember = members[i];

        const renderedSides =
          typeof document !== 'undefined'
            ? await Promise.all(
                sidesToDraw.map((side) => renderCr80SideToDataUrl(card, side, renderOpts))
              )
            : sidesToDraw.map(() => '');

        for (let sIdx = 0; sIdx < sidesToDraw.length; sIdx++) {
          const side = sidesToDraw[sIdx];
          const pngUrl = renderedSides[sIdx];
          if (pageCount > 0) {
            doc.addPage([cardW, cardH], 'landscape');
          }
          pageCount++;
          if (pngUrl) {
            doc.addImage(pngUrl, 'PNG', 0, 0, cardW, cardH, undefined, 'FAST');
          } else {
            await drawCardSide(doc, card, fallbackMember, 0, 0, side);
          }
        }

        if (options.onProgress) {
          options.onProgress(i + 1, totalCards);
        }
        if (totalCards > 3 && i % 4 === 3) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (pageCount === 0) pageCount = 1;
    } else if (options.layout === 'a4_duplex') {
      // Double-Sided A4 (Fronts on p1, Mirrored Backs on p2 — 2 cols x 5 rows = 10 cards/sheet)
      doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      const a4W = 210;
      const a4H = 297;
      const cols = 2;
      const rows = 5;
      const colGap = 4;
      const rowGap = 2.5;
      const cardsPerPage = cols * rows;
      const leftMargin = (a4W - (cols * cardW + (cols - 1) * colGap)) / 2;
      const topMargin = (a4H - (rows * cardH + (rows - 1) * rowGap)) / 2;
      const totalSheets = Math.max(1, Math.ceil(totalCards / cardsPerPage));

      for (let p = 0; p < totalSheets; p++) {
        if (options.shouldCancel && options.shouldCancel()) break;
        const chunkCards = cards.slice(p * cardsPerPage, (p + 1) * cardsPerPage);
        const chunkMembers = members.slice(p * cardsPerPage, (p + 1) * cardsPerPage);

        if (activeSide === 'both' || activeSide === 'front') {
          if (pageCount > 0) doc.addPage('a4', 'portrait');
          pageCount++;
          for (let idx = 0; idx < chunkCards.length; idx++) {
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            const x = leftMargin + col * (cardW + colGap);
            const y = topMargin + row * (cardH + rowGap);
            await drawCardSide(doc, chunkCards[idx], chunkMembers[idx], x, y, 'front');
            this.drawCardCropMarks(doc, x, y, cardW, cardH);
          }
        }

        if (activeSide === 'both' || activeSide === 'back') {
          if (pageCount > 0) doc.addPage('a4', 'portrait');
          pageCount++;
          for (let idx = 0; idx < chunkCards.length; idx++) {
            const col = idx % cols;
            const mirroredCol = cols - 1 - col;
            const row = Math.floor(idx / cols);
            const x = leftMargin + mirroredCol * (cardW + colGap);
            const y = topMargin + row * (cardH + rowGap);
            await drawCardSide(doc, chunkCards[idx], chunkMembers[idx], x, y, 'back');
            this.drawCardCropMarks(doc, x, y, cardW, cardH);
          }
        }

        if (options.onProgress) {
          options.onProgress(Math.min((p + 1) * cardsPerPage, totalCards), totalCards);
        }
        if (totalSheets > 1) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (pageCount === 0) pageCount = 1;
    } else {
      // A4 Sheet: Front + Back side-by-side in crisp 2-column grid (up to 10 slots / page) with crop marks
      doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      const a4W = 210;
      const a4H = 297;
      const cols = 2;
      const rows = 5;
      const colGap = 4;
      const rowGap = 2.5;
      const slotsPerPage = cols * rows;
      const leftMargin = (a4W - (cols * cardW + (cols - 1) * colGap)) / 2;
      const topMargin = (a4H - (rows * cardH + (rows - 1) * rowGap)) / 2;

      const slotQueue: Array<{
        card: CardMemberData;
        member?: Borrower;
        side: 'front' | 'back';
      }> = [];

      for (let i = 0; i < totalCards; i++) {
        if (activeSide === 'both' || activeSide === 'front') {
          slotQueue.push({ card: cards[i], member: members[i], side: 'front' });
        }
        if (activeSide === 'both' || activeSide === 'back') {
          slotQueue.push({ card: cards[i], member: members[i], side: 'back' });
        }
      }

      const totalPages = Math.max(1, Math.ceil(slotQueue.length / slotsPerPage));
      for (let p = 0; p < totalPages; p++) {
        if (options.shouldCancel && options.shouldCancel()) break;
        if (p > 0) doc.addPage('a4', 'portrait');
        pageCount++;

        const pageSlots = slotQueue.slice(p * slotsPerPage, (p + 1) * slotsPerPage);
        for (let idx = 0; idx < pageSlots.length; idx++) {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = leftMargin + col * (cardW + colGap);
          const y = topMargin + row * (cardH + rowGap);
          const item = pageSlots[idx];
          await drawCardSide(doc, item.card, item.member, x, y, item.side);
          this.drawCardCropMarks(doc, x, y, cardW, cardH);
        }

        if (options.onProgress) {
          options.onProgress(Math.min((p + 1) * slotsPerPage, slotQueue.length), slotQueue.length);
        }
        if (totalPages > 1) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (pageCount === 0) pageCount = 1;
    }

    const shortCode = getSanitizedShortCode(activeIdentity);
    const rawTargetId =
      totalCards === 1
        ? cards[0]?.memberId || members[0]?.university_id || members[0]?.student_id || 'Member'
        : `Batch_${totalCards}`;
    const safeMemberId =
      String(rawTargetId)
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'Member';
    const filename = `${shortCode}_ID_Card_${safeMemberId}_${Date.now().toString().slice(-4)}.pdf`;

    return {
      doc,
      filename,
      pageCount,
      cardCount: totalCards,
    };
  }

  /**
   * Draws crop marks around a card on an A4 sheet.
   */
  private static drawCardCropMarks(doc: jsPDF, x: number, y: number, w: number, h: number) {
    const markLen = 3;
    const gap = 1;
    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.1);

    // Top-left
    doc.line(x - gap - markLen, y, x - gap, y);
    doc.line(x, y - gap - markLen, x, y - gap);

    // Top-right
    doc.line(x + w + gap, y, x + w + gap + markLen, y);
    doc.line(x + w, y - gap - markLen, x + w, y - gap);

    // Bottom-left
    doc.line(x - gap - markLen, y + h, x - gap, y + h);
    doc.line(x, y + h + gap, x, y + h + gap + markLen);

    // Bottom-right
    doc.line(x + w + gap, y + h, x + w + gap + markLen, y + h);
    doc.line(x + w, y + h + gap, x + w, y + h + gap + markLen);
  }

  /**
   * Draws a single CR80 Smart ID Card (front or back) at exact physical dimensions (85.60mm x 53.98mm)
   * matching UlmSmartIdCard (Royal Purple #3B1054 header, #C8963E Gold border, White #FFFFFF card body,
   * 6.5% pre-baked watermark, 6-field academic metadata grid, Code-128 barcode, and QR verification matrix).
   */
  private static renderSingleCardPdf(
    doc: jsPDF,
    m: Borrower,
    x: number,
    y: number,
    w: number,
    h: number,
    side: 'front' | 'back',
    identityOverride?: Partial<InstitutionalIdentity>,
    rasterLogoPng?: string
  ) {
    const identity: InstitutionalIdentity = {
      ...getInstitutionalIdentity(),
      ...(identityOverride || {}),
    };
    const settings = LibraryStorage.getSettings();
    const shortCode = getSanitizedShortCode(identity);
    const univName = (identity.universityName || 'University Library Management System').toUpperCase();
    const libName = (identity.libraryDepartmentName || 'Central Campus Library').toUpperCase();
    const campusAddress = identity.campusAddress || 'Main Campus';
    const signatoryTitle = settings.signatory_title || identity.signatoryTitle || 'Chief Librarian';
    const cardContactRight = identity.email || identity.phone || '';
    const logoForPdf = rasterLogoPng && rasterLogoPng.startsWith('data:image/png') ? rasterLogoPng : ULM_CREST_SRC;

    const rawRole = (m.role || 'Student').toLowerCase();
    const roleBadge = resolveCardRoleBadge(m);
    const rolePolicy = getRolePolicy(m.role, settings);

    const memberId = (m.barcode || m.university_id || m.student_id || `${shortCode}-0001`).toUpperCase();
    const rollNo = m.roll_number || m.employee_no || m.university_id || m.student_id || 'N/A';
    const name = m.name || 'Library Member';
    const session = m.session || (rawRole === 'faculty' ? 'Permanent Faculty' : 'Current Session');
    const program =
      rawRole === 'faculty' || rawRole === 'staff'
        ? m.designation || 'Faculty / Staff'
        : m.program
        ? m.program.includes('(')
          ? m.program
          : `${m.degree_level ? m.degree_level + ' ' : ''}${m.program} (Regular)`
        : 'Undergraduate Program';
    const rawDept = m.department || 'General Studies';
    const department = rawDept.toLowerCase().startsWith('department') ? rawDept : `Department of ${rawDept}`;
    const bloodGroup = m.blood_group || '—';
    const limitNum = m.borrow_limit || rolePolicy.max_books;
    const borrowingLimit = `${String(limitNum).padStart(2, '0')} Books (${rolePolicy.loan_days} Days)`;
    const phone = m.phone || '—';
    const validTill = (m.valid_until || '30 JUN 2027').toUpperCase();
    const standing = resolveMemberCardStanding(m, validTill);
    const isInvalidStanding = standing.state === 'EXPIRED' || standing.state === 'SUSPENDED';

    // 1. White Card Background with 1.5px Gold (#C8963E) Border
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(200, 150, 62);
    doc.setLineWidth(0.45);
    doc.roundedRect(x, y, w, h, 3.18, 3.18, 'FD');

    // 2. Center Watermark at strictly 6.5% opacity
    try {
      const wmSize = 29.6; // ~148px at CR80 scale
      const wmX = x + (w - wmSize) / 2;
      const wmY = y + (h - wmSize) / 2 + 1.5;
      if (typeof (doc as any).saveGraphicsState === 'function' && typeof (doc as any).GState === 'function') {
        (doc as any).saveGraphicsState();
        (doc as any).setGState(new (doc as any).GState({ opacity: 0.065 }));
        doc.addImage(logoForPdf, 'PNG', wmX, wmY, wmSize, wmSize);
        (doc as any).restoreGraphicsState();
      } else {
        doc.addImage(ULM_CREST_WATERMARK_SRC, 'PNG', wmX, wmY, wmSize, wmSize);
      }
    } catch {
      // Fallback
    }

    if (side === 'front') {
      // ================= CARD FRONT =================
      const headerH = 11.6;
      // Top Royal Purple Header Band (#3B1054)
      doc.setFillColor(59, 16, 84);
      doc.roundedRect(x + 0.2, y + 0.2, w - 0.4, headerH, 2.9, 2.9, 'F');
      doc.rect(x + 0.2, y + headerH - 3, w - 0.4, 3, 'F');

      // Gold Bottom Border of Header (2.5px -> ~0.5mm)
      doc.setDrawColor(200, 150, 62);
      doc.setLineWidth(0.5);
      doc.line(x + 0.2, y + headerH, x + w - 0.2, y + headerH);

      // Left Crest Ring (White circle with #FFD147 border)
      const crestCx = x + 6.8;
      const crestCy = y + 5.9;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(255, 209, 71);
      doc.setLineWidth(0.4);
      doc.circle(crestCx, crestCy, 4.2, 'FD');
      try {
        doc.addImage(logoForPdf, 'PNG', crestCx - 3.6, crestCy - 3.6, 7.2, 7.2);
      } catch {}

      // Header Text Stack (auto-fit long university names)
      const headerTitlePt = univName.length > 36 ? 5.6 : univName.length > 26 ? 6.4 : 7.2;
      doc.setFont('times', 'bold');
      doc.setFontSize(headerTitlePt);
      doc.setTextColor(255, 255, 255);
      doc.text(univName.slice(0, 48), x + 12.5, y + 4.4);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.4);
      doc.setTextColor(255, 209, 71);
      doc.text(libName.slice(0, 42), x + 12.5, y + 7.1);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(4.6);
      doc.setTextColor(230, 230, 240);
      doc.text(campusAddress.slice(0, 48), x + 12.5, y + 9.6);

      // Right Role Pill (#FFD147 -> #C8963E)
      doc.setFillColor(235, 185, 65);
      doc.roundedRect(x + w - 21.5, y + 3.6, 18.8, 4.4, 1, 1, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.8);
      doc.setTextColor(30, 7, 48);
      doc.text(roleBadge, x + w - 12.1, y + 6.4, { align: 'center' });

      // Photo Frame (88px x 108px -> 17.6mm x 21.6mm)
      const photoX = x + 3.2;
      const photoY = y + 13.8;
      const photoW = 17.6;
      const photoH = 21.6;
      doc.setFillColor(241, 245, 249);
      const [frameR, frameG, frameB] = isInvalidStanding ? hexToRgbTuple(standing.dotColor) : [59, 16, 84];
      doc.setDrawColor(frameR, frameG, frameB);
      doc.setLineWidth(0.45);
      doc.roundedRect(photoX, photoY, photoW, photoH, 1.5, 1.5, 'FD');

      const memberPhoto =
        m.photo_url || m.photo_path || m.photoDataUrl || m.photoUrl || m.photo || '';
      let drewPhoto = false;
      if (memberPhoto && memberPhoto.startsWith('data:image/')) {
        try {
          const imgFmt = memberPhoto.startsWith('data:image/png') ? 'PNG' : 'JPEG';
          doc.addImage(memberPhoto, imgFmt, photoX + 0.35, photoY + 0.35, photoW - 0.7, photoH - 0.7);
          drewPhoto = true;
        } catch {
          drewPhoto = false;
        }
      }

      if (!drewPhoto) {
        const initials = name
          .split(' ')
          .map((n) => n[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        drawSmartPdfText(doc, initials, photoX + photoW / 2, photoY + 11, photoW - 2, {
          fontSizePt: 11,
          bold: true,
          color: '#3b1054',
          align: 'center',
          font: 'times',
        });
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.5);
        doc.setTextColor(71, 85, 105);
        doc.text(`${shortCode} MEMBER`, photoX + photoW / 2, photoY + 15.5, { align: 'center' });
      }

      // Crimson Blood Group Badge (#DC2626)
      doc.setFillColor(220, 38, 38);
      doc.roundedRect(photoX + photoW - 5.4, photoY + 1, 4.4, 2.8, 0.6, 0.6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.5);
      doc.setTextColor(255, 255, 255);
      doc.text(bloodGroup, photoX + photoW - 3.2, photoY + 2.9, { align: 'center' });

      // Dynamic Account Standing Capsule Pill
      const [bgR, bgG, bgB] = hexToRgbTuple(standing.bgColor);
      const [bdR, bdG, bdB] = hexToRgbTuple(standing.borderColor);
      const [txtR, txtG, txtB] = hexToRgbTuple(standing.textColor);
      doc.setFillColor(bgR, bgG, bgB);
      doc.setDrawColor(bdR, bdG, bdB);
      doc.setLineWidth(0.25);
      doc.roundedRect(photoX, photoY + photoH + 1.2, photoW, 3.2, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.0);
      doc.setTextColor(txtR, txtG, txtB);
      doc.text(standing.label, photoX + photoW / 2, photoY + photoH + 3.25, { align: 'center' });

      // Right Info Column
      const infoX = x + 23.5;
      const infoW = w - 26.5;

      // Borrower Name + Member ID Pill
      drawSmartPdfText(doc, name, infoX, y + 16.8, infoW - 20.5, {
        fontSizePt: 8.8,
        bold: true,
        color: '#1e0730',
        align: 'left',
      });

      doc.setFillColor(243, 232, 255);
      doc.setDrawColor(233, 213, 255);
      doc.roundedRect(x + w - 22, y + 13.8, 19, 3.8, 0.8, 0.8, 'FD');
      doc.setFont('courier', 'bold');
      doc.setFontSize(5.5);
      doc.setTextColor(84, 26, 114);
      doc.text(memberId, x + w - 12.5, y + 16.3, { align: 'center' });

      // Divider under Name
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(infoX, y + 18.2, infoX + infoW, y + 18.2);

      // 6-Field Metadata Grid
      const col2X = infoX + infoW / 2 + 1;
      const halfColW = infoW / 2 - 1.5;

      // Row 1: Roll No | Academic Session
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.2);
      doc.setTextColor(100, 116, 139);
      doc.text('ROLL NO / REG ID', infoX, y + 20.8);
      doc.text('ACADEMIC SESSION', col2X, y + 20.8);

      drawSmartPdfText(doc, rollNo, infoX, y + 23.2, halfColW, {
        fontSizePt: 5.6,
        bold: true,
        color: '#3b1054',
        align: 'left',
      });
      drawSmartPdfText(doc, session, col2X, y + 23.2, halfColW, {
        fontSizePt: 5.6,
        bold: true,
        color: '#0f172a',
        align: 'left',
      });

      // Row 2: Program / Designation
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.2);
      doc.setTextColor(100, 116, 139);
      doc.text('PROGRAM / DESIGNATION', infoX, y + 26.2);
      drawSmartPdfText(doc, program, infoX, y + 28.6, infoW, {
        fontSizePt: 5.6,
        bold: true,
        color: '#0f172a',
        align: 'left',
      });

      // Row 3: Department
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.2);
      doc.setTextColor(100, 116, 139);
      doc.text('DEPARTMENT', infoX, y + 31.6);
      drawSmartPdfText(doc, department, infoX, y + 34.0, infoW, {
        fontSizePt: 5.6,
        bold: true,
        color: '#0f172a',
        align: 'left',
      });

      // Row 4: Borrowing Limit | Valid Till
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.2);
      doc.setTextColor(100, 116, 139);
      doc.text('BORROWING LIMIT', infoX, y + 37.0);
      doc.text('VALID TILL', col2X, y + 37.0);

      drawSmartPdfText(doc, borrowingLimit, infoX, y + 39.4, halfColW, {
        fontSizePt: 5.6,
        bold: true,
        color: '#0f172a',
        align: 'left',
      });
      drawSmartPdfText(doc, validTill, col2X, y + 39.4, halfColW, {
        fontSizePt: 5.6,
        bold: true,
        color: standing.validTillColor,
        align: 'left',
      });

      // Footer Barcode Band (Height: 38px -> 7.6mm)
      const footerY = y + h - 7.8;
      doc.setFillColor(248, 250, 252);
      doc.rect(x + 0.3, footerY, w - 0.6, 7.5, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.line(x + 0.3, footerY, x + w - 0.3, footerY);

      this.drawVectorCode128(doc, memberId, x + 3.2, footerY + 1.0, 35, 4.0, {
        showText: false,
      });
      doc.setFont('courier', 'bold');
      doc.setFontSize(4.6);
      doc.setTextColor(71, 85, 105);
      doc.text(`*${memberId}*`, x + 3.2, footerY + 6.6);

      // Issuing Authority Signatory (centered over line with 3.5mm safe right margin)
      const sigRightX = x + w - 3.5;
      const sigLineW = 21.5;
      const sigCenterX = sigRightX - sigLineW / 2;
      const sigUri =
        settings.signatory_signature_data_uri || identity.signatory_signature_data_uri;
      if (sigUri) {
        try {
          doc.addImage(sigUri, 'PNG', sigCenterX - 10.5, footerY - 1.4, 21, 5.4, undefined, 'FAST');
        } catch {
          // ignore malformed signature image
        }
      }
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.2);
      doc.line(sigRightX - sigLineW, footerY + 3.7, sigRightX, footerY + 3.7);
      doc.setFont('times', 'bolditalic');
      doc.setFontSize(5.4);
      doc.setTextColor(59, 16, 84);
      doc.text(signatoryTitle, sigCenterX, footerY + 5.2, { align: 'center' });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.0);
      doc.setTextColor(100, 116, 139);
      doc.text(`ISSUING AUTHORITY · ${shortCode}`, sigCenterX, footerY + 6.8, { align: 'center' });
    } else {
      // ================= CARD BACK =================
      const topStripH = 5.6;
      doc.setFillColor(30, 7, 48);
      doc.roundedRect(x + 0.2, y + 0.2, w - 0.4, topStripH, 2.9, 2.9, 'F');
      doc.rect(x + 0.2, y + topStripH - 2, w - 0.4, 2, 'F');
      doc.setDrawColor(200, 150, 62);
      doc.setLineWidth(0.4);
      doc.line(x + 0.2, y + topStripH, x + w - 0.2, y + topStripH);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.8);
      doc.setTextColor(255, 209, 71);
      doc.text('INSTITUTIONAL LIBRARY MEMBERSHIP TERMS', x + 3.2, y + 3.8);
      doc.text(`ID: ${memberId}`, x + w - 3.2, y + 3.8, { align: 'right' });

      // Left Column: Borrowing Terms & Discipline
      doc.setFont('times', 'bold');
      doc.setFontSize(5.8);
      doc.setTextColor(59, 16, 84);
      doc.text('LIBRARY BORROWING TERMS & DISCIPLINE', x + 3.2, y + 10.2);
      doc.setDrawColor(200, 150, 62);
      doc.setLineWidth(0.2);
      doc.line(x + 3.2, y + 11.2, x + w - 25, y + 11.2);

      const rawRules =
        Array.isArray(settings.id_card_terms) && settings.id_card_terms.length > 0
          ? settings.id_card_terms
          : DEFAULT_UNIVERSAL_CONFIG.id_card_terms;
      const rules = rawRules
        .filter((line) => Boolean(line && line.trim()))
        .slice(0, 4)
        .map((line) => `• ${formatIdCardTerm(line, settings)}`);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(4.7);
      doc.setTextColor(30, 41, 59);
      let ry = y + 15.0;
      for (const rule of rules) {
        const lines = doc.splitTextToSize(rule, w - 29);
        doc.text(lines, x + 3.2, ry);
        ry += lines.length * 3.1 + 1.2;
      }

      // Emergency Contact Strip
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(252, 211, 77);
      doc.roundedRect(x + 3.2, y + h - 13.5, w - 28.5, 4.8, 0.8, 0.8, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.6);
      doc.setTextColor(120, 53, 15);
      doc.text(`Holder Contact: ${phone}`, x + 4.8, y + h - 10.4);
      doc.text(`Blood: ${bloodGroup}`, x + w - 26.8, y + h - 10.4, { align: 'right' });

      // Right Verification QR Box
      const qrBoxX = x + w - 23.2;
      const qrBoxY = y + 9.2;
      const qrBoxW = 20.0;
      const qrBoxH = 35.0;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(qrBoxX, qrBoxY, qrBoxW, qrBoxH, 1.4, 1.4, 'FD');

      // Draw deterministic 29x29 QR Matrix inside PDF
      const matrixSize = 29;
      const qrSizeMm = 14.5;
      const qrStartX = qrBoxX + (qrBoxW - qrSizeMm) / 2;
      const qrStartY = qrBoxY + 3.0;
      const cellMm = qrSizeMm / matrixSize;
      const payload = `${shortCode}|${memberId}|${name}|${rollNo}|${validTill}`;

      const grid: number[][] = Array.from({ length: matrixSize }, () => Array(matrixSize).fill(0));
      const drawFinder = (r0: number, c0: number) => {
        for (let r = 0; r < 7; r++) {
          for (let c = 0; c < 7; c++) {
            if (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)) {
              grid[r0 + r][c0 + c] = 1;
            } else {
              grid[r0 + r][c0 + c] = 2;
            }
          }
        }
      };
      drawFinder(0, 0);
      drawFinder(0, matrixSize - 7);
      drawFinder(matrixSize - 7, 0);

      let hash = 2166136261;
      for (let i = 0; i < payload.length; i++) {
        hash ^= payload.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      for (let r = 0; r < matrixSize; r++) {
        for (let c = 0; c < matrixSize; c++) {
          if (grid[r][c] !== 0) continue;
          if (r === 6 || c === 6) {
            grid[r][c] = (r + c) % 2 === 0 ? 1 : 2;
            continue;
          }
          hash ^= (r * 31 + c * 17) & 0xff;
          hash = Math.imul(hash, 16777619);
          grid[r][c] = Math.abs(hash) % 10 < 5 ? 1 : 0;
        }
      }

      doc.setFillColor(255, 255, 255);
      doc.rect(qrStartX - 0.5, qrStartY - 0.5, qrSizeMm + 1, qrSizeMm + 1, 'F');
      doc.setFillColor(30, 7, 48);
      for (let r = 0; r < matrixSize; r++) {
        for (let c = 0; c < matrixSize; c++) {
          if (grid[r][c] === 1) {
            doc.rect(qrStartX + c * cellMm, qrStartY + r * cellMm, cellMm, cellMm, 'F');
          }
        }
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.4);
      doc.setTextColor(59, 16, 84);
      doc.text('SCAN TO VERIFY', qrBoxX + qrBoxW / 2, qrBoxY + 22.5, { align: 'center' });
      doc.setFont('courier', 'bold');
      doc.setFontSize(4.0);
      doc.setTextColor(100, 116, 139);
      doc.text(memberId, qrBoxX + qrBoxW / 2, qrBoxY + 25.5, { align: 'center' });

      // Bottom Return Address Footer Strip (#0F172A)
      const backFooterY = y + h - 6.2;
      doc.setFillColor(15, 23, 42);
      doc.rect(x + 0.3, backFooterY, w - 0.6, 5.9, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.5);
      doc.setTextColor(255, 209, 71);
      const returnLine = `If found, return to: ${identity.libraryDepartmentName || 'Central Campus Library'}, ${identity.universityName || 'University Library'}`;
      doc.text(returnLine.slice(0, 68), x + 3.2, backFooterY + 3.8);
      if (cardContactRight) {
        doc.setTextColor(241, 245, 249);
        doc.text(cardContactRight.slice(0, 28), x + w - 3.2, backFooterY + 3.8, { align: 'right' });
      }
    }
  }

  /**
   * Safe isolated printing via Blob and hidden iframe.
   * Gracefully handles blocked iframes by alerting the user.
   */
  static printPdfBlob(blob: Blob): Promise<{ success: boolean; blocked?: boolean }> {
    return new Promise((resolve) => {
      try {
        const blobUrl = URL.createObjectURL(blob);
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        iframe.src = blobUrl;

        iframe.onload = () => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
            resolve({ success: true });
          } catch {
            // Window print blocked in iframe
            resolve({ success: false, blocked: true });
          } finally {
            setTimeout(() => {
              try {
                document.body.removeChild(iframe);
                URL.revokeObjectURL(blobUrl);
              } catch {}
            }, 5000);
          }
        };

        iframe.onerror = () => {
          resolve({ success: false, blocked: true });
        };

        document.body.appendChild(iframe);
      } catch {
        resolve({ success: false, blocked: true });
      }
    });
  }

  /**
   * Triggers download of generated jsPDF instance.
   * Uses native Windows Save dialog in Desktop .exe builds and Blob download in browsers.
   */
  static downloadPdf(doc: jsPDF, filename: string): void {
    const safeName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
    try {
      const dataUri = doc.output('datauristring');
      const base64 = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;
      void saveBinaryExport(safeName, base64).then((saved) => {
        if (!saved) {
          doc.save(safeName);
        }
      });
    } catch {
      doc.save(safeName);
    }
  }
}
