import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { platform, version as osVersion } from "@tauri-apps/plugin-os";

import { CheckCircle, CircleNotch } from "@anlg/ui/components/icons";

import { OnboardingButton } from "./shared";

import { formatModelSize, displayModelLabel } from "~/settings/ai/stt/shared";
import {
  QWEN3_SMALL_SIZE_BYTES,
  RECOMMENDED_LOCAL_STT_MODEL,
  RECOMMENDED_LOCAL_STT_PROVIDER,
  useLocalModelDownloadState,
  useLocalSttDownload,
} from "~/settings/ai/stt/use-local-stt-download";
import { setSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import { isConfiguredSttModel } from "~/stt/capabilities";
import { localSttQueries } from "~/stt/useLocalSttModel";

export function isMacOs15OrNewer(
  currentPlatform: string,
  currentVersion: string,
): boolean {
  if (currentPlatform !== "macos") {
    return false;
  }

  const match = /^(\d+)/.exec(currentVersion.trim());
  if (!match) {
    return false;
  }

  const major = Number(match[1]);
  return Number.isFinite(major) && major >= 15;
}

function getSafeOsVersion(): string {
  try {
    return typeof osVersion === "function" ? osVersion() : "";
  } catch {
    return "";
  }
}

export function TranscriptionSection({
  onContinue,
  onSkip,
}: {
  onContinue: () => void;
  onSkip: () => void;
}) {
  const currentPlatform = platform();
  const currentVersion = getSafeOsVersion();
  const meetsMacOsRequirement = isMacOs15OrNewer(
    currentPlatform,
    currentVersion,
  );

  const supportedModelsQuery = useQuery({
    ...localSttQueries.supportedModels(),
    enabled: meetsMacOsRequirement,
  });

  const qwenModel = supportedModelsQuery.data?.find(
    (model) => model.key === RECOMMENDED_LOCAL_STT_MODEL,
  );
  const sizeBytes = qwenModel?.size_bytes ?? QWEN3_SMALL_SIZE_BYTES;
  const modelLabel = displayModelLabel(
    RECOMMENDED_LOCAL_STT_MODEL,
    qwenModel?.display_name,
  );
  const sizeLabel = formatModelSize(sizeBytes);

  const { startDownload, cancelDownload } = useLocalSttDownload();
  const downloadState = useLocalModelDownloadState(
    RECOMMENDED_LOCAL_STT_MODEL,
    sizeBytes,
  );
  const { current_stt_provider, current_stt_model } = useConfigValues([
    "current_stt_provider",
    "current_stt_model",
  ] as const);
  const hasConfiguredStt = isConfiguredSttModel(
    current_stt_provider,
    current_stt_model,
  );

  const handleDownload = () => {
    startDownload(RECOMMENDED_LOCAL_STT_MODEL, RECOMMENDED_LOCAL_STT_PROVIDER, {
      onlyIfUnconfigured: true,
    });
  };

  const handleContinueReady = () => {
    if (!hasConfiguredStt) {
      void setSettingValues({
        current_stt_provider: RECOMMENDED_LOCAL_STT_PROVIDER,
        current_stt_model: RECOMMENDED_LOCAL_STT_MODEL,
      }).catch((error) => {
        console.error("[onboarding] failed to select local STT model:", error);
      });
    }
    onContinue();
  };

  const isCheckingModels =
    meetsMacOsRequirement && supportedModelsQuery.isLoading;
  const isLocalModelAvailable = meetsMacOsRequirement && Boolean(qwenModel);

  if (isCheckingModels) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 text-sm">
        <CircleNotch className="size-4 animate-spin" />
        <span>
          <Trans>Checking available on-device models…</Trans>
        </span>
      </div>
    );
  }

  if (!isLocalModelAvailable) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p className="text-muted-foreground text-sm">
          {!meetsMacOsRequirement ? (
            <Trans>
              On-device transcription with Qwen3 ASR 0.6B requires macOS 15 or
              newer. You can use a cloud transcription service and configure it
              in Settings later.
            </Trans>
          ) : (
            <Trans>
              On-device transcription with Qwen3 ASR 0.6B is not available on
              this device. You can use a cloud transcription service and
              configure it in Settings later.
            </Trans>
          )}
        </p>
        <OnboardingButton variant="secondary" onClick={onSkip}>
          <Trans>Use cloud service, set up later</Trans>
        </OnboardingButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="border-border bg-card/70 flex flex-col gap-3 rounded-xl border p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-foreground text-sm font-semibold">
                {modelLabel}
              </span>
              <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[11px] font-medium">
                <Trans>Recommended</Trans>
              </span>
              {sizeLabel ? (
                <span className="text-muted-foreground font-mono text-xs">
                  {sizeLabel}
                </span>
              ) : null}
            </div>
            <p className="text-muted-foreground text-xs">
              <Trans>
                Runs locally on your Mac with live sentence-by-sentence
                transcription and no API key required.
              </Trans>
            </p>
          </div>
          {downloadState.isDownloaded ? (
            <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-600">
              <CheckCircle className="size-4" />
              <Trans>Ready</Trans>
            </span>
          ) : null}
        </div>

        {!downloadState.isDownloaded &&
        (downloadState.isDownloading || downloadState.progress > 0) ? (
          <div className="flex flex-col gap-1.5">
            <div
              role="progressbar"
              aria-label={modelLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(downloadState.progress)}
              className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
            >
              <div
                className="bg-primary h-full rounded-full transition-[width] duration-200"
                style={{ width: `${Math.round(downloadState.progress)}%` }}
              />
            </div>

            {downloadState.isDownloading ? (
              <p className="text-muted-foreground text-xs">
                {downloadState.downloadedOfTotal ? (
                  downloadState.isStarting && downloadState.progress === 0 ? (
                    <>
                      <Trans>Preparing download…</Trans> ·{" "}
                      {downloadState.downloadedOfTotal}
                    </>
                  ) : (
                    downloadState.downloadedOfTotal
                  )
                ) : (
                  <Trans>Preparing download…</Trans>
                )}
              </p>
            ) : !downloadState.errorMessage && downloadState.progress > 0 ? (
              <p className="text-muted-foreground text-xs">
                <Trans>Download paused</Trans>
                {downloadState.downloadedOfTotal
                  ? ` · ${downloadState.downloadedOfTotal}`
                  : ""}
              </p>
            ) : null}
          </div>
        ) : null}

        {downloadState.errorMessage ? (
          <p role="alert" className="text-destructive text-xs">
            {downloadState.errorMessage}
          </p>
        ) : null}

        {downloadState.isDownloading ? (
          <p className="text-muted-foreground text-xs">
            <Trans>
              Download will continue in the background while you go through the
              next steps.
            </Trans>
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {downloadState.isDownloaded ? (
            <OnboardingButton onClick={handleContinueReady}>
              <Trans>Next</Trans>
            </OnboardingButton>
          ) : downloadState.isDownloading ? (
            <>
              <OnboardingButton onClick={onContinue}>
                <Trans>Next</Trans>
              </OnboardingButton>
              <OnboardingButton
                variant="secondary"
                onClick={() => cancelDownload(RECOMMENDED_LOCAL_STT_MODEL)}
              >
                <Trans>Cancel</Trans>
              </OnboardingButton>
            </>
          ) : (
            <OnboardingButton onClick={handleDownload}>
              {downloadState.errorMessage ? (
                <Trans>Retry</Trans>
              ) : downloadState.resumableProgress > 0 ? (
                <Trans>Continue download</Trans>
              ) : (
                <Trans>Download</Trans>
              )}
            </OnboardingButton>
          )}
        </div>
      </div>

      <OnboardingButton variant="secondary" onClick={onSkip}>
        <Trans>Use cloud service, set up later</Trans>
      </OnboardingButton>
    </div>
  );
}
