import { i18n } from "@lingui/core";
import { afterEach, describe, expect, test } from "vitest";

import {
  HIDDEN_LOCAL_STT_MODELS_ZH,
  isDeprecatedSttModel,
  isLocalSttModelHidden,
  PROVIDERS,
} from "./shared";

import { messages as zhMessages } from "~/i18n/locales/zh/messages";

describe("STT model deprecation", () => {
  test("only keeps deprecated models that have no replacement", () => {
    expect(isDeprecatedSttModel("openai", "gpt-4o-transcribe-diarize")).toBe(
      true,
    );
    expect(isDeprecatedSttModel("openai", "whisper-1")).toBe(true);
    expect(isDeprecatedSttModel("openai", "gpt-transcribe")).toBe(false);
    expect(isDeprecatedSttModel("openrouter", "openai/gpt-transcribe")).toBe(
      false,
    );
    expect(isDeprecatedSttModel("soniox", "stt-rt-v5")).toBe(false);
  });

  test("only lists models the provider APIs still accept", () => {
    const assemblyai = PROVIDERS.find(
      (provider) => provider.id === "assemblyai",
    );
    const providers = Object.fromEntries(
      PROVIDERS.map((provider) => [provider.id, provider]),
    );
    const nari = PROVIDERS.find(({ id }) => id === "nari")!;

    expect(assemblyai?.models).toEqual([
      "universal-3-5-pro",
      "universal-3-5-pro-realtime",
    ]);

    expect(providers.openai.models).toEqual([
      "gpt-live-transcribe",
      "gpt-transcribe",
      "gpt-4o-transcribe-diarize",
      "whisper-1",
    ]);
    expect(providers.openrouter.models).not.toContain(
      "openai/gpt-4o-transcribe",
    );
    expect(providers.openrouter.models).not.toContain(
      "openai/gpt-4o-mini-transcribe",
    );
    expect(providers.soniox.models).toEqual(["stt-rt-v5"]);
    expect(nari.disabled).toBe(false);
    expect(nari.baseUrl).toBe("https://api.narilabs.com");
    expect(nari.models).toEqual(["qwen3-asr-fast", "qwen3-asr"]);
  });
});

describe("isLocalSttModelHidden", () => {
  const hiddenModels = [
    "soniqo-parakeet-streaming",
    "soniqo-parakeet-batch",
    "soniqo-omnilingual",
    "am-parakeet-v2",
    "am-parakeet-v3",
  ];

  const alwaysVisibleModels = [
    "soniqo-qwen3-small",
    "apple-speech",
    "local-file",
    "am-whisper-large-v3",
    "QuantizedSmall",
  ];

  test("hides Parakeet and Omnilingual local models in zh locales", () => {
    for (const model of hiddenModels) {
      expect(HIDDEN_LOCAL_STT_MODELS_ZH.has(model)).toBe(true);
      expect(isLocalSttModelHidden(model, "zh")).toBe(true);
      expect(isLocalSttModelHidden(model, "zh-CN")).toBe(true);
      expect(isLocalSttModelHidden(model, "zh-Hans")).toBe(true);
    }
  });

  test("keeps all local models visible in non-zh locales", () => {
    for (const locale of ["en", "ja", "de", undefined]) {
      for (const model of [...hiddenModels, ...alwaysVisibleModels]) {
        expect(isLocalSttModelHidden(model, locale)).toBe(false);
      }
    }
  });

  test("keeps Qwen3, Apple Speech, BYO-model, and Whisper visible in zh", () => {
    for (const model of alwaysVisibleModels) {
      expect(isLocalSttModelHidden(model, "zh")).toBe(false);
    }
  });

  test("keeps a hidden model visible in zh when it is the currently selected model", () => {
    expect(
      isLocalSttModelHidden(
        "soniqo-parakeet-streaming",
        "zh",
        "soniqo-parakeet-streaming",
      ),
    ).toBe(false);
    expect(
      isLocalSttModelHidden(
        "soniqo-omnilingual",
        "zh",
        "soniqo-omnilingual",
      ),
    ).toBe(false);
    expect(
      isLocalSttModelHidden(
        "soniqo-parakeet-batch",
        "zh",
        "soniqo-parakeet-streaming",
      ),
    ).toBe(true);
  });
});

describe("soniqo provider display name", () => {
  afterEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  test("keeps id as soniqo while localizing displayName to On-device / 本机模型", () => {
    const provider = PROVIDERS.find((entry) => entry.id === "soniqo");
    expect(provider).toBeDefined();
    expect(provider?.id).toBe("soniqo");

    i18n.load("en", {});
    i18n.activate("en");
    expect(provider?.displayName).toBe("On-device");

    i18n.load("zh", zhMessages);
    i18n.activate("zh");
    expect(provider?.displayName).toBe("本机模型");
  });
});
