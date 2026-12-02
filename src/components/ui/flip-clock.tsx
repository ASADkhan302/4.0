import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';
import { formatLocalDateDisplay, getLocalTodayIso } from '../../utils/circulationRules';

const flipUnitVariants = cva(
  'relative inline-flex items-center justify-center rounded-[6px] font-mono tabular-nums select-none flip-perspective shrink-0 transition-colors',
  {
    variants: {
      size: {
        xs: 'w-[21px] min-w-[21px] h-[28px] text-[13.5px] font-bold rounded-[6px]',
        sm: 'w-[28px] min-w-[28px] h-[38px] text-lg font-bold rounded-[7px]',
        md: 'w-[38px] min-w-[38px] h-[52px] text-2xl font-bold rounded-[8px]',
        lg: 'w-[50px] min-w-[50px] h-[68px] text-4xl font-bold rounded-[10px]',
        xl: 'w-[64px] min-w-[64px] h-[88px] text-5xl font-bold rounded-[12px]',
      },
      variant: {
        glass:
          'bg-white/95 text-[#3b0764] border border-violet-200/90 shadow-[0_2px_6px_rgba(76,29,149,0.10),inset_0_1px_0_rgba(255,255,255,0.95)] dark:bg-[#171033] dark:text-slate-50 dark:border-white/15 dark:shadow-[0_3px_10px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)]',
        default:
          'bg-slate-900 text-white border border-slate-700/80 shadow-sm dark:bg-slate-950 dark:text-slate-50 dark:border-white/15',
        secondary:
          'bg-slate-100 text-slate-900 border border-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700',
        outline:
          'bg-transparent text-slate-900 border border-slate-300 dark:text-slate-100 dark:border-white/20',
        destructive:
          'bg-rose-600 text-white border border-rose-500/80 shadow-sm dark:bg-rose-950 dark:text-rose-100 dark:border-rose-700/70',
      },
    },
    defaultVariants: {
      size: 'xs',
      variant: 'glass',
    },
  }
);

const flipFaceSurfaceMap: Record<NonNullable<VariantProps<typeof flipUnitVariants>['variant']>, string> = {
  glass: 'bg-white/95 dark:bg-[#171033]',
  default: 'bg-slate-900 dark:bg-slate-950',
  secondary: 'bg-slate-100 dark:bg-slate-800',
  outline: 'bg-white dark:bg-[#120b28]',
  destructive: 'bg-rose-600 dark:bg-rose-950',
};

const hingeColorMap: Record<NonNullable<VariantProps<typeof flipUnitVariants>['variant']>, string> = {
  glass: 'bg-violet-900/12 dark:bg-black/55',
  default: 'bg-black/45',
  secondary: 'bg-slate-300/80 dark:bg-black/45',
  outline: 'bg-slate-300/70 dark:bg-white/15',
  destructive: 'bg-rose-900/35',
};

const colonSizeMap: Record<NonNullable<VariantProps<typeof flipUnitVariants>['size']>, string> = {
  xs: 'text-[13px] px-[1px] gap-[3px]',
  sm: 'text-base px-0.5 gap-1',
  md: 'text-xl px-1 gap-1.5',
  lg: 'text-3xl px-1.5 gap-2',
  xl: 'text-4xl px-2 gap-2.5',
};

interface FlipUnitProps extends VariantProps<typeof flipUnitVariants> {
  digit: string;
  isSeconds?: boolean;
  className?: string;
}

/**
 * Single mechanical 3D split-flap digit tile.
 * Only animates when its individual digit value actually changes.
 */
