import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TourOverlay, type TourOverlayProps } from "./overlay";
import {
  clearTourDone,
  isTourDone,
  markTourDone,
  requestProductTourAutoStart,
  useProductTour,
} from "./store";

import { listenerStore } from "~/store/zustand/listener/instance";
import { useTabs } from "~/store/zustand/tabs";

function makeDomRect(rect: {
  top: number;
  left: number;
  width: number;
  height: number;
}): DOMRect {
  return {
    x: rect.left,
    y: rect.top,
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => rect,
  };
}

function mountAnchor(
  name: string,
  rect: { top: number; left: number; width: number; height: number },
  onClick?: () => void,
) {
  const el = document.createElement("button");
  el.setAttribute("data-tour", name);
  el.textContent = name;
  if (onClick) {
    el.addEventListener("click", onClick);
  }
  el.getBoundingClientRect = () => makeDomRect(rect);
  document.body.appendChild(el);
  return el;
}

function renderTour(props: TourOverlayProps = {}) {
  return render(
    <I18nProvider i18n={i18n}>
      <TourOverlay waitTimeoutMs={120} navWaitTimeoutMs={120} {...props} />
    </I18nProvider>,
  );
}

describe("TourOverlay", () => {
  const initialLive = listenerStore.getState().live;

  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    clearTourDone();
    useProductTour.getState().reset();
    listenerStore.setState({
      live: { ...initialLive, status: "inactive" },
    });
    useTabs.setState({
      tabs: [],
      currentTab: {
        type: "sessions",
        id: "session-1",
        active: true,
        pinned: false,
        slotId: "slot-1",
        state: { view: null, autoStart: null, scheduledAutoStart: null },
      },
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1200,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 800,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    document.querySelectorAll("[data-tour]").forEach((el) => el.remove());
    clearTourDone();
    useProductTour.getState().reset();
    listenerStore.setState({
      live: { ...initialLive, status: "inactive" },
    });
    useTabs.setState({ tabs: [], currentTab: null });
  });

  it("highlights available targets, skips missing/zero-size steps, and triggers advisor settings on step 7", async () => {
    const recordClick = vi.fn();
    mountAnchor(
      "record",
      { top: 12, left: 1040, width: 90, height: 32 },
      recordClick,
    );
    mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
    mountAnchor("transcript", { top: 12, left: 320, width: 84, height: 28 });
    mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
    // more intentionally has 0x0 size -> must be skipped and excluded from total
    mountAnchor("more", { top: 12, left: 1140, width: 0, height: 0 });
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    const openNew = vi.fn((tab) => {
      if (tab.type === "settings" && tab.state?.tab === "advisor") {
        mountAnchor("advisor", { top: 220, left: 300, width: 560, height: 240 });
      }
    });

    renderTour({ openNew });

    act(() => {
      useProductTour.getState().start();
    });

    // Step 1/6 (more skipped)
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("1/6");
    expect(screen.getByText("Start & stop recording")).toBeTruthy();

    // Backdrop intercepts clicks; target itself is not clicked
    const backdrop = document.querySelector("[data-tour-backdrop]")!;
    fireEvent.click(backdrop);
    expect(recordClick).not.toHaveBeenCalled();

    // Previous is disabled on first step
    expect(
      (screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    // Next -> memo (2/6)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Jot down memos")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("2/6");

    // Next -> transcript (3/6, highlighted because transcript anchor is visible)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Live transcript")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("3/6");
    expect(document.querySelector("[data-tour-spotlight]")).not.toBeNull();
    expect(
      screen.queryByText(/The Transcript tab appears once you start recording/),
    ).toBeNull();

    // Next -> ask (4/6)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Ask anything")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("4/6");

    // Next -> skips more -> sidebar (5/6)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("New note & past meetings")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("5/6");

    // Next -> advisor (6/6), opens Settings -> advisor
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(openNew).toHaveBeenCalledWith({
        type: "settings",
        state: { tab: "advisor" },
      });
      expect(screen.getByText("Meeting advisor")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("6/6");

    // Finish on last step marks tour as done
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(useProductTour.getState().active).toBe(false);
    });
    expect(isTourDone()).toBe(true);
  });

  it("switches sidebar step to sidebar-toggle when sidebar is collapsed", async () => {
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
    mountAnchor("sidebar-toggle", { top: 12, left: 72, width: 28, height: 28 });

    renderTour();

    act(() => {
      useProductTour.getState().start();
    });

    await waitFor(() => {
      expect(screen.getByText("Start & stop recording")).toBeTruthy();
    });
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/4");

    // Next -> transcript (centered)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Live transcript")).toBeTruthy();
    });

    // Next -> sidebar-toggle
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Expand sidebar")).toBeTruthy();
    });
  });

  it("skips and marks tour done when Escape is pressed", async () => {
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });

    renderTour();

    act(() => {
      useProductTour.getState().start();
    });

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(useProductTour.getState().active).toBe(false);
    });
    expect(isTourDone()).toBe(true);
  });

  it("silently closes when no tour targets exist", async () => {
    renderTour();

    act(() => {
      useProductTour.getState().start();
    });

    await waitFor(
      () => {
        expect(useProductTour.getState().active).toBe(false);
      },
      { timeout: 500 },
    );
    expect(isTourDone()).toBe(false);
  });

  it("auto-starts after onboarding when not done and not recording, and skips auto-start when done or recording", async () => {
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });

    renderTour();

    act(() => {
      requestProductTourAutoStart();
    });

    await waitFor(() => {
      expect(useProductTour.getState().active).toBe(true);
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    // Mark done -> does not auto-start
    act(() => {
      useProductTour.getState().finish();
    });
    expect(isTourDone()).toBe(true);
    act(() => {
      requestProductTourAutoStart();
    });
    expect(useProductTour.getState().active).toBe(false);
    expect(useProductTour.getState().pendingAutoStart).toBe(false);

    // Clear done, set listener active -> does not auto-start
    clearTourDone();
    markTourDone();
    clearTourDone();
    listenerStore.setState({
      live: { ...initialLive, status: "active" },
    });
    act(() => {
      requestProductTourAutoStart();
    });
    expect(useProductTour.getState().active).toBe(false);
    expect(useProductTour.getState().pendingAutoStart).toBe(false);
  });

  it("waits for the record anchor before auto-starting so delayed note targets are not permanently skipped", async () => {
    // Only the shell sidebar anchor is mounted right after onboarding ends.
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    const openNew = vi.fn((tab) => {
      if (tab.type === "settings" && tab.state?.tab === "advisor") {
        mountAnchor("advisor", { top: 220, left: 300, width: 560, height: 240 });
      }
    });

    renderTour({ openNew, waitTimeoutMs: 400, navWaitTimeoutMs: 120 });

    act(() => {
      requestProductTourAutoStart();
    });

    // Must not start prematurely while only sidebar is mounted.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(useProductTour.getState().active).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();

    // Note session tab finishes mounting its anchors (blank note: no transcript anchor).
    act(() => {
      mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
      mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
      mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
      mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    });

    const expectedSteps = [
      { id: "record", title: "Start & stop recording", progress: "1/7", centered: false },
      { id: "memo", title: "Jot down memos", progress: "2/7", centered: false },
      { id: "transcript", title: "Live transcript", progress: "3/7", centered: true },
      { id: "ask", title: "Ask anything", progress: "4/7", centered: false },
      { id: "more", title: "More options", progress: "5/7", centered: false },
      { id: "sidebar", title: "New note & past meetings", progress: "6/7", centered: false },
      { id: "advisor", title: "Meeting advisor", progress: "7/7", centered: false },
    ];

    for (const [index, expected] of expectedSteps.entries()) {
      await waitFor(() => {
        expect(screen.getByText(expected.title)).toBeTruthy();
        expect(
          document.querySelector("[data-tour-overlay]")?.getAttribute("data-tour-step"),
        ).toBe(expected.id);
      });
      expect(document.querySelector("[data-tour-progress]")?.textContent).toBe(
        expected.progress,
      );
      if (expected.centered) {
        expect(document.querySelector("[data-tour-spotlight]")).toBeNull();
      } else {
        expect(document.querySelector("[data-tour-spotlight]")).not.toBeNull();
      }

      const buttonName = index === expectedSteps.length - 1 ? "Done" : "Next";
      fireEvent.click(screen.getByRole("button", { name: buttonName }));
    }

    await waitFor(() => {
      expect(useProductTour.getState().active).toBe(false);
    });
    expect(isTourDone()).toBe(true);
  });

  it("shows the transcript step as a centered card without spotlight when the transcript anchor never appears", async () => {
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
    mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
    mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
    mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    renderTour();

    act(() => {
      useProductTour.getState().start();
    });

    await waitFor(() => {
      expect(screen.getByText("Start & stop recording")).toBeTruthy();
    });
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");

    // Step 1 -> Step 2 (memo)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Jot down memos")).toBeTruthy();
    });

    // Step 2 -> Step 3 (transcript, centered card)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Live transcript")).toBeTruthy();
      expect(
        screen.getByText(/The Transcript tab appears once you start recording/),
      ).toBeTruthy();
    });
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("3/7");
    expect(document.querySelector("[data-tour-spotlight]")).toBeNull();
    expect(
      document.querySelector("[data-tour-card]")?.getAttribute("data-placement"),
    ).toBe("center");
    expect(document.querySelector("[data-tour-overlay] mask")).toBeNull();

    // Navigation controls still work from the centered card
    expect(screen.getByRole("button", { name: "Previous" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip tour" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Ask anything")).toBeTruthy();
    });
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("4/7");
  });

  it("abandons auto-start after timeout without starting a partial tour when record never appears", async () => {
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    renderTour({ waitTimeoutMs: 100 });

    act(() => {
      requestProductTourAutoStart();
    });

    await waitFor(
      () => {
        expect(useProductTour.getState().pendingAutoStart).toBe(false);
      },
      { timeout: 500 },
    );

    expect(useProductTour.getState().active).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isTourDone()).toBe(false);
  });

  it("restores a step whose anchor mounts after the tour has already started instead of permanently skipping it", async () => {
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
    mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
    mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    renderTour();

    act(() => {
      useProductTour.getState().start();
    });

    await waitFor(() => {
      expect(screen.getByText("Start & stop recording")).toBeTruthy();
    });
    // Initially memo is absent (e.g. session loading) -> total reflects 6 steps
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/6");

    // memo mounts shortly after record
    act(() => {
      mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
    });

    await waitFor(() => {
      expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");
    });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Jot down memos")).toBeTruthy();
    });
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("2/7");
  });

  it("stays open for 60s after delayed note anchors mount instead of closing on waitTimeoutMs", async () => {
    vi.useFakeTimers();
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    renderTour({ waitTimeoutMs: 4000, navWaitTimeoutMs: 2500 });

    act(() => {
      useProductTour.getState().start();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(useProductTour.getState().active).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => {
      mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
      mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
      mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
      mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Start & stop recording")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Start & stop recording")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");
  });

  it("stays open for 60s when all anchors are already present at start", async () => {
    vi.useFakeTimers();
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
    mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
    mountAnchor("transcript", { top: 12, left: 320, width: 84, height: 28 });
    mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
    mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    renderTour({ waitTimeoutMs: 4000, navWaitTimeoutMs: 2500 });

    act(() => {
      useProductTour.getState().start();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByText("Start & stop recording")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Start & stop recording")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");
  });

  it("stays open for 60s when triggered from settings and switched to sessions with delayed anchors, then finishes on step 7", async () => {
    vi.useFakeTimers();
    useTabs.setState({
      tabs: [],
      currentTab: {
        type: "settings",
        active: true,
        pinned: false,
        slotId: "settings-1",
        state: { tab: "app" },
      },
    });
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    const openNew = vi.fn((tab) => {
      if (tab.type === "settings" && tab.state?.tab === "advisor") {
        useTabs.setState({
          tabs: [],
          currentTab: {
            type: "settings",
            active: true,
            pinned: false,
            slotId: "settings-2",
            state: { tab: "advisor" },
          },
        });
        mountAnchor("advisor", { top: 220, left: 300, width: 560, height: 240 });
      }
    });

    renderTour({ openNew, waitTimeoutMs: 4000, navWaitTimeoutMs: 2500 });

    // Trigger start while still on settings tab (simulating async openNewNote() + startProductTour()).
    act(() => {
      useProductTour.getState().start();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    // Switch tab to sessions and mount anchors 100ms later.
    act(() => {
      useTabs.setState({
        tabs: [],
        currentTab: {
          type: "sessions",
          id: "session-from-settings",
          active: true,
          pinned: false,
          slotId: "session-slot",
          state: { view: null, autoStart: null, scheduledAutoStart: null },
        },
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    act(() => {
      mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
      mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
      mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
      mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByText("Start & stop recording")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");

    // Idle for 60s -> must stay active on step 1.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByText("Start & stop recording")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("1/7");

    // Step through to step 7 (advisor) and finish cleanly.
    for (let step = 0; step < 6; step += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
    }

    expect(openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "advisor" },
    });
    expect(screen.getByText("Meeting advisor")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("7/7");

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(true);
  });

  it("silently abandons after waitTimeoutMs when starting anchors never appear", async () => {
    vi.useFakeTimers();
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    renderTour({ waitTimeoutMs: 4000, navWaitTimeoutMs: 2500 });

    act(() => {
      useProductTour.getState().start();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3900);
    });
    expect(useProductTour.getState().active).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(false);
  });

  it("closes via Skip tour button and Escape after remaining idle for 60s", async () => {
    vi.useFakeTimers();
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });

    renderTour({ waitTimeoutMs: 4000, navWaitTimeoutMs: 2500 });

    act(() => {
      useProductTour.getState().start();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(useProductTour.getState().active).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(true);

    // Start again and close via Escape after idling 60s
    clearTourDone();
    act(() => {
      useProductTour.getState().start();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(useProductTour.getState().active).toBe(true);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(true);
  });

  it("falls back to a centered card instead of silently closing when the last step target never appears", async () => {
    vi.useFakeTimers();
    mountAnchor("record", { top: 12, left: 1040, width: 90, height: 32 });
    mountAnchor("memo", { top: 80, left: 260, width: 600, height: 300 });
    mountAnchor("transcript", { top: 12, left: 320, width: 84, height: 28 });
    mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
    mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
    mountAnchor("sidebar", { top: 12, left: 84, width: 28, height: 28 });

    // openNew intentionally does not mount the advisor target.
    const openNew = vi.fn();

    renderTour({ openNew, waitTimeoutMs: 4000, navWaitTimeoutMs: 2500 });

    act(() => {
      useProductTour.getState().start();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    for (let step = 0; step < 6; step += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }

    // Wait past navWaitTimeoutMs and then idle 60s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600 + 60_000);
    });

    expect(useProductTour.getState().active).toBe(true);
    expect(screen.getByText("Meeting advisor")).toBeTruthy();
    expect(document.querySelector("[data-tour-progress]")?.textContent).toBe("7/7");
    expect(
      document.querySelector("[data-tour-overlay]")?.getAttribute("data-tour-centered"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(true);
  });
});
