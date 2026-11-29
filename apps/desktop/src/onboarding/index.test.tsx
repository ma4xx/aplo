import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  openNew: vi.fn(),
  openCurrent: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  startListening: vi.fn(),
  connectionReady: false,
  stop: vi.fn(),
  listenerState: {
    live: {
      status: "inactive" as "inactive" | "active" | "finalizing",
      sessionId: null as string | null,
      loading: false,
    },
    liveCaptionText: "",
    liveSegments: [] as Array<{ text: string }>,
    stop: vi.fn(),
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: () => "macos",
  version: () => "15.0.0",
}));

vi.mock("@anlg/plugin-sfx", () => ({
  commands: {
    play: vi.fn(async () => null),
    stop: vi.fn(async () => null),
    setVolume: vi.fn(async () => null),
  },
}));

vi.mock("@anlg/plugin-local-stt", () => ({
  commands: {
    isModelDownloaded: vi.fn(async () => ({ status: "ok", data: true })),
    listSupportedModels: vi.fn(async () => ({ status: "ok", data: [] })),
  },
}));

vi.mock("~/analytics", () => ({
  trackAnalyticsEvent: vi.fn(),
}));

vi.mock("~/auth", () => ({
  useAuth: () => ({ session: null, signIn: vi.fn() }),
}));

vi.mock("~/contexts/notifications", () => ({
  useNotifications: () => ({
    activeDownloads: [],
    markDownloadCancelled: vi.fn(),
  }),
}));

vi.mock("~/session/hooks/useDeleteSession", () => ({
  useDeleteSession: () => mocks.deleteSession,
}));

vi.mock("~/session/queries", () => ({
  createSession: mocks.createSession,
}));

vi.mock("~/shared/config", () => ({
  useConfigValues: () => ({
    current_stt_provider: "soniqo",
    current_stt_model: "soniqo-qwen3-small",
  }),
}));

