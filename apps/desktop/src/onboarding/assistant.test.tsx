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

describe("AssistantSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  it("opens Settings → Intelligence and advances when clicking Go to settings", () => {
    const onContinue = vi.fn();
    const onOpenSettings = vi.fn();

    render(
      <AssistantSection
        onContinue={onContinue}
        onOpenSettings={onOpenSettings}
      />,
    );

    expect(screen.getByText(/ChatGPT, Claude/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Go to settings" }));

    expect(mocks.openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "intelligence" },
    });
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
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
