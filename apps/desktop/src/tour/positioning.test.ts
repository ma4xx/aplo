import { describe, expect, it } from "vitest";

import {
  computeCenteredTooltipPosition,
  computeSpotlightRect,
  computeTooltipPosition,
  isRectVisible,
  resolveStepProgress,
} from "./positioning";

describe("isRectVisible", () => {
  const viewport = { width: 1200, height: 800 };

  it("rejects zero-width, zero-height, and non-finite rects", () => {
    expect(isRectVisible({ top: 10, left: 10, width: 0, height: 30 }, viewport)).toBe(false);
    expect(isRectVisible({ top: 10, left: 10, width: 100, height: 0 }, viewport)).toBe(false);
    expect(isRectVisible({ top: Number.NaN, left: 10, width: 100, height: 30 }, viewport)).toBe(false);
  });

  it("rejects rects completely outside the viewport", () => {
    expect(isRectVisible({ top: 10, left: 1300, width: 100, height: 30 }, viewport)).toBe(false);
    expect(isRectVisible({ top: -50, left: 10, width: 100, height: 30 }, viewport)).toBe(false);
  });

  it("accepts visible rects inside the viewport", () => {
    expect(isRectVisible({ top: 40, left: 80, width: 120, height: 32 }, viewport)).toBe(true);
  });
});

describe("computeSpotlightRect", () => {
  it("adds padding and clamps to viewport boundaries", () => {
    const viewport = { width: 1000, height: 700 };

    expect(
      computeSpotlightRect({ top: 2, left: 3, width: 100, height: 30 }, viewport, 6),
    ).toEqual({
      top: 0,
      left: 0,
      width: 109,
      height: 38,
    });

    expect(
      computeSpotlightRect({ top: 680, left: 950, width: 60, height: 30 }, viewport, 6),
    ).toEqual({
      top: 674,
      left: 944,
      width: 56,
      height: 26,
    });
  });
});

describe("computeTooltipPosition", () => {
  const viewport = { width: 1200, height: 800 };
  const tooltipSize = { width: 320, height: 160 };

  it("prefers bottom placement when space below is sufficient and clamps horizontally", () => {
    const pos = computeTooltipPosition({
      spotlight: { top: 20, left: 1080, width: 100, height: 32 },
      tooltipSize,
      viewport,
    });

    expect(pos.placement).toBe("bottom");
    expect(pos.top).toBe(20 + 32 + 12);
    expect(pos.left + tooltipSize.width).toBeLessThanOrEqual(viewport.width - 12);
    expect(pos.left).toBeGreaterThanOrEqual(12);
  });

  it("flips to top placement when near the bottom edge", () => {
    const pos = computeTooltipPosition({
      spotlight: { top: 740, left: 400, width: 400, height: 40 },
      tooltipSize,
      viewport,
    });

    expect(pos.placement).toBe("top");
    expect(pos.top + tooltipSize.height).toBeLessThanOrEqual(740 - 12);
    expect(pos.top).toBeGreaterThanOrEqual(12);
  });

  it("places to the right when both bottom and top lack space", () => {
    const pos = computeTooltipPosition({
      spotlight: { top: 40, left: 20, width: 200, height: 700 },
      tooltipSize,
      viewport,
    });

    expect(pos.placement).toBe("right");
    expect(pos.left).toBe(20 + 200 + 12);
    expect(pos.left + tooltipSize.width).toBeLessThanOrEqual(viewport.width - 12);
  });

  it("places to the left when right side is also blocked", () => {
    const pos = computeTooltipPosition({
      spotlight: { top: 40, left: 900, width: 260, height: 700 },
      tooltipSize,
      viewport,
    });

    expect(pos.placement).toBe("left");
    expect(pos.left + tooltipSize.width).toBeLessThanOrEqual(900 - 12);
    expect(pos.left).toBeGreaterThanOrEqual(12);
  });

  it("falls back inside viewport when the target occupies almost the entire screen", () => {
    const pos = computeTooltipPosition({
      spotlight: { top: 50, left: 100, width: 1000, height: 700 },
      tooltipSize,
      viewport,
    });

    expect(pos.placement).toBe("center");
    expect(pos.left).toBeGreaterThanOrEqual(12);
    expect(pos.top).toBeGreaterThanOrEqual(12);
    expect(pos.left + tooltipSize.width).toBeLessThanOrEqual(viewport.width - 12);
    expect(pos.top + tooltipSize.height).toBeLessThanOrEqual(viewport.height - 12);
  });

  it("centers a missing-target card in the viewport and clamps to margins", () => {
    const pos = computeCenteredTooltipPosition({
      tooltipSize,
      viewport,
    });

    expect(pos).toEqual({
      top: 320,
      left: 440,
      placement: "center",
    });
  });
});

describe("resolveStepProgress", () => {
  it("excludes skipped indices from total and navigation pointers", () => {
    const skipped = new Set([2]); // transcript skipped on blank note

    const atStart = resolveStepProgress({
      totalSteps: 7,
      currentIndex: 0,
      skippedIndices: skipped,
    });
    expect(atStart).toMatchObject({
      position: 1,
      total: 6,
      isFirst: true,
      isLast: false,
      prevIndex: null,
      nextIndex: 1,
    });

    const beforeSkipped = resolveStepProgress({
      totalSteps: 7,
      currentIndex: 1,
      skippedIndices: skipped,
    });
    expect(beforeSkipped).toMatchObject({
      position: 2,
      total: 6,
      prevIndex: 0,
      nextIndex: 3,
    });

    const afterSkipped = resolveStepProgress({
      totalSteps: 7,
      currentIndex: 3,
      skippedIndices: skipped,
    });
    expect(afterSkipped).toMatchObject({
      position: 3,
      total: 6,
      prevIndex: 1,
      nextIndex: 4,
    });

    const atEnd = resolveStepProgress({
      totalSteps: 7,
      currentIndex: 6,
      skippedIndices: skipped,
    });
    expect(atEnd).toMatchObject({
      position: 6,
      total: 6,
      isFirst: false,
      isLast: true,
      prevIndex: 5,
      nextIndex: null,
    });
  });
});
