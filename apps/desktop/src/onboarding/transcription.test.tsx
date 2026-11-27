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
  currentPlatform: "macos",
  currentVersion: "15.4.0",
  supportedModels: [
    {
      key: "soniqo-qwen3-small",
      display_name: "Qwen3 ASR 0.6B",
      size_bytes: 708_236_945,
      model_type: "soniqo",
      supports_realtime: true,
      recommended_memory_bytes: 4_000_000_000,
    },
  ] as Array<{
    key: string;
    display_name: string;
    size_bytes: number | null;
    model_type: string;
    supports_realtime: boolean;
    recommended_memory_bytes: number;
  }>,
  isDownloaded: false,
  downloadModel: vi.fn(),
  cancelDownload: vi.fn(),
  setDownloadSource: vi.fn(),
  setSettingValues: vi.fn(),
  markDownloadCancelled: vi.fn(),
  toastError: vi.fn(),
  activeDownloads: [] as Array<{
    model: string;
    displayName: string;
    progress: number;
    isStarting?: boolean;
  }>,
  configValues: {
    current_stt_provider: "",
    current_stt_model: "",
    local_stt_download_source: "modelscope",
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: () => mocks.currentPlatform,
  version: () => mocks.currentVersion,
}));

vi.mock("@anlg/plugin-local-stt", () => ({
  commands: {
    listSupportedModels: vi.fn(async () => ({
      status: "ok",
      data: mocks.supportedModels,
    })),
    isModelDownloaded: vi.fn(async () => ({
      status: "ok",
      data: mocks.isDownloaded,
    })),
    isModelDownloading: vi.fn(async () => ({
      status: "ok",
      data: false,
    })),
    downloadModel: mocks.downloadModel,
    cancelDownload: mocks.cancelDownload,
    setDownloadSource: mocks.setDownloadSource,
  },
}));

vi.mock("@anlg/ui/components/ui/toast", () => ({
  toast: { error: mocks.toastError },
}));

vi.mock("~/contexts/notifications", () => ({
  useNotifications: () => ({
    activeDownloads: mocks.activeDownloads,
    markDownloadCancelled: mocks.markDownloadCancelled,
  }),
}));

vi.mock("~/settings/queries", () => ({
  setSettingValues: mocks.setSettingValues,
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: keyof typeof mocks.configValues) =>
    mocks.configValues[key],
  useConfigValues: () => ({
    current_stt_provider: mocks.configValues.current_stt_provider,
    current_stt_model: mocks.configValues.current_stt_model,
  }),
}));

import { TranscriptionSection } from "./transcription";

import { usePendingSttSelection } from "~/store/zustand/pending-stt-selection";

function renderSection(props?: {
  onContinue?: () => void;
  onSkip?: () => void;
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onContinue = props?.onContinue ?? vi.fn();
  const onSkip = props?.onSkip ?? vi.fn();

  const view = render(
    <QueryClientProvider client={queryClient}>
      <TranscriptionSection onContinue={onContinue} onSkip={onSkip} />
    </QueryClientProvider>,
  );

  return { ...view, onContinue, onSkip, queryClient };
}

describe("TranscriptionSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentPlatform = "macos";
    mocks.currentVersion = "15.4.0";
    mocks.supportedModels = [
      {
        key: "soniqo-qwen3-small",
        display_name: "Qwen3 ASR 0.6B",
        size_bytes: 708_236_945,
        model_type: "soniqo",
        supports_realtime: true,
        recommended_memory_bytes: 4_000_000_000,
      },
    ];
    mocks.isDownloaded = false;
    mocks.activeDownloads = [];
    mocks.configValues = {
      current_stt_provider: "",
      current_stt_model: "",
      local_stt_download_source: "modelscope",
    };
    mocks.downloadModel.mockResolvedValue({ status: "ok", data: null });
    mocks.cancelDownload.mockResolvedValue({ status: "ok", data: true });
    mocks.setDownloadSource.mockResolvedValue({ status: "ok", data: null });
    mocks.setSettingValues.mockResolvedValue(undefined);
    usePendingSttSelection.setState({
      selection: null,
      queuedDownloads: [],
      resumableProgress: {},
      downloadErrors: {},
      cancelledDownloads: [],
    });
  });

  afterEach(cleanup);

  it("shows Qwen3 ASR 0.6B, starts download, shows progress, and lets user continue without cancelling", async () => {
    const { onContinue, onSkip, rerender, queryClient } = renderSection();

    expect(await screen.findByText("Qwen3 ASR 0.6B")).toBeTruthy();
    expect(screen.getByText("~675 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(mocks.downloadModel).toHaveBeenCalledWith("soniqo-qwen3-small");
    });
    expect(usePendingSttSelection.getState().selection).toEqual({
      provider: "soniqo",
      model: "soniqo-qwen3-small",
      onlyIfUnconfigured: true,
    });

    mocks.activeDownloads = [
      {
        model: "soniqo-qwen3-small",
        displayName: "Qwen3 ASR 0.6B",
        progress: 50,
      },
    ];
    rerender(
      <QueryClientProvider client={queryClient}>
        <TranscriptionSection onContinue={onContinue} onSkip={onSkip} />
      </QueryClientProvider>,
    );
    expect(
      await screen.findByRole("progressbar", { name: "Qwen3 ASR 0.6B" }),
    ).toBeTruthy();
    expect(screen.getByText("Downloaded 338 MB / 675 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(mocks.cancelDownload).not.toHaveBeenCalled();
  });

  it("skips without modifying settings or starting a download when choosing cloud service later", async () => {
    const { onSkip } = renderSection();

    await screen.findByText("Qwen3 ASR 0.6B");
    fireEvent.click(
      screen.getByRole("button", { name: "Use cloud service, set up later" }),
    );

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(mocks.downloadModel).not.toHaveBeenCalled();
    expect(mocks.setSettingValues).not.toHaveBeenCalled();
  });

  it("displays download errors mapped via download-error helper", async () => {
    mocks.downloadModel.mockResolvedValue({
      status: "error",
      error: "Network error: connection refused",
    });

    renderSection();
    await screen.findByText("Qwen3 ASR 0.6B");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Network connection failed");
  });

  it("hides download and only leaves cloud-later option below macOS 15", () => {
    mocks.currentPlatform = "macos";
    mocks.currentVersion = "14.6.1";

    const { onSkip } = renderSection();

    expect(
      screen.queryByRole("button", { name: "Download" }),
    ).toBeNull();
    expect(screen.getByText(/requires macOS 15 or newer/i)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Use cloud service, set up later" }),
    );
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(mocks.downloadModel).not.toHaveBeenCalled();
  });

  it("hides download when soniqo-qwen3-small is absent from supported models", async () => {
    mocks.supportedModels = [];

    renderSection();

    expect(
      await screen.findByText(/is not available on this device/i),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Use cloud service, set up later" }),
    ).toBeTruthy();
  });
});
