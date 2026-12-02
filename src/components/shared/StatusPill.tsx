import React from 'react';

export type PillVariant = 
  | 'gold' 
  | 'purple' 
  | 'blue' 
  | 'green' 
  | 'danger' 
  | 'amber' 
  | 'muted';

export interface StatusPillProps {
  label: string;
  variant?: PillVariant;
  dot?: boolean;
  dotColor?: string;
  className?: string;
}

const VARIANT_STYLES: Record<PillVariant, { bg: string; text: string; border: string; dot: string }> = {
  gold: {
    bg: 'bg-[#BC881B]/12 dark:bg-[#BC881B]/18',
    text: 'text-[#8A5A00] dark:text-[#E0B450]',
    border: 'border-[#BC881B]/35 dark:border-[#BC881B]/45',
    dot: 'bg-[#BC881B] dark:bg-[#E0B450]',
  },
  purple: {
    bg: 'bg-purple-500/12 dark:bg-[rgba(166,107,201,0.16)]',
    text: 'text-purple-700 dark:text-[#D8B4FE]',
    border: 'border-purple-500/30 dark:border-[#A66BC9]/40',
    dot: 'bg-purple-500 dark:bg-[#C084FC]',
  },
  blue: {
    bg: 'bg-sky-500/12 dark:bg-[rgba(111,168,210,0.14)]',
    text: 'text-sky-700 dark:text-[#7DD3FC]',
    border: 'border-sky-500/30 dark:border-[#38BDF8]/35',
    dot: 'bg-sky-500 dark:bg-[#6FA8D2]',
  },
  green: {
    bg: 'bg-emerald-500/10 dark:bg-emerald-500/[0.14]',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-500/30 dark:border-emerald-400/35',
    dot: 'bg-emerald-500 dark:bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.55)]',
  },
  danger: {
    bg: 'bg-rose-500/10 dark:bg-rose-500/[0.14]',
    text: 'text-rose-700 dark:text-rose-300',
    border: 'border-rose-500/30 dark:border-rose-400/35',
    dot: 'bg-rose-500 dark:bg-rose-400 shadow-[0_0_6px_rgba(244,63,94,0.55)]',
  },
  amber: {
    bg: 'bg-amber-500/12 dark:bg-amber-500/15',
    text: 'text-amber-700 dark:text-amber-300',
    border: 'border-amber-500/35 dark:border-amber-400/35',
    dot: 'bg-amber-500 dark:bg-amber-400',
  },
  muted: {
    bg: 'bg-slate-500/10 dark:bg-white/[0.06]',
    text: 'text-slate-600 dark:text-slate-300',
    border: 'border-slate-300/80 dark:border-white/[0.14]',
    dot: 'bg-slate-400 dark:bg-slate-400',
  },
};

export const StatusPill: React.FC<StatusPillProps> = ({
  label,
  variant = 'muted',
  dot = false,
  dotColor,
  className = '',
}) => {
  const styles = VARIANT_STYLES[variant] || VARIANT_STYLES.muted;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[10.5px] leading-none uppercase tracking-[0.06em] font-semibold font-mono whitespace-nowrap border shrink-0 select-none ${styles.bg} ${styles.text} ${styles.border} ${className}`}
    >
      {dot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor || styles.dot}`}
        />
      )}
      <span className="whitespace-nowrap leading-none">{label}</span>
    </span>
  );
};
