import { create } from "zustand";

import type { OnboardingStep } from "./config";

interface OnboardingProgressState {
  currentStep: OnboardingStep | null;
  didSkipLogin: boolean;
  assistantSettingsOpened: boolean;
  setCurrentStep: (step: OnboardingStep) => void;
  setDidSkipLogin: (skipped: boolean) => void;
  markAssistantSettingsOpened: () => void;
  reset: () => void;
}

export const useOnboardingProgress = create<OnboardingProgressState>()(
  (set) => ({
    currentStep: null,
    didSkipLogin: false,
    assistantSettingsOpened: false,
    setCurrentStep: (step) => set({ currentStep: step }),
    setDidSkipLogin: (skipped) => set({ didSkipLogin: skipped }),
    markAssistantSettingsOpened: () => set({ assistantSettingsOpened: true }),
    reset: () =>
      set({
        currentStep: null,
        didSkipLogin: false,
        assistantSettingsOpened: false,
      }),
  }),
);

export function resetOnboardingProgress() {
  useOnboardingProgress.getState().reset();
}
