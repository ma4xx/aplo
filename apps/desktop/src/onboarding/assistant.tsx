import { Trans } from "@lingui/react/macro";

import { useOnboardingProgress } from "./progress";
import { OnboardingButton } from "./shared";

import { useTabs } from "~/store/zustand/tabs";

export function AssistantSection({
  onContinue,
  onSkip,
  onOpenSettings,
}: {
  onContinue: () => void;
  onSkip?: () => void;
  onOpenSettings?: () => void;
}) {
  const openNew = useTabs((state) => state.openNew);
  const assistantSettingsOpened = useOnboardingProgress(
    (state) => state.assistantSettingsOpened,
  );
  const markAssistantSettingsOpened = useOnboardingProgress(
    (state) => state.markAssistantSettingsOpened,
  );

  const handleOpenSettings = () => {
    markAssistantSettingsOpened();
    openNew({ type: "settings", state: { tab: "intelligence" } });
    onOpenSettings?.();
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-muted-foreground text-sm">
        <Trans>
          Ask anything during meetings needs an AI assistant. You can use
          ChatGPT, Claude, or another service of your own by adding your API key
          in Settings → Intelligence.
        </Trans>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {assistantSettingsOpened ? (
          <>
            <OnboardingButton onClick={onContinue}>
              <Trans>Done, continue</Trans>
            </OnboardingButton>
            <OnboardingButton variant="secondary" onClick={handleOpenSettings}>
              <Trans>Go to settings</Trans>
            </OnboardingButton>
          </>
        ) : (
          <OnboardingButton onClick={handleOpenSettings}>
            <Trans>Go to settings</Trans>
          </OnboardingButton>
        )}
        {onSkip ? (
          <OnboardingButton variant="secondary" onClick={onSkip}>
            <Trans>Skip for now</Trans>
          </OnboardingButton>
        ) : null}
      </div>
    </div>
  );
}
