import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";

import { CaretRight, WarningCircle } from "@anlg/ui/components/icons";
import { Input } from "@anlg/ui/components/ui/input";
import { cn } from "@anlg/utils";

import {
  DEFAULT_DOWNLOAD_SOURCE,
  type DownloadSourcePreset,
  HUGGINGFACE_DOWNLOAD_SOURCE,
  parseDownloadSource,
  validateCustomDownloadSourceUrl,
} from "./download-source";

import { useSetSettingValues } from "~/settings/queries";
import { useConfigValue } from "~/shared/config";

export function SttAdvancedSettings() {
  const { t } = useLingui();
  const storedSource = useConfigValue("local_stt_download_source");
  const setSettingValues = useSetSettingValues();
  const parsedStored = parseDownloadSource(storedSource);

  const [lastStoredSource, setLastStoredSource] = useState(storedSource);
  const [preset, setPreset] = useState<DownloadSourcePreset>(
    parsedStored.preset,
  );
  const [customUrl, setCustomUrl] = useState(parsedStored.customUrl);
  const [customTouched, setCustomTouched] = useState(false);

  if (storedSource !== lastStoredSource) {
    setLastStoredSource(storedSource);
    const nextParsed = parseDownloadSource(storedSource);
    setPreset(nextParsed.preset);
    if (nextParsed.preset === "custom") {
      setCustomUrl(nextParsed.customUrl);
    }
  }

  const groupName = useId();
  const customInputId = useId();
  const customHelpId = useId();
  const customErrorId = useId();

  const customValidation = validateCustomDownloadSourceUrl(customUrl);
  const showCustomError =
    preset === "custom" &&
    !customValidation.valid &&
    (customTouched || customUrl.trim().length > 0);
  const customErrorMessage = showCustomError
    ? customValidation.reason === "invalid_url"
      ? t`Enter a valid http:// or https:// URL.`
      : t`URL must start with http:// or https://`
    : null;

  const handlePresetChange = (nextPreset: DownloadSourcePreset) => {
    setPreset(nextPreset);
    if (nextPreset === "modelscope") {
      setSettingValues({
        local_stt_download_source: DEFAULT_DOWNLOAD_SOURCE,
      });
      return;
    }
    if (nextPreset === "huggingface") {
      setSettingValues({
        local_stt_download_source: HUGGINGFACE_DOWNLOAD_SOURCE,
      });
      return;
    }

    const validation = validateCustomDownloadSourceUrl(customUrl);
    if (validation.valid) {
      setSettingValues({
        local_stt_download_source: validation.normalized,
      });
    }
  };

  const handleCustomUrlChange = (nextValue: string) => {
    setCustomUrl(nextValue);
    setCustomTouched(true);
    const validation = validateCustomDownloadSourceUrl(nextValue);
    if (validation.valid) {
      setSettingValues({
        local_stt_download_source: validation.normalized,
      });
    }
  };

  const options: Array<{
    value: DownloadSourcePreset;
    label: string;
  }> = [
    {
      value: "modelscope",
      label: t`ModelScope (Recommended in China, default)`,
    },
    {
      value: "huggingface",
      label: t`Hugging Face Official`,
    },
    {
      value: "custom",
      label: t`Custom URL`,
    },
  ];

  return (
    <details className="group border-border rounded-xl border px-4 py-3">
      <summary className="text-foreground flex cursor-pointer list-none items-center gap-2 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
        <CaretRight
          className="text-muted-foreground size-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
          aria-hidden="true"
        />
        <span>
          <Trans>Advanced</Trans>
        </span>
      </summary>

      <div className="mt-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h4 className="text-sm font-medium">
            <Trans>Model download source</Trans>
          </h4>
          <p className="text-muted-foreground text-xs">
            <Trans>
              Choose where on-device speech models are downloaded from.
            </Trans>
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label={t`Model download source`}
          className="flex flex-col gap-2"
        >
          {options.map((option) => (
            <label
              key={option.value}
              className={cn([
                "border-border bg-card flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors",
                preset === option.value
                  ? "border-primary/60 bg-accent/40"
                  : "hover:bg-accent/20",
              ])}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                checked={preset === option.value}
                onChange={() => handlePresetChange(option.value)}
                className="accent-primary size-3.5 shrink-0"
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>

        {preset === "custom" ? (
          <div className="mt-1 flex flex-col gap-1.5 pl-1">
            <Input
              id={customInputId}
              type="url"
              value={customUrl}
              onChange={(event) => handleCustomUrlChange(event.target.value)}
              onBlur={() => setCustomTouched(true)}
              placeholder="https://hf-mirror.com"
              aria-label={t`Custom URL`}
              aria-invalid={Boolean(customErrorMessage)}
              aria-describedby={
                customErrorMessage
                  ? `${customHelpId} ${customErrorId}`
                  : customHelpId
              }
              className="bg-card text-xs shadow-none"
            />
            <p id={customHelpId} className="text-muted-foreground text-xs">
              {t`Must be compatible with the Hugging Face path layout, i.e. /<repo>/resolve/main/<file>`}
            </p>
            {customErrorMessage ? (
              <p
                id={customErrorId}
                role="alert"
                className="text-destructive flex items-center gap-1.5 text-xs"
              >
                <WarningCircle
                  className="size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{customErrorMessage}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}
