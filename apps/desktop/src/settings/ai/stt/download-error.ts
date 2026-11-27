import { t } from "@lingui/core/macro";

export const DOWNLOAD_ERROR_PREFIX_NETWORK = "Network error: ";
export const DOWNLOAD_ERROR_PREFIX_TIMEOUT = "Download timed out: ";
export const DOWNLOAD_ERROR_PREFIX_VERIFICATION = "Verification failed: ";
export const DOWNLOAD_ERROR_PREFIX_DISK_WRITE = "Disk write failed: ";

export function isVerificationDownloadError(error: string): boolean {
  return error.trimStart().startsWith(DOWNLOAD_ERROR_PREFIX_VERIFICATION);
}

export function formatModelDownloadError(rawError: string): string {
  const normalized = rawError.trimStart();

  if (normalized.startsWith(DOWNLOAD_ERROR_PREFIX_NETWORK)) {
    return t`Network connection failed. Check your network and try again. You can switch the download source under "Advanced".`;
  }

  if (normalized.startsWith(DOWNLOAD_ERROR_PREFIX_TIMEOUT)) {
    return t`Download timed out. The network is slow or the source is unavailable. Try again, or switch the download source under "Advanced".`;
  }

  if (normalized.startsWith(DOWNLOAD_ERROR_PREFIX_VERIFICATION)) {
    return t`Downloaded file verification failed and was discarded. Please try again.`;
  }

  if (normalized.startsWith(DOWNLOAD_ERROR_PREFIX_DISK_WRITE)) {
    return t`Failed to write to disk. Check available storage space and try again.`;
  }

  return rawError;
}
