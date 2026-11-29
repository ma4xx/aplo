import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  canAutoStartProductTour,
  clearTourDone,
  isTourDone,
  markTourDone,
  requestProductTourAutoStart,
  TOUR_DONE_STORAGE_KEY,
  useProductTour,
} from "./store";

import { listenerStore } from "~/store/zustand/listener/instance";

describe("useProductTour store", () => {
  const initialLive = listenerStore.getState().live;

  beforeEach(() => {
    clearTourDone();
    useProductTour.getState().reset();
    listenerStore.setState({
      live: { ...initialLive, status: "inactive" },
    });
  });

  afterEach(() => {
    clearTourDone();
    useProductTour.getState().reset();
    listenerStore.setState({
      live: { ...initialLive, status: "inactive" },
    });
  });

  it("advances through start, next, prev, and finish with persistence", () => {
    const store = useProductTour.getState();

    expect(store.active).toBe(false);
    expect(isTourDone()).toBe(false);

    store.start();
    expect(useProductTour.getState()).toMatchObject({
      active: true,
      stepIndex: 0,
    });

    useProductTour.getState().prev();
    expect(useProductTour.getState().stepIndex).toBe(0);

    useProductTour.getState().next(3);
    expect(useProductTour.getState().stepIndex).toBe(1);

    useProductTour.getState().next(3);
    expect(useProductTour.getState().stepIndex).toBe(2);

    useProductTour.getState().prev();
    expect(useProductTour.getState().stepIndex).toBe(1);

    useProductTour.getState().next(3);
    useProductTour.getState().next(3); // past last step -> finish
    expect(useProductTour.getState()).toMatchObject({
      active: false,
      stepIndex: 0,
    });
    expect(isTourDone()).toBe(true);
    expect(localStorage.getItem(TOUR_DONE_STORAGE_KEY)).toBe("1");
  });

  it("marks tour as done when skipped, and leaves done untouched when closed silently", () => {
    useProductTour.getState().start();
    useProductTour.getState().closeSilently();
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(false);

    useProductTour.getState().start();
    useProductTour.getState().skip();
    expect(useProductTour.getState().active).toBe(false);
    expect(isTourDone()).toBe(true);
  });

  it("allows auto-start only when not yet seen and not recording", () => {
    expect(canAutoStartProductTour()).toBe(true);
    expect(requestProductTourAutoStart()).toBe(true);
    expect(useProductTour.getState().pendingAutoStart).toBe(true);

    // Already done -> blocks auto-start
    useProductTour.getState().reset();
    markTourDone();
    expect(canAutoStartProductTour()).toBe(false);
    expect(requestProductTourAutoStart()).toBe(false);
    expect(useProductTour.getState().pendingAutoStart).toBe(false);

    // Active recording -> blocks auto-start
    clearTourDone();
    listenerStore.setState({
      live: { ...initialLive, status: "active" },
    });
    expect(canAutoStartProductTour()).toBe(false);
    expect(requestProductTourAutoStart()).toBe(false);

    // Finalizing recording -> blocks auto-start
    listenerStore.setState({
      live: { ...initialLive, status: "finalizing" },
    });
    expect(canAutoStartProductTour()).toBe(false);
    expect(requestProductTourAutoStart()).toBe(false);

    // Manual start still works while recording without altering listener state
    useProductTour.getState().start();
    expect(useProductTour.getState().active).toBe(true);
    expect(listenerStore.getState().live.status).toBe("finalizing");
  });
});
