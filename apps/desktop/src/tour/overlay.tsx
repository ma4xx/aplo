import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { AnimatePresence, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "@anlg/ui/components/ui/button";

import {
  computeSpotlightRect,
  computeTooltipPosition,
  DEFAULT_SPOTLIGHT_PADDING,
  type Rect,
  resolveStepProgress,
  type Size,
  type Viewport,
} from "./positioning";
import {
  findVisibleTourElement,
  PRODUCT_TOUR_STEPS,
  resolveSidebarFallbackOverride,
  type TourStep,
  type TourStepOverride,
} from "./steps";
import { canAutoStartProductTour, useProductTour } from "./store";

import { leaveOverlayTab as defaultLeaveOverlayTab } from "~/shared/leave-overlay-tab";
import { type TabInput, useTabs } from "~/store/zustand/tabs";

const DEFAULT_WAIT_TIMEOUT_MS = 4000;
const STEP_NAV_WAIT_TIMEOUT_MS = 2500;
const POLL_INTERVAL_MS = 80;
const DEFAULT_CARD_SIZE: Size = { width: 320, height: 170 };

function getViewport(): Viewport {
  return {
    width: window.innerWidth || 1024,
    height: window.innerHeight || 768,
  };
}

function measureElementRect(element: Element): Rect {
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
}

function hasAnyDirectTarget(steps: readonly TourStep[], viewport: Viewport): boolean {
  return steps.some((step) => {
    if (step.opensOwnView) return false;
    if (findVisibleTourElement(step.target, document, viewport)) return true;
    if (
      step.fallbackTarget &&
      findVisibleTourElement(step.fallbackTarget, document, viewport)
    ) {
      return true;
    }
    return false;
  });
}

function findInitialSkippedIndices(
  steps: readonly TourStep[],
  viewport: Viewport,
): Set<number> {
  const skipped = new Set<number>();
  steps.forEach((step, index) => {
    if (step.opensOwnView) {
      return;
    }
    const primary = findVisibleTourElement(step.target, document, viewport);
    const fallback = step.fallbackTarget
      ? findVisibleTourElement(step.fallbackTarget, document, viewport)
      : null;
    if (!primary && !fallback) {
      skipped.add(index);
    }
  });
  return skipped;
}

export interface TourOverlayProps {
  steps?: readonly TourStep[];
  waitTimeoutMs?: number;
  navWaitTimeoutMs?: number;
  openNew?: (tab: TabInput) => void;
  leaveOverlayTab?: () => void;
}

export function TourOverlay({
  steps = PRODUCT_TOUR_STEPS,
  waitTimeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
  navWaitTimeoutMs = STEP_NAV_WAIT_TIMEOUT_MS,
  openNew: openNewProp,
  leaveOverlayTab: leaveOverlayTabProp,
}: TourOverlayProps = {}) {
  const { i18n } = useLingui();
  const maskId = useId();
  const active = useProductTour((state) => state.active);
  const stepIndex = useProductTour((state) => state.stepIndex);
  const pendingAutoStart = useProductTour((state) => state.pendingAutoStart);
  const start = useProductTour((state) => state.start);
  const setStepIndex = useProductTour((state) => state.setStepIndex);
  const finish = useProductTour((state) => state.finish);
  const skip = useProductTour((state) => state.skip);
  const closeSilently = useProductTour((state) => state.closeSilently);
  const clearPendingAutoStart = useProductTour(
    (state) => state.clearPendingAutoStart,
  );

  const currentTab = useTabs((state) => state.currentTab);
  const currentTabTypeRef = useRef<string | null>(currentTab?.type ?? null);
  currentTabTypeRef.current = currentTab?.type ?? null;

  const [skippedIndices, setSkippedIndices] = useState<Set<number>>(
    () => new Set(),
  );
  const [targetElement, setTargetElement] = useState<Element | null>(null);
  const [spotlightRect, setSpotlightRect] = useState<Rect | null>(null);
  const [stepOverride, setStepOverride] = useState<TourStepOverride | null>(
    null,
  );
  const [cardSize, setCardSize] = useState<Size>(DEFAULT_CARD_SIZE);
  const [viewport, setViewport] = useState<Viewport>(getViewport);
  const [initializedSession, setInitializedSession] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const directionRef = useRef<1 | -1>(1);
  const skippedRef = useRef<Set<number>>(skippedIndices);
  skippedRef.current = skippedIndices;

  const resolveOpenNew = useCallback(
    (tab: TabInput) => {
      if (openNewProp) {
        openNewProp(tab);
        return;
      }
      useTabs.getState?.()?.openNew?.(tab);
    },
    [openNewProp],
  );

  const resolveLeaveOverlayTab = useCallback(() => {
    if (leaveOverlayTabProp) {
      leaveOverlayTabProp();
      return;
    }
    defaultLeaveOverlayTab();
  }, [leaveOverlayTabProp]);

  // 1. Auto-start after onboarding once a note session tab renders a target.
  useEffect(() => {
    if (!pendingAutoStart || active) {
      return;
    }
    if (!canAutoStartProductTour()) {
      clearPendingAutoStart();
      return;
    }
    if (currentTab?.type !== "sessions") {
      return;
    }

    let cancelled = false;
    const tryStart = () => {
      if (cancelled) return true;
      if (!canAutoStartProductTour()) {
        clearPendingAutoStart();
        return true;
      }
      if (hasAnyDirectTarget(steps, getViewport())) {
        start(0);
        return true;
      }
      return false;
    };

    if (tryStart()) {
      return;
    }

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (tryStart()) {
              observer?.disconnect();
            }
          })
        : null;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour", "class", "style"],
    });

    const intervalId = window.setInterval(() => {
      if (tryStart()) {
        window.clearInterval(intervalId);
        observer?.disconnect();
      }
    }, POLL_INTERVAL_MS);

    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        clearPendingAutoStart();
      }
    }, waitTimeoutMs);

    return () => {
      cancelled = true;
      observer?.disconnect();
      window.clearInterval(intervalId);
      window.clearTimeout(timeoutId);
    };
  }, [
    active,
    clearPendingAutoStart,
    currentTab?.type,
    pendingAutoStart,
    start,
    steps,
    waitTimeoutMs,
  ]);

  // 2. Reset per-run state when the tour starts or stops.
  useEffect(() => {
    if (!active) {
      setInitializedSession(false);
      setSkippedIndices(new Set());
      setTargetElement(null);
      setSpotlightRect(null);
      setStepOverride(null);
      directionRef.current = 1;
      return;
    }

    const stepAtStart = steps[stepIndex];
    if (stepAtStart?.opensOwnView) {
      setSkippedIndices(new Set());
      setInitializedSession(true);
      return;
    }

    let cancelled = false;
    const initFromDom = () => {
      if (cancelled) return true;
      const vp = getViewport();
      if (!hasAnyDirectTarget(steps, vp)) {
        return false;
      }
      const initialSkipped = findInitialSkippedIndices(steps, vp);
      setSkippedIndices(initialSkipped);
      setInitializedSession(true);
      if (initialSkipped.has(stepIndex)) {
        const nextValid = steps.findIndex((_, idx) => !initialSkipped.has(idx));
        if (nextValid === -1) {
          closeSilently();
        } else if (nextValid !== stepIndex) {
          setStepIndex(nextValid);
        }
      }
      return true;
    };

    if (initFromDom()) {
      return;
    }

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (initFromDom()) {
              observer?.disconnect();
            }
          })
        : null;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour", "class", "style"],
    });

    const intervalId = window.setInterval(() => {
      if (initFromDom()) {
        window.clearInterval(intervalId);
        observer?.disconnect();
      }
    }, POLL_INTERVAL_MS);

    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        closeSilently();
      }
    }, waitTimeoutMs);

    return () => {
      cancelled = true;
      observer?.disconnect();
      window.clearInterval(intervalId);
      window.clearTimeout(timeoutId);
    };
  }, [active, closeSilently, setStepIndex, steps, waitTimeoutMs]);

  // 3. Resolve current step: run beforeShow, find target (waiting after navigation),
  //    or auto-skip if target is missing/invisible.
  useEffect(() => {
    if (!active || !initializedSession) {
      return;
    }

    const step = steps[stepIndex];
    if (!step) {
      closeSilently();
      return;
    }

    let cancelled = false;
    let observer: MutationObserver | null = null;
    let intervalId: number | undefined;
    let timeoutId: number | undefined;

    const advancePastMissingStep = () => {
      const nextSkipped = new Set(skippedRef.current);
      nextSkipped.add(stepIndex);
      setSkippedIndices(nextSkipped);

      const dir = directionRef.current;
      let candidate = stepIndex + dir;
      while (candidate >= 0 && candidate < steps.length) {
        if (!nextSkipped.has(candidate)) {
          setStepIndex(candidate);
          return;
        }
        candidate += dir;
      }

      // Try opposite direction only if nothing remained in primary direction
      // and we were walking backward.
      if (dir === -1) {
        let forward = stepIndex + 1;
        while (forward < steps.length) {
          if (!nextSkipped.has(forward)) {
            directionRef.current = 1;
            setStepIndex(forward);
            return;
          }
          forward += 1;
        }
      }

      closeSilently();
    };

    const runStep = async () => {
      const previousTabType = currentTabTypeRef.current;
      let override: TourStepOverride | null = null;

      if (step.beforeShow) {
        const result = await step.beforeShow({
          openNew: resolveOpenNew,
          leaveOverlayTab: resolveLeaveOverlayTab,
          getCurrentTabType: () => currentTabTypeRef.current,
          isTargetVisible: (targetName) =>
            findVisibleTourElement(targetName, document, getViewport()) !== null,
        });
        if (cancelled) return;
        if (result) {
          override = result;
        }
      }

      const tryResolveElement = (): boolean => {
        if (cancelled) return true;
        const vp = getViewport();
        const isVisible = (name: string) =>
          findVisibleTourElement(name, document, vp) !== null;

        let resolvedOverride = override;
        if (!resolvedOverride) {
          resolvedOverride = resolveSidebarFallbackOverride(step, isVisible);
        }

        const primaryTarget = resolvedOverride?.target ?? step.target;
        let el = findVisibleTourElement(primaryTarget, document, vp);
        if (!el && !resolvedOverride && step.fallbackTarget) {
          el = findVisibleTourElement(step.fallbackTarget, document, vp);
        }

        if (el) {
          setStepOverride(resolvedOverride);
          setTargetElement(el);
          setViewport(vp);
          setSpotlightRect(
            computeSpotlightRect(
              measureElementRect(el),
              vp,
              DEFAULT_SPOTLIGHT_PADDING,
            ),
          );
          return true;
        }
        return false;
      };

      if (tryResolveElement()) {
        return;
      }

      const expectsAsyncDom =
        Boolean(step.opensOwnView) || previousTabType === "settings";

      if (!expectsAsyncDom) {
        advancePastMissingStep();
        return;
      }

      setTargetElement(null);
      setSpotlightRect(null);

      observer =
        typeof MutationObserver !== "undefined"
          ? new MutationObserver(() => {
              if (tryResolveElement()) {
                observer?.disconnect();
                if (intervalId !== undefined) window.clearInterval(intervalId);
                if (timeoutId !== undefined) window.clearTimeout(timeoutId);
              }
            })
          : null;
      observer?.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-tour", "class", "style"],
      });

      intervalId = window.setInterval(() => {
        if (tryResolveElement()) {
          observer?.disconnect();
          if (intervalId !== undefined) window.clearInterval(intervalId);
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        }
      }, POLL_INTERVAL_MS);

      timeoutId = window.setTimeout(() => {
        if (!cancelled) {
          observer?.disconnect();
          if (intervalId !== undefined) window.clearInterval(intervalId);
          advancePastMissingStep();
        }
      }, navWaitTimeoutMs);
    };

    void runStep();

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (intervalId !== undefined) window.clearInterval(intervalId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [
    active,
    closeSilently,
    initializedSession,
    navWaitTimeoutMs,
    resolveLeaveOverlayTab,
    resolveOpenNew,
    setStepIndex,
    stepIndex,
    steps,
  ]);

  // 4. Keep spotlight rect synced on resize, scroll, and target layout changes.
  useEffect(() => {
    if (!active || !targetElement) {
      return;
    }

    const updateRect = () => {
      if (!targetElement.isConnected) {
        return;
      }
      const vp = getViewport();
      setViewport(vp);
      setSpotlightRect(
        computeSpotlightRect(
          measureElementRect(targetElement),
          vp,
          DEFAULT_SPOTLIGHT_PADDING,
        ),
      );
    };

    updateRect();
    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateRect)
        : null;
    resizeObserver?.observe(targetElement);

    return () => {
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
      resizeObserver?.disconnect();
    };
  }, [active, targetElement]);

  // 5. Measure tooltip card dimensions to prevent viewport overflow.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !active || !spotlightRect) {
      return;
    }

    const measureCard = () => {
      const rect = card.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCardSize((prev) =>
          prev.width === rect.width && prev.height === rect.height
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };

    measureCard();
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measureCard)
        : null;
    resizeObserver?.observe(card);

    return () => {
      resizeObserver?.disconnect();
    };
  }, [active, spotlightRect, stepIndex]);

  // 6. Focus dialog card when visible & intercept Escape in capture phase.
  useEffect(() => {
    if (!active) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      skip();
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [active, skip]);

  useEffect(() => {
    if (active && spotlightRect && cardRef.current) {
      cardRef.current.focus({ preventScroll: true });
    }
  }, [active, spotlightRect, stepIndex]);

  const progress = useMemo(
    () =>
      resolveStepProgress({
        totalSteps: steps.length,
        currentIndex: stepIndex,
        skippedIndices,
      }),
    [skippedIndices, stepIndex, steps.length],
  );

  const currentStep = steps[stepIndex];
  const isVisible = Boolean(active && currentStep && spotlightRect);

  const tooltipPosition = useMemo(() => {
    if (!spotlightRect) {
      return null;
    }
    return computeTooltipPosition({
      spotlight: spotlightRect,
      tooltipSize: cardSize,
      viewport,
    });
  }, [cardSize, spotlightRect, viewport]);

  const handleNext = useCallback(() => {
    if (progress.isLast || progress.nextIndex === null) {
      finish();
      return;
    }
    directionRef.current = 1;
    setStepIndex(progress.nextIndex);
  }, [finish, progress.isLast, progress.nextIndex, setStepIndex]);

  const handlePrev = useCallback(() => {
    if (progress.isFirst || progress.prevIndex === null) {
      return;
    }
    directionRef.current = -1;
    setStepIndex(progress.prevIndex);
  }, [progress.isFirst, progress.prevIndex, setStepIndex]);

  const blockInteraction = useCallback((event: React.SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  if (typeof document === "undefined") {
    return null;
  }

  const titleText = currentStep
    ? i18n._(stepOverride?.title ?? currentStep.title)
    : "";
  const bodyText = currentStep
    ? i18n._(stepOverride?.body ?? currentStep.body)
    : "";

  return createPortal(
    <AnimatePresence>
      {isVisible && spotlightRect && tooltipPosition && currentStep ? (
        <motion.div
          key="product-tour-overlay"
          data-tour-overlay
          data-tour-step={currentStep.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className="fixed inset-0 z-[9998]"
        >
          {/* Fullscreen click blocker — target element itself stays non-interactive */}
          <div
            data-tour-backdrop
            aria-hidden="true"
            className="fixed inset-0"
            onClick={blockInteraction}
            onMouseDown={blockInteraction}
            onPointerDown={blockInteraction}
            onContextMenu={blockInteraction}
          />

          {/* Dimmed mask with spotlight cutout */}
          <svg
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 h-full w-full"
          >
            <defs>
              <mask id={maskId}>
                <rect width="100%" height="100%" fill="white" />
                <rect
                  x={spotlightRect.left}
                  y={spotlightRect.top}
                  width={spotlightRect.width}
                  height={spotlightRect.height}
                  rx={10}
                  ry={10}
                  fill="black"
                />
              </mask>
            </defs>
            <rect
              width="100%"
              height="100%"
              mask={`url(#${maskId})`}
              className="fill-black/50 dark:fill-black/65"
            />
          </svg>

          {/* Highlight border around the cutout */}
          <motion.div
            aria-hidden="true"
            data-tour-spotlight
            className="border-ring/70 pointer-events-none fixed rounded-[10px] border-2 shadow-sm"
            initial={false}
            animate={{
              top: spotlightRect.top,
              left: spotlightRect.left,
              width: spotlightRect.width,
              height: spotlightRect.height,
            }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          />

          {/* Popover card */}
          <motion.div
            ref={cardRef}
            role="dialog"
            aria-modal="true"
            aria-label={titleText}
            tabIndex={-1}
            data-tour-card
            data-placement={tooltipPosition.placement}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{
              opacity: 1,
              scale: 1,
              top: tooltipPosition.top,
              left: tooltipPosition.left,
            }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="border-border bg-popover text-popover-foreground fixed z-[9999] w-80 max-w-[calc(100vw-24px)] rounded-xl border p-4 shadow-lg focus:outline-none"
          >
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <h2 className="text-foreground text-sm font-semibold">
                {titleText}
              </h2>
              <span
                data-tour-progress
                className="text-muted-foreground shrink-0 text-xs tabular-nums"
              >
                {progress.position}/{progress.total}
              </span>
            </div>

            <p className="text-muted-foreground text-[13px] leading-relaxed">
              {bodyText}
            </p>

            <div className="mt-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={skip}
                className="text-muted-foreground hover:text-foreground cursor-pointer text-xs transition-colors"
              >
                <Trans>Skip tour</Trans>
              </button>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={progress.isFirst}
                  onClick={handlePrev}
                >
                  <Trans>Previous</Trans>
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={handleNext}
                  className="bg-foreground text-background hover:bg-foreground/90 px-3"
                >
                  {progress.isLast ? (
                    <Trans>Done</Trans>
                  ) : (
                    <Trans>Next</Trans>
                  )}
                </Button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
