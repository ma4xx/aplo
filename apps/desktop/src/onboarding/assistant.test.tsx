import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  openNew: vi.fn(),
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (selector: (state: { openNew: typeof mocks.openNew }) => unknown) =>
    selector({ openNew: mocks.openNew }),
}));

import { AssistantSection } from "./assistant";
import { resetOnboardingProgress } from "./progress";

describe("AssistantSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOnboardingProgress();
  });

  afterEach(() => {
    cleanup();
    resetOnboardingProgress();
  });

  it("opens Settings → Intelligence without advancing and shows Done, continue across remount", () => {
    const onContinue = vi.fn();
    const onSkip = vi.fn();
    const onOpenSettings = vi.fn();

    const { unmount } = render(
      <AssistantSection
        onContinue={onContinue}
        onSkip={onSkip}
        onOpenSettings={onOpenSettings}
      />,
    );

    expect(screen.getByText(/ChatGPT, Claude/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Done, continue" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Go to settings" }));

    expect(mocks.openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "intelligence" },
    });
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();

    expect(screen.getByRole("button", { name: "Done, continue" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeTruthy();

    // Simulate returning to the onboarding tab after unmount/remount
    unmount();
    render(
      <AssistantSection
        onContinue={onContinue}
        onSkip={onSkip}
        onOpenSettings={onOpenSettings}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Done, continue" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("allows skipping without opening settings", () => {
    const onContinue = vi.fn();
    const onSkip = vi.fn();

    render(<AssistantSection onContinue={onContinue} onSkip={onSkip} />);

    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
    expect(mocks.openNew).not.toHaveBeenCalled();
  });
});
