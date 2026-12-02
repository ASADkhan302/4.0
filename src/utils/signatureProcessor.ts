/**
 * Pure client-side Black & White Transparent Signature Processor.
 * Converts uploaded photos/scans of handwritten signatures (on paper, white, cream,
 * or gray backgrounds) into crisp dark-ink PNGs with 100% transparent backgrounds
 * and auto-trimmed margins for CR80 ID cards, printouts, PDFs, and clearance certificates.
 */

export function readSignatureFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read the selected signature file.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('The selected signature image is empty or unreadable.'));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Processes an image data URI into a crisp Black & White transparent PNG signature.
 * - Proportionally scales to fit within 480 × 160 px
 * - Removes paper / background pixels using luminance threshold (default 185)
 * - Maps ink pixels to deep black (12, 14, 18) with smooth anti-aliased alpha
 * - Auto-trims empty transparent margins around the ink bounding box with 6px padding
 */
export function processSignatureToBlackAndWhite(
  sourceDataUrl: string,
  threshold = 185
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      resolve(sourceDataUrl);
      return;
    }

    const clampedThreshold = Math.max(80, Math.min(250, Math.round(threshold)));
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const naturalW = img.naturalWidth || img.width || 480;
        const naturalH = img.naturalHeight || img.height || 160;
        const maxW = 480;
        const maxH = 160;
        const scale = Math.min(1, maxW / naturalW, maxH / naturalH);
        const w = Math.max(1, Math.round(naturalW * scale));
        const h = Math.max(1, Math.round(naturalH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(sourceDataUrl);
          return;
        }

        ctx.clearRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        const imageData = ctx.getImageData(0, 0, w, h);
        const origData = new Uint8ClampedArray(imageData.data);
        const data = imageData.data;

        const runPass = (passThreshold: number, invertLuminance: boolean) => {
          let pMinX = w;
          let pMinY = h;
          let pMaxX = -1;
          let pMaxY = -1;

          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              const r = origData[i];
              const g = origData[i + 1];
              const b = origData[i + 2];
              const a = origData[i + 3];

              const rawLum = 0.299 * r + 0.587 * g + 0.114 * b;
              const lum = invertLuminance ? 255 - rawLum : rawLum;

              if (a < 20 || lum >= passThreshold) {
                data[i] = 0;
                data[i + 1] = 0;
                data[i + 2] = 0;
                data[i + 3] = 0;
              } else {
                const strength = Math.min(
                  1,
                  ((passThreshold - lum) / Math.max(1, passThreshold)) * 1.75
                );
                const nextAlpha = Math.round(strength * (a / 255) * 255);
                if (nextAlpha < 12) {
                  data[i] = 0;
                  data[i + 1] = 0;
                  data[i + 2] = 0;
                  data[i + 3] = 0;
                } else {
                  data[i] = 12;
                  data[i + 1] = 14;
                  data[i + 2] = 18;
                  data[i + 3] = nextAlpha;

                  if (x < pMinX) pMinX = x;
                  if (x > pMaxX) pMaxX = x;
                  if (y < pMinY) pMinY = y;
                  if (y > pMaxY) pMaxY = y;
                }
              }
            }
          }

          return { minX: pMinX, minY: pMinY, maxX: pMaxX, maxY: pMaxY };
        };

        let bounds = runPass(clampedThreshold, false);

        // Adaptive fallback if threshold removed every pixel (e.g., white ink on dark bg, or very light pencil/scan)
        if (bounds.maxX < bounds.minX || bounds.maxY < bounds.minY) {
          let opaqueCount = 0;
          let lumSum = 0;
          let minOpaqueLum = 255;
          let maxOpaqueLum = 0;
          for (let i = 0; i < origData.length; i += 4) {
            if (origData[i + 3] >= 20) {
              const l = 0.299 * origData[i] + 0.587 * origData[i + 1] + 0.114 * origData[i + 2];
              opaqueCount++;
              lumSum += l;
              if (l < minOpaqueLum) minOpaqueLum = l;
              if (l > maxOpaqueLum) maxOpaqueLum = l;
            }
          }

          if (opaqueCount > 0) {
            const avgLum = lumSum / opaqueCount;
            if (avgLum < 128) {
              // Dark background with light/white signature strokes: invert luminance
              bounds = runPass(Math.max(150, clampedThreshold), true);
            } else if (minOpaqueLum < maxOpaqueLum - 4) {
              // Very faint dark strokes on bright paper: raise threshold adaptively
              const adaptiveThreshold = Math.min(
                252,
                Math.max(clampedThreshold + 20, Math.round(maxOpaqueLum - 4))
              );
              bounds = runPass(adaptiveThreshold, false);
            }
          }
        }

        ctx.putImageData(imageData, 0, 0);

        const { minX, minY, maxX, maxY } = bounds;

        // If the image is genuinely blank/transparent, return the processed canvas cleanly
        if (maxX < minX || maxY < minY) {
          resolve(canvas.toDataURL('image/png'));
          return;
        }

        // Auto-trim empty transparent margins with 6px padding around ink bounding box
        const pad = 6;
        const cropW = maxX - minX + 1;
        const cropH = maxY - minY + 1;

        const trimmedCanvas = document.createElement('canvas');
        trimmedCanvas.width = cropW + pad * 2;
        trimmedCanvas.height = cropH + pad * 2;
        const trimmedCtx = trimmedCanvas.getContext('2d');
        if (!trimmedCtx) {
          resolve(canvas.toDataURL('image/png'));
          return;
        }

        trimmedCtx.clearRect(0, 0, trimmedCanvas.width, trimmedCanvas.height);
        trimmedCtx.drawImage(canvas, minX, minY, cropW, cropH, pad, pad, cropW, cropH);

        resolve(trimmedCanvas.toDataURL('image/png'));
      } catch (err) {
        reject(
          err instanceof Error ? err : new Error('Failed to process signature image on canvas.')
        );
      }
    };

    img.onerror = () => {
      reject(
        new Error(
          'Unsupported or corrupted signature image. Please upload a PNG, JPG, or WebP photo.'
        )
      );
    };

    img.src = sourceDataUrl;
  });
}
