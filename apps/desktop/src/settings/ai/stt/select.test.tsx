import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { SttModelInfo } from "@anlg/plugin-local-stt";

vi.mock("~/shared/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/shared/features")>()),
  HOSTED_MODELS_ENABLED: true,
}));

const mocks = vi.hoisted(() => ({
  locale: "en",
  configValues: {
    local_stt_model_path: "",
    current_stt_model: "",
  } as {
    local_stt_model_path: string;
    current_stt_model: string;
  },
  useProviderAvailabilityMock: vi.fn(),
}));

vi.mock("@lingui/react/macro", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@lingui/react/macro")>();
  return {
    ...actual,
    useLingui: () => ({
      _: (value: unknown) => String(value),
      t: (value: unknown) => String(value),
      i18n: {
        _: (value: unknown) => String(value),
        locale: mocks.locale,
      },
    }),
  };
});

vi.mock("@lingui/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@lingui/react")>();
  return {
    ...actual,
    useLingui: () => ({
      _: (value: unknown) => String(value),
      t: (value: unknown) => String(value),
      i18n: {
        _: (value: unknown) => String(value),
        locale: mocks.locale,
      },
    }),
  };
});

vi.mock("~/auth/billing-context", () => ({
  useBillingAccess: () => ({ isPaid: true }),
}));

vi.mock("~/settings/ai/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/settings/ai/shared")>()),
  useProviderAvailability: mocks.useProviderAvailabilityMock,
}));

vi.mock("~/settings/providers", () => ({
  useAiProvidersState: () => ({
    isReady: true,
    providers: { "stt:deepgram": { api_key: "saved-key" } },
  }),
}));

vi.mock("~/shared/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/shared/config")>()),
  useConfigValues: () => mocks.configValues,
}));

import { useConfiguredMapping } from "./select";

afterEach(cleanup);

beforeEach(() => {
  mocks.locale = "en";
  mocks.configValues = {
    local_stt_model_path: "",
    current_stt_model: "",
  };
  mocks.useProviderAvailabilityMock.mockReturnValue({ deepgram: true });
});

const SAMPLE_LOCAL_MODELS: SttModelInfo[] = [
  {
    key: "soniqo-parakeet-streaming",
    display_name: "Parakeet Streaming",
    description: "",
    size_bytes: 500_000_000,
    model_type: "soniqo",
    supports_realtime: true,
    recommended_memory_bytes: 4e9,
  },
  {
    key: "soniqo-parakeet-batch",
    display_name: "Parakeet Batch",
    description: "",
    size_bytes: 500_000_000,
    model_type: "soniqo",
    supports_realtime: false,
    recommended_memory_bytes: 4e9,
  },
  {
    key: "soniqo-omnilingual",
    display_name: "Omnilingual ASR",
    description: "",
    size_bytes: 800_000_000,
    model_type: "soniqo",
    supports_realtime: false,
    recommended_memory_bytes: 8e9,
  },
  {
    key: "soniqo-qwen3-small",
    display_name: "Qwen3 ASR 0.6B",
    description: "",
    size_bytes: 708_000_000,
    model_type: "soniqo",
    supports_realtime: true,
    recommended_memory_bytes: 4e9,
  },
  {
    key: "apple-speech",
    display_name: "Apple Speech",
    description: "",
    size_bytes: null,
    model_type: "appleSpeech",
    supports_realtime: true,
    recommended_memory_bytes: 4e9,
  },
];

function createQueryClient(models: SttModelInfo[] = SAMPLE_LOCAL_MODELS) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["device-info"], {
    platform: "macos",
    arch: "aarch64",
    totalMemoryBytes: 16e9,
  });
  client.setQueryData(["list-supported-models"], models);
  for (const model of models) {
    client.setQueryData(["stt", "model", model.key, "downloaded"], false);
  }
  return client;
}

test.each([true, false])(
  "waits for saved transcription credentials before enabling selection repair (%s)",
  (verified) => {
    const client = createQueryClient([]);
    mocks.useProviderAvailabilityMock.mockReturnValue({ deepgram: undefined });

    const { result, rerender } = renderHook(useConfiguredMapping, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    expect(result.current.providers.anarlog.configured).toBe(true);
    expect(result.current.providers.deepgram.configured).toBe(false);
    expect(result.current.isReady).toBe(false);

    mocks.useProviderAvailabilityMock.mockReturnValue({ deepgram: verified });
    rerender();

    expect(result.current.isReady).toBe(true);
    expect(result.current.providers.deepgram.configured).toBe(verified);
  },
);

describe("local STT model visibility by UI locale", () => {
  test("hides Parakeet and Omnilingual in zh while keeping Qwen3, Apple Speech, and BYO-model", () => {
    mocks.locale = "zh";
    const client = createQueryClient();

    const { result } = renderHook(useConfiguredMapping, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    expect(result.current.providers.soniqo.models.map((m) => m.id)).toEqual([
      "soniqo-qwen3-small",
    ]);
    expect(
      result.current.providers.apple_speech.models.map((m) => m.id),
    ).toEqual(["apple-speech"]);
    expect(result.current.providers.local_file.configured).toBe(true);
    expect(result.current.providers.local_file.models.map((m) => m.id)).toEqual(
      ["local-file"],
    );
  });

  test("keeps all local models in non-zh locales", () => {
    mocks.locale = "en";
    const client = createQueryClient();

    const { result } = renderHook(useConfiguredMapping, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    expect(
      result.current.providers.soniqo.models.map((m) => m.id).sort(),
    ).toEqual([
      "soniqo-omnilingual",
      "soniqo-parakeet-batch",
      "soniqo-parakeet-streaming",
      "soniqo-qwen3-small",
    ]);
  });

  test("still displays a hidden local model in zh when it is currently selected", () => {
    mocks.locale = "zh";
    mocks.configValues = {
      local_stt_model_path: "",
      current_stt_model: "soniqo-parakeet-streaming",
    };
    const client = createQueryClient();

    const { result } = renderHook(useConfiguredMapping, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    expect(
      result.current.providers.soniqo.models.map((m) => m.id).sort(),
    ).toEqual(["soniqo-parakeet-streaming", "soniqo-qwen3-small"]);
  });
});
