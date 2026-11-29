import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/shared/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/shared/features")>()),
  APP_UPDATES_ENABLED: true,
}));

const mocks = vi.hoisted(() => ({
  platform: vi.fn(() => "macos"),
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: mocks.platform,
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn().mockResolvedValue("1.4.31"),
}));

import { AppSettingsView } from "./app-settings";

import {
  resetOnboardingProgress,
  useOnboardingProgress,
} from "~/onboarding/progress";
import { useTabs } from "~/store/zustand/tabs";

function setting(value = true) {
  return {
    value,
    onChange: vi.fn(),
  };
}

function renderAppSettings({
  appStoreBuild = false,
  automaticUpdates = setting(),
} = {}) {
  return {
    ...render(
      <QueryClientProvider client={new QueryClient()}>
        <AppSettingsView
          appStoreBuild={appStoreBuild}
          autostart={setting()}
          automaticUpdates={automaticUpdates}
          showAppInDock={setting()}
          showTrayIcon={setting()}
        />
      </QueryClientProvider>,
    ),
    automaticUpdates,
  };
}

describe("AppSettingsView", () => {
  afterEach(() => {
    cleanup();
    resetOnboardingProgress();
    useTabs.setState({ tabs: [], currentTab: null });
    mocks.platform.mockReturnValue("macos");
  });

  it("reopens the installed version's release notes after closing them", async () => {
    renderAppSettings();
    const button = screen.getByRole("button", { name: "Show release notes" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    const tab = useTabs.getState().currentTab!;
    expect(tab).toMatchObject({
      type: "changelog",
      state: { current: "1.4.31" },
    });
    useTabs.getState().close(tab);
    fireEvent.click(button);
    expect(useTabs.getState().currentTab).toMatchObject({
      type: "changelog",
      state: { current: "1.4.31" },
    });
  });

  it("toggles automatic updates", () => {
    const automaticUpdates = setting(false);
    renderAppSettings({ automaticUpdates });

    fireEvent.click(
      screen.getByRole("switch", { name: "Automatically install updates" }),
    );

    expect(automaticUpdates.onChange).toHaveBeenCalledWith(true);
  });

  it("hides direct-distribution controls in App Store builds", () => {
    renderAppSettings({ appStoreBuild: true });

    expect(
      screen.queryByRole("switch", { name: "Start Anarlog at login" }),
    ).toBeNull();
    expect(
      screen.queryByRole("switch", { name: "Automatically install updates" }),
    ).toBeNull();
  });

  it("resets onboarding progress and opens the onboarding tab when Run again is clicked", () => {
    useOnboardingProgress.setState({
      currentStep: "assistant",
      didSkipLogin: true,
      assistantSettingsOpened: true,
    });
    const openNewSpy = vi.spyOn(useTabs.getState(), "openNew");
    renderAppSettings();

    expect(screen.getByText("Welcome tour")).toBeTruthy();
    expect(
      screen.getByText(
        "Walk through permissions, transcription, a test recording and AI assistant setup again.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run again" }));

    expect(useOnboardingProgress.getState()).toMatchObject({
      currentStep: null,
      didSkipLogin: false,
      assistantSettingsOpened: false,
    });
    expect(openNewSpy).toHaveBeenCalledWith({ type: "onboarding" });
    expect(useTabs.getState().currentTab).toMatchObject({
      type: "onboarding",
    });
    openNewSpy.mockRestore();
  });
});
