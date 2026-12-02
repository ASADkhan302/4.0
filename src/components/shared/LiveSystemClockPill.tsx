import React, { useEffect, useRef } from 'react';
import { Clock } from 'lucide-react';
import { useLiveLocalClock } from '../../hooks/useLiveLocalClock';

interface LiveSystemClockPillProps {
  /** Optional callback fired whenever the workstation's local calendar date rolls past midnight. */
  onDateRollover?: (nextTodayIso: string) => void;
  className?: string;
}

/**
 * Compact, self-contained 1-second live local system date & time indicator.
 * Isolates the 1-second timer so parent tables/views only re-render on midnight rollover.
 */
export const LiveSystemClockPill: React.FC<LiveSystemClockPillProps> = ({
  onDateRollover,
  className = '',
}) => {
  const { todayIso, dateDisplay, time12hWithSeconds } = useLiveLocalClock(1000);
  const lastIsoRef = useRef<string>(todayIso);

  useEffect(() => {
    if (lastIsoRef.current !== todayIso) {
      lastIsoRef.current = todayIso;
      onDateRollover?.(todayIso);
    }
  }, [todayIso, onDateRollover]);

  return (
    <div
      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/75 dark:bg-white/[0.06] border border-slate-300/75 dark:border-white/[0.14] text-xs font-mono text-slate-700 dark:text-slate-200 shadow-2xs select-none ${className}`}
      title={`Workstation Local System Clock (${todayIso})`}
      aria-label={`Current local date and time: ${dateDisplay}, ${time12hWithSeconds}`}
    >
      <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
        <span className="animate-ping motion-reduce:animate-none absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
      </span>
      <Clock className="w-3.5 h-3.5 text-[#BC881B] dark:text-[#FFD147] shrink-0" strokeWidth={2} />
      <span className="font-semibold text-slate-800 dark:text-white whitespace-nowrap">
        {dateDisplay}
      </span>
      <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
        ·
      </span>
      <span className="tabular-nums font-bold text-[#9A6B1A] dark:text-[#FFD147] whitespace-nowrap">
        {time12hWithSeconds}
      </span>
    </div>
  );
};

export default LiveSystemClockPill;