export const FlipUnit: React.FC<FlipUnitProps> = React.memo(
  ({ digit, size = 'xs', variant = 'glass', isSeconds = false, className }) => {
    const [currentDigit, setCurrentDigit] = useState<string>(digit);
    const [previousDigit, setPreviousDigit] = useState<string>(digit);
    const [isFlipping, setIsFlipping] = useState<boolean>(false);
    const [flipCount, setFlipCount] = useState<number>(0);

    useEffect(() => {
      if (digit === currentDigit) return;
      setPreviousDigit(currentDigit);
      setCurrentDigit(digit);
      setIsFlipping(true);
      setFlipCount((c) => c + 1);

      const timer = window.setTimeout(() => {
        setIsFlipping(false);
        setPreviousDigit(digit);
      }, 560);

      return () => window.clearTimeout(timer);
    }, [digit, currentDigit]);

    const resolvedVariant = variant ?? 'glass';
    const faceSurface = flipFaceSurfaceMap[resolvedVariant];
    const hingeClass = hingeColorMap[resolvedVariant];
    const textTone = isSeconds ? 'text-[#7c3aed] dark:text-[#fbbf24]' : '';

    return (
      <div
        className={cn(flipUnitVariants({ size, variant }), textTone, className)}
        aria-hidden="true"
      >
        {/* Static Top Half: reveals the NEW digit underneath as the old top flap folds down */}
        <div
          className={cn(
            'absolute inset-x-0 top-0 h-1/2 overflow-hidden rounded-t-[5px]',
            faceSurface
          )}
        >
          <span className="flex h-[200%] w-full items-center justify-center leading-none">
            {currentDigit}
          </span>
        </div>

        {/* Static Bottom Half: shows the PREVIOUS digit until the new bottom flap lands */}
        <div
          className={cn(
            'absolute inset-x-0 bottom-0 h-1/2 overflow-hidden rounded-b-[5px]',
            faceSurface
          )}
        >
          <span className="flex h-[200%] w-full -translate-y-1/2 items-center justify-center leading-none">
            {isFlipping ? previousDigit : currentDigit}
          </span>
        </div>

        {/* Animated Top Flap: folds previous digit down from 0deg -> -90deg */}
        {isFlipping && (
          <div
            key={`top-${flipCount}`}
            className={cn(
              'absolute inset-x-0 top-0 h-1/2 overflow-hidden rounded-t-[5px] origin-bottom animate-flip-top flip-backface-hidden',
              faceSurface
            )}
          >
            <span className="flex h-[200%] w-full items-center justify-center leading-none">
              {previousDigit}
            </span>
          </div>
        )}

        {/* Animated Bottom Flap: unfolds new digit from 90deg -> 0deg */}
        {isFlipping && (
          <div
            key={`bottom-${flipCount}`}
            className={cn(
              'absolute inset-x-0 bottom-0 h-1/2 overflow-hidden rounded-b-[5px] origin-top animate-flip-bottom flip-backface-hidden',
              faceSurface
            )}
          >
            <span className="flex h-[200%] w-full -translate-y-1/2 items-center justify-center leading-none">
              {currentDigit}
            </span>
          </div>
        )}

        {/* Delicate Center Mechanical Hinge Divider */}
        <div
          className={cn(
            'pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 z-40',
            hingeClass
          )}
        />
      </div>
    );
  }
);

FlipUnit.displayName = 'FlipUnit';

interface LocalTimeSnapshot {
  todayIso: string;
  dateDisplay: string;
  hours24: number;
  minutes: number;
  seconds: number;
  signature: string;
}

function readLocalSnapshot(now: Date = new Date()): LocalTimeSnapshot {
  const todayIso = getLocalTodayIso(now);
  const hours24 = now.getHours();
  const minutes = now.getMinutes();
  const seconds = now.getSeconds();
  return {
    todayIso,
    dateDisplay: formatLocalDateDisplay(now),
    hours24,
    minutes,
    seconds,
    signature: `${todayIso}|${hours24}|${minutes}|${seconds}`,
  };
}

export interface FlipClockProps extends VariantProps<typeof flipUnitVariants> {
  /** Use 12-hour format with AM/PM badge (default: true). */
  use12Hour?: boolean;
  /** Show seconds pair (default: true). */
  showSeconds?: boolean;
  /** Fired whenever the workstation's local calendar date crosses midnight. */
  onDateRollover?: (newIsoDate: string) => void;
  /** Optional external controlled Date snapshot (used by DeskFlipClock to share one timer). */
  externalSnapshot?: LocalTimeSnapshot;
  className?: string;
}

