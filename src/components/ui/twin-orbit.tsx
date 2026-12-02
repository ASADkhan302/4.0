import React from 'react';
import { cn } from '../../lib/utils';

export type TwinOrbitSize = 'xs' | 'sm' | 'md' | 'lg';
export type TwinOrbitVariant = 'default' | 'danger' | 'inherit';

export interface TwinOrbitProps extends React.HTMLAttributes<HTMLSpanElement> {
  size?: TwinOrbitSize;
  variant?: TwinOrbitVariant;
}

const SIZE_CONFIG: Record<
  TwinOrbitSize,
  { container: string; outerBorder: string; innerInset: string; innerBorder: string }
> = {
  xs: {
    container: 'w-3.5 h-3.5',
    outerBorder: 'border-[1.5px]',
    innerInset: 'inset-[3px]',
    innerBorder: 'border-[1.5px]',
  },
  sm: {
    container: 'w-5 h-5',
    outerBorder: 'border-2',
    innerInset: 'inset-[4px]',
    innerBorder: 'border-2',
  },
  md: {
    container: 'w-8 h-8',
    outerBorder: 'border-2',
    innerInset: 'inset-[6px]',
    innerBorder: 'border-2',
  },
  lg: {
    container: 'w-12 h-12',
    outerBorder: 'border-2',
    innerInset: 'inset-2',
    innerBorder: 'border-2',
  },
};

const VARIANT_CONFIG: Record<TwinOrbitVariant, { outer: string; inner: string }> = {
  default: {
    outer:
      'border-t-[#4c1d95] border-l-[#4c1d95] dark:border-t-amber-400 dark:border-l-amber-400',
    inner:
      'border-b-violet-400 border-r-violet-400 dark:border-b-violet-400/90 dark:border-r-violet-400/90',
  },
  danger: {
    outer:
      'border-t-rose-600 border-l-rose-600 dark:border-t-rose-400 dark:border-l-rose-400',
    inner:
      'border-b-amber-500 border-r-amber-500 dark:border-b-amber-300 dark:border-r-amber-300',
  },
  inherit: {
    outer: 'border-t-current border-l-current',
    inner: 'border-b-current border-r-current opacity-60',
  },
};

/**
 * Pure GPU-composited dual counter-rotating orbit spinner.
 * Maintains 60fps during heavy IndexedDB/ZIP tasks and respects prefers-reduced-motion.
 */
export const TwinOrbit: React.FC<TwinOrbitProps> = ({
  size = 'md',
  variant = 'default',
  className,
  ...props
}) => {
  const s = SIZE_CONFIG[size];
  const v = VARIANT_CONFIG[variant];

  return (
    <span
      className={cn(
        'relative inline-flex items-center justify-center shrink-0 align-middle select-none',
        s.container,
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-0 rounded-full animate-[spin_1.35s_linear_infinite] motion-reduce:animate-none will-change-transform',
          s.outerBorder,
          v.outer
        )}
        style={{ borderBottomColor: 'transparent', borderRightColor: 'transparent' }}
      />
      <span
        aria-hidden="true"
        className={cn(
          'absolute rounded-full animate-[spin_1.35s_linear_infinite_reverse] motion-reduce:animate-none will-change-transform',
          s.innerInset,
          s.innerBorder,
          v.inner
        )}
        style={{ borderTopColor: 'transparent', borderLeftColor: 'transparent' }}
      />
    </span>
  );
};

export default TwinOrbit;
