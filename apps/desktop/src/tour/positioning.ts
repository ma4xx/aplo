export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export type TooltipPlacement = "bottom" | "top" | "right" | "left" | "center";

export interface TooltipPosition {
  top: number;
  left: number;
  placement: TooltipPlacement;
}

export const DEFAULT_SPOTLIGHT_PADDING = 6;
export const DEFAULT_TOOLTIP_GAP = 12;
export const DEFAULT_VIEWPORT_MARGIN = 12;

export function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

export function isRectVisible(rect: Rect, viewport?: Viewport): boolean {
  if (
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    return false;
  }

  if (rect.width <= 0 || rect.height <= 0) {
    return false;
  }

  if (!viewport) {
    return true;
  }

  if (viewport.width <= 0 || viewport.height <= 0) {
    return false;
  }

  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;

  return (
    right > 0 && bottom > 0 && rect.left < viewport.width && rect.top < viewport.height
  );
}

export function computeSpotlightRect(
  targetRect: Rect,
  viewport: Viewport,
  padding = DEFAULT_SPOTLIGHT_PADDING,
): Rect {
  const left = clamp(targetRect.left - padding, 0, Math.max(0, viewport.width));
  const top = clamp(targetRect.top - padding, 0, Math.max(0, viewport.height));
  const right = clamp(
    targetRect.left + targetRect.width + padding,
    left,
    Math.max(left, viewport.width),
  );
  const bottom = clamp(
    targetRect.top + targetRect.height + padding,
    top,
    Math.max(top, viewport.height),
  );

  return {
    top,
    left,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

export function computeTooltipPosition({
  spotlight,
  tooltipSize,
  viewport,
  gap = DEFAULT_TOOLTIP_GAP,
  margin = DEFAULT_VIEWPORT_MARGIN,
}: {
  spotlight: Rect;
  tooltipSize: Size;
  viewport: Viewport;
  gap?: number;
  margin?: number;
}): TooltipPosition {
  const safeMargin = Math.min(
    margin,
    Math.max(0, Math.floor((viewport.width - tooltipSize.width) / 2)),
    Math.max(0, Math.floor((viewport.height - tooltipSize.height) / 2)),
  );
  const maxLeft = Math.max(safeMargin, viewport.width - safeMargin - tooltipSize.width);
  const maxTop = Math.max(safeMargin, viewport.height - safeMargin - tooltipSize.height);

  const centerX = spotlight.left + spotlight.width / 2;
  const centerY = spotlight.top + spotlight.height / 2;

  const bottomTop = spotlight.top + spotlight.height + gap;
  if (bottomTop + tooltipSize.height <= viewport.height - safeMargin) {
    return {
      top: clamp(bottomTop, safeMargin, maxTop),
      left: clamp(centerX - tooltipSize.width / 2, safeMargin, maxLeft),
      placement: "bottom",
    };
  }

  const topTop = spotlight.top - gap - tooltipSize.height;
  if (topTop >= safeMargin) {
    return {
      top: clamp(topTop, safeMargin, maxTop),
      left: clamp(centerX - tooltipSize.width / 2, safeMargin, maxLeft),
      placement: "top",
    };
  }

  const rightLeft = spotlight.left + spotlight.width + gap;
  if (rightLeft + tooltipSize.width <= viewport.width - safeMargin) {
    return {
      top: clamp(centerY - tooltipSize.height / 2, safeMargin, maxTop),
      left: clamp(rightLeft, safeMargin, maxLeft),
      placement: "right",
    };
  }

  const leftLeft = spotlight.left - gap - tooltipSize.width;
  if (leftLeft >= safeMargin) {
    return {
      top: clamp(centerY - tooltipSize.height / 2, safeMargin, maxTop),
      left: clamp(leftLeft, safeMargin, maxLeft),
      placement: "left",
    };
  }

  // Fallback when the highlighted region occupies most of the viewport
  // (for example the memo editor or advisor textarea): place inside the
  // viewport near the lower edge so it stays fully visible.
  return {
    top: clamp(viewport.height - safeMargin - tooltipSize.height, safeMargin, maxTop),
    left: clamp(centerX - tooltipSize.width / 2, safeMargin, maxLeft),
    placement: "center",
  };
}

export function computeCenteredTooltipPosition({
  tooltipSize,
  viewport,
  margin = DEFAULT_VIEWPORT_MARGIN,
}: {
  tooltipSize: Size;
  viewport: Viewport;
  margin?: number;
}): TooltipPosition {
  const safeMargin = Math.min(
    margin,
    Math.max(0, Math.floor((viewport.width - tooltipSize.width) / 2)),
    Math.max(0, Math.floor((viewport.height - tooltipSize.height) / 2)),
  );
  const maxLeft = Math.max(safeMargin, viewport.width - safeMargin - tooltipSize.width);
  const maxTop = Math.max(safeMargin, viewport.height - safeMargin - tooltipSize.height);

  return {
    top: clamp(Math.round((viewport.height - tooltipSize.height) / 2), safeMargin, maxTop),
    left: clamp(Math.round((viewport.width - tooltipSize.width) / 2), safeMargin, maxLeft),
    placement: "center",
  };
}

export interface StepProgress {
  includedIndices: number[];
  position: number;
  total: number;
  isFirst: boolean;
  isLast: boolean;
  prevIndex: number | null;
  nextIndex: number | null;
}

export function resolveStepProgress({
  totalSteps,
  currentIndex,
  skippedIndices,
}: {
  totalSteps: number;
  currentIndex: number;
  skippedIndices: ReadonlySet<number>;
}): StepProgress {
  const includedIndices: number[] = [];
  for (let index = 0; index < totalSteps; index += 1) {
    if (!skippedIndices.has(index)) {
      includedIndices.push(index);
    }
  }

  const posInIncluded = includedIndices.indexOf(currentIndex);
  const total = includedIndices.length;

  if (posInIncluded === -1) {
    const nextIndex = includedIndices.find((idx) => idx > currentIndex) ?? null;
    const prevIndex =
      [...includedIndices].reverse().find((idx) => idx < currentIndex) ?? null;
    return {
      includedIndices,
      position: 0,
      total,
      isFirst: prevIndex === null,
      isLast: nextIndex === null,
      prevIndex,
      nextIndex,
    };
  }

  return {
    includedIndices,
    position: posInIncluded + 1,
    total,
    isFirst: posInIncluded === 0,
    isLast: posInIncluded === total - 1,
    prevIndex: posInIncluded > 0 ? includedIndices[posInIncluded - 1] : null,
    nextIndex: posInIncluded < total - 1 ? includedIndices[posInIncluded + 1] : null,
  };
}
