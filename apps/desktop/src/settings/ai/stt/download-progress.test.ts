import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";

import {
  formatDownloadBytes,
  formatDownloadedOfTotal,
  mergeResumedProgress,
} from "./download-progress";

import { messages as zhMessages } from "~/i18n/locales/zh/messages";

const QWEN3_SMALL_SIZE_BYTES = 708_236_945;

describe("download progress helpers", () => {
  afterEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  it("formats Qwen3 Small downloaded and total size in Chinese", () => {
    i18n.load("zh", zhMessages);
    i18n.activate("zh");

    expect(formatDownloadBytes(QWEN3_SMALL_SIZE_BYTES)).toBe("675 MB");
    expect(formatDownloadedOfTotal(0, QWEN3_SMALL_SIZE_BYTES)).toBe(
      "已下载 0 MB / 675 MB",
    );
    expect(formatDownloadedOfTotal(50, QWEN3_SMALL_SIZE_BYTES)).toBe(
      "已下载 338 MB / 675 MB",
    );
    expect(formatDownloadedOfTotal(100, QWEN3_SMALL_SIZE_BYTES)).toBe(
      "已下载 675 MB / 675 MB",
    );
    expect(formatDownloadedOfTotal(50, null)).toBeNull();
  });

  it("keeps previous progress instead of resetting to zero on resume", () => {
    expect(mergeResumedProgress(0, 42)).toBe(42);
    expect(mergeResumedProgress(48, 42)).toBe(48);
    expect(mergeResumedProgress(0, undefined)).toBe(0);
    expect(mergeResumedProgress(120, 10)).toBe(100);
  });
});
