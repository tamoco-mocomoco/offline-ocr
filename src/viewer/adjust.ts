/**
 * Brightness & contrast for the viewer. Mostly for wiping out what OCR would
 * otherwise read as text: show-through from the back of the page, faint
 * stains, shading. (Uniformly faint or dark text is usually read fine as is,
 * and pushing contrast too far erases it — hence sliders with a live view
 * rather than an automatic correction.)
 *
 * The whole image is adjusted with the 2D canvas `filter`
 * (`brightness() contrast()`, GPU-backed in Chrome), so dragging a slider
 * stays smooth on multi-megapixel images. `adjustColor` is the same math in
 * JS, for the one place a single color needs adjusting: an eraser stroke
 * painted while an adjustment is active.
 */

import type { Rgb } from "./eraser";

/** Slider positions, -100..100; 0 leaves the image unchanged. */
export type Adjustment = { brightness: number; contrast: number };

export const NO_ADJUSTMENT: Adjustment = { brightness: 0, contrast: 0 };

export const SLIDER_MIN = -100;
export const SLIDER_MAX = 100;

export function isNoAdjustment(a: Adjustment): boolean {
  return a.brightness === 0 && a.contrast === 0;
}

function clampSlider(v: number): number {
  return Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, v));
}

/**
 * Slider positions → CSS filter factors. Brightness scales 0..2. Contrast
 * goes 0..1 below the middle and 1..3 above it: lifting faint text off a
 * gray page needs more headroom than flattening an image does.
 */
export function adjustmentFactors(a: Adjustment): {
  brightness: number;
  contrast: number;
} {
  const b = clampSlider(a.brightness);
  const c = clampSlider(a.contrast);
  return {
    brightness: 1 + b / 100,
    contrast: c >= 0 ? 1 + (c / 100) * 2 : 1 + c / 100,
  };
}

/** Value for `CanvasRenderingContext2D.filter`. */
export function cssFilter(a: Adjustment): string {
  if (isNoAdjustment(a)) return "none";
  const f = adjustmentFactors(a);
  return `brightness(${f.brightness}) contrast(${f.contrast})`;
}

/**
 * What `brightness(b) contrast(k)` does to one 0..255 channel: brightness
 * scales, contrast stretches around the middle, and each step is clamped to
 * the displayable range (as each filter function's output is).
 */
export function adjustChannel(
  v: number,
  f: { brightness: number; contrast: number },
): number {
  const x = Math.min(1, Math.max(0, (v / 255) * f.brightness));
  const y = Math.min(1, Math.max(0, (x - 0.5) * f.contrast + 0.5));
  return Math.round(y * 255);
}

export function adjustColor(c: Rgb, a: Adjustment): Rgb {
  if (isNoAdjustment(a)) return c;
  const f = adjustmentFactors(a);
  return {
    r: adjustChannel(c.r, f),
    g: adjustChannel(c.g, f),
    b: adjustChannel(c.b, f),
  };
}
