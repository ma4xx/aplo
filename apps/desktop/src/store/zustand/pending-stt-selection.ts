import { create } from "zustand";

import type { LocalModel } from "@anlg/plugin-local-stt";

export type PendingSttSelection = {
  provider: string;
  model: LocalModel;
  onlyIfUnconfigured?: boolean;
};

export const usePendingSttSelection = create<{
  selection: PendingSttSelection | null;
  queuedDownloads: LocalModel[];
  resumableProgress: Partial<Record<LocalModel, number>>;
  downloadErrors: Partial<Record<LocalModel, string>>;
  cancelledDownloads: LocalModel[];
}>()(() => ({
  selection: null,
  queuedDownloads: [],
  resumableProgress: {},
  downloadErrors: {},
  cancelledDownloads: [],
}));
