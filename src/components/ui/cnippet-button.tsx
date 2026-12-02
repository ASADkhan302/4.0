import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { TwinOrbit } from "./twin-orbit";

export const buttonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border font-semibold text-sm outline-none transition-all duration-150 active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-violet-500/50 dark:focus-visible:ring-amber-400/50 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-55 data-[loading=true]:select-none data-[loading=true]:text-transparent [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[2]",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        xs: "h-7 gap-1 rounded-lg px-2.5 text-xs [&_svg]:size-3.5",
        sm: "h-8 gap-1.5 px-3 text-xs [&_svg]:size-3.5",
        default: "h-9 px-4 text-xs sm:text-[13px]",
        lg: "h-10 px-5 text-[13px]",
        xl: "h-11 px-6 text-sm [&_svg]:size-4.5",
        icon: "size-9",
        "icon-sm": "size-8 rounded-lg",
        "icon-xs": "size-7 rounded-lg [&_svg]:size-3.5",
      },
      variant: {
        // Primary CTA: Deep Royal Violet in White Mode, Luminous Amber Gold in Dark Mode
        default:
          "border-[#3b1578] bg-[#4c1d95] text-white shadow-[0_6px_18px_rgba(76,29,149,0.28),inset_0_1px_0_rgba(255,255,255,0.24)] hover:bg-[#5b21b6] active:shadow-inner " +
          "dark:border-amber-300/80 dark:bg-amber-400 dark:text-slate-950 dark:font-extrabold dark:shadow-[0_6px_20px_rgba(251,191,36,0.28),inset_0_1px_0_rgba(255,255,255,0.45)] dark:hover:bg-amber-300",

        // Crisp Porcelain White Button in White Mode / Frosted Glass in Dark Mode
        "light-white":
          "border-slate-300/95 bg-white/92 text-slate-800 shadow-[0_2px_6px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.98)] hover:bg-white hover:border-slate-400/80 " +
          "dark:border-white/16 dark:bg-white/[0.08] dark:text-slate-100 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] dark:hover:bg-white/[0.14]",

        secondary:
          "border-slate-300/85 bg-slate-100/90 text-slate-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] hover:bg-slate-200/90 " +
          "dark:border-white/14 dark:bg-white/[0.06] dark:text-slate-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] dark:hover:bg-white/[0.12]",

        outline:
          "border-slate-300/90 bg-white/75 text-slate-800 hover:bg-white hover:border-violet-500/60 " +
          "dark:border-white/15 dark:bg-white/[0.03] dark:text-slate-100 dark:hover:bg-white/[0.09] dark:hover:border-amber-400/45",

        destructive:
          "border-rose-700 bg-rose-600 text-white shadow-[0_6px_16px_rgba(225,29,72,0.25),inset_0_1px_0_rgba(255,255,255,0.2)] hover:bg-rose-500 " +
          "dark:border-rose-400/45 dark:bg-rose-600 dark:hover:bg-rose-500",

        "destructive-outline":
          "border-rose-300 bg-white/92 text-rose-700 hover:bg-rose-50 hover:border-rose-400 " +
          "dark:border-rose-500/35 dark:bg-rose-500/12 dark:text-rose-300 dark:hover:bg-rose-500/22",

        ghost:
          "border-transparent bg-transparent text-slate-700 hover:bg-slate-900/8 " +
          "dark:text-slate-200 dark:hover:bg-white/10",

        link: "border-transparent bg-transparent text-violet-700 dark:text-amber-300 underline-offset-4 hover:underline",
      },
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading = false,
      disabled,
      children,
      type = "button",
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : "button";
    const isDisabled = Boolean(loading || disabled);
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        disabled={isDisabled}
        aria-disabled={loading || undefined}
        data-loading={loading ? "true" : undefined}
        data-slot="button"
        data-variant={variant ?? "default"}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      >
        {children}
        {loading && (
          <TwinOrbit
            size="xs"
            variant="inherit"
            aria-label="Loading"
            role="status"
            className={cn(
              "pointer-events-none absolute",
              variant === "destructive"
                ? "text-white"
                : variant === "destructive-outline"
                ? "text-rose-700 dark:text-rose-300"
                : variant === "link"
                ? "text-violet-700 dark:text-amber-300"
                : variant === "light-white" ||
                  variant === "secondary" ||
                  variant === "outline" ||
                  variant === "ghost"
                ? "text-slate-800 dark:text-slate-100"
                : "text-white dark:text-slate-950"
            )}
          />
        )}
      </Comp>
    );
  }
);
Button.displayName = "Button";

export default Button;
