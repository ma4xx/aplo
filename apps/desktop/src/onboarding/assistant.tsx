import { Trans } from "@lingui/react/macro";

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

  const handleOpenSettings = () => {
    openNew({ type: "settings", state: { tab: "intelligence" } });
    onOpenSettings?.();
    onContinue();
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
        <OnboardingButton onClick={handleOpenSettings}>
          <Trans>Go to settings</Trans>
        </OnboardingButton>
        {onSkip ? (
          <OnboardingButton variant="secondary" onClick={onSkip}>
            <Trans>Skip for now</Trans>
          </OnboardingButton>
        ) : null}
      </div>
    </div>
  );
}
