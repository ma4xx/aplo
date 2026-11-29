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
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  startListening: vi.fn(),
  connectionReady: true,
  stop: vi.fn(),
  configValues: {
    current_stt_provider: "soniqo",
    current_stt_model: "soniqo-qwen3-small",
  },
  activeDownloads: [] as Array<{
    model: string;
    displayName: string;
    progress: number;
    isStarting?: boolean;
  }>,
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

vi.mock("@anlg/plugin-local-stt", () => ({
  commands: {
    isModelDownloaded: vi.fn(async () => ({ status: "ok", data: false })),
  },
}));

vi.mock("~/contexts/notifications", () => ({
  useNotifications: () => ({
    activeDownloads: mocks.activeDownloads,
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
  useConfigValues: () => mocks.configValues,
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

import { TrialSection } from "./trial";

import { usePendingSttSelection } from "~/store/zustand/pending-stt-selection";

function renderTrial(props?: {
  active?: boolean;
  onContinue?: () => void;
  onSkip?: () => void;
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onContinue = props?.onContinue ?? vi.fn();
  const onSkip = props?.onSkip ?? vi.fn();
  const active = props?.active ?? true;

  const view = render(
    <QueryClientProvider client={queryClient}>
      <TrialSection active={active} onContinue={onContinue} onSkip={onSkip} />
    </QueryClientProvider>,
  );

  return { ...view, onContinue, onSkip, queryClient };
}

describe("TrialSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connectionReady = true;
    mocks.configValues = {
      current_stt_provider: "soniqo",
      current_stt_model: "soniqo-qwen3-small",
    };
    mocks.activeDownloads = [];
    mocks.createSession.mockReset();
    mocks.createSession.mockResolvedValue("trial-session-1");
    mocks.deleteSession.mockReset();
    mocks.startListening.mockReset();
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
    usePendingSttSelection.setState({
      selection: null,
      queuedDownloads: [],
      resumableProgress: {},
      downloadErrors: {},
      cancelledDownloads: [],
    });
  });

  afterEach(cleanup);

  it("shows fallback copy, download progress if downloading, and Skip when no STT is configured", () => {
    mocks.configValues = {
      current_stt_provider: "",
      current_stt_model: "",
    };
    mocks.activeDownloads = [
      {
        model: "soniqo-qwen3-small",
        displayName: "Qwen3 ASR 0.6B",
        progress: 40,
      },
    ];

    const { onSkip } = renderTrial();

    expect(
      screen.getByText(/No transcription is ready yet/i),
    ).toBeTruthy();
    expect(
      screen.getByRole("progressbar", { name: "Qwen3 ASR 0.6B" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start recording" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("waits for connectionReady before calling startListening and shows Preparing… meanwhile", async () => {
    mocks.connectionReady = false;
    const { rerender, queryClient, onContinue, onSkip } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledWith("Recording test");
    });

    const preparingButton = screen.getByRole("button", {
      name: "Preparing…",
    }) as HTMLButtonElement;
    expect(preparingButton.disabled).toBe(true);
    expect(screen.queryByText(/Listening…/i)).toBeNull();
    expect(mocks.startListening).not.toHaveBeenCalled();

    mocks.connectionReady = true;
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(mocks.startListening).toHaveBeenCalledTimes(1);
    });
  });

  it("cancels pending start when leaving before connectionReady becomes true", async () => {
    mocks.connectionReady = false;
    const { rerender, queryClient, onContinue, onSkip } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("button", { name: "Preparing…" })).toBeTruthy();
    expect(mocks.startListening).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    mocks.connectionReady = true;
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    expect(mocks.startListening).not.toHaveBeenCalled();
  });

  it("waits for connectionReady again on a subsequent start click with an existing trial session", async () => {
    const { rerender, queryClient, onContinue, onSkip } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    await waitFor(() => {
      expect(mocks.startListening).toHaveBeenCalledTimes(1);
    });

    mocks.connectionReady = false;
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    expect(
      (screen.getByRole("button", { name: "Preparing…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect(mocks.startListening).toHaveBeenCalledTimes(1);

    mocks.connectionReady = true;
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(mocks.startListening).toHaveBeenCalledTimes(2);
    });
  });

  it("passes only after transcript text appears, supports stopping, and stops on Next while recording", async () => {
    const { rerender, queryClient, onContinue } = renderTrial();

    expect(screen.queryByText("Passed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledWith("Recording test");
      expect(mocks.startListening).toHaveBeenCalledTimes(1);
    });

    mocks.listenerState = {
      ...mocks.listenerState,
      live: {
        status: "active",
        sessionId: "trial-session-1",
        loading: false,
      },
      liveCaptionText: "",
    };
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection onContinue={onContinue} onSkip={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(screen.queryByText("Passed")).toBeNull();

    mocks.listenerState = {
      ...mocks.listenerState,
      live: {
        status: "active",
        sessionId: "trial-session-1",
        loading: false,
      },
      liveCaptionText: "你好世界",
    };
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection onContinue={onContinue} onSkip={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("你好世界")).toBeTruthy();
    expect(screen.getByText("Passed")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-1", {
      silent: true,
    });
    expect(mocks.stop.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.deleteSession.mock.invocationCallOrder[0],
    );
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("stops active recording and deletes the created trial session when unmounted", async () => {
    const { rerender, unmount, queryClient } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await waitFor(() => {
      expect(mocks.startListening).toHaveBeenCalledTimes(1);
    });

    mocks.listenerState = {
      ...mocks.listenerState,
      live: {
        status: "active",
        sessionId: "trial-session-1",
        loading: false,
      },
    };
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection onContinue={vi.fn()} onSkip={vi.fn()} />
      </QueryClientProvider>,
    );

    unmount();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-1", {
      silent: true,
    });
    expect(mocks.stop.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.deleteSession.mock.invocationCallOrder[0],
    );
  });

  it("does not delete anything or error when skipping or leaving without starting recording", () => {
    mocks.configValues = {
      current_stt_provider: "",
      current_stt_model: "",
    };
    const { onSkip, rerender, unmount, queryClient } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={vi.fn()} onSkip={onSkip} />
      </QueryClientProvider>,
    );
    unmount();

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.deleteSession).not.toHaveBeenCalled();
  });

  it("deletes only the session created by this trial step, never an unrelated live session", async () => {
    mocks.listenerState = {
      ...mocks.listenerState,
      live: {
        status: "active",
        sessionId: "existing-user-session",
        loading: false,
      },
    };
    const { rerender, unmount, queryClient } = renderTrial();

    // Leaving before creating any trial session must not touch the unrelated session.
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={vi.fn()} onSkip={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(mocks.deleteSession).not.toHaveBeenCalled();

    // Returning and creating a trial session deletes only the newly created id.
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active onContinue={vi.fn()} onSkip={vi.fn()} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledTimes(1);
    });

    unmount();
    expect(mocks.deleteSession).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-1", {
      silent: true,
    });
  });

  it("logs and does not block continuing when deleting the trial session fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    mocks.deleteSession.mockImplementationOnce(() => {
      throw new Error("delete failed");
    });

    const { rerender, queryClient, onContinue } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await waitFor(() => {
      expect(mocks.startListening).toHaveBeenCalledTimes(1);
    });

    mocks.listenerState = {
      ...mocks.listenerState,
      live: {
        status: "active",
        sessionId: "trial-session-1",
        loading: false,
      },
      liveCaptionText: "试录一句话",
    };
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection onContinue={onContinue} onSkip={vi.fn()} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-1", {
      silent: true,
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[onboarding] failed to delete trial session:",
      expect.any(Error),
    );
    expect(onContinue).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it("deletes the previous trial session and creates a new one when leaving and re-entering the trial step", async () => {
    mocks.createSession
      .mockResolvedValueOnce("trial-session-1")
      .mockResolvedValueOnce("trial-session-2");

    const { rerender, queryClient, onContinue, onSkip } = renderTrial();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledTimes(1);
    });

    // Leave trial step (e.g. Back to previous step)
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    expect(mocks.deleteSession).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-1", {
      silent: true,
    });

    // Re-enter trial step and record again
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await waitFor(() => {
      expect(mocks.createSession).toHaveBeenCalledTimes(2);
    });

    // Leave again -> deletes only the second session
    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );

    expect(mocks.deleteSession).toHaveBeenCalledTimes(2);
    expect(mocks.deleteSession).toHaveBeenLastCalledWith("trial-session-2", {
      silent: true,
    });
  });

  it("deletes an in-flight created session if the user leaves before createSession resolves", async () => {
    const deferred: { resolve?: (id: string) => void } = {};
    mocks.createSession.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          deferred.resolve = resolve;
        }),
    );

    const { rerender, queryClient, onContinue, onSkip } = renderTrial();
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    rerender(
      <QueryClientProvider client={queryClient}>
        <TrialSection active={false} onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );
    expect(mocks.deleteSession).not.toHaveBeenCalled();

    deferred.resolve?.("trial-session-late");
    await waitFor(() => {
      expect(mocks.deleteSession).toHaveBeenCalledWith("trial-session-late", {
        silent: true,
      });
    });
  });
});
