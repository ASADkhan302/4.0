import { useState, useEffect } from 'react';
import { DEFAULT_UNIVERSITY_EMBLEM_DATA_URI } from '../utils/themeTransition';

/**
 * Offscreen HTML5 Canvas Watermark Pre-Baker
 * Fixes the Chromium/WebView2 print bug where CSS opacity on PNGs is ignored
 * and blown up to 100% opacity by printer spoolers, obscuring degree, session, and barcode text.
 * Renders the active university logo (or default emblem) into an offscreen 320x320 <canvas>
 * with globalAlpha = 0.065 (configurable 2% - 20%) and outputs a transparent PNG Data URL.
 */
export function usePreBakedWatermark(
  crestSrc: string = DEFAULT_UNIVERSITY_EMBLEM_DATA_URI,
  alphaPercent: number = 6.5
): string {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    const srcToLoad = crestSrc && crestSrc.trim() ? crestSrc : DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
    if (!srcToLoad) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        const size = 320;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, size, size);
        ctx.globalAlpha = Math.max(0.02, Math.min(0.2, alphaPercent / 100));
        const nw = img.naturalWidth || size;
        const nh = img.naturalHeight || size;
        const scale = Math.min(size / nw, size / nh);
        const dw = Math.round(nw * scale);
        const dh = Math.round(nh * scale);
        ctx.drawImage(img, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh);
        setDataUrl(canvas.toDataURL('image/png'));
      } catch {
        setDataUrl(srcToLoad);
      }
    };
    img.onerror = () => {
      if (!cancelled) setDataUrl(srcToLoad);
    };
    img.src = srcToLoad;

    return () => {
      cancelled = true;
    };
  }, [crestSrc, alphaPercent]);

  return dataUrl;
}

export default usePreBakedWatermark;
