import { t } from "@lingui/core/macro";

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

export function clampDownloadProgress(progress: number): number {
  if (!Number.isFinite(progress)) {
    return 0;
  }
  return Math.max(0, Math.min(100, progress));
}

export function formatDownloadBytes(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (safeBytes >= GB) {
    const value = safeBytes / GB;
    return `${value.toLocaleString("en-US", {
      maximumFractionDigits: value >= 10 ? 0 : 1,
    })} GB`;
  }
  if (safeBytes >= MB) {
    const value = safeBytes / MB;
    return `${value.toLocaleString("en-US", {
      maximumFractionDigits: value >= 10 ? 0 : 1,
    })} MB`;
  }
  if (safeBytes >= KB) {
    return `${Math.round(safeBytes / KB)} KB`;
  }
  return `${Math.round(safeBytes)} B`;
}

export function formatDownloadedOfTotal(
  progress: number,
  totalSizeBytes?: number | null,
): string | null {
  if (!totalSizeBytes || totalSizeBytes <= 0) {
    return null;
  }

  const clamped = clampDownloadProgress(progress);
  const downloadedBytes = Math.round((clamped / 100) * totalSizeBytes);
  const downloaded =
    downloadedBytes === 0 ? "0 MB" : formatDownloadBytes(downloadedBytes);
  const total = formatDownloadBytes(totalSizeBytes);
  return t`Downloaded ${downloaded} / ${total}`;
}

export function mergeResumedProgress(
  incomingProgress: number,
  previousProgress?: number,
): number {
  const clampedIncoming = clampDownloadProgress(incomingProgress);
  const clampedPrevious =
    previousProgress !== undefined
      ? clampDownloadProgress(previousProgress)
      : 0;

  // When resuming a download, the backend briefly emits 0 before scanning
  // existing .part files on disk. Keep the previous progress until real
  // progress arrives so the UI does not jump back to zero.
  if (clampedIncoming === 0 && clampedPrevious > 0) {
    return clampedPrevious;
  }

  return clampedIncoming;
}
