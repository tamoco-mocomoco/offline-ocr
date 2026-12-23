import { describe, it, expect } from "vitest";
import {
  NO_ADJUSTMENT,
  adjustChannel,
  adjustColor,
  adjustmentFactors,
  cssFilter,
  isNoAdjustment,
} from "../adjust";

describe("adjustmentFactors", () => {
  it("leaves the image unchanged at the slider middle", () => {
    expect(adjustmentFactors(NO_ADJUSTMENT)).toEqual({ brightness: 1, contrast: 1 });
  });

  it("maps brightness -100..100 to 0..2", () => {
    expect(adjustmentFactors({ brightness: -100, contrast: 0 }).brightness).toBe(0);
    expect(adjustmentFactors({ brightness: 50, contrast: 0 }).brightness).toBe(1.5);
    expect(adjustmentFactors({ brightness: 100, contrast: 0 }).brightness).toBe(2);
  });

  it("gives contrast more headroom upward (0..1 below, 1..3 above)", () => {
    expect(adjustmentFactors({ brightness: 0, contrast: -100 }).contrast).toBe(0);
    expect(adjustmentFactors({ brightness: 0, contrast: -50 }).contrast).toBe(0.5);
    expect(adjustmentFactors({ brightness: 0, contrast: 50 }).contrast).toBe(2);
    expect(adjustmentFactors({ brightness: 0, contrast: 100 }).contrast).toBe(3);
  });

  it("clamps out-of-range slider values", () => {
    expect(adjustmentFactors({ brightness: 500, contrast: -500 })).toEqual({
      brightness: 2,
      contrast: 0,
    });
  });
});

describe("cssFilter", () => {
  it("is 'none' with no adjustment", () => {
    expect(cssFilter(NO_ADJUSTMENT)).toBe("none");
  });

  it("applies brightness before contrast", () => {
    expect(cssFilter({ brightness: 20, contrast: 50 })).toBe(
      "brightness(1.2) contrast(2)",
    );
  });
});

describe("adjustChannel", () => {
  it("keeps values with factors of 1", () => {
    for (const v of [0, 1, 127, 128, 254, 255]) {
      expect(adjustChannel(v, { brightness: 1, contrast: 1 })).toBe(v);
    }
  });

  it("brightness scales and clamps at white", () => {
    expect(adjustChannel(100, { brightness: 1.5, contrast: 1 })).toBe(150);
    expect(adjustChannel(200, { brightness: 1.5, contrast: 1 })).toBe(255);
  });

  it("contrast pushes values away from the middle", () => {
    const f = { brightness: 1, contrast: 3 };
    expect(adjustChannel(96, f)).toBe(33); // darker than the middle → darker
    expect(adjustChannel(128, f)).toBe(129); // the middle stays put
    expect(adjustChannel(160, f)).toBe(225); // lighter than the middle → lighter
    expect(adjustChannel(64, f)).toBe(0);
    expect(adjustChannel(255, f)).toBe(255);
  });

  it("contrast alone washes out light gray; darkening first keeps it apart from white", () => {
    // Light gray (200) on white (255): contrast alone turns both white.
    expect(adjustChannel(200, { brightness: 1, contrast: 3 })).toBe(255);
    // Brightness down first moves the gray below the middle, so contrast then
    // widens the gap to the paper instead of erasing it.
    const f = { brightness: 0.6, contrast: 3 };
    expect(adjustChannel(255, f) - adjustChannel(200, f)).toBeGreaterThan(255 - 200);
  });

  it("clamps after brightness, before contrast (like chained filters)", () => {
    // 200 × 2 is clamped to white before low contrast pulls it toward the
    // middle (→ 191). Without the intermediate clamp it would end up white.
    expect(adjustChannel(200, { brightness: 2, contrast: 0.5 })).toBe(191);
  });
});

describe("adjustColor / isNoAdjustment", () => {
  it("returns the same color with no adjustment", () => {
    const c = { r: 10, g: 20, b: 30 };
    expect(adjustColor(c, NO_ADJUSTMENT)).toBe(c);
    expect(isNoAdjustment(NO_ADJUSTMENT)).toBe(true);
    expect(isNoAdjustment({ brightness: 0, contrast: 1 })).toBe(false);
  });

  it("adjusts each channel", () => {
    expect(adjustColor({ r: 100, g: 150, b: 200 }, { brightness: 50, contrast: 0 })).toEqual({
      r: 150,
      g: 225,
      b: 255,
    });
  });
});
