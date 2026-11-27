import { createContext, useCallback, useContext, useState } from "react";

import type { LocalModel } from "@anlg/plugin-local-stt";

import {
  type StartLocalSttDownloadOptions,
  useLocalSttDownload,
} from "./use-local-stt-download";

import { useBillingAccess } from "~/auth/billing-context";

type SttSettingsContextType = {
  accordionValue: string;
  setAccordionValue: (value: string) => void;
  startDownload: (
    model: LocalModel,
    provider: string,
    options?: StartLocalSttDownloadOptions,
  ) => void;
  cancelDownload: (model: LocalModel) => void;
  queuedDownloads: LocalModel[];
  startTrial: () => void;
};

const SttSettingsContext = createContext<SttSettingsContextType | null>(null);

export function SttSettingsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [accordionValue, setAccordionValue] = useState<string>("");
  const { upgradeToPro } = useBillingAccess();
  const { startDownload, cancelDownload, queuedDownloads } =
    useLocalSttDownload();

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
