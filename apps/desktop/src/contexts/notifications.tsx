import { t } from "@lingui/core/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  commands as localSttCommands,
  events as localSttEvents,
  type ServerStatus,
  type LocalModel,
} from "@anlg/plugin-local-stt";
import { toast } from "@anlg/ui/components/ui/toast";
import { useMountEffect } from "@anlg/ui/hooks/use-mount-effect";

import {
  formatModelDownloadError,
  isVerificationDownloadError,
} from "~/settings/ai/stt/download-error";
import { mergeResumedProgress } from "~/settings/ai/stt/download-progress";
import { setDownloadedSttSelection } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import type { DownloadProgress } from "~/sidebar/toast/types";
import { usePendingSttSelection } from "~/store/zustand/pending-stt-selection";
import { useTabs } from "~/store/zustand/tabs";
import { isConfiguredSttModel, isOnDeviceSttModel } from "~/stt/capabilities";
import { localSttQueries } from "~/stt/useLocalSttModel";

interface NotificationState {
  hasActiveBanner: boolean;
  hasActiveEnhancement: boolean;
  hasActiveDownload: boolean;
  downloadingModel: string | null;
  activeDownloads: DownloadProgress[];
  markDownloadCancelled: (model: LocalModel) => void;
  notificationCount: number;
  shouldShowBadge: boolean;
  localSttStatus: ServerStatus | null;
  isLocalSttModel: boolean;
}

const NotificationContext = createContext<NotificationState | null>(null);

const MODEL_DISPLAY_NAMES: Partial<Record<LocalModel, string>> = {
  "apple-speech": "Apple Speech",
  "soniqo-parakeet-streaming": "Soniqo Parakeet Streaming",
  "soniqo-parakeet-batch": "Soniqo Parakeet Batch",
  "soniqo-omnilingual": "Omnilingual ASR",
  "soniqo-qwen3-small": "Qwen3 ASR 0.6B",
  "am-parakeet-v2": "Parakeet v2",
  "am-parakeet-v3": "Parakeet v3",
  "am-whisper-large-v3": "Whisper Large v3",
  QuantizedTinyEn: "Whisper Tiny (English)",
  QuantizedSmallEn: "Whisper Small (English)",
};

export function NotificationProvider({ children }: { children: ReactNode }) {
  const existingContext = useContext(NotificationContext);
  if (existingContext) {
    return <>{children}</>;
  }

  return <NotificationProviderInner>{children}</NotificationProviderInner>;
}