export const FlipClock: React.FC<FlipClockProps> = ({
  size = 'xs',
  variant = 'glass',
  use12Hour = true,
  showSeconds = true,
  onDateRollover,
  externalSnapshot,
  className,
}) => {
  const [internalSnapshot, setInternalSnapshot] = useState<LocalTimeSnapshot>(() =>
    readLocalSnapshot()
  );
  const snapshot = externalSnapshot ?? internalSnapshot;
  const lastDateRef = useRef<string>(snapshot.todayIso);

  useEffect(() => {
    if (externalSnapshot) {
      if (lastDateRef.current !== externalSnapshot.todayIso) {
        lastDateRef.current = externalSnapshot.todayIso;
        onDateRollover?.(externalSnapshot.todayIso);
      }
      return;
    }

    const syncClock = () => {
      const next = readLocalSnapshot();
      setInternalSnapshot((prev) => (prev.signature === next.signature ? prev : next));
      if (lastDateRef.current !== next.todayIso) {
        lastDateRef.current = next.todayIso;
        onDateRollover?.(next.todayIso);
      }
    };

    const intervalId = window.setInterval(syncClock, 250);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncClock();
    };
    window.addEventListener('focus', syncClock);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncClock);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [externalSnapshot, onDateRollover]);

  const period = snapshot.hours24 >= 12 ? 'PM' : 'AM';
  const displayHour = use12Hour
    ? snapshot.hours24 % 12 === 0
      ? 12
      : snapshot.hours24 % 12
    : snapshot.hours24;

  const hh = String(displayHour).padStart(2, '0');
  const mm = String(snapshot.minutes).padStart(2, '0');
  const ss = String(snapshot.seconds).padStart(2, '0');

  const resolvedSize = size ?? 'xs';
  const colonClass = colonSizeMap[resolvedSize];

  return (
    <div
      className={cn(
        'ulm-flip-clock ulm-preserve-glass inline-flex items-center gap-1 select-none',
        className
      )}
      role="timer"
      aria-live="off"
      aria-label={`Local time ${hh}:${mm}${showSeconds ? `:${ss}` : ''}${use12Hour ? ` ${period}` : ''}`}
    >
      {/* Hours */}
      <div className="inline-flex items-center gap-[2px]">
        <FlipUnit digit={hh[0]} size={size} variant={variant} />
        <FlipUnit digit={hh[1]} size={size} variant={variant} />
      </div>

      {/* Colon */}
      <span
        className={cn(
          'inline-flex flex-col items-center justify-center font-mono font-bold text-slate-400 dark:text-slate-400/80 leading-none select-none',
          colonClass
        )}
        aria-hidden="true"
      >
        <span className="w-[2.5px] h-[2.5px] rounded-full bg-current" />
        <span className="w-[2.5px] h-[2.5px] rounded-full bg-current" />
      </span>

      {/* Minutes */}
      <div className="inline-flex items-center gap-[2px]">
        <FlipUnit digit={mm[0]} size={size} variant={variant} />
        <FlipUnit digit={mm[1]} size={size} variant={variant} />
      </div>

      {/* Seconds */}
      {showSeconds && (
        <>
          <span
            className={cn(
              'inline-flex flex-col items-center justify-center font-mono font-bold text-slate-400 dark:text-slate-400/80 leading-none select-none',
              colonClass
            )}
            aria-hidden="true"
          >
            <span className="w-[2.5px] h-[2.5px] rounded-full bg-current" />
            <span className="w-[2.5px] h-[2.5px] rounded-full bg-current" />
          </span>

          <div className="inline-flex items-center gap-[2px]">
            <FlipUnit digit={ss[0]} size={size} variant={variant} isSeconds />
            <FlipUnit digit={ss[1]} size={size} variant={variant} isSeconds />
          </div>
        </>
      )}

      {/* AM/PM Micro-Badge */}
      {use12Hour && (
        <span className="ml-0.5 px-1.5 py-0.5 rounded-[5px] text-[9.5px] font-mono font-extrabold tracking-wider leading-none bg-violet-600/10 text-[#4c1d95] border border-violet-600/20 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30 whitespace-nowrap shrink-0">
          {period}
        </span>
      )}
    </div>
  );
};

export interface DeskFlipClockProps {
  /** Fired when the workstation's local calendar date crosses midnight (YYYY-MM-DD). */
  onDateChange?: (newIsoDate: string) => void;
  /** Alias for onDateChange. */
  onDateRollover?: (newIsoDate: string) => void;
  className?: string;
}

/**
 * Executive frosted-glass header clock widget combining live local date + 3D FlipClock.
 * Polls OS local time at 250ms and only re-renders when seconds/minutes/date change.
 */
export const DeskFlipClock: React.FC<DeskFlipClockProps> = ({
  onDateChange,
  onDateRollover,
  className,
}) => {
  const [snapshot, setSnapshot] = useState<LocalTimeSnapshot>(() => readLocalSnapshot());
  const lastDateRef = useRef<string>(snapshot.todayIso);

  const notifyRollover = useCallback(
    (nextIso: string) => {
      onDateChange?.(nextIso);
      onDateRollover?.(nextIso);
    },
    [onDateChange, onDateRollover]
  );

  useEffect(() => {
    const syncClock = () => {
      const next = readLocalSnapshot();
      setSnapshot((prev) => (prev.signature === next.signature ? prev : next));
      if (lastDateRef.current !== next.todayIso) {
        lastDateRef.current = next.todayIso;
        notifyRollover(next.todayIso);
      }
    };

    const intervalId = window.setInterval(syncClock, 250);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncClock();
    };
    window.addEventListener('focus', syncClock);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncClock);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [notifyRollover]);

  return (
    <div
      className={cn(
        'ulm-flip-clock ulm-preserve-glass inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl border backdrop-blur-xl transition-colors bg-white/75 border-slate-200/90 shadow-xs dark:bg-[#120b28]/75 dark:border-white/14 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] select-none shrink-0',
        className
      )}
      title={`Workstation Local System Clock (${snapshot.todayIso})`}
    >
      {/* Left: Live pulsing emerald indicator + crisp local date */}
      <div className="inline-flex items-center gap-2 shrink-0">
        <span className="relative flex w-2 h-2 shrink-0" aria-hidden="true">
          <span className="animate-ping motion-reduce:animate-none absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-65" />
          <span className="relative inline-flex w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
        </span>
        <span className="text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {snapshot.dateDisplay}
        </span>
      </div>

      {/* Hairline vertical divider */}
      <span
        className="w-px h-5 bg-slate-300/70 dark:bg-white/12 shrink-0"
        aria-hidden="true"
      />

      {/* Right: Executive 3D mechanical FlipClock */}
      <FlipClock
        size="xs"
        variant="glass"
        use12Hour={true}
        externalSnapshot={snapshot}
      />
    </div>
  );
};

export default FlipClock;
