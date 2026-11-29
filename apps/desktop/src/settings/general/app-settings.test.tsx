import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/shared/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/shared/features")>()),
  APP_UPDATES_ENABLED: true,
}));

const mocks = vi.hoisted(() => ({
  platform: vi.fn(() => "macos"),
  openNewNote: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: mocks.platform,
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn().mockResolvedValue("1.4.31"),
}));

vi.mock("~/shared/useNewNote", () => ({
  useNewNote: () => mocks.openNewNote,
}));

import { AppSettingsView } from "./app-settings";

import {
  resetOnboardingProgress,
  useOnboardingProgress,
} from "~/onboarding/progress";
import { listenerStore } from "~/store/zustand/listener/instance";
import { useTabs } from "~/store/zustand/tabs";
import { clearTourDone, useProductTour } from "~/tour/store";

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
  const initialLive = listenerStore.getState().live;

  afterEach(() => {
    cleanup();
    resetOnboardingProgress();
    clearTourDone();
    useProductTour.getState().reset();
    listenerStore.setState({ live: { ...initialLive, status: "inactive" } });
    useTabs.setState({ tabs: [], currentTab: null });
    mocks.platform.mockReturnValue("macos");
    mocks.openNewNote.mockClear();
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

    const welcomeRow = screen
      .getByText("Welcome tour")
      .closest("div")?.parentElement;
    expect(welcomeRow).toBeTruthy();
    fireEvent.click(within(welcomeRow!).getByRole("button", { name: "Run again" }));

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

  it("opens a new blank note and starts the product tour when not on a note tab", () => {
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
    renderAppSettings();

    expect(screen.getByText("Product tour")).toBeTruthy();
    expect(
      screen.getByText(
        "See where recording, transcripts, Ask anything, and Meeting advisor live.",
      ),
    ).toBeTruthy();

    const tourRow = screen
      .getByText("Product tour")
      .closest("div")?.parentElement;
    expect(tourRow).toBeTruthy();
    fireEvent.click(within(tourRow!).getByRole("button", { name: "Run again" }));

    expect(mocks.openNewNote).toHaveBeenCalledTimes(1);
    expect(useProductTour.getState()).toMatchObject({
      active: true,
      stepIndex: 0,
    });
  });

  it("starts the product tour on the current note without creating a new note or changing recording state", () => {
    useTabs.setState({
      tabs: [],
      currentTab: {
        type: "sessions",
        id: "session-42",
        active: true,
        pinned: false,
        slotId: "session-slot",
        state: { view: null, autoStart: null, scheduledAutoStart: null },
      },
    });
    listenerStore.setState({
      live: { ...initialLive, status: "active", sessionId: "session-42" },
    });
    renderAppSettings();

    const tourRow = screen
      .getByText("Product tour")
      .closest("div")?.parentElement;
    fireEvent.click(within(tourRow!).getByRole("button", { name: "Run again" }));

    expect(mocks.openNewNote).not.toHaveBeenCalled();
    expect(useProductTour.getState()).toMatchObject({
      active: true,
      stepIndex: 0,
    });
    expect(listenerStore.getState().live.status).toBe("active");
  });
});
