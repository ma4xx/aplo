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
    // transcript intentionally has 0x0 size -> must be skipped and excluded from total
    mountAnchor("transcript", { top: 12, left: 320, width: 0, height: 0 });
    mountAnchor("ask", { top: 730, left: 320, width: 520, height: 40 });
    mountAnchor("more", { top: 12, left: 1140, width: 32, height: 32 });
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

    // Step 1/6 (transcript skipped)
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

    // Next -> skips transcript -> ask (3/6)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("Ask anything")).toBeTruthy();
    });
    expect(
      document.querySelector("[data-tour-progress]")?.textContent,
    ).toBe("3/6");

    // Next -> more (4/6)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("More options")).toBeTruthy();
    });

    // Next -> sidebar (5/6)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("New note & past meetings")).toBeTruthy();
    });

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
});
