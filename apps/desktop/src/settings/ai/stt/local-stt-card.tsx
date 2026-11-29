import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { platform, version as osVersion } from "@tauri-apps/plugin-os";

import type { SttModelInfo } from "@anlg/plugin-local-stt";
import { Check, CheckCircle } from "@anlg/ui/components/icons";
import { Button } from "@anlg/ui/components/ui/button";
import { useSquircleRef } from "@anlg/ui/hooks/use-squircle";
import { chipSquircle } from "@anlg/ui/lib/squircle";
import { cn } from "@anlg/utils";

import { useSttSettings } from "./context";
import { LocalModelLabel } from "./model-icon";
import { displayModelLabel, formatModelSize } from "./shared";
import {
  isMacOs15OrNewer,
  QWEN3_SMALL_SIZE_BYTES,
  RECOMMENDED_LOCAL_STT_MODEL,
  RECOMMENDED_LOCAL_STT_PROVIDER,
  useLocalModelDownloadState,
} from "./use-local-stt-download";

import { useSetSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import { localSttQueries } from "~/stt/useLocalSttModel";

function getSafeOsVersion(): string {
  try {
    return typeof osVersion === "function" ? osVersion() : "";
  } catch {
    return "";
  }
}

export function LocalSttDownloadCard() {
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

  if (!meetsMacOsRequirement || !qwenModel) {
    return null;
  }

  return <LocalSttDownloadCardContent model={qwenModel} />;
}

function LocalSttDownloadCardContent({ model }: { model: SttModelInfo }) {
  const { startDownload, cancelDownload } = useSttSettings();
  const setSelection = useSetSettingValues();
  const { current_stt_provider, current_stt_model } = useConfigValues([
    "current_stt_provider",
    "current_stt_model",
  ] as const);

  const sizeBytes = model.size_bytes ?? QWEN3_SMALL_SIZE_BYTES;
  const modelLabel = displayModelLabel(
    RECOMMENDED_LOCAL_STT_MODEL,
    model.display_name,
  );
  const sizeLabel = formatModelSize(sizeBytes);
  const downloadState = useLocalModelDownloadState(
    RECOMMENDED_LOCAL_STT_MODEL,
    sizeBytes,
  );

  const isCurrentModel =
    current_stt_provider === RECOMMENDED_LOCAL_STT_PROVIDER &&
    current_stt_model === RECOMMENDED_LOCAL_STT_MODEL;
  const isInterruptedOrFailed =
    !downloadState.isDownloaded &&
    !downloadState.isDownloading &&
    (Boolean(downloadState.errorMessage) ||
      downloadState.resumableProgress > 0);
  const showProgressBar =
    !downloadState.isDownloaded &&
    (downloadState.isDownloading || downloadState.progress > 0);

  const handleDownload = () => {
    startDownload(RECOMMENDED_LOCAL_STT_MODEL, RECOMMENDED_LOCAL_STT_PROVIDER);
  };

  const handleSelectCurrent = () => {
    setSelection({
      current_stt_provider: RECOMMENDED_LOCAL_STT_PROVIDER,
      current_stt_model: RECOMMENDED_LOCAL_STT_MODEL,
    });
  };

  return (
    <section
      data-local-stt-download-card
      className="border-border bg-card flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 className="text-foreground text-sm font-semibold">
          <Trans>On-device transcription</Trans>
        </h3>
        <p className="text-muted-foreground text-xs">
          <Trans>
            Runs on this Mac. No API key needed, and audio never leaves your
            computer.
          </Trans>
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <LocalModelLabel
            model={RECOMMENDED_LOCAL_STT_MODEL}
            label={modelLabel}
            title={modelLabel}
            className="text-sm font-medium"
          />
          {model.supports_realtime ? <LiveBadge /> : null}
          {sizeLabel ? (
            <span className="text-muted-foreground font-mono text-xs">
              {sizeLabel}
            </span>
          ) : null}
          {downloadState.isDownloaded ? (
            <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs font-medium">
              <CheckCircle className="size-3.5 text-emerald-600" />
              <Trans>Downloaded</Trans>
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {downloadState.isDownloaded ? (
            isCurrentModel ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                <Check className="size-3.5" />
                <Trans>In use</Trans>
              </span>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSelectCurrent}
              >
                <Trans>Set as current model</Trans>
              </Button>
            )
          ) : downloadState.isDownloading ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => cancelDownload(RECOMMENDED_LOCAL_STT_MODEL)}
            >
              <Trans>Cancel</Trans>
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={handleDownload}>
              {isInterruptedOrFailed ? (
                <Trans>Continue download</Trans>
              ) : (
                <Trans>Download</Trans>
              )}
            </Button>
          )}
        </div>
      </div>

      {showProgressBar ? (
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
          ) : !downloadState.errorMessage &&
            downloadState.resumableProgress > 0 ? (
            <p className="text-muted-foreground text-xs">
              <Trans>Download paused</Trans>
              {downloadState.downloadedOfTotal
                ? ` · ${downloadState.downloadedOfTotal}`
                : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {!downloadState.isDownloaded &&
      !downloadState.isDownloading &&
      downloadState.errorMessage ? (
        <div className="flex flex-col gap-1">
          <p role="alert" className="text-destructive text-xs">
            {downloadState.errorMessage}
          </p>
          {downloadState.progress > 0 && downloadState.downloadedOfTotal ? (
            <p className="text-muted-foreground text-[11px]">
              {downloadState.downloadedOfTotal}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function LiveBadge() {
  const ref = useSquircleRef<HTMLSpanElement>(undefined, chipSquircle);
  return (
    <span
      ref={ref}
      className={cn([
        "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
        "bg-sky-50 text-sky-700",
      ])}
    >
      <Trans>Live</Trans>
    </span>
  );
}
