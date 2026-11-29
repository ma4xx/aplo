import { create } from "zustand";

import { PRODUCT_TOUR_STEPS } from "./steps";

import { listenerStore } from "~/store/zustand/listener/instance";

export const TOUR_DONE_STORAGE_KEY = "aplo-product-tour-done-v1";
const TOUR_PENDING_STORAGE_KEY = "aplo-product-tour-pending-v1";

function safeGetStorageItem(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage errors (private mode / restricted environments).
  }
}

function safeRemoveStorageItem(key: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors.
  }
}

export function isTourDone(): boolean {
  return safeGetStorageItem(TOUR_DONE_STORAGE_KEY) === "1";
}

export function markTourDone(): void {
  safeSetStorageItem(TOUR_DONE_STORAGE_KEY, "1");
}

export function clearTourDone(): void {
  safeRemoveStorageItem(TOUR_DONE_STORAGE_KEY);
}

export function hasPersistedPendingAutoStart(): boolean {
  return safeGetStorageItem(TOUR_PENDING_STORAGE_KEY) === "1";
}

function setPersistedPendingAutoStart(pending: boolean): void {
  if (pending) {
    safeSetStorageItem(TOUR_PENDING_STORAGE_KEY, "1");
  } else {
    safeRemoveStorageItem(TOUR_PENDING_STORAGE_KEY);
  }
}

export function isListenerRecording(): boolean {
  const status = listenerStore.getState().live.status;
  return status === "active" || status === "finalizing";
}

export function canAutoStartProductTour(): boolean {
  return !isTourDone() && !isListenerRecording();
}

export interface ProductTourState {
  active: boolean;
  stepIndex: number;
  pendingAutoStart: boolean;
  start: (stepIndex?: number) => void;
  setStepIndex: (stepIndex: number) => void;
  next: (totalSteps?: number) => void;
  prev: () => void;
  finish: () => void;
  skip: () => void;
  closeSilently: () => void;
  requestAutoStart: () => boolean;
  clearPendingAutoStart: () => void;
  reset: () => void;
}

export const useProductTour = create<ProductTourState>()((set, get) => ({
  active: false,
  stepIndex: 0,
  pendingAutoStart: hasPersistedPendingAutoStart(),

  start: (stepIndex = 0) => {
    setPersistedPendingAutoStart(false);
    set({
      active: true,
      stepIndex: Math.max(0, stepIndex),
      pendingAutoStart: false,
    });
  },

  setStepIndex: (stepIndex: number) => {
    set({ stepIndex: Math.max(0, stepIndex) });
  },

  next: (totalSteps = PRODUCT_TOUR_STEPS.length) => {
    const { active, stepIndex, finish } = get();
    if (!active) return;
    if (stepIndex >= totalSteps - 1) {
      finish();
      return;
    }
    set({ stepIndex: stepIndex + 1 });
  },

  prev: () => {
    const { active, stepIndex } = get();
    if (!active) return;
    set({ stepIndex: Math.max(0, stepIndex - 1) });
  },

  finish: () => {
    markTourDone();
    setPersistedPendingAutoStart(false);
    set({ active: false, stepIndex: 0, pendingAutoStart: false });
  },

  skip: () => {
    markTourDone();
    setPersistedPendingAutoStart(false);
    set({ active: false, stepIndex: 0, pendingAutoStart: false });
  },

  closeSilently: () => {
    setPersistedPendingAutoStart(false);
    set({ active: false, stepIndex: 0, pendingAutoStart: false });
  },

  requestAutoStart: () => {
    if (!canAutoStartProductTour()) {
      setPersistedPendingAutoStart(false);
      set({ pendingAutoStart: false });
      return false;
    }
    setPersistedPendingAutoStart(true);
    set({ pendingAutoStart: true });
    return true;
  },

  clearPendingAutoStart: () => {
    setPersistedPendingAutoStart(false);
    set({ pendingAutoStart: false });
  },

  reset: () => {
    setPersistedPendingAutoStart(false);
    set({ active: false, stepIndex: 0, pendingAutoStart: false });
  },
}));

export function requestProductTourAutoStart(): boolean {
  return useProductTour.getState().requestAutoStart();
}
