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
  computeCenteredTooltipPosition,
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
const STEP_MISSING_WAIT_TIMEOUT_MS = 250;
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

function isStepTargetVisible(step: TourStep, viewport: Viewport): boolean {
  if (findVisibleTourElement(step.target, document, viewport)) return true;
  if (
    step.fallbackTarget &&
    findVisibleTourElement(step.fallbackTarget, document, viewport)
  ) {
    return true;
  }
  return false;
}

function getNoteReadyStep(steps: readonly TourStep[]): TourStep | undefined {
  return (
    steps.find((step) => step.target === "record") ??
    steps.find((step) => !step.opensOwnView && !step.centerIfMissing)
  );
}

function isNoteReadyForTour(
  steps: readonly TourStep[],
  viewport: Viewport,
): boolean {
  const readyStep = getNoteReadyStep(steps);
  if (!readyStep) {
    return false;
  }
  return isStepTargetVisible(readyStep, viewport);
}

function findInitialSkippedIndices(
  steps: readonly TourStep[],
  viewport: Viewport,
): Set<number> {
  const skipped = new Set<number>();
  steps.forEach((step, index) => {
    if (step.opensOwnView || step.centerIfMissing) {
      return;
    }
    if (!isStepTargetVisible(step, viewport)) {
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
  const [isCentered, setIsCentered] = useState(false);
  const [resolvedStepIndex, setResolvedStepIndex] = useState<number | null>(
    null,
  );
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
  const confirmedSkippedRef = useRef<Set<number>>(new Set());
  const hasShownStepRef = useRef(false);
  const openNewPropRef = useRef(openNewProp);
  openNewPropRef.current = openNewProp;
  const leaveOverlayTabPropRef = useRef(leaveOverlayTabProp);
  leaveOverlayTabPropRef.current = leaveOverlayTabProp;

  const resolveOpenNew = useCallback((tab: TabInput) => {
    if (openNewPropRef.current) {
      openNewPropRef.current(tab);
      return;
    }
    useTabs.getState?.()?.openNew?.(tab);
  }, []);

  const resolveLeaveOverlayTab = useCallback(() => {
    if (leaveOverlayTabPropRef.current) {
      leaveOverlayTabPropRef.current();
      return;
    }
    defaultLeaveOverlayTab();
  }, []);

  // 1. Auto-start after onboarding once the note page's primary anchor (record) is visible.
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
    let settled = false;
    let observer: MutationObserver | null = null;
    let intervalId: number | undefined;
    let timeoutId: number | undefined;

    const stopWaiting = () => {
      settled = true;
      observer?.disconnect();
      observer = null;
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
      }
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const tryStart = () => {
      if (cancelled || settled) return true;
      if (!canAutoStartProductTour()) {
        stopWaiting();
        clearPendingAutoStart();
        return true;
      }
      if (isNoteReadyForTour(steps, getViewport())) {
        stopWaiting();
        start(0);
        return true;
      }
      return false;
    };

    if (tryStart()) {
      return;
    }

    observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            tryStart();
          })
        : null;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour", "class", "style"],
    });

    intervalId = window.setInterval(() => {
      tryStart();
    }, POLL_INTERVAL_MS);

    timeoutId = window.setTimeout(() => {
      if (cancelled || settled) {
        return;
      }
      stopWaiting();
      clearPendingAutoStart();
    }, waitTimeoutMs);

    return () => {
      cancelled = true;
      stopWaiting();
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

  // 2. Reset per-run state when the tour starts or stops, waiting for the starting
  //    note anchor so delayed note rendering does not permanently skip steps.
  useEffect(() => {
    if (!active) {
      hasShownStepRef.current = false;
      setInitializedSession(false);
      setSkippedIndices(new Set());
      confirmedSkippedRef.current = new Set();
      setTargetElement(null);
      setSpotlightRect(null);
      setIsCentered(false);
      setResolvedStepIndex(null);
      setStepOverride(null);
      directionRef.current = 1;
      return;
    }

    const startStepIndex = useProductTour.getState().stepIndex;
    const stepAtStart = steps[startStepIndex];
    if (stepAtStart?.opensOwnView || stepAtStart?.centerIfMissing) {
      setSkippedIndices(new Set());
      confirmedSkippedRef.current = new Set();
      setInitializedSession(true);
      return;
    }

    let cancelled = false;
    let settled = false;
    let observer: MutationObserver | null = null;
    let intervalId: number | undefined;
    let timeoutId: number | undefined;

    const stopWaiting = () => {
      settled = true;
      observer?.disconnect();
      observer = null;
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
      }
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const initFromDom = () => {
      if (cancelled || settled) return true;
      const vp = getViewport();
      const ready = stepAtStart
        ? isStepTargetVisible(stepAtStart, vp)
        : isNoteReadyForTour(steps, vp);
      if (!ready) {
        return false;
      }
      stopWaiting();
      const initialSkipped = findInitialSkippedIndices(steps, vp);
      setSkippedIndices(initialSkipped);
      confirmedSkippedRef.current = new Set();
      setInitializedSession(true);
      if (initialSkipped.has(startStepIndex)) {
        const nextValid = steps.findIndex((_, idx) => !initialSkipped.has(idx));
        if (nextValid === -1) {
          if (!hasShownStepRef.current) {
            closeSilently();
          }
        } else if (nextValid !== startStepIndex) {
          setStepIndex(nextValid);
        }
      }
      return true;
    };

    if (initFromDom()) {
      return;
    }

    observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            initFromDom();
          })
        : null;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour", "class", "style"],
    });

    intervalId = window.setInterval(() => {
      initFromDom();
    }, POLL_INTERVAL_MS);

    timeoutId = window.setTimeout(() => {
      if (cancelled || settled || hasShownStepRef.current) {
        return;
      }
      stopWaiting();
      closeSilently();
    }, waitTimeoutMs);

    return () => {
      cancelled = true;
      stopWaiting();
    };
  }, [active, closeSilently, setStepIndex, steps, waitTimeoutMs]);

  // 2b. Restore pre-skipped steps if their anchors render into the DOM later
  //     (e.g. memo mounting after session query resolves, or window widened).
  useEffect(() => {
    if (!active || !initializedSession || skippedIndices.size === 0) {
      return;
    }

    const syncPreSkipped = () => {
      const vp = getViewport();
      let changed = false;
      const next = new Set(skippedRef.current);
      for (const idx of skippedRef.current) {
        if (confirmedSkippedRef.current.has(idx)) {
          continue;
        }
        const candidate = steps[idx];
        if (
          candidate &&
          (candidate.opensOwnView ||
            candidate.centerIfMissing ||
            isStepTargetVisible(candidate, vp))
        ) {
          next.delete(idx);
          changed = true;
        }
      }
      if (changed) {
        setSkippedIndices(next);
      }
    };

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(syncPreSkipped)
        : null;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour", "class", "style"],
    });
    window.addEventListener("resize", syncPreSkipped);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncPreSkipped);
    };
  }, [active, initializedSession, skippedIndices.size, steps]);

  // 3. Resolve current step: run beforeShow, find target (waiting briefly for
  //    async DOM updates), then show centered card if centerIfMissing or skip.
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
    let settled = false;
    let observer: MutationObserver | null = null;
    let intervalId: number | undefined;
    let timeoutId: number | undefined;

    const stopWaiting = () => {
      settled = true;
      observer?.disconnect();
      observer = null;
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
      }
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const enterCenteredMode = (override: TourStepOverride | null) => {
      hasShownStepRef.current = true;
      const vp = getViewport();
      const missingOverride: TourStepOverride | null =
        !override?.body && step.missingBody
          ? { ...override, body: step.missingBody }
          : override;
      setStepOverride(missingOverride);
      setTargetElement(null);
      setSpotlightRect(null);
      setViewport(vp);
      setIsCentered(true);
      setResolvedStepIndex(stepIndex);
    };

    const advancePastMissingStep = (override: TourStepOverride | null) => {
      const nextSkipped = new Set(skippedRef.current);
      nextSkipped.add(stepIndex);

      const dir = directionRef.current;
      let candidate = stepIndex + dir;
      while (candidate >= 0 && candidate < steps.length) {
        if (!nextSkipped.has(candidate)) {
          confirmedSkippedRef.current.add(stepIndex);
          setSkippedIndices(nextSkipped);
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
            confirmedSkippedRef.current.add(stepIndex);
            setSkippedIndices(nextSkipped);
            directionRef.current = 1;
            setStepIndex(forward);
            return;
          }
          forward += 1;
        }
      }

      // Once at least one step has been displayed, never let a timer close the
      // tour silently; show a centered card for this step instead.
      if (hasShownStepRef.current) {
        enterCenteredMode(override);
        return;
      }

      confirmedSkippedRef.current.add(stepIndex);
      setSkippedIndices(nextSkipped);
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
        if (cancelled || settled) return true;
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
          stopWaiting();
          hasShownStepRef.current = true;
          setStepOverride(resolvedOverride);
          setTargetElement(el);
          setIsCentered(false);
          setViewport(vp);
          setSpotlightRect(
            computeSpotlightRect(
              measureElementRect(el),
              vp,
              DEFAULT_SPOTLIGHT_PADDING,
            ),
          );
          setResolvedStepIndex(stepIndex);
          return true;
        }
        return false;
      };

      if (tryResolveElement()) {
        return;
      }

      setTargetElement(null);
      setSpotlightRect(null);
      setIsCentered(false);
      setResolvedStepIndex(null);
      setStepOverride(null);

      const expectsNavigation =
        Boolean(step.opensOwnView) || previousTabType === "settings";
      const stepTimeoutMs = expectsNavigation
        ? navWaitTimeoutMs
        : Math.min(navWaitTimeoutMs, STEP_MISSING_WAIT_TIMEOUT_MS);

      observer =
        typeof MutationObserver !== "undefined"
          ? new MutationObserver(() => {
              tryResolveElement();
            })
          : null;
      observer?.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-tour", "class", "style"],
      });

      intervalId = window.setInterval(() => {
        tryResolveElement();
      }, POLL_INTERVAL_MS);

      timeoutId = window.setTimeout(() => {
        if (cancelled || settled) {
          return;
        }
        stopWaiting();
        if (step.centerIfMissing) {
          enterCenteredMode(override);
        } else {
          advancePastMissingStep(override);
        }
      }, stepTimeoutMs);
    };

    void runStep();

    return () => {
      cancelled = true;
      stopWaiting();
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

  // 4. Keep spotlight rect or centered viewport synced on resize, scroll, and layout changes.
  useEffect(() => {
    if (!active || (!targetElement && !isCentered)) {
      return;
    }

    if (!targetElement) {
      const updateViewport = () => setViewport(getViewport());
      updateViewport();
      window.addEventListener("resize", updateViewport);
      return () => {
        window.removeEventListener("resize", updateViewport);
      };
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
  }, [active, isCentered, targetElement]);

  // 5. Measure tooltip card dimensions to prevent viewport overflow.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !active || (!spotlightRect && !isCentered)) {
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
  }, [active, isCentered, spotlightRect, stepIndex]);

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
    if (active && (spotlightRect || isCentered) && cardRef.current) {
      cardRef.current.focus({ preventScroll: true });
    }
  }, [active, isCentered, spotlightRect, stepIndex]);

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
  const isCurrentStepResolved = resolvedStepIndex === stepIndex;
  const activeSpotlightRect = isCurrentStepResolved ? spotlightRect : null;
  const activeCentered = isCurrentStepResolved && isCentered;
  const showOverlay = Boolean(active && initializedSession && currentStep);

  const tooltipPosition = useMemo(() => {
    if (activeSpotlightRect) {
      return computeTooltipPosition({
        spotlight: activeSpotlightRect,
        tooltipSize: cardSize,
        viewport,
      });
    }
    if (activeCentered) {
      return computeCenteredTooltipPosition({
        tooltipSize: cardSize,
        viewport,
      });
    }
    return null;
  }, [activeCentered, activeSpotlightRect, cardSize, viewport]);

  const showCard = Boolean(
    showOverlay && tooltipPosition && (activeSpotlightRect || activeCentered),
  );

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
      {showOverlay && currentStep ? (
        <motion.div
          key="product-tour-overlay"
          data-tour-overlay
          data-tour-step={currentStep.id}
          data-tour-centered={activeCentered ? "true" : undefined}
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

          {/* Dimmed mask — with spotlight cutout only when a target rect exists */}
          <svg
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 h-full w-full"
          >
            {activeSpotlightRect ? (
              <>
                <defs>
                  <mask id={maskId}>
                    <rect width="100%" height="100%" fill="white" />
                    <rect
                      x={activeSpotlightRect.left}
                      y={activeSpotlightRect.top}
                      width={activeSpotlightRect.width}
                      height={activeSpotlightRect.height}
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
              </>
            ) : (
              <rect
                width="100%"
                height="100%"
                className="fill-black/50 dark:fill-black/65"
              />
            )}
          </svg>

          {/* Highlight border around the cutout */}
          {activeSpotlightRect ? (
            <motion.div
              aria-hidden="true"
              data-tour-spotlight
              className="border-ring/70 pointer-events-none fixed rounded-[10px] border-2 shadow-sm"
              initial={false}
              animate={{
                top: activeSpotlightRect.top,
                left: activeSpotlightRect.left,
                width: activeSpotlightRect.width,
                height: activeSpotlightRect.height,
              }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            />
          ) : null}

          {/* Popover card */}
          {showCard && tooltipPosition ? (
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
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
