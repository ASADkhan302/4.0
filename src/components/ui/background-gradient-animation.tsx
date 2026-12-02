"use client";
import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";

export { createPortal };

export interface BackgroundGradientAnimationProps {
  theme?: "light" | "dark" | "auto";
  gradientBackgroundStart?: string;
  gradientBackgroundEnd?: string;
  firstColor?: string;
  secondColor?: string;
  thirdColor?: string;
  fourthColor?: string;
  fifthColor?: string;
  pointerColor?: string;
  size?: string;
  blendingValue?: string;
  children?: React.ReactNode;
  className?: string;
  interactive?: boolean;
  containerClassName?: string;
}

const DARK_PALETTE = {
  gradientBackgroundStart: "rgb(26, 11, 62)",
  gradientBackgroundEnd: "rgb(8, 5, 24)",
  firstColor: "124, 58, 237",
  secondColor: "168, 85, 247",
  thirdColor: "79, 70, 229",
  fourthColor: "245, 158, 11",
  fifthColor: "14, 165, 233",
  pointerColor: "168, 85, 247",
  size: "80%",
  blendingValue: "hard-light",
  orbOpacity: 0.92,
};

const LIGHT_PALETTE = {
  gradientBackgroundStart: "rgb(243, 239, 255)",
  gradientBackgroundEnd: "rgb(230, 237, 252)",
  firstColor: "167, 139, 250",
  secondColor: "196, 181, 253",
  thirdColor: "147, 197, 253",
  fourthColor: "253, 230, 138",
  fifthColor: "216, 180, 254",
  pointerColor: "196, 181, 253",
  size: "82%",
  blendingValue: "multiply",
  orbOpacity: 0.62,
};

