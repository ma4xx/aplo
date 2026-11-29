import { t } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import {
  commands as localSttCommands,
  type LocalModel,
} from "@anlg/plugin-local-stt";
import { toast } from "@anlg/ui/components/ui/toast";

import { formatModelDownloadError } from "./download-error";
import {
  clampDownloadProgress,
  formatDownloadedOfTotal,
} from "./download-progress";
import { syncDownloadSourceToBackend } from "./download-source";

import { useNotifications } from "~/contexts/notifications";
import { useConfigValue } from "~/shared/config";
import {
  type PendingSttSelection,
  usePendingSttSelection,
} from "~/store/zustand/pending-stt-selection";
import { localSttQueries } from "~/stt/useLocalSttModel";

export const RECOMMENDED_LOCAL_STT_PROVIDER = "soniqo" as const;
export const RECOMMENDED_LOCAL_STT_MODEL = "soniqo-qwen3-small" as const;
export const QWEN3_SMALL_SIZE_BYTES = 708_236_945;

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

const DOWNLOAD_PROGRESS_GRACE_MS = 10_000;

export type StartLocalSttDownloadOptions = {
  onlyIfUnconfigured?: boolean;
};

export function useLocalSttDownload() {
  const { markDownloadCancelled } = useNotifications();
  const downloadSource = useConfigValue("local_stt_download_source");
  const downloadSourceRef = useRef(downloadSource);
  downloadSourceRef.current = downloadSource;

  const [queuedDownloads, setQueuedDownloads] = useState<LocalModel[]>(() => [
    ...usePendingSttSelection.getState().queuedDownloads,
  ]);
  const queuedDownloadsRef = useRef<Set<LocalModel>>(
    new Set(usePendingSttSelection.getState().queuedDownloads),
  );
  const graceTimersRef = useRef<
    Map<LocalModel, ReturnType<typeof setTimeout>>
  >(new Map());

  const clearGraceTimer = useCallback((model: LocalModel) => {
    const timer = graceTimersRef.current.get(model);
    if (timer !== undefined) {
      clearTimeout(timer);
      graceTimersRef.current.delete(model);
    }
  }, []);

  const dequeue = useCallback(
    (model: LocalModel) => {
      clearGraceTimer(model);
      queuedDownloadsRef.current.delete(model);
      setQueuedDownloads([...queuedDownloadsRef.current]);
    },
    [clearGraceTimer],
  );

  const startDownload = useCallback(
    (
      model: LocalModel,
      provider: string,
      options?: StartLocalSttDownloadOptions,
    ) => {
      if (
        queuedDownloadsRef.current.has(model) ||
        usePendingSttSelection.getState().queuedDownloads.includes(model)
      ) {
        return;
      }

      clearGraceTimer(model);
      queuedDownloadsRef.current.add(model);
      setQueuedDownloads([...queuedDownloadsRef.current]);
      const selection: PendingSttSelection = options?.onlyIfUnconfigured
        ? { provider, model, onlyIfUnconfigured: true }
        : { provider, model };
      usePendingSttSelection.setState((state) => {
        const nextErrors = { ...state.downloadErrors };
        delete nextErrors[model];
        return {
          selection,
          queuedDownloads: [
            ...state.queuedDownloads.filter((queued) => queued !== model),
            model,
          ],
          cancelledDownloads: state.cancelledDownloads.filter(
            (cancelled) => cancelled !== model,
          ),
          downloadErrors: nextErrors,
        };
      });
      const clearPendingSelection = () => {
        usePendingSttSelection.setState((state) => ({
          queuedDownloads: state.queuedDownloads.filter(
            (queued) => queued !== model,
          ),
        }));
        if (usePendingSttSelection.getState().selection === selection) {
          usePendingSttSelection.setState({ selection: null });
        }
      };

      void (async () => {
        try {
          await syncDownloadSourceToBackend(downloadSourceRef.current);
        } catch (error) {
          console.warn("[local-stt] failed to sync download source:", error);
        }

        const result = await localSttCommands.downloadModel(model);
        if (result.status === "error") {
          const friendlyError = formatModelDownloadError(result.error);
          toast.error(t`Model download couldn’t start`, {
            description: friendlyError,
          });
          usePendingSttSelection.setState((state) => ({
            downloadErrors: {
              ...state.downloadErrors,
              [model]: friendlyError,
            },
          }));
          dequeue(model);
          clearPendingSelection();
          return;
        }

        // The command resolves when the download starts, not when it finishes.
        // Keep the queue entry until progress events take over the row state,
        // so the gap cannot accept another click.
        const timer = setTimeout(
          () => dequeue(model),
          DOWNLOAD_PROGRESS_GRACE_MS,
        );
        graceTimersRef.current.set(model, timer);
      })().catch((error) => {
        const rawError = error instanceof Error ? error.message : String(error);
        const friendlyError = formatModelDownloadError(rawError);
        toast.error(t`Model download couldn’t start`, {
          description: friendlyError,
        });
        usePendingSttSelection.setState((state) => ({
          downloadErrors: {
            ...state.downloadErrors,
            [model]: friendlyError,
          },
        }));
        dequeue(model);
        clearPendingSelection();
      });
    },
    [clearGraceTimer, dequeue],
  );

  const cancelDownload = useCallback(
    (model: LocalModel) => {
      dequeue(model);
      markDownloadCancelled(model);
      usePendingSttSelection.setState((state) => ({
        selection:
          state.selection?.model === model ? null : state.selection,
        queuedDownloads: state.queuedDownloads.filter(
          (queued) => queued !== model,
        ),
        cancelledDownloads: state.cancelledDownloads.includes(model)
          ? state.cancelledDownloads
          : [...state.cancelledDownloads, model],
      }));

      if (typeof localSttCommands.cancelDownload === "function") {
        void localSttCommands.cancelDownload(model).catch((error) => {
          console.error("[local-stt] failed to cancel download:", error);
        });
      }
    },
    [dequeue, markDownloadCancelled],
  );

  return {
    startDownload,
    cancelDownload,
    queuedDownloads,
  };
}

export function useLocalModelDownloadState(
  model: LocalModel,
  totalSizeBytes?: number | null,
) {
  const { activeDownloads } = useNotifications();
  const queuedDownloads = usePendingSttSelection(
    (state) => state.queuedDownloads,
  );
  const resumableProgress = usePendingSttSelection(
    (state) => state.resumableProgress[model],
  );
  const errorMessage = usePendingSttSelection(
    (state) => state.downloadErrors[model],
  );
  const downloadedQuery = useQuery(localSttQueries.isDownloaded(model));
  const active = activeDownloads.find((item) => item.model === model);
  const isDownloading = !!active || queuedDownloads.includes(model);
  const progress = clampDownloadProgress(
    active?.progress ?? resumableProgress ?? 0,
  );
  const downloadedOfTotal = formatDownloadedOfTotal(progress, totalSizeBytes);

  return {
    isDownloaded: downloadedQuery.data === true,
    isDownloadedLoading: downloadedQuery.isLoading,
    isDownloading,
    isStarting: active?.isStarting ?? (isDownloading && !active),
    progress,
    resumableProgress: resumableProgress ?? 0,
    downloadedOfTotal,
    errorMessage,
  };
}
