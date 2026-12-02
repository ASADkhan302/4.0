import { useEffect, useState } from 'react';
import {
  formatLocalDateDisplay,
  getLocalTime12h,
  getLocalTodayIso,
} from '../utils/circulationRules';

export interface LiveLocalClockState {
  now: Date;
  todayIso: string;
  dateDisplay: string;
  time12h: string;
  time12hWithSeconds: string;
}

/**
 * Live 1-second auto-ticking local workstation clock hook.
 * Automatically updates todayIso across local midnight rollover (00:00:00).
 */
export function useLiveLocalClock(intervalMs: number = 1000): LiveLocalClockState {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return {
    now,
    todayIso: getLocalTodayIso(now),
    dateDisplay: formatLocalDateDisplay(now),
    time12h: getLocalTime12h(now, false),
    time12hWithSeconds: getLocalTime12h(now, true),
  };
}

/**
 * Lightweight midnight-aware local YYYY-MM-DD hook.
 * Only triggers a React re-render when the workstation's local calendar date
 * actually rolls past midnight (checks every 15 seconds + window focus/visibility).
 */
export function useLocalTodayIso(): string {
  const [todayIso, setTodayIso] = useState<string>(() => getLocalTodayIso());

  useEffect(() => {
    const syncDate = () => {
      const next = getLocalTodayIso();
      setTodayIso((prev) => (prev === next ? prev : next));
    };

    const intervalId = window.setInterval(syncDate, 15_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncDate();
      }
    };
    window.addEventListener('focus', syncDate);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncDate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return todayIso;
}