export const BackgroundGradientAnimation: React.FC<BackgroundGradientAnimationProps> = ({
  theme = "auto",
  gradientBackgroundStart,
  gradientBackgroundEnd,
  firstColor,
  secondColor,
  thirdColor,
  fourthColor,
  fifthColor,
  pointerColor,
  size,
  blendingValue,
  children,
  className,
  interactive = false,
  containerClassName,
}) => {
  const rawId = useId();
  const filterId = `ulm-goo-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const [isDarkDoc, setIsDarkDoc] = useState<boolean>(() => {
    if (typeof document === "undefined") return true;
    return document.documentElement.classList.contains("dark");
  });

  useEffect(() => {
    if (theme !== "auto" || typeof document === "undefined") return;
    const html = document.documentElement;
    const syncTheme = () => setIsDarkDoc(html.classList.contains("dark"));
    syncTheme();

    const observer = new MutationObserver(syncTheme);
    observer.observe(html, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [theme]);

  const resolvedIsDark = theme === "dark" ? true : theme === "light" ? false : isDarkDoc;
  const palette = resolvedIsDark ? DARK_PALETTE : LIGHT_PALETTE;

  const interactiveRef = useRef<HTMLDivElement>(null);
  const [curX, setCurX] = useState(0);
  const [curY, setCurY] = useState(0);
  const [tgX, setTgX] = useState(0);
  const [tgY, setTgY] = useState(0);

  useEffect(() => {
    if (!interactive || !interactiveRef.current) return;
    const nextX = curX + (tgX - curX) / 20;
    const nextY = curY + (tgY - curY) / 20;
    setCurX(nextX);
    setCurY(nextY);
    interactiveRef.current.style.transform = `translate(${Math.round(nextX)}px, ${Math.round(nextY)}px)`;
  }, [interactive, tgX, tgY]);

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || !interactiveRef.current) return;
    const rect = interactiveRef.current.getBoundingClientRect();
    setTgX(event.clientX - rect.left);
    setTgY(event.clientY - rect.top);
  };

  const [isSafari, setIsSafari] = useState(false);
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    setIsSafari(/^((?!chrome|android).)*safari/i.test(navigator.userAgent));
  }, []);

  const rootVars = {
    "--gradient-background-start": gradientBackgroundStart ?? palette.gradientBackgroundStart,
    "--gradient-background-end": gradientBackgroundEnd ?? palette.gradientBackgroundEnd,
    "--first-color": firstColor ?? palette.firstColor,
    "--second-color": secondColor ?? palette.secondColor,
    "--third-color": thirdColor ?? palette.thirdColor,
    "--fourth-color": fourthColor ?? palette.fourthColor,
    "--fifth-color": fifthColor ?? palette.fifthColor,
    "--pointer-color": pointerColor ?? palette.pointerColor,
    "--size": size ?? palette.size,
    "--blending-value": blendingValue ?? palette.blendingValue,
  } as React.CSSProperties;

  return (
    <div
      style={rootVars}
      onMouseMove={interactive ? handleMouseMove : undefined}
      className={cn(
        "h-screen w-screen relative overflow-hidden top-0 left-0 bg-[linear-gradient(40deg,var(--gradient-background-start),var(--gradient-background-end))]",
        containerClassName
      )}
    >
      <svg className="hidden" aria-hidden="true">
        <defs>
          <filter id={filterId}>
            <feGaussianBlur in="SourceGraphic" stdDeviation="10" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8"
              result="goo"
            />
            <feBlend in="SourceGraphic" in2="goo" />
          </filter>
        </defs>
      </svg>

      <div
        className={cn(
          "gradients-container absolute -inset-16 z-0 w-[calc(100%+8rem)] h-[calc(100%+8rem)] pointer-events-none blur-lg",
          isSafari ? "blur-2xl" : ""
        )}
        style={{
          opacity: palette.orbOpacity,
          filter: isSafari ? undefined : `url(#${filterId}) blur(40px)`,
        }}
        aria-hidden="true"
      >
        <div className="absolute [background:radial-gradient(circle_at_center,_rgba(var(--first-color),_0.85)_0,_rgba(var(--first-color),_0)_50%)_no-repeat] [mix-blend-mode:var(--blending-value)] w-[var(--size)] h-[var(--size)] top-[calc(50%-var(--size)/2)] left-[calc(50%-var(--size)/2)] [transform-origin:center_center] animate-first opacity-100 will-change-transform" />
        <div className="absolute [background:radial-gradient(circle_at_center,_rgba(var(--second-color),_0.8)_0,_rgba(var(--second-color),_0)_50%)_no-repeat] [mix-blend-mode:var(--blending-value)] w-[var(--size)] h-[var(--size)] top-[calc(50%-var(--size)/2)] left-[calc(50%-var(--size)/2)] [transform-origin:calc(50%-400px)] animate-second opacity-100 will-change-transform" />
        <div className="absolute [background:radial-gradient(circle_at_center,_rgba(var(--third-color),_0.8)_0,_rgba(var(--third-color),_0)_50%)_no-repeat] [mix-blend-mode:var(--blending-value)] w-[var(--size)] h-[var(--size)] top-[calc(50%-var(--size)/2)] left-[calc(50%-var(--size)/2)] [transform-origin:calc(50%+400px)] animate-third opacity-100 will-change-transform" />
        <div className="absolute [background:radial-gradient(circle_at_center,_rgba(var(--fourth-color),_0.8)_0,_rgba(var(--fourth-color),_0)_50%)_no-repeat] [mix-blend-mode:var(--blending-value)] w-[var(--size)] h-[var(--size)] top-[calc(50%-var(--size)/2)] left-[calc(50%-var(--size)/2)] [transform-origin:calc(50%-200px)] animate-fourth opacity-75 will-change-transform" />
        <div className="absolute [background:radial-gradient(circle_at_center,_rgba(var(--fifth-color),_0.8)_0,_rgba(var(--fifth-color),_0)_50%)_no-repeat] [mix-blend-mode:var(--blending-value)] w-[var(--size)] h-[var(--size)] top-[calc(50%-var(--size)/2)] left-[calc(50%-var(--size)/2)] [transform-origin:calc(50%-800px)_calc(50%+800px)] animate-fifth opacity-100 will-change-transform" />
        {interactive && (
          <div
            ref={interactiveRef}
            className="absolute [background:radial-gradient(circle_at_center,_rgba(var(--pointer-color),_0.8)_0,_rgba(var(--pointer-color),_0)_50%)_no-repeat] [mix-blend-mode:var(--blending-value)] w-full h-full -top-1/2 -left-1/2 opacity-70 will-change-transform"
          />
        )}
      </div>

      <div className={cn("relative z-20 w-full h-full flex items-center justify-center p-6", className)}>
        {children}
      </div>
    </div>
  );
};

export default BackgroundGradientAnimation;
