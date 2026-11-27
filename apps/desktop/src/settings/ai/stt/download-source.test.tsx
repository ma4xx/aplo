import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setDownloadSource: vi.fn(),
  setSettingValues: vi.fn(),
  storedSource: "modelscope",
}));

vi.mock("@anlg/plugin-local-stt", () => ({
  commands: {
    setDownloadSource: mocks.setDownloadSource,
  },
}));

vi.mock("~/settings/queries", () => ({
  useSetSettingValues: () => mocks.setSettingValues,
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: () => mocks.storedSource,
}));

import {
  DEFAULT_DOWNLOAD_SOURCE,
  HUGGINGFACE_DOWNLOAD_SOURCE,
  parseDownloadSource,
  resolveBackendDownloadSource,
  syncDownloadSourceToBackend,
  validateCustomDownloadSourceUrl,
} from "./download-source";
import { SttAdvancedSettings } from "./download-source-section";

describe("download source validation and parsing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.storedSource = "modelscope";
    mocks.setDownloadSource.mockResolvedValue({ status: "ok", data: null });
  });

  afterEach(cleanup);

  it("validates custom download source URLs", () => {
    expect(
      validateCustomDownloadSourceUrl("https://hf-mirror.com///"),
    ).toEqual({
      valid: true,
      normalized: "https://hf-mirror.com",
    });
    expect(
      validateCustomDownloadSourceUrl("http://127.0.0.1:8080/mirror/"),
    ).toEqual({
      valid: true,
      normalized: "http://127.0.0.1:8080/mirror",
    });
    expect(validateCustomDownloadSourceUrl("   ")).toEqual({
      valid: false,
      reason: "empty",
    });
    expect(validateCustomDownloadSourceUrl("hf-mirror.com")).toEqual({
      valid: false,
      reason: "invalid_scheme",
    });
    expect(validateCustomDownloadSourceUrl("ftp://hf-mirror.com")).toEqual({
      valid: false,
      reason: "invalid_scheme",
    });
    expect(validateCustomDownloadSourceUrl("https://")).toEqual({
      valid: false,
      reason: "invalid_url",
    });
  });

  it("parses and resolves stored source values with modelscope as default", () => {
    expect(parseDownloadSource(undefined)).toEqual({
      preset: "modelscope",
      customUrl: "",
    });
    expect(parseDownloadSource("huggingface")).toEqual({
      preset: "huggingface",
      customUrl: "",
    });
    expect(parseDownloadSource("https://mirror.example.com/")).toEqual({
      preset: "custom",
      customUrl: "https://mirror.example.com",
    });
    expect(resolveBackendDownloadSource("invalid-source")).toBe(
      DEFAULT_DOWNLOAD_SOURCE,
    );
    expect(resolveBackendDownloadSource("https://mirror.example.com/")).toBe(
      "https://mirror.example.com",
    );
  });

  it("syncs resolved source to the local-stt backend", async () => {
    await syncDownloadSourceToBackend("https://mirror.example.com/");
    expect(mocks.setDownloadSource).toHaveBeenCalledWith(
      "https://mirror.example.com",
    );

    await syncDownloadSourceToBackend("");
    expect(mocks.setDownloadSource).toHaveBeenCalledWith(
      DEFAULT_DOWNLOAD_SOURCE,
    );
  });

  it("lets users choose preset and validated custom download sources in Advanced settings", () => {
    render(<SttAdvancedSettings />);

    fireEvent.click(screen.getByText("Advanced"));

    const modelScopeRadio = screen.getByLabelText(
      "ModelScope (Recommended in China, default)",
    ) as HTMLInputElement;
    const hfRadio = screen.getByLabelText(
      "Hugging Face Official",
    ) as HTMLInputElement;
    const customRadio = screen.getByLabelText("Custom URL") as HTMLInputElement;

    expect(modelScopeRadio.checked).toBe(true);

    fireEvent.click(hfRadio);
    expect(mocks.setSettingValues).toHaveBeenCalledWith({
      local_stt_download_source: HUGGINGFACE_DOWNLOAD_SOURCE,
    });

    mocks.setSettingValues.mockClear();
    fireEvent.click(customRadio);

    const input = screen.getByRole("textbox", { name: "Custom URL" });
    expect(
      screen.getByText(
        "Must be compatible with the Hugging Face path layout, i.e. /<repo>/resolve/main/<file>",
      ),
    ).toBeTruthy();

    fireEvent.change(input, { target: { value: "mirror.example.com" } });
    expect(screen.getByRole("alert").textContent).toBe(
      "URL must start with http:// or https://",
    );
    expect(mocks.setSettingValues).not.toHaveBeenCalled();

    fireEvent.change(input, {
      target: { value: "https://mirror.example.com/" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.setSettingValues).toHaveBeenCalledWith({
      local_stt_download_source: "https://mirror.example.com",
    });
  });
});
