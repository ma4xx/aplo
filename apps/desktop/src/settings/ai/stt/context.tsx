import { t } from "@lingui/core/macro";
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";

import {
  commands as localSttCommands,
  type LocalModel,
} from "@anlg/plugin-local-stt";
import { toast } from "@anlg/ui/components/ui/toast";

import { formatModelDownloadError } from "./download-error";
import { syncDownloadSourceToBackend } from "./download-source";

import { useBillingAccess } from "~/auth/billing-context";
import { useNotifications } from "~/contexts/notifications";
import { useConfigValue } from "~/shared/config";
import { usePendingSttSelection } from "~/store/zustand/pending-stt-selection";

type SttSettingsContextType = {
  accordionValue: string;
  setAccordionValue: (value: string) => void;
  startDownload: (model: LocalModel, provider: string) => void;
  cancelDownload: (model: LocalModel) => void;
  queuedDownloads: LocalModel[];
  startTrial: () => void;
};

const SttSettingsContext = createContext<SttSettingsContextType | null>(null);

const DOWNLOAD_PROGRESS_GRACE_MS = 10_000;

export function SttSettingsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [accordionValue, setAccordionValue] = useState<string>("");
  const { upgradeToPro } = useBillingAccess();
  const { markDownloadCancelled } = useNotifications();
  const downloadSource = useConfigValue("local_stt_download_source");
  const downloadSourceRef = useRef(downloadSource);
  downloadSourceRef.current = downloadSource;

  const [queuedDownloads, setQueuedDownloads] = useState<LocalModel[]>([]);
  const queuedDownloadsRef = useRef<Set<LocalModel>>(new Set());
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
    (model: LocalModel, provider: string) => {
      if (queuedDownloadsRef.current.has(model)) {
        return;
      }

      clearGraceTimer(model);
      queuedDownloadsRef.current.add(model);
      setQueuedDownloads([...queuedDownloadsRef.current]);
      const selection = { provider, model };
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

  const startTrial = useCallback(() => {
    upgradeToPro();
  }, [upgradeToPro]);

  return (
    <SttSettingsContext.Provider
      value={{
        accordionValue,
        setAccordionValue,
        startDownload,
        cancelDownload,
        queuedDownloads,
        startTrial,
      }}
    >
      {children}
    </SttSettingsContext.Provider>
  );
}

export function useSttSettings() {
  const context = useContext(SttSettingsContext);
  if (!context) {
    throw new Error("useSttSettings must be used within SttSettingsProvider");
  }
  return context;
}
