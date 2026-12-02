import React, { useMemo } from 'react';
import {
  MapPin,
  Navigation,
  Compass,
  X,
  Crosshair,
  Layers,
  BookOpen,
  UserCheck,
  ShieldAlert,
  CheckCircle2,
  Plus,
} from 'lucide-react';
import { Almari, Book, Transaction } from '../../types/library';
import { getCopyStatusMeta } from '../../utils/circulationRules';
import { Button } from '../ui/cnippet-button';

export interface LocatedBookInfo {
  book: Book;
  almari: Almari | null;
  shelfNo: number;
  slotPosition: number; // 1-indexed position on shelf (0 if unassigned)
  shelfTotalBooks: number;
  shelfCapacity: number;
}

interface LibraryFloorMapPanelProps {
  almaris: Almari[];
  selectedAlmariId: string;
  locatedInfo: LocatedBookInfo | null;
  byAlmari: Map<string, Book[]>;
  byAlmariShelf: Map<string, Book[]>;
  getShelfCapacity: (almari: Almari, shelfNo: number) => number;
  activeLoanForLocated?: Transaction | null;
  onSelectAlmari: (almariId: string) => void;
  onJumpToShelfAndSpotlight: (info: LocatedBookInfo) => void;
  onAssignUnassignedBook?: (book: Book) => void;
  onClearPin: () => void;
  onCloseMap: () => void;
}

interface ZoneGroup {
  zoneName: string;
  almaris: Almari[];
}

interface LayoutBlock {
  almari: Almari;
  zoneName: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  allocated: number;
  capacity: number;
  ratio: number;
}

const normalizeZone = (almari: Almari): string => {
  const raw = (almari.location_note || almari.location || '').trim();
  return raw || 'Main Reading Hall · Ground Floor';
};

