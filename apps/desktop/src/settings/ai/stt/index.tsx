import { Trans } from "@lingui/react/macro";

import { ConfigureProviders } from "./configure";
import { SttSettingsProvider } from "./context";
import { SttAdvancedSettings } from "./download-source-section";
import { LocalSttDownloadCard } from "./local-stt-card";
import { SelectProviderAndModel } from "./select";

import { SettingsPageTitle } from "~/settings/page-title";

export function STT() {
  return (
    <SttSettingsProvider>
      <div className="flex flex-col gap-6">
        <SettingsPageTitle title={<Trans>Transcription</Trans>} />
        <LocalSttDownloadCard />
        <SelectProviderAndModel />
        <ConfigureProviders />
        <SttAdvancedSettings />
      </div>
    </SttSettingsProvider>
  );
}
