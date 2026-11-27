import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  downloadModel: vi.fn(),
  cancelDownload: vi.fn(),
  setDownloadSource: vi.fn(),
  markDownloadCancelled: vi.fn(),
  toastError: vi.fn(),
  upgradeToPro: vi.fn(),
  downloadSource: "modelscope",
}));

vi.mock("@anlg/plugin-local-stt", () => ({
  commands: {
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
    markDownloadCancelled: mocks.markDownloadCancelled,
  }),
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: () => mocks.downloadSource,
}));

import { SttSettingsProvider, useSttSettings } from "./context";

import { usePendingSttSelection } from "~/store/zustand/pending-stt-selection";

function Probe() {
  const { queuedDownloads, startDownload, cancelDownload } = useSttSettings();

  return (
    <>
      <div data-testid="queued">{queuedDownloads.join(",")}</div>
      <button onClick={() => startDownload("soniqo-parakeet-batch", "soniqo")}>
        Download
      </button>
      <button onClick={() => startDownload("soniqo-qwen3-small", "soniqo")}>
        Download Qwen3
      </button>
      <button onClick={() => cancelDownload("soniqo-qwen3-small")}>
        Cancel Qwen3
      </button>
    </>
  );
}

describe("SttSettingsProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.downloadSource = "modelscope";
    mocks.setDownloadSource.mockResolvedValue({ status: "ok", data: null });
    mocks.cancelDownload.mockResolvedValue({ status: "ok", data: false });
    usePendingSttSelection.setState({
      selection: null,
      queuedDownloads: [],
      resumableProgress: {},
      downloadErrors: {},
      cancelledDownloads: [],
    });
  });

  afterEach(cleanup);

  it("shows the command error and makes a failed model retryable", async () => {
    mocks.downloadModel.mockResolvedValue({
      status: "error",
      error: "batch model is unavailable",
    });

    render(
      <SttSettingsProvider>
        <Probe />
      </SttSettingsProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(usePendingSttSelection.getState().selection).toEqual({
      provider: "soniqo",
      model: "soniqo-parakeet-batch",
    });

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Model download couldn’t start",
        { description: "batch model is unavailable" },
      );
    });
    expect(screen.getByTestId("queued").textContent).toBe("");
    expect(usePendingSttSelection.getState().selection).toBeNull();
  });

  it("syncs download source before starting Qwen3 download and preserves progress on cancel", async () => {
    const callOrder: string[] = [];
    mocks.downloadSource = "https://mirror.example.com";
    mocks.setDownloadSource.mockImplementation(async () => {
      callOrder.push("setDownloadSource");
      return { status: "ok", data: null };
    });
    mocks.downloadModel.mockImplementation(async () => {
      callOrder.push("downloadModel");
      return { status: "ok", data: null };
    });
    usePendingSttSelection.setState({
      resumableProgress: { "soniqo-qwen3-small": 42 },
    });

    render(
      <SttSettingsProvider>
        <Probe />
      </SttSettingsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download Qwen3" }));

    await waitFor(() => {
      expect(mocks.downloadModel).toHaveBeenCalledWith("soniqo-qwen3-small");
    });
    expect(mocks.setDownloadSource).toHaveBeenCalledWith(
      "https://mirror.example.com",
    );
    expect(callOrder).toEqual(["setDownloadSource", "downloadModel"]);
    expect(
      usePendingSttSelection.getState().resumableProgress["soniqo-qwen3-small"],
    ).toBe(42);

    fireEvent.click(screen.getByRole("button", { name: "Cancel Qwen3" }));

    expect(mocks.cancelDownload).toHaveBeenCalledWith("soniqo-qwen3-small");
    expect(mocks.markDownloadCancelled).toHaveBeenCalledWith(
      "soniqo-qwen3-small",
    );
    expect(screen.getByTestId("queued").textContent).toBe("");
    expect(usePendingSttSelection.getState().selection).toBeNull();
    expect(
      usePendingSttSelection.getState().resumableProgress["soniqo-qwen3-small"],
    ).toBe(42);
  });
});
