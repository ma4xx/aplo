import { commands as localSttCommands } from "@anlg/plugin-local-stt";

export const DEFAULT_DOWNLOAD_SOURCE = "modelscope" as const;
export const HUGGINGFACE_DOWNLOAD_SOURCE = "huggingface" as const;

export type DownloadSourcePreset = "modelscope" | "huggingface" | "custom";

export type CustomDownloadSourceValidationResult =
  | { valid: true; normalized: string }
  | { valid: false; reason: "empty" | "invalid_scheme" | "invalid_url" };

export function validateCustomDownloadSourceUrl(
  raw: string,
): CustomDownloadSourceValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, reason: "empty" };
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return { valid: false, reason: "invalid_scheme" };
  }

  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      !parsed.hostname
    ) {
      return { valid: false, reason: "invalid_url" };
    }
  } catch {
    return { valid: false, reason: "invalid_url" };
  }

  const normalized = trimmed.replace(/\/+$/, "");
  return { valid: true, normalized };
}

export function parseDownloadSource(value?: string | null): {
  preset: DownloadSourcePreset;
  customUrl: string;
} {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === DEFAULT_DOWNLOAD_SOURCE) {
    return { preset: "modelscope", customUrl: "" };
  }

  if (trimmed.toLowerCase() === HUGGINGFACE_DOWNLOAD_SOURCE) {
    return { preset: "huggingface", customUrl: "" };
  }

  const validated = validateCustomDownloadSourceUrl(trimmed);
  if (validated.valid) {
    return { preset: "custom", customUrl: validated.normalized };
  }

  return { preset: "modelscope", customUrl: "" };
}

export function resolveBackendDownloadSource(value?: string | null): string {
  const parsed = parseDownloadSource(value);
  if (parsed.preset === "huggingface") {
    return HUGGINGFACE_DOWNLOAD_SOURCE;
  }
  if (parsed.preset === "custom" && parsed.customUrl) {
    return parsed.customUrl;
  }
  return DEFAULT_DOWNLOAD_SOURCE;
}

export async function syncDownloadSourceToBackend(
  value?: string | null,
): Promise<void> {
  const source = resolveBackendDownloadSource(value);
  if (typeof localSttCommands.setDownloadSource !== "function") {
    return;
  }
  const result = await localSttCommands.setDownloadSource(source);
  if (result.status === "error") {
    console.warn("[local-stt] failed to sync download source:", result.error);
  }
}