export const LibraryFloorMapPanel: React.FC<LibraryFloorMapPanelProps> = ({
  almaris,
  selectedAlmariId,
  locatedInfo,
  byAlmari,
  byAlmariShelf,
  getShelfCapacity,
  activeLoanForLocated,
  onSelectAlmari,
  onJumpToShelfAndSpotlight,
  onAssignUnassignedBook,
  onClearPin,
  onCloseMap,
}) => {
  // Group Almaris by floor/wing zone and compute crisp architectural 2D SVG coordinates
  const mapLayout = useMemo(() => {
    const zoneMap = new Map<string, Almari[]>();
    for (const a of almaris) {
      const z = normalizeZone(a);
      const list = zoneMap.get(z);
      if (list) list.push(a);
      else zoneMap.set(z, [a]);
    }

    const zones: ZoneGroup[] = Array.from(zoneMap.entries()).map(([zoneName, list]) => ({
      zoneName,
      almaris: list,
    }));

    const SVG_W = 860;
    const PAD_X = 32;
    const BLOCK_W = 166;
    const BLOCK_H = 74;
    const GAP_X = 24;
    const GAP_Y = 22;
    const COLS = 4;
    const CORRIDOR_X = 56; // Main vertical walking corridor along left edge

    const blocks: LayoutBlock[] = [];
    const zoneRects: Array<{ zoneName: string; x: number; y: number; w: number; h: number }> = [];

    let cursorY = 30;

    for (const z of zones) {
      const rows = Math.max(1, Math.ceil(z.almaris.length / COLS));
      const zonePaddingTop = 30;
      const zonePaddingBottom = 18;
      const zoneH = zonePaddingTop + rows * BLOCK_H + (rows - 1) * GAP_Y + zonePaddingBottom;
      const zoneX = CORRIDOR_X + 24;
      const zoneW = SVG_W - zoneX - PAD_X;

      zoneRects.push({
        zoneName: z.zoneName,
        x: zoneX,
        y: cursorY,
        w: zoneW,
        h: zoneH,
      });

      z.almaris.forEach((almari, idx) => {
        const col = idx % COLS;
        const row = Math.floor(idx / COLS);
        const bx = zoneX + 16 + col * (BLOCK_W + GAP_X);
        const by = cursorY + zonePaddingTop + row * (BLOCK_H + GAP_Y);

        const shelfCount = Math.max(1, almari.shelf_count || 5);
        let allocated = 0;
        let capacity = 0;
        for (let s = 1; s <= shelfCount; s++) {
          allocated += (byAlmariShelf.get(`${almari.id}::${s}`) || []).length;
          capacity += getShelfCapacity(almari, s);
        }
        const ratio = Math.min(100, Math.round((allocated / Math.max(1, capacity)) * 100));

        blocks.push({
          almari,
          zoneName: z.zoneName,
          x: bx,
          y: by,
          w: BLOCK_W,
          h: BLOCK_H,
          cx: bx + BLOCK_W / 2,
          cy: by + BLOCK_H / 2,
          allocated,
          capacity,
          ratio,
        });
      });

      cursorY += zoneH + 22;
    }

    const entranceY = Math.max(cursorY + 26, 220);
    const svgHeight = entranceY + 56;
    const entrancePoint = { x: CORRIDOR_X, y: entranceY };

    return {
      svgWidth: SVG_W,
      svgHeight,
      corridorX: CORRIDOR_X,
      entrancePoint,
      zoneRects,
      blocks,
    };
  }, [almaris, byAlmariShelf, getShelfCapacity]);

  const targetBlock = useMemo(() => {
    if (!locatedInfo?.almari) return null;
    return mapLayout.blocks.find((b) => b.almari.id === locatedInfo.almari?.id) || null;
  }, [locatedInfo, mapLayout.blocks]);

  // Build orthogonal corridor-following GPS route from Entrance/Desk -> target Almari
  const routePathData = useMemo(() => {
    if (!targetBlock) return null;
    const startX = mapLayout.entrancePoint.x;
    const startY = mapLayout.entrancePoint.y;
    const aisleY = targetBlock.y + targetBlock.h + 10;
    const destX = targetBlock.cx;
    const destY = targetBlock.y + targetBlock.h - 2;

    return `M ${startX} ${startY} L ${startX} ${aisleY} L ${destX} ${aisleY} L ${destX} ${destY}`;
  }, [targetBlock, mapLayout.entrancePoint]);

  const copyStatusMeta = locatedInfo ? getCopyStatusMeta(locatedInfo.book.copy_status) : null;
  const isReferenceOnly = locatedInfo?.book.copy_status === 'REFERENCE_ONLY';
  const isIssued = Boolean(
    locatedInfo &&
      (activeLoanForLocated ||
        locatedInfo.book.is_checked_out ||
        String(locatedInfo.book.status || '').toUpperCase() === 'ISSUED' ||
        (locatedInfo.book.available_copies !== undefined &&
          Number(locatedInfo.book.available_copies) <= 0))
  );

  const totalPlacedCount = useMemo(() => {
    let total = 0;
    byAlmari.forEach((arr) => {
      total += arr.length;
    });
    return total;
  }, [byAlmari]);

  return (
    <div className="ulm-preserve-glass rounded-[24px] bg-gradient-to-br from-white/75 via-white/55 to-white/40 dark:from-[#160D28]/90 dark:via-[#120A22]/85 dark:to-[#0C0618]/85 backdrop-blur-2xl backdrop-saturate-[180%] border border-white/80 dark:border-[#C8963E]/40 shadow-[inset_1.5px_1.5px_2px_rgba(255,255,255,0.75),0_16px_42px_rgba(15,23,42,0.10)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.18),0_20px_54px_rgba(0,0,0,0.48)] overflow-hidden">
      {/* Inline SVG route animation keyframes */}
      <style>{`
        @keyframes ulmGpsDashFlow {
          from { stroke-dashoffset: 36; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes ulmRadarPulse {
          0% { transform: scale(0.75); opacity: 0.9; }
          70% { transform: scale(2.15); opacity: 0; }
          100% { transform: scale(2.15); opacity: 0; }
        }
        @keyframes ulmPinBounce {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-4px); }
        }
        .ulm-gps-route {
          animation: ulmGpsDashFlow 1.15s linear infinite;
        }
        .ulm-radar-ring {
          transform-box: fill-box;
          transform-origin: center;
          animation: ulmRadarPulse 1.8s cubic-bezier(0.22, 1, 0.36, 1) infinite;
        }
        .ulm-pin-float {
          animation: ulmPinBounce 1.7s ease-in-out infinite;
        }
      `}</style>

      {/* Top Panel Header */}
      <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 bg-white/40 dark:bg-white/[0.02]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                Interactive 2D Library Hall Floor Map
              </h3>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-[#541A72]/10 dark:bg-[#FFD147]/15 text-[#541A72] dark:text-[#FFD147] border border-[#541A72]/20 dark:border-[#FFD147]/35">
                {almaris.length} Almaris · {totalPlacedCount.toLocaleString()} Placed Vols
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Click any cupboard aisle block to inspect its shelves, or search a volume above for turn-by-turn GPS guidance.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {locatedInfo && (
            <Button
              type="button"
              variant="light-white"
              size="xs"
              onClick={onClearPin}
            >
              <X className="w-3 h-3" strokeWidth={2} />
              <span>Clear Pin</span>
            </Button>
          )}
          <Button
            type="button"
            variant="light-white"
            size="xs"
            onClick={onCloseMap}
            aria-label="Collapse floor map"
          >
            <X className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Hide Map</span>
          </Button>
        </div>
      </div>

      {/* Body Grid: Left SVG Blueprint + Right Turn-by-Turn Location Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4">
        {/* 2D Top-Down SVG Library Hall Map */}
        <div className="lg:col-span-8 rounded-2xl bg-slate-950/[0.04] dark:bg-[#090414]/85 border border-slate-300/70 dark:border-white/12 p-3 overflow-x-auto relative">
          {almaris.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 gap-2">
              <Compass className="w-6 h-6 opacity-50" />
              <span>Create physical Almaris to visualize your indoor library hall floor plan.</span>
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${mapLayout.svgWidth} ${mapLayout.svgHeight}`}
              className="w-full h-auto min-w-[620px] select-none"
              role="img"
              aria-label="Interactive Library Hall Floor Map"
            >
              <defs>
                <pattern
                  id="ulmBlueprintGrid"
                  width="24"
                  height="24"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="2" cy="2" r="1" fill="currentColor" className="text-slate-400/35 dark:text-white/12" />
                </pattern>
                <filter id="ulmRouteGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="3" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <linearGradient id="ulmTargetBlockGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#541A72" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#92400E" stopOpacity="0.92" />
                </linearGradient>
                <linearGradient id="ulmSelectedBlockGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#4C1D95" stopOpacity="0.88" />
                  <stop offset="100%" stopColor="#3B1054" stopOpacity="0.9" />
                </linearGradient>
              </defs>

              {/* Floor Blueprint Background */}
              <rect
                x="6"
                y="6"
                width={mapLayout.svgWidth - 12}
                height={mapLayout.svgHeight - 12}
                rx="18"
                fill="url(#ulmBlueprintGrid)"
                stroke="currentColor"
                strokeWidth="1.2"
                className="text-slate-300 dark:text-white/15"
              />

              {/* Main Vertical Walking Corridor Spine */}
              <rect
                x={mapLayout.corridorX - 16}
                y="22"
                width="32"
                height={mapLayout.entrancePoint.y - 18}
                rx="10"
                className="fill-slate-200/60 dark:fill-white/[0.04]"
              />
              <text
                x={mapLayout.corridorX}
                y={Math.max(90, mapLayout.entrancePoint.y / 2)}
                textAnchor="middle"
                transform={`rotate(-90, ${mapLayout.corridorX}, ${Math.max(90, mapLayout.entrancePoint.y / 2)})`}
                className="fill-slate-400 dark:fill-slate-500 text-[9px] font-mono font-bold tracking-[0.22em]"
              >
                MAIN WALKING AISLE
              </text>

              {/* Floor / Wing Zone Containers */}
              {mapLayout.zoneRects.map((z) => (
                <g key={z.zoneName}>
                  <rect
                    x={z.x}
                    y={z.y}
                    width={z.w}
                    height={z.h}
                    rx="14"
                    className="fill-white/55 dark:fill-white/[0.03] stroke-slate-300/90 dark:stroke-white/12"
                    strokeWidth="1.2"
                    strokeDasharray="4 4"
                  />
                  <text
                    x={z.x + 14}
                    y={z.y + 19}
                    className="fill-slate-600 dark:fill-[#FFD147]/85 text-[10px] font-mono font-extrabold uppercase tracking-wider"
                  >
                    ZONE · {z.zoneName.slice(0, 62)}
                  </text>
                </g>
              ))}

              {/* Architectural Almari Aisle Blocks */}
              {mapLayout.blocks.map((b) => {
                const isTarget = locatedInfo?.almari?.id === b.almari.id;
                const isSelected = selectedAlmariId === b.almari.id;
                const barFill =
                  b.ratio >= 100
                    ? '#F43F5E'
                    : b.ratio >= 85
                      ? '#F59E0B'
                      : b.ratio >= 60
                        ? '#FFD147'
                        : '#34D399';
                const barWidth = Math.max(4, Math.round(((b.w - 24) * b.ratio) / 100));

                return (
                  <g
                    key={b.almari.id}
                    onClick={() => onSelectAlmari(b.almari.id)}
                    className="cursor-pointer transition-opacity hover:opacity-95"
                  >
                    {/* Target Ambient Glow */}
                    {isTarget && (
                      <rect
                        x={b.x - 4}
                        y={b.y - 4}
                        width={b.w + 8}
                        height={b.h + 8}
                        rx="15"
                        fill="none"
                        stroke="#FFD147"
                        strokeWidth="2.5"
                        opacity="0.75"
                        filter="url(#ulmRouteGlow)"
                      />
                    )}

                    {/* Block Surface */}
                    <rect
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={b.h}
                      rx="11"
                      fill={
                        isTarget
                          ? 'url(#ulmTargetBlockGrad)'
                          : isSelected
                            ? 'url(#ulmSelectedBlockGrad)'
                            : undefined
                      }
                      className={
                        isTarget || isSelected
                          ? ''
                          : 'fill-white/90 dark:fill-[#1A102E]/90 stroke-slate-300 dark:stroke-white/15'
                      }
                      stroke={isTarget ? '#FFD147' : isSelected ? '#C8963E' : undefined}
                      strokeWidth={isTarget ? '2.2' : isSelected ? '1.8' : '1.2'}
                    />

                    {/* Cupboard Code Badge */}
                    <rect
                      x={b.x + 10}
                      y={b.y + 9}
                      width={Math.min(72, Math.max(38, b.almari.code.length * 8 + 14))}
                      height="18"
                      rx="5"
                      className={
                        isTarget || isSelected
                          ? 'fill-black/35'
                          : 'fill-[#541A72]/12 dark:fill-white/10'
                      }
                    />
                    <text
                      x={b.x + 16}
                      y={b.y + 21}
                      className={`text-[10px] font-mono font-extrabold ${
                        isTarget || isSelected
                          ? 'fill-[#FFD147]'
                          : 'fill-[#541A72] dark:fill-[#FFD147]'
                      }`}
                    >
                      {b.almari.code.slice(0, 9)}
                    </text>

                    {/* Count Label */}
                    <text
                      x={b.x + b.w - 10}
                      y={b.y + 21}
                      textAnchor="end"
                      className={`text-[9.5px] font-mono font-bold ${
                        isTarget || isSelected
                          ? 'fill-white/90'
                          : 'fill-slate-600 dark:fill-slate-300'
                      }`}
                    >
                      {b.allocated}/{b.capacity}
                    </text>

                    {/* Cupboard Title */}
                    <text
                      x={b.x + 11}
                      y={b.y + 44}
                      className={`text-[10.5px] font-bold ${
                        isTarget || isSelected
                          ? 'fill-white'
                          : 'fill-slate-900 dark:fill-white'
                      }`}
                    >
                      {(b.almari.name_en || b.almari.code).slice(0, 21)}
                      {(b.almari.name_en || '').length > 21 ? '…' : ''}
                    </text>

                    {/* Mini Occupancy Bar Track */}
                    <rect
                      x={b.x + 11}
                      y={b.y + 56}
                      width={b.w - 22}
                      height="6"
                      rx="3"
                      className={
                        isTarget || isSelected
                          ? 'fill-black/35'
                          : 'fill-slate-200 dark:fill-white/12'
                      }
                    />
                    <rect
                      x={b.x + 11}
                      y={b.y + 56}
                      width={barWidth}
                      height="6"
                      rx="3"
                      fill={barFill}
                    />
                  </g>
                );
              })}

              {/* Animated Glowing GPS Route Path (Entrance -> Target Almari) */}
              {routePathData && (
                <g>
                  {/* Soft Halo Line */}
                  <path
                    d={routePathData}
                    fill="none"
                    stroke="#34D399"
                    strokeWidth="6.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.24"
                    filter="url(#ulmRouteGlow)"
                  />
                  {/* Animated Marching Dashed GPS Path */}
                  <path
                    d={routePathData}
                    fill="none"
                    stroke="#FFD147"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="10 8"
                    className="ulm-gps-route"
                    filter="url(#ulmRouteGlow)"
                  />
                </g>
              )}

              {/* Pulsing Google-Maps-Style Location Pin + Radar Ring on Target Almari */}
              {targetBlock && locatedInfo && (
                <g transform={`translate(${targetBlock.cx}, ${targetBlock.y + 6})`}>
                  <circle
                    cx="0"
                    cy="2"
                    r="11"
                    fill="#34D399"
                    opacity="0.35"
                    className="ulm-radar-ring"
                  />
                  <g className="ulm-pin-float">
                    <path
                      d="M 0 0 C -8 -10 -12 -16 -12 -22 A 12 12 0 1 1 12 -22 C 12 -16 8 -10 0 0 Z"
                      fill="#F59E0B"
                      stroke="#FFFBEB"
                      strokeWidth="2"
                      filter="url(#ulmRouteGlow)"
                    />
                    <circle cx="0" cy="-22" r="4.5" fill="#1E0B33" />
                  </g>
                  <rect
                    x="-44"
                    y="-54"
                    width="88"
                    height="18"
                    rx="9"
                    fill="#10B981"
                    stroke="#ECFDF5"
                    strokeWidth="1.2"
                  />
                  <text
                    x="0"
                    y="-42"
                    textAnchor="middle"
                    className="fill-slate-950 text-[9px] font-mono font-black tracking-wide"
                  >
                    SHELF {locatedInfo.shelfNo} · #{locatedInfo.slotPosition}
                  </text>
                </g>
              )}

              {/* Entrance / Circulation Desk Origin Anchor */}
              <g
                transform={`translate(${mapLayout.entrancePoint.x}, ${mapLayout.entrancePoint.y})`}
              >
                <circle cx="0" cy="0" r="10" fill="#10B981" opacity="0.25" className="ulm-radar-ring" />
                <circle cx="0" cy="0" r="6" fill="#10B981" stroke="#ECFDF5" strokeWidth="2" />
                <rect
                  x="16"
                  y="-16"
                  width="222"
                  height="32"
                  rx="10"
                  className="fill-emerald-500/15 dark:fill-emerald-500/20 stroke-emerald-500/60"
                  strokeWidth="1.4"
                />
                <text
                  x="28"
                  y="-1"
                  className="fill-emerald-800 dark:fill-emerald-300 text-[9.5px] font-mono font-extrabold tracking-wider"
                >
                  ENTRANCE / CIRCULATION DESK
                </text>
                <text
                  x="28"
                  y="11"
                  className="fill-slate-600 dark:fill-slate-300 text-[8.5px] font-mono"
                >
                  Start Point · You Are Here
                </text>
              </g>
            </svg>
          )}
        </div>

        {/* Turn-by-Turn Location Card */}
        <div className="lg:col-span-4 rounded-2xl bg-white/75 dark:bg-white/[0.04] border border-slate-200/90 dark:border-white/12 p-4 flex flex-col justify-between gap-3">
          {locatedInfo ? (
            <>
              <div className="space-y-3">
                {/* Pin Badge & Book Title */}
                <div className="flex items-start justify-between gap-2 border-b border-slate-200/80 dark:border-white/10 pb-2.5">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold bg-amber-500/15 text-amber-800 dark:text-[#FFD147] border border-amber-500/35 mb-1.5">
                      <Navigation className="w-3 h-3" />
                      <span>TURN-BY-TURN WAYFINDER</span>
                    </span>
                    <h4 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug line-clamp-2">
                      {locatedInfo.book.book_name}
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {locatedInfo.book.author || 'General Collection'} ·{' '}
                      <span className="font-mono text-[#8A4B00] dark:text-[#FFD147]">
                        #{locatedInfo.book.barcode || locatedInfo.book.accession_no || locatedInfo.book.id}
                      </span>
                    </p>
                  </div>
                </div>

                {/* Location Specs */}
                {locatedInfo.almari ? (
                  <div className="space-y-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-900/[0.03] dark:bg-black/30 border border-slate-200/80 dark:border-white/10 flex items-start gap-2">
                      <MapPin className="w-4 h-4 text-[#C8963E] dark:text-[#FFD147] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                          Floor / Zone
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white block truncate">
                          {normalizeZone(locatedInfo.almari)}
                        </span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-slate-900/[0.03] dark:bg-black/30 border border-slate-200/80 dark:border-white/10 flex items-start gap-2">
                      <Layers className="w-4 h-4 text-[#541A72] dark:text-[#FFD147] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                          Cupboard (Almari)
                        </span>
                        <span className="font-extrabold text-slate-900 dark:text-white block truncate">
                          [{locatedInfo.almari.code}] — {locatedInfo.almari.name_en}
                        </span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-amber-500/10 dark:bg-amber-500/12 border border-amber-500/35 flex items-start gap-2">
                      <Crosshair className="w-4 h-4 text-amber-700 dark:text-[#FFD147] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-amber-800 dark:text-[#FFD147]/80 block">
                          Exact Shelf &amp; Slot
                        </span>
                        <span className="font-mono font-extrabold text-slate-900 dark:text-white block">
                          Shelf #{locatedInfo.shelfNo} · Position #{locatedInfo.slotPosition} of{' '}
                          {locatedInfo.shelfCapacity}
                        </span>
                        <span className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                          ({locatedInfo.shelfTotalBooks} volumes currently on Shelf #{locatedInfo.shelfNo})
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/40 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                    <div className="flex items-center gap-2 font-bold">
                      <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>Currently Unassigned</span>
                    </div>
                    <p className="text-[11px] leading-relaxed">
                      This volume is not yet placed inside any physical Almari cupboard. Assign it to a shelf to pin its indoor floor route.
                    </p>
                    {onAssignUnassignedBook && (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={() => onAssignUnassignedBook(locatedInfo.book)}
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                        <span>Assign to Shelf Now</span>
                      </Button>
                    )}
                  </div>
                )}

                {/* Availability Status Pill */}
                <div className="p-2.5 rounded-xl bg-white/70 dark:bg-black/30 border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Availability:
                  </span>
                  {isReferenceOnly ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-extrabold bg-purple-500/15 text-purple-800 dark:text-purple-200 border border-purple-500/35">
                      <BookOpen className="w-3 h-3" />
                      <span>{copyStatusMeta?.shortLabel || 'REFERENCE ONLY'}</span>
                    </span>
                  ) : isIssued ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-extrabold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 truncate max-w-[210px]">
                      <UserCheck className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {activeLoanForLocated?.borrower_name
                          ? `Issued to ${activeLoanForLocated.borrower_name}`
                          : 'Issued (Home Slot Reserved)'}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-extrabold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>In Stack · Available</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col gap-2 pt-2 border-t border-slate-200/80 dark:border-white/10">
                {locatedInfo.almari && (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    className="w-full"
                    onClick={() => onJumpToShelfAndSpotlight(locatedInfo)}
                  >
                    <Crosshair className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Jump to Shelf &amp; Spotlight Book</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="light-white"
                  size="sm"
                  className="w-full"
                  onClick={onClearPin}
                >
                  Clear Pin
                </Button>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-4 space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#541A72]/10 dark:bg-[#FFD147]/15 border border-[#541A72]/20 dark:border-[#FFD147]/35 flex items-center justify-center text-[#541A72] dark:text-[#FFD147]">
                <MapPin className="w-5 h-5" />
              </div>
              <h4 className="text-xs font-extrabold text-slate-900 dark:text-white">
                Pin Any Book on the Floor Map
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Type a book title, author, barcode, accession #, or Dewey call number in the <strong>Locate Book on Map</strong> bar above to trace the indoor walking route from the Circulation Desk to its exact Almari &amp; shelf slot.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" /> Open
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#FFD147]" /> 60%+
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500" /> 85%+
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-500" /> Full
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LibraryFloorMapPanel;
