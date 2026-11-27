import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";

import {
  DOWNLOAD_ERROR_PREFIX_DISK_WRITE,
  DOWNLOAD_ERROR_PREFIX_NETWORK,
  DOWNLOAD_ERROR_PREFIX_TIMEOUT,
  DOWNLOAD_ERROR_PREFIX_VERIFICATION,
  formatModelDownloadError,
  isVerificationDownloadError,
} from "./download-error";

import { messages as zhMessages } from "~/i18n/locales/zh/messages";

describe("formatModelDownloadError", () => {
  afterEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  it("maps known download error prefixes to Chinese user-facing messages", () => {
    i18n.load("zh", zhMessages);
    i18n.activate("zh");

    expect(
      formatModelDownloadError(
        `${DOWNLOAD_ERROR_PREFIX_NETWORK}The Internet connection appears to be offline.`,
      ),
    ).toBe("网络连接失败，请检查网络后重试。可以在“高级”里换一个下载来源。");

    expect(
      formatModelDownloadError(
        `${DOWNLOAD_ERROR_PREFIX_TIMEOUT}Download stalled for model: no progress in 60s`,
      ),
    ).toBe(
      "下载超时，网络较慢或来源不可用。可以重试，或在“高级”里换一个下载来源。",
    );

    expect(
      formatModelDownloadError(
        `${DOWNLOAD_ERROR_PREFIX_VERIFICATION}SHA-256 mismatch for model.safetensors`,
      ),
    ).toBe("下载的文件校验没通过，已丢弃。请重试。");

    expect(
      formatModelDownloadError(
        `${DOWNLOAD_ERROR_PREFIX_DISK_WRITE}No space left on device (ENOSPC)`,
      ),
    ).toBe("写入磁盘失败，请检查剩余空间后重试。");
  });

  it("returns unknown errors verbatim", () => {
    i18n.load("zh", zhMessages);
    i18n.activate("zh");

    expect(
      formatModelDownloadError(
        "Downloaded Soniqo Qwen3 files are incomplete.",
      ),
    ).toBe("Downloaded Soniqo Qwen3 files are incomplete.");
  });

  it("detects verification failures for resume state cleanup", () => {
    expect(
      isVerificationDownloadError(
        `${DOWNLOAD_ERROR_PREFIX_VERIFICATION}Checksum mismatch`,
      ),
    ).toBe(true);
    expect(
      isVerificationDownloadError(
        `${DOWNLOAD_ERROR_PREFIX_NETWORK}Offline`,
      ),
    ).toBe(false);
  });
});