function NotificationProviderInner({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const queuedDownloads = usePendingSttSelection(
    (state) => state.queuedDownloads,
  );
  const resumableProgress = usePendingSttSelection(
    (state) => state.resumableProgress,
  );
  const {
    current_stt_provider,
    current_stt_model,
    current_llm_provider,
    current_llm_model,
  } = useConfigValues([
    "current_stt_provider",
    "current_stt_model",
    "current_llm_provider",
    "current_llm_model",
  ] as const);

  const hasConfigBanner =
    !isConfiguredSttModel(current_stt_provider, current_stt_model) ||
    !current_llm_provider ||
    !current_llm_model;

  const sttModel = isOnDeviceSttModel(current_stt_provider, current_stt_model)
    ? current_stt_model
    : null;
  const isLocalSttModel = !!sttModel;

  const localSttQuery = useQuery({
    enabled: isLocalSttModel,
    queryKey: ["local-stt-status", sttModel],
    refetchInterval: (query) => (query.state.data === "loading" ? 1000 : false),
    queryFn: async () => {
      if (!sttModel) return null;

      const serverResult = await localSttCommands.getServerForModel(sttModel);
      if (serverResult.status !== "ok") return null;

      return serverResult.data?.status ?? null;
    },
  });

  const localSttStatus = isLocalSttModel ? (localSttQuery.data ?? null) : null;

  const [activeDownloads, setActiveDownloads] = useState<
    Map<LocalModel, number>
  >(new Map());
  const activeDownloadsRef = useRef<Map<LocalModel, number>>(activeDownloads);
  activeDownloadsRef.current = activeDownloads;

  const markDownloadCancelled = useCallback((model: LocalModel) => {
    setActiveDownloads((prev) => {
      if (!prev.has(model)) {
        return prev;
      }
      const next = new Map(prev);
      next.delete(model);
      activeDownloadsRef.current = next;
      return next;
    });
  }, []);

  useMountEffect(() => {
    const unlisten = localSttEvents.downloadProgressPayload.listen((event) => {
      const { model: eventModel, status } = event.payload;
      const isFailed = typeof status === "object" && "failed" in status;
      const isDownloading =
        typeof status === "object" && "downloading" in status;
      const storeState = usePendingSttSelection.getState();

      // Ignore late progress ticks that were already in flight when the user
      // cancelled a download; starting a new download clears this marker.
      if (isDownloading && storeState.cancelledDownloads.includes(eventModel)) {
        return;
      }

      const modelName = MODEL_DISPLAY_NAMES[eventModel] ?? eventModel;
      usePendingSttSelection.setState((state) => ({
        queuedDownloads: state.queuedDownloads.filter(
          (model) => model !== eventModel,
        ),
      }));
      if (status === "completed") {
        queryClient.setQueryData(
          localSttQueries.isDownloaded(eventModel).queryKey,
          { status: "ok", data: true },
        );
        usePendingSttSelection.setState((state) => {
          const nextResumable = { ...state.resumableProgress };
          delete nextResumable[eventModel];
          const nextErrors = { ...state.downloadErrors };
          delete nextErrors[eventModel];
          return {
            resumableProgress: nextResumable,
            downloadErrors: nextErrors,
            cancelledDownloads: state.cancelledDownloads.filter(
              (model) => model !== eventModel,
            ),
          };
        });
        toast.success(t`Model downloaded`, { description: modelName });
      }
      const pendingSelection = usePendingSttSelection.getState().selection;
      if (pendingSelection?.model === eventModel) {
        const clearPendingSelection = () => {
          if (
            usePendingSttSelection.getState().selection === pendingSelection
          ) {
            usePendingSttSelection.setState({ selection: null });
          }
        };
        if (isFailed) {
          clearPendingSelection();
        } else if (status === "completed") {
          void setDownloadedSttSelection(pendingSelection).then(
            clearPendingSelection,
            (error) => {
              clearPendingSelection();
              console.error(
                "[settings] failed to select downloaded model",
                error,
              );
            },
          );
        }
      }

      if (isFailed) {
        const friendlyError = formatModelDownloadError(status.failed);
        usePendingSttSelection.setState((state) => {
          const nextResumable = { ...state.resumableProgress };
          if (isVerificationDownloadError(status.failed)) {
            delete nextResumable[eventModel];
          }
          return {
            resumableProgress: nextResumable,
            downloadErrors: {
              ...state.downloadErrors,
              [eventModel]: friendlyError,
            },
          };
        });
        toast.error(t`Couldn’t download ${modelName}`, {
          description: friendlyError,
        });
      }

      let nextDownloadingProgress: number | null = null;
      if (isDownloading) {
        const previousProgress =
          activeDownloadsRef.current.get(eventModel) ??
          usePendingSttSelection.getState().resumableProgress[eventModel];
        nextDownloadingProgress = mergeResumedProgress(
          status.downloading,
          previousProgress,
        );
        usePendingSttSelection.setState((state) => {
          const nextErrors = { ...state.downloadErrors };
          delete nextErrors[eventModel];
          return {
            resumableProgress:
              nextDownloadingProgress! > 0
                ? {
                    ...state.resumableProgress,
                    [eventModel]: nextDownloadingProgress!,
                  }
                : state.resumableProgress,
            downloadErrors: nextErrors,
          };
        });
      }

      setActiveDownloads((prev) => {
        const next = new Map(prev);
        if (isFailed || status === "completed") {
          next.delete(eventModel);
        } else if (nextDownloadingProgress !== null) {
          next.set(eventModel, nextDownloadingProgress);
        }
        activeDownloadsRef.current = next;
        return next;
      });
    });

    return () => {
      void unlisten.then((fn) => fn());
    };
  });

  const hasActiveEnhancement = false;

  const currentTab = useTabs(
    (state: {
      currentTab: ReturnType<typeof useTabs.getState>["currentTab"];
    }) => state.currentTab,
  );
  const isAiTab =
    currentTab?.type === "settings" &&
    ["transcription", "intelligence"].includes(currentTab.state?.tab ?? "");

  const value = useMemo<NotificationState>(() => {
    const hasActiveBanner = hasConfigBanner && !isAiTab;
    const hasActiveDownload =
      activeDownloads.size > 0 || queuedDownloads.length > 0;

    const downloadsArray: DownloadProgress[] = Array.from(
      activeDownloads.entries(),
    ).map(([model, progress]) => ({
      model,
      displayName: MODEL_DISPLAY_NAMES[model] ?? model,
      progress,
    }));
    for (const model of queuedDownloads) {
      if (!activeDownloads.has(model)) {
        const resumed = resumableProgress[model];
        downloadsArray.push({
          model,
          displayName: MODEL_DISPLAY_NAMES[model] ?? model,
          progress: resumed ?? 0,
          isStarting: true,
        });
      }
    }

    const firstDownload = downloadsArray[0];
    const downloadingModel = firstDownload?.displayName ?? null;

    const notificationCount =
      (hasActiveBanner ? 1 : 0) +
      (hasActiveEnhancement ? 1 : 0) +
      (hasActiveDownload ? 1 : 0);

    return {
      hasActiveBanner,
      hasActiveEnhancement,
      hasActiveDownload,
      downloadingModel,
      activeDownloads: downloadsArray,
      markDownloadCancelled,
      notificationCount,
      shouldShowBadge: notificationCount > 0,
      localSttStatus,
      isLocalSttModel,
    };
  }, [
    hasConfigBanner,
    hasActiveEnhancement,
    activeDownloads,
    queuedDownloads,
    resumableProgress,
    markDownloadCancelled,
    isAiTab,
    localSttStatus,
    isLocalSttModel,
  ]);

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}

const DEFAULT_NOTIFICATION_STATE: NotificationState = {
  hasActiveBanner: false,
  hasActiveEnhancement: false,
  hasActiveDownload: false,
  downloadingModel: null,
  activeDownloads: [],
  markDownloadCancelled: () => {},
  notificationCount: 0,
  shouldShowBadge: false,
  localSttStatus: null,
  isLocalSttModel: false,
};

export function useNotifications() {
  const context = useContext(NotificationContext);
  return context ?? DEFAULT_NOTIFICATION_STATE;
}