vi.mock("~/shared/window-shell", () => ({
  StandaloneWindowShell: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("~/settings", () => ({
  TabContentSettings: () => <div data-testid="settings-overlay">Settings</div>,
}));

vi.mock("~/stt/contexts", () => ({
  useListener: (selector: (state: typeof mocks.listenerState) => unknown) =>
    selector(mocks.listenerState),
}));

vi.mock("~/stt/useStartListening", () => ({
  useStartListeningState: vi.fn(() => ({
    connectionReady: mocks.connectionReady,
    startListening: mocks.startListening,
  })),
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (
    selector: (state: {
      openNew: typeof mocks.openNew;
      openCurrent: typeof mocks.openCurrent;
    }) => unknown,
  ) =>
    selector({
      openNew: mocks.openNew,
      openCurrent: mocks.openCurrent,
    }),
}));

vi.mock("./permissions", () => ({
  PermissionsSection: ({ onContinue }: { onContinue?: () => void }) => (
    <button type="button" onClick={onContinue}>
      Complete permissions
    </button>
  ),
}));

vi.mock("./transcription", () => ({
  TranscriptionSection: ({ onContinue }: { onContinue: () => void }) => (
    <button type="button" onClick={onContinue}>
      Complete transcription
    </button>
  ),
}));

vi.mock("./calendar", () => ({
  CalendarSection: ({ onContinue }: { onContinue: () => void }) => (
    <button type="button" onClick={onContinue}>
      Complete calendar
    </button>
  ),
}));

vi.mock("./final", () => ({
  FinalDescription: () => null,
  FinalSection: ({
    onContinue,
  }: {
    onContinue: (sessionId: string) => void;
  }) => (
    <button type="button" onClick={() => onContinue("welcome-session-1")}>
      Finish onboarding
    </button>
  ),
  finishOnboarding: vi.fn(async (onContinue?: (sessionId: string) => void) => {
    onContinue?.("welcome-session-1");
  }),
}));

import { StandaloneOnboardingScreen, TabContentOnboarding } from "./index";
import { resetOnboardingProgress, useOnboardingProgress } from "./progress";

const ONBOARDING_TAB = {
  type: "onboarding" as const,
  active: true,
  pinned: false,
  slotId: "onboarding-1",
};

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    ...render(
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
    ),
    queryClient,
  };
}

describe("Onboarding progress and flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOnboardingProgress();
    mocks.connectionReady = false;
    mocks.createSession.mockResolvedValue("trial-session-1");
    mocks.startListening.mockResolvedValue(undefined);
    mocks.listenerState = {
      live: {
        status: "inactive",
        sessionId: null,
        loading: false,
      },
      liveCaptionText: "",
      liveSegments: [],
      stop: mocks.stop,
    };
  });

  afterEach(() => {
    cleanup();
    resetOnboardingProgress();
  });

  it("preserves the assistant step across unmount and remount after opening settings", () => {
    useOnboardingProgress.setState({ currentStep: "assistant" });

    const { unmount } = renderWithQuery(
      <TabContentOnboarding tab={ONBOARDING_TAB} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Go to settings" }));

    expect(mocks.openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "intelligence" },
    });
    expect(useOnboardingProgress.getState().currentStep).toBe("assistant");
    expect(useOnboardingProgress.getState().assistantSettingsOpened).toBe(true);

    unmount();

    renderWithQuery(<TabContentOnboarding tab={ONBOARDING_TAB} />);

    expect(
      screen.getByRole("button", { name: "Done, continue" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Done, continue" }));

    expect(useOnboardingProgress.getState().currentStep).toBe("calendar");
    expect(
      screen.getByRole("button", { name: "Complete calendar" }),
    ).toBeTruthy();
  });

  it("cancels pending trial start when Skip is clicked before connectionReady", async () => {
    useOnboardingProgress.setState({ currentStep: "trial" });

    const { rerender, queryClient } = renderWithQuery(
      <TabContentOnboarding tab={ONBOARDING_TAB} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledWith("Recording test");
    });
    expect(screen.getByRole("button", { name: "Preparing…" })).toBeTruthy();
    expect(mocks.startListening).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));

    expect(useOnboardingProgress.getState().currentStep).toBe("assistant");
    expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-1", {
      silent: true,
    });

    mocks.connectionReady = true;
    rerender(
      <QueryClientProvider client={queryClient}>
        <TabContentOnboarding tab={ONBOARDING_TAB} />
      </QueryClientProvider>,
    );

    expect(mocks.startListening).not.toHaveBeenCalled();
  });

  it("keeps the standalone settings overlay working and returns to the assistant step", async () => {
    useOnboardingProgress.setState({ currentStep: "assistant" });

    renderWithQuery(<StandaloneOnboardingScreen onFinish={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Go to settings" }));

    expect(await screen.findByTestId("settings-overlay")).toBeTruthy();
    expect(useOnboardingProgress.getState().currentStep).toBe("assistant");

    fireEvent.click(screen.getByRole("button", { name: "Back to onboarding" }));

    expect(screen.queryByTestId("settings-overlay")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Done, continue" }),
    ).toBeTruthy();
  });

  it("resets onboarding progress after finishing", () => {
    useOnboardingProgress.setState({
      currentStep: "final",
      assistantSettingsOpened: true,
    });

    const { unmount } = renderWithQuery(
      <TabContentOnboarding tab={ONBOARDING_TAB} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Finish onboarding" }));

    expect(mocks.openCurrent).toHaveBeenCalledWith({
      type: "sessions",
      id: "welcome-session-1",
    });
    expect(useOnboardingProgress.getState()).toMatchObject({
      currentStep: null,
      assistantSettingsOpened: false,
    });

    unmount();
    renderWithQuery(<TabContentOnboarding tab={ONBOARDING_TAB} />);

    expect(
      screen.getByRole("button", { name: "Complete permissions" }),
    ).toBeTruthy();
  });
});
