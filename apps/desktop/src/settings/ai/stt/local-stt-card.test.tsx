import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SttModelInfo } from "@anlg/plugin-local-stt";

const mocks = vi.hoisted(() => ({
  currentPlatform: "macos",
  currentVersion: "15.4.0",
  supportedModels: [
    {
      key: "soniqo-qwen3-small",
      display_name: "Qwen3 ASR 0.6B",
      description: "",
      size_bytes: 708_236_945,
      model_type: "soniqo",
      supports_realtime: true,
      recommended_memory_bytes: 4_000_000_000,
    },
  ] as SttModelInfo[],
  isDownloaded: false,
  downloadModel: vi.fn(),
  cancelDownload: vi.fn(),
  setDownloadSource: vi.fn(),
  setSettingValues: vi.fn(),
  markDownloadCancelled: vi.fn(),
  toastError: vi.fn(),
  upgradeToPro: vi.fn(),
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

vi.mock("~/auth/billing-context", () => ({
  useBillingAccess: () => ({ upgradeToPro: mocks.upgradeToPro }),
}));

vi.mock("~/contexts/notifications", () => ({
  useNotifications: () => ({
    activeDownloads: mocks.activeDownloads,
    markDownloadCancelled: mocks.markDownloadCancelled,
  }),
}));

vi.mock("~/settings/queries", () => ({
  useSetSettingValues: () => mocks.setSettingValues,
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: keyof typeof mocks.configValues) =>
    mocks.configValues[key],
  useConfigValues: () => ({
    current_stt_provider: mocks.configValues.current_stt_provider,
    current_stt_model: mocks.configValues.current_stt_model,
  }),
}));

import { SttSettingsProvider, useSttSettings } from "./context";
import { LocalSttDownloadCard } from "./local-stt-card";

import { usePendingSttSelection } from "~/store/zustand/pending-stt-selection";

function renderCard(extra?: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const ui = (
    <QueryClientProvider client={queryClient}>
      <SttSettingsProvider>
        <LocalSttDownloadCard />
        {extra}
      </SttSettingsProvider>
    </QueryClientProvider>
  );

  const view = render(ui);
  return {
    ...view,
    queryClient,
    rerenderCard: (nextExtra?: ReactNode) =>
      view.rerender(
        <QueryClientProvider client={queryClient}>
          <SttSettingsProvider>
            <LocalSttDownloadCard />
            {nextExtra ?? extra}
          </SttSettingsProvider>
        </QueryClientProvider>,
      ),
  };
}

function DropdownSyncProbe() {
  const { queuedDownloads, startDownload } = useSttSettings();
  return (
    <div>
      <span data-testid="dropdown-queued">{queuedDownloads.join(",")}</span>
      <button
        type="button"
        onClick={() => startDownload("soniqo-qwen3-small", "soniqo")}
      >
        Dropdown Download
      </button>
    </div>
  );
}

describe("LocalSttDownloadCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentPlatform = "macos";
    mocks.currentVersion = "15.4.0";
    mocks.supportedModels = [
      {
        key: "soniqo-qwen3-small",
        display_name: "Qwen3 ASR 0.6B",
        description: "",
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
    usePendingSttSelection.setState({
      selection: null,
      queuedDownloads: [],
      resumableProgress: {},
      downloadErrors: {},
      cancelledDownloads: [],
    });
  });

  afterEach(cleanup);

  it("renders model details in not-downloaded state and starts download via shared SttSettingsProvider hook", async () => {
    renderCard(<DropdownSyncProbe />);

    expect(await screen.findByText("On-device transcription")).toBeTruthy();
    expect(
      screen.getByText(
        "Runs on this Mac. No API key needed, and audio never leaves your computer.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Qwen3 ASR 0.6B")).toBeTruthy();
    expect(screen.getByText("~675 MB")).toBeTruthy();
    expect(screen.getByText("Live")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(mocks.downloadModel).toHaveBeenCalledWith("soniqo-qwen3-small");
    });
    expect(mocks.setDownloadSource).toHaveBeenCalledWith("modelscope");
    expect(usePendingSttSelection.getState().selection).toEqual({
      provider: "soniqo",
      model: "soniqo-qwen3-small",
    });
    expect(screen.getByTestId("dropdown-queued").textContent).toBe(
      "soniqo-qwen3-small",
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("stays in sync when download is triggered from the dropdown", async () => {
    renderCard(<DropdownSyncProbe />);

    await screen.findByText("Qwen3 ASR 0.6B");
    fireEvent.click(screen.getByRole("button", { name: "Dropdown Download" }));

    await waitFor(() => {
      expect(mocks.downloadModel).toHaveBeenCalledWith("soniqo-qwen3-small");
    });
    expect(
      screen.getByRole("progressbar", { name: "Qwen3 ASR 0.6B" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("renders progress bar, downloaded bytes, and cancel button while downloading", async () => {
    mocks.activeDownloads = [
      {
        model: "soniqo-qwen3-small",
        displayName: "Qwen3 ASR 0.6B",
        progress: 50,
      },
    ];

    renderCard();

    const progressbar = await screen.findByRole("progressbar", {
      name: "Qwen3 ASR 0.6B",
    });
    expect(progressbar.getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByText("Downloaded 338 MB / 675 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mocks.cancelDownload).toHaveBeenCalledWith("soniqo-qwen3-small");
    expect(mocks.markDownloadCancelled).toHaveBeenCalledWith(
      "soniqo-qwen3-small",
    );
  });

  it("renders error alert and Continue download button when download fails", async () => {
    mocks.downloadModel.mockResolvedValue({
      status: "error",
      error: "Network error: connection refused",
    });

    renderCard();

    await screen.findByText("Qwen3 ASR 0.6B");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Network connection failed");
    const continueButton = screen.getByRole("button", {
      name: "Continue download",
    });
    expect(continueButton).toBeTruthy();

    mocks.downloadModel.mockResolvedValue({ status: "ok", data: null });
    fireEvent.click(continueButton);

    await waitFor(() => {
      expect(mocks.downloadModel).toHaveBeenCalledTimes(2);
    });
  });

  it("renders paused status and Continue download button when interrupted", async () => {
    usePendingSttSelection.setState({
      resumableProgress: { "soniqo-qwen3-small": 40 },
    });

    renderCard();

    expect(await screen.findByText(/Download paused/)).toBeTruthy();
    expect(screen.getByText(/Downloaded 270 MB \/ 675 MB/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Continue download" }),
    ).toBeTruthy();
  });

  it("shows Downloaded badge and Set as current model button when downloaded but not selected", async () => {
    mocks.isDownloaded = true;
    mocks.configValues = {
      current_stt_provider: "deepgram",
      current_stt_model: "nova-3",
      local_stt_download_source: "modelscope",
    };

    renderCard();

    expect(await screen.findByText("Downloaded")).toBeTruthy();
    const setCurrentButton = screen.getByRole("button", {
      name: "Set as current model",
    });
    expect(setCurrentButton).toBeTruthy();
    expect(screen.queryByText("In use")).toBeNull();

    fireEvent.click(setCurrentButton);

    expect(mocks.setSettingValues).toHaveBeenCalledWith({
      current_stt_provider: "soniqo",
      current_stt_model: "soniqo-qwen3-small",
    });
  });

  it("shows Downloaded and In use when downloaded and currently selected", async () => {
    mocks.isDownloaded = true;
    mocks.configValues = {
      current_stt_provider: "soniqo",
      current_stt_model: "soniqo-qwen3-small",
      local_stt_download_source: "modelscope",
    };

    renderCard();

    expect(await screen.findByText("Downloaded")).toBeTruthy();
    expect(screen.getByText("In use")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Set as current model" }),
    ).toBeNull();
  });

  it("does not render below macOS 15", () => {
    mocks.currentPlatform = "macos";
    mocks.currentVersion = "14.6.1";

    const { container } = renderCard();

    expect(container.querySelector("[data-local-stt-download-card]")).toBeNull();
    expect(screen.queryByText("On-device transcription")).toBeNull();
  });

  it("does not render when soniqo-qwen3-small is absent from supported models", async () => {
    mocks.supportedModels = [];

    const { container } = renderCard();

    await waitFor(() => {
      expect(
        container.querySelector("[data-local-stt-download-card]"),
      ).toBeNull();
    });
    expect(screen.queryByText("On-device transcription")).toBeNull();
  });
});
