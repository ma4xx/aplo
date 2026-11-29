import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { platform } from "@tauri-apps/plugin-os";

import { Button } from "@anlg/ui/components/ui/button";

import { resetOnboardingProgress } from "~/onboarding/progress";
import { SettingRow, SettingSwitchRow } from "~/settings/setting-row";
import { APP_UPDATES_ENABLED } from "~/shared/features";
import { useNewNote } from "~/shared/useNewNote";
import { useTabs } from "~/store/zustand/tabs";
import { useProductTour } from "~/tour/store";

export const privacyMessages = {
  title: msg`Privacy`,
  posthogTitle: msg`Share usage data`,
  posthogDescription: msg`Help improve Aplo with anonymous usage data.`,
};

interface SettingItem {
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}

interface AppSettingsViewProps {
  appStoreBuild: boolean;
  autostart: SettingItem;
  automaticUpdates: SettingItem;
  showAppInDock: SettingItem;
  showTrayIcon: SettingItem;
}

export function AppSettingsView({
  appStoreBuild,
  autostart,
  automaticUpdates,
  showAppInDock,
  showTrayIcon,
}: AppSettingsViewProps) {
  const openNew = useTabs((state) => state.openNew);
  const currentTab = useTabs((state) => state.currentTab);
  const openNewNote = useNewNote({ behavior: "new" });
  const startProductTour = useProductTour((state) => state.start);
  const version = useQuery({
    queryKey: ["app-version"],
    queryFn: getVersion,
    staleTime: Infinity,
  });
  const currentPlatform = platform();
  const isMacos = currentPlatform === "macos";

  return (
    <div className="flex flex-col gap-8">
      <section>
        <div className="flex flex-col gap-4">
          {!appStoreBuild && (
            <>
              <SettingSwitchRow
                title={<Trans>Start Aplo at login</Trans>}
                description={<Trans>Have Aplo ready when you sign in.</Trans>}
                checked={autostart.value}
                onChange={autostart.onChange}
              />
              {APP_UPDATES_ENABLED ? (
                <SettingSwitchRow
                  title={<Trans>Automatically install updates</Trans>}
                  description={
                    <Trans>
                      Stay current with updates installed the next time Aplo
                      opens.
                    </Trans>
                  }
                  checked={automaticUpdates.value}
                  onChange={automaticUpdates.onChange}
                />
              ) : null}
            </>
          )}
          {APP_UPDATES_ENABLED ? (
            <Button
              variant="outline"
              className="self-start"
              disabled={!version.data}
              onClick={() => {
                if (version.data) {
                  openNew({
                    type: "changelog",
                    state: { current: version.data, previous: version.data },
                  });
                }
              }}
            >
              <Trans>Show release notes</Trans>
            </Button>
          ) : null}
          {isMacos && (
            <SettingSwitchRow
              title={<Trans>Show app in Dock</Trans>}
              description={
                <Trans>Show Aplo in the Dock and app switcher.</Trans>
              }
              checked={showAppInDock.value}
              onChange={showAppInDock.onChange}
            />
          )}
          <SettingSwitchRow
            title={<Trans>Show tray icon</Trans>}
            description={
              isMacos ? <Trans>Open Aplo from the menu bar.</Trans> : undefined
            }
            checked={showTrayIcon.value}
            onChange={showTrayIcon.onChange}
          />
          <SettingRow
            title={<Trans>Welcome tour</Trans>}
            description={
              <Trans>
                Walk through permissions, transcription, a test recording and AI
                assistant setup again.
              </Trans>
            }
            controlWidth="content"
          >
            {(labelProps) => (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby={labelProps["aria-describedby"]}
                onClick={() => {
                  resetOnboardingProgress();
                  openNew({ type: "onboarding" });
                }}
              >
                <Trans>Run again</Trans>
              </Button>
            )}
          </SettingRow>
          <SettingRow
            title={<Trans>Product tour</Trans>}
            description={
              <Trans>
                See where recording, transcripts, Ask anything, and Meeting
                advisor live.
              </Trans>
            }
            controlWidth="content"
          >
            {(labelProps) => (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby={labelProps["aria-describedby"]}
                onClick={() => {
                  if (currentTab?.type !== "sessions") {
                    openNewNote();
                  }
                  startProductTour();
                }}
              >
                <Trans>Run again</Trans>
              </Button>
            )}
          </SettingRow>
        </div>
      </section>
    </div>
  );
}
