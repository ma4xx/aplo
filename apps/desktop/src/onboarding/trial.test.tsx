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
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("stops active recording when unmounted", async () => {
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
  });
});
